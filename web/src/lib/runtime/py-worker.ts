// Python 线程：加载 Pyodide、装包、写素材、建模型会话，然后一格一格地执行题目代码。
// 协议见 protocol.ts。页面通过 client.ts 与这里通信；模型推理转给 ort-worker.ts。
// 线程里没有界面：任何一步失败都要把原因原样传回去。线程脚本自身的错误（语法错误、导入失败）只有 error 事件、没有回包，
// 所以 client.ts 在 new Worker 之后必须挂 onerror。
import PRELUDE from "@app/lib/notebook/runtime-prelude.py?raw";
import SHIM from "./python/onnxruntime.py?raw";
import RUNNER from "./python/runner.py?raw";
import SUPPORT from "./python/support.py?raw";
import { configureAssets, dirUrl, fetchAsset, importAsset, installAssetFetch, probeSources, setProgressListener } from "./assets";
import type { BeginResult, CellRun, InferenceOutput, InferenceRequest, OrtCommand, OrtModelInfo, OrtReply, OrtRequest, PyReply, PyRequest, RunFile, RuntimeEvent } from "./protocol";

type Pyodide = {
  version: string;
  FS: {
    mkdirTree(p: string): void;
    writeFile(p: string, data: Uint8Array): void;
  };
  loadPackage(names: string[], cb: { messageCallback: (line: string) => void; errorCallback: (line: string) => void }): Promise<unknown>;
  runPython(code: string): unknown;
  pyimport<T = PyRunner>(name: string): T;
};
type ToJs = { toJs(o: { dict_converter: (pairs: unknown[][]) => object }): unknown };
type PyRunner = {
  begin(index: number, source: string): ToJs;
  reset(): void;
  bind(): void;
  collect(inputs: string[], cwd: string): ToJs;
};
type PySupport = {
  install_wheel(src: string, dst: string): void;
  reset_workdir(cwd: string, home: string): void;
};

type Scope = { onmessage: ((e: MessageEvent<PyRequest>) => void) | null; postMessage(data: unknown): void };
const ctx = self as unknown as Scope;
const post = (event: RuntimeEvent) => ctx.postMessage(event);

const HOME = "/home/pyodide/atp";
const PY_DIR = `${HOME}/py`;
const WHEEL_DIR = `${HOME}/wheels`;
/** 纯 Python 包解包后的目录 */
const SITE_DIR = `${HOME}/site`;
const FONT_FILE = `${HOME}/atp-cjk.ttf`;
const VERSIONS = ["numpy", "pandas", "scikit-learn", "matplotlib", "scipy", "xgboost", "pillow", "opencv-python", "seaborn", "imbalanced-learn", "openpyxl"];
/** 桥模块只会被导入一次，它拿的是这几个 Map 的引用：所以只建一次、只清空不替换 */
const G = globalThis as unknown as { atpOrtSessions: Map<string, string>; atpOrtCache: Map<string, Map<string, InferenceOutput>> };
G.atpOrtSessions ??= new Map();
G.atpOrtCache ??= new Map();

let pyodide: Pyodide | null = null;
let runner: PyRunner | null = null;
let support: PySupport | null = null;
let bases: string[] = [];
const wheelsOnPath = new Set<string>();
/** 当前题的素材字节：每次从头运行前把工作目录恢复成干净状态 */
let inputs = new Map<string, Uint8Array<ArrayBuffer>>();
let cwd = "";

// ── 推理线程 ────────────────────────────────────────────────────────────────
let ortWorker: Worker | null = null;
let ortSeq = 0;
let ortInitDone: Promise<unknown> = Promise.resolve();
const ortPending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

/** 首次需要推理时才起线程（不用模型的题不下载那 15MB 的 wasm） */
function ensureOrt(): void {
  if (ortWorker) return;
  ortWorker = new Worker(new URL("./ort-worker.ts", import.meta.url), { type: "module", name: "atp-ort" });
  // 脚本有语法错误或导入失败时只有 error 事件：不处理的话等待方永远挂着
  ortWorker.onerror = (e) => {
    const err = new Error(`推理线程启动失败：${e.message || "脚本无法加载"}`);
    for (const p of ortPending.values()) p.reject(err);
    ortPending.clear();
    ortWorker?.terminate();
    ortWorker = null;
  };
  ortWorker.onmessage = (e: MessageEvent<OrtReply>) => {
    const m = e.data;
    const p = ortPending.get(m.id);
    if (!p) return;
    ortPending.delete(m.id);
    if (m.ok) p.resolve(m.value);
    else p.reject(new Error(m.error));
  };
  // init 必须是第一条消息（告诉它资源地址）；之后的调用都排在它后面
  ortInitDone = ortCall<void>({ type: "init", bases });
}

