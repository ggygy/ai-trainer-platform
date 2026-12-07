// 推理线程：用 onnxruntime-web（单线程 wasm 版，不需要跨源隔离）加载题目给出的 ONNX 模型并执行。
// Python 那边没有 onnxruntime，由桥模块（python/onnxruntime.py）把 run() 转成对这里的请求。
// onnxruntime-web 不打进应用包：用到模型的题才从资源地址动态加载（约 15MB 的 wasm）。
import { configureAssets, dirUrl, fetchAsset, importAsset, installAssetFetch, probeSources } from "./assets";
import type { InferenceOutput, OrtCommand, OrtModelInfo, OrtReply, OrtRequest } from "./protocol";

type Session = {
  inputNames: string[];
  outputNames: string[];
  inputMetadata: Record<string, { type: string; shape: number[] } | undefined>;
  outputMetadata: Record<string, { type: string; shape: number[] } | undefined>;
  run(feeds: Record<string, unknown>): Promise<Record<string, { type: string; dims: number[]; data: ArrayBufferView }>>;
};
type OrtModule = {
  default?: OrtModule;
  env: { wasm: { wasmPaths?: string; numThreads?: number }; logLevel?: string };
  InferenceSession: { create(model: Uint8Array, options?: unknown): Promise<Session> };
  Tensor: new (type: string, data: ArrayBufferView, dims: number[]) => unknown;
};

type Scope = { onmessage: ((e: MessageEvent<OrtRequest>) => void) | null; postMessage(data: unknown): void };
const ctx = self as unknown as Scope;

/** onnxruntime-web 的类型名 → 对应的 JavaScript 类型数组 */
const ARRAY: Record<string, { new (buffer: ArrayBuffer, offset: number, length: number): ArrayBufferView; BYTES_PER_ELEMENT: number }> = {
  float32: Float32Array,
  float64: Float64Array,
  int64: BigInt64Array,
  uint32: Uint32Array,
  int32: Int32Array,
  uint16: Uint16Array,
  int16: Int16Array,
  int8: Int8Array,
  uint8: Uint8Array,
  bool: Uint8Array,
};

const sessions = new Map<string, Session>();
let ort: OrtModule | null = null;
let busy: Promise<unknown> = Promise.resolve();

async function init(bases: string[]): Promise<null> {
  configureAssets(bases);
  installAssetFetch();
  await probeSources();
  // 这个包既在 default 上导出、又按名字导出；两种都认
  const { module, source } = await importAsset<OrtModule>("ort/ort.wasm.bundle.min.mjs");
  ort = "default" in module && module.default ? module.default : module;
  // 同目录下的 glue 脚本与 wasm 还得从这个来源取
  ort.env.wasm.wasmPaths = dirUrl(source, "ort/");
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = "error";
  return null;
}

// 旧 IR 版本的模型把权重也列在图输入里，建会话时 wasm 会往控制台刷几百行告警；logLevel 管不住，本线程只做推理，按内容滤掉
const rawConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].includes("[W:onnxruntime:")) return;
  rawConsoleError(...args);
};

async function handle(msg: OrtCommand): Promise<unknown> {
  if (msg.type === "init") return init(msg.bases);
  if (!ort) throw new Error("推理线程还没初始化");

  if (msg.type === "load") {
    const session = await ort.InferenceSession.create(await fetchAsset(msg.path), { executionProviders: ["wasm"] });
    sessions.set(msg.name, session);
    const node = (name: string, meta?: { type: string; shape: number[] }) => ({ name, type: meta?.type ?? "float32", shape: meta?.shape ?? [] });
    const info: OrtModelInfo = {
      inputs: session.inputNames.map((name) => node(name, session.inputMetadata[name])),
      outputs: session.outputNames.map((name) => node(name, session.outputMetadata[name])),
    };
    return info;
  }

  if (msg.type === "release") {
    for (const name of [...sessions.keys()]) if (!msg.keep.includes(name)) sessions.delete(name);
    return null;
  }

  if (msg.type === "run") {
    const session = sessions.get(msg.model);
    if (!session) throw new Error(`模型没有加载：${msg.model}`);
    const feeds = Object.fromEntries(
      msg.feeds.map((f) => {
        const T = ARRAY[f.dtype];
        if (!T) throw new Error(`不支持的输入类型 ${f.dtype}`);
        // 字节数必须是「视图」而不是重新解释成字节：直接 new Float32Array(bytes) 会把每个字节当成一个数
        const view = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data);
        return [f.name, new ort!.Tensor(f.dtype, new T(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength / T.BYTES_PER_ELEMENT), f.shape)];
      }),
    );
    // 单线程 wasm 后端一次只能跑一个会话：排队执行
    const task = async () => {
      const out = await session.run(feeds);
      const outputs: Record<string, InferenceOutput> = {};
      for (const [name, t] of Object.entries(out)) outputs[name] = { dtype: t.type, shape: t.dims, data: new Uint8Array(t.data.buffer as ArrayBuffer, t.data.byteOffset, t.data.byteLength) };
      return { outputs };
    };
    const result = busy.then(task, task);
    busy = result.catch(() => {});
    return result;
  }
  throw new Error(`未知消息 ${(msg as OrtRequest).type}`);
}

ctx.onmessage = async (e: MessageEvent<OrtRequest>) => {
  const { id } = e.data;
  try {
    ctx.postMessage({ id, ok: true, value: await handle(e.data) } as OrtReply);
  } catch (err) {
    ctx.postMessage({ id, ok: false, error: String((err as Error)?.stack ?? err).slice(0, 4000) } as OrtReply);
  }
};