function ortCall<T>(payload: OrtCommand): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    void ortInitDone.then(
      () => {
        const id = ++ortSeq;
        ortPending.set(id, { resolve: (v) => resolve(v as T), reject });
        ortWorker!.postMessage({ id, ...payload } as OrtRequest);
      },
      (e: Error) => reject(e),
    );
  });
}

/** 张量的原始字节（Python 那边按 dtype 还原成 numpy 数组） */
const bytesOf = (data: ArrayBufferView) => new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);

async function infer(need: InferenceRequest): Promise<void> {
  const res = await ortCall<{ outputs: Record<string, InferenceOutput> }>({
    type: "run",
    model: need.model,
    feeds: need.feeds.map((f) => ({ name: f.name, dtype: f.dtype, shape: f.shape, data: bytesOf(f.data) })),
  });
  G.atpOrtCache.set(need.key, new Map(Object.entries(res.outputs).map(([name, o]) => [name, { dtype: o.dtype, shape: o.shape, data: bytesOf(o.data) }])));
}

// ── 虚拟文件系统 ────────────────────────────────────────────────────────────
/** 把当前题的素材重新写进工作目录（从头运行时恢复干净状态：上次运行生成的结果文件一并清掉） */
function restoreInputs() {
  // 删目录之前要先离开它：它正是 Python 的当前目录，文件系统不允许删除正在使用的目录（EBUSY）
  support!.reset_workdir(cwd, HOME);
  for (const [name, data] of inputs) {
    const p = `${cwd}/${name}`;
    pyodide!.FS.mkdirTree(p.slice(0, p.lastIndexOf("/")));
    pyodide!.FS.writeFile(p, data);
  }
}

// ── 消息处理 ────────────────────────────────────────────────────────────────
async function handle(msg: PyRequest): Promise<unknown> {
  if (msg.type === "init") {
    bases = msg.bases;
    configureAssets(bases);
    installAssetFetch();
    await probeSources();
    const { module, source } = await importAsset<{ loadPyodide(o: { indexURL: string }): Promise<Pyodide> }>("pyodide/pyodide.mjs");
    // 之后 Pyodide 取同目录的脚本、标准库、wheel 都以这个目录为基准
    pyodide = await module.loadPyodide({ indexURL: dirUrl(source, "pyodide/") });
    const encode = (text: string) => new TextEncoder().encode(text);
    pyodide.FS.mkdirTree(PY_DIR);
    pyodide.FS.mkdirTree(WHEEL_DIR);
    pyodide.FS.mkdirTree(SITE_DIR);
    pyodide.FS.writeFile(`${PY_DIR}/atp_support.py`, encode(SUPPORT));
    pyodide.FS.writeFile(`${PY_DIR}/onnxruntime.py`, encode(SHIM));
    pyodide.FS.writeFile(`${PY_DIR}/runner.py`, encode(RUNNER));
    pyodide.runPython(`import sys; sys.path.insert(0, ${JSON.stringify(PY_DIR)})`);
    support = pyodide.pyimport<PySupport>("atp_support");
    return { version: pyodide.version };
  }

  if (!pyodide) throw new Error("运行环境还没加载完");

  if (msg.type === "prepare") {
    const { question, packages, wheels, files, models, font } = msg;
    if (packages.length) {
      await pyodide.loadPackage(packages, {
        messageCallback: (line) => post({ type: "log", message: line }),
        errorCallback: (line) => post({ type: "log", message: `⚠ ${line}` }),
      });
    }
    // 纯 Python 包：把 wheel 解包到独立目录再挂到 sys.path（依赖已由资源清单带齐，不走 micropip）
    for (const wheel of wheels) {
      if (wheelsOnPath.has(wheel)) continue;
      const name = wheel.slice("pypi/".length);
      const file = `${WHEEL_DIR}/${name}`;
      pyodide.FS.writeFile(file, await fetchAsset(wheel));
      support!.install_wheel(file, `${SITE_DIR}/${name.replace(/\.whl$/, "")}`);
      wheelsOnPath.add(wheel);
    }
    inputs = new Map();
    for (const f of files) inputs.set(f.name, await fetchAsset(f.path));
    cwd = `${HOME}/${question}`;
    restoreInputs();
    if (font) {
      pyodide.FS.writeFile(FONT_FILE, await fetchAsset(font));
      // 兼容垫片按这个环境变量找中文字体（模板 2.1.4 写死了 Windows 的字体路径）；路径只在这里定义一处
      pyodide.runPython(`import os; os.environ["ATP_CJK_FONT"] = ${JSON.stringify(FONT_FILE)}`);
    }

    // 模型只在推理线程里加载，这里登记它的输入输出名给桥模块用；别的题的模型释放掉
    G.atpOrtSessions.clear();
    G.atpOrtCache.clear();
    const names: string[] = [];
    if (models.length) {
      ensureOrt();
      for (const m of models) {
        names.push(m.name);
        G.atpOrtSessions.set(m.name, JSON.stringify(await ortCall<OrtModelInfo>({ type: "load", name: m.name, path: m.path })));
      }
      await ortCall<void>({ type: "release", keep: names });
    }

    pyodide.runPython(PRELUDE);
    runner ??= pyodide.pyimport("runner");
    if (!runner) throw new Error("单元格执行器没有加载");
    runner.reset();
    // 兼容垫片每执行一遍都会把 plt.show 换回「只关不画」，所以每次都要重新接上截图
    runner.bind();
    const versions = JSON.parse(String(pyodide.runPython(`import importlib.metadata as m, json, sys\ndef _v(n):\n    try:\n        return m.version(n)\n    except Exception:\n        return "缺失"\njson.dumps({"python": sys.version.split()[0], **{k: _v(k) for k in ${JSON.stringify(VERSIONS)}}})`)));
    return { models: names, versions };
  }

  if (msg.type === "reset") {
    runner?.reset();
    runner?.bind();
    return null;
  }

  if (msg.type === "run") {
    if (!runner) throw new Error("先准备题目");
    const t0 = performance.now();
    if (msg.from === 0) {
      restoreInputs();
      runner.reset();
      runner.bind();
    }
    const cells: Record<number, CellRun> = {};
    for (let i = msg.from; i <= msg.to; i++) {
      post({ type: "cell-start", index: i });
      const t = performance.now();
      let r = runner.begin(i, msg.cells[i]).toJs({ dict_converter: Object.fromEntries }) as BeginResult;
      // 缓存未命中的那一次，Python 那边是抛出请求而不是报错：交给推理线程，结果进缓存后把这一格从头再跑
      for (let replays = 1; r.need; replays++) {
        if (replays > 50) throw new Error("模型推理重跑次数过多");
        await infer(r.need);
        r = runner.begin(i, msg.cells[i]).toJs({ dict_converter: Object.fromEntries }) as BeginResult;
      }
      const output: CellRun = { ...r.done, error: r.done.error ?? null, ms: Math.round(performance.now() - t) };
      cells[i] = output;
      post({ type: "cell-end", index: i, output });
      if (output.error) break;
    }
    const { files } = runner.collect([...inputs.keys()], cwd).toJs({ dict_converter: Object.fromEntries }) as { files: RunFile[] };
    return { cells, files, ms: Math.round(performance.now() - t0) };
  }
  throw new Error(`未知消息 ${(msg as PyRequest).type}`);
}

/** 错误变成一行文字：Pyodide 文件系统抛出的 ErrnoError 不是标准 Error（没有 stack），要把 errno 和 message 都带上 */
function describe(err: unknown): string {
  if (err instanceof Error) return (err.stack || err.message).slice(0, 6000);
  if (typeof err === "object" && err !== null) {
    const e = err as { name?: unknown; message?: unknown; errno?: unknown };
    try {
      return `${String(e.name ?? "Error")}: ${String(e.message ?? "")}${e.errno !== undefined ? `（errno ${String(e.errno)}）` : ""} ${JSON.stringify(err)}`.slice(0, 6000);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

ctx.onmessage = async (e: MessageEvent<PyRequest>) => {
  const { id } = e.data;
  try {
    const value = await handle(e.data);
    ctx.postMessage({ id, ok: true, value } as PyReply);
  } catch (err) {
    ctx.postMessage({ id, ok: false, error: describe(err) } as PyReply);
  }
};

// 下载进度节流后转给页面（页面再汇总成「已下载 / 共需」）
let last = 0;
setProgressListener((path, loaded, total) => {
  const now = performance.now();
  const done = total !== null && loaded >= total;
  if (!done && now - last < 100) return;
  last = now;
  post({ type: "download", path, loaded, total });
});
