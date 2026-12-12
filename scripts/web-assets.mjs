#!/usr/bin/env node
// 网页版代码题运行时需要的静态资源：Pyodide（Python 解释器与库）、onnxruntime-web、几个纯 Python 包、各题的素材与模型。
// 这些文件很大（全部约 340MB），不进仓库：用本脚本整理成一个「资源目录」，部署时与应用放到同一个静态空间（或对象存储）。
//
//   node scripts/web-assets.mjs sync  [--materials 素材目录] [--seed 已有的镜像目录] [--out 输出目录]
//       建本地资源目录（默认 .web-assets/，不进仓库），并生成应用用的清单 web/src/data/web-assets.json。
//       --seed：已经有同样文件的目录（如技术验证时的镜像目录），校验值对得上就直接复制，不再联网。
//   node scripts/web-assets.mjs check [--out 输出目录]
//       校验资源目录里每个文件的大小与 sha256，打印每道题首次打开要下载多少。
//   node scripts/web-assets.mjs manifest
//       只按现有的资源目录重新生成两份清单（清单的算法改了时用，不下载）。
//   node scripts/web-assets.mjs publish [--out 输出目录] [--tag web-assets-v1] [--dry-run]
//       发布到 GitHub Release（仓库取 git remote origin；需要 gh 已登录）。Release 里的文件是平铺的，名字用 releaseName
//       转成 ASCII 并带上内容哈希（应用清单里记着对应关系）：名字相同就是内容相同，所以 Release 里已经有的直接跳过，
//       内容变了的文件以新名字传上去（旧文件可以手动删），manifest.json 也传一份。
//       发布后素材与模型就是公开可下载的了（仓库是 public），所以这一步由人来决定什么时候跑。
//       --dry-run 只列出要传什么。Release 只是存放的地方：它的附件不带跨域头，浏览器不能直接从那儿下载。
//   node scripts/web-assets.mjs fetch [--to 输出目录] [--tag web-assets-v1] [--flat 目录] [--repo 账号/仓库]
//       把 Release 里的资源取回来，还原成资源目录的结构（默认输出到 dist-web/assets/），随网页一起发布——
//       .github/workflows/pages.yml 部署时先跑这一步，资源就与页面同源了。以应用清单为准逐个核对大小与 sha256，
//       不对的删掉重取，取不齐就不让部署；--flat 目录 是下载下来的平铺文件的存放处，重跑时已经对的不重复下载。
//
// 资源目录里的路径就是运行时（web/src/lib/runtime/assets.ts）拼地址用的路径：
//   pyodide/…  Pyodide 核心与 wheel     pypi/…  纯 Python 包的 wheel     ort/…  onnxruntime-web
//   materials/<题号>/…  素材与模型      manifest.json  全部文件的大小与 sha256
// 中文字体在 web/public/assets/fonts/（已入库），清单里一并登记。
// 网络会无预警停住：每个文件在多个镜像间轮试，30 秒没有新数据就中止重来，下完校验 sha256。
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DEFAULT = join(ROOT, ".web-assets");
const MANIFEST_APP = join(ROOT, "web/src/data/web-assets.json");
const FONT = "fonts/atp-sans-sc.otf";
const FONT_FILE = join(ROOT, "web/public/assets", FONT);
/** 资源存放在哪个 Release（tag）：publish 传上去，fetch 取回来 */
const RELEASE_TAG = "web-assets-v1";

const PYODIDE = "314.0.8";
const ORT = "1.31.1";
const JSDELIVR = ["https://testingcf.jsdelivr.net", "https://cdn.jsdelivr.net", "https://gcore.jsdelivr.net"];
const PYODIDE_FULL = JSDELIVR.map((h) => `${h}/pyodide/v${PYODIDE}/full/`);
const PYODIDE_NPM = `https://registry.npmmirror.com/pyodide/${PYODIDE}/files/`;
const ORT_NPM = `https://registry.npmmirror.com/onnxruntime-web/${ORT}/files/dist/`;
const ORT_CDN = JSDELIVR.map((h) => `${h}/npm/onnxruntime-web@${ORT}/dist/`);
const PYPI = ["https://mirrors.aliyun.com/pypi/simple", "https://pypi.tuna.tsinghua.edu.cn/simple", "https://pypi.org/simple"];

/** Pyodide 核心五个文件及校验值。npm 镜像上只有前三个；标准库与 lock 只在 jsDelivr 的完整发行版里有 */
const CORE = [
  { path: "pyodide/pyodide.mjs", size: 17758, sha256: "1bb8cc14f9405aaa7cd4e00c12edd0a8539de9cc026618d6ee5a9663f367dc70", npm: true },
  { path: "pyodide/pyodide.asm.mjs", size: 1250259, sha256: "22514b8be6980e28a02c8b1d6387ce8dfe666fc4edf8d547cff5dce29ff4d972", npm: true },
  { path: "pyodide/pyodide.asm.wasm", size: 9597892, sha256: "e14d49ceca9b4a0e274ea918f3a898de2d3880b6e5573a6cfe1a2267ecc70329", npm: true },
  { path: "pyodide/python_stdlib.zip", size: 2545550, sha256: "2bd3394a145bfbbe5bbc9d9d6ab9136abbb986c6fef6c142b3a2962227aa5c28", npm: false },
  { path: "pyodide/pyodide-lock.json", size: 119077, sha256: "5dc2fc119108bc148c7457dc86e7675b5c87e1cafd420b9c34c1eaef7b36c010", npm: false },
];

/**
 * Pyodide 发行版里没有的纯 Python 包：固定版本与 wheel 的 sha256（与桌面环境同版本）。
 * 依赖要一起列出来：运行时把 wheel 直接挂到 sys.path 上导入，没有人帮忙解析依赖。
 */
const PURE = {
  openpyxl: { file: "openpyxl-3.1.5-py2.py3-none-any.whl", sha256: "5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2", deps: ["et_xmlfile"] },
  "et_xmlfile": { file: "et_xmlfile-1.1.0-py3-none-any.whl", sha256: "a2ba85d1d6a74ef63837eed693bcb89c3f752169b0e3e7ae5b16ca5e1b3deada", deps: [] },
  seaborn: { file: "seaborn-0.13.2-py3-none-any.whl", sha256: "636f8336facf092165e27924f223d3c62ca560b1f2bb5dff7ab7fad265361987", deps: [] },
  "imbalanced-learn": { file: "imbalanced_learn-0.14.2-py3-none-any.whl", sha256: "f9b81c47231aa1e3a71a1e4b3cc85b42e3b14f85e3a36922f3323c4da23605ef", deps: ["sklearn-compat"] },
  "sklearn-compat": { file: "sklearn_compat-0.1.6-py3-none-any.whl", sha256: "b555db6c09d21eb50ee4a767dc08478a865f33f0e42b3ff8fc33f33c616bd7c1", deps: [] },
};

/** onnxruntime-web 运行要的三个文件（单线程 wasm 版）；校验值已用 jsDelivr 与 npmmirror 两个来源交叉核对 */
const ORT_FILES = [
  { path: "ort/ort.wasm.bundle.min.mjs", size: 77024, sha256: "51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd" },
  { path: "ort/ort-wasm-simd-threaded.mjs", size: 24738, sha256: "30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3" },
  { path: "ort/ort-wasm-simd-threaded.wasm", size: 14848852, sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d" },
];

const usage = `网页版运行时资源
  node scripts/web-assets.mjs sync    [--materials 素材目录] [--seed 已有镜像目录] [--out 输出目录]   建本地资源目录并生成清单
  node scripts/web-assets.mjs check   [--out 输出目录]                                              校验完整性
  node scripts/web-assets.mjs manifest                                                             只重新生成清单
  node scripts/web-assets.mjs publish  [--out 输出目录] [--tag web-assets-v1] [--dry-run]           传到 GitHub Release（当存储）
  node scripts/web-assets.mjs fetch    [--to 输出目录] [--tag web-assets-v1] [--flat 目录]           从 Release 取回，还原成资源目录`;

/**
 * Release 里的文件是平铺的，名字只能是 ASCII（GitHub 会把中文之类的字符从文件名里去掉）：斜杠换成 __，
 * 其余不在安全集合里的字符换成 _，末尾接一段内容哈希。名字跟着内容变：Release 里的同名文件一定是同一份内容，
 * 发布时「已经有的跳过」才不会漏掉内容改过的文件；转写过字符的路径之间也不会撞名。
 * 应用清单（web/src/data/web-assets.json）里记着每个路径对应的这个名字：publish 按它起名，fetch 按它认回来。
 */
const HASH_SUFFIX = 8;
const releaseName = (path, sha256) => `${path.replaceAll("/", "__").replace(/[^A-Za-z0-9._-]/g, "_")}.${sha256.slice(0, HASH_SUFFIX)}`;

// ── 小工具 ──────────────────────────────────────────────────────────────────
const die = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};
const mb = (n) => `${(n / 1048576).toFixed(1)}MB`;
const host = (url) => new URL(url).host;
const sha256File = (file) =>
  new Promise((ok, bad) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("data", (c) => h.update(c))
      .on("end", () => ok(h.digest("hex")))
      .on("error", bad);
  });
const sizeOk = (file, size) => existsSync(file) && (size === undefined || statSync(file).size === size);
const shaOk = async (file, sha) => !sha || (await sha256File(file)) === sha;
const fileOk = async (file, size, sha) => sizeOk(file, size) && shaOk(file, sha);

function fetchTimeout(url, ms) {
  return Promise.race([fetch(url, { credentials: "omit" }), new Promise((_, bad) => setTimeout(() => bad(new Error("连接超时")), ms))]);
}

/** 把响应体读完；超过 stallMs 没有新数据就中止（镜像会无预警停住，光靠总超时不够） */
async function readBody(res, stallMs, onProgress) {
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => reader.cancel().catch(() => {}), stallMs);
  };
  try {
    for (arm(); ; arm()) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress?.(got);
    }
  } finally {
    clearTimeout(timer);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** 下载一个文件：依次尝试各个地址，每个地址最多 3 次；下完校验 sha256。已经在磁盘上且完好就直接用 */
async function download(file, urls, { size, sha, label }) {
  if (await fileOk(file, size, sha)) return true;
  mkdirSync(dirname(file), { recursive: true });
  for (const url of urls) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const tag = `${label}  ← ${host(url)}${attempt > 1 ? `（第 ${attempt} 次）` : ""}`;
      try {
        const res = await fetchTimeout(url, 20_000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const got = Number(res.headers.get("content-length")) || undefined;
        // 进度每过 1MB 打一次（回车覆盖同一行）
        let shown = -1;
        const bytes = await readBody(res, 30_000, (n) => {
          if (Math.floor(n / 1048576) <= shown) return;
          shown = Math.floor(n / 1048576);
          process.stdout.write(`  ↓ ${tag}  ${mb(n)}${got ? ` / ${mb(got)}` : ""}\r`);
        });
        writeFileSync(file, bytes);
        if (!(await fileOk(file, size, sha))) throw new Error("下载完校验值不对");
        console.log(`  ✓ ${label}  ${mb(bytes.length)}  ← ${host(url)}                    `);
        return true;
      } catch (e) {
        console.log(`\n  … ${label} 失败：${String(e?.message ?? e).slice(0, 140)}`);
      }
    }
  }
  return false;
}

/** PyPI 索引页里找指定文件名的下载地址（镜像给的可能是相对地址，要拼回基准） */
async function pypiUrl(name, file) {
  for (const base of PYPI) {
    try {
      const index = `${base}/${name.toLowerCase()}/`;
      const res = await fetchTimeout(index, 30_000);
      if (!res.ok) continue;
      const href = [...(await res.text()).matchAll(/href="([^"]+)"/g)].map((m) => m[1]).find((h) => h.split("/").pop().split("#")[0] === file);
      if (href) return new URL(href, index).href.split("#")[0];
    } catch {
      /* 换下一个镜像 */
    }
  }
  return null;
}

const walk = (dir, prefix = "") =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p, `${prefix}${name}/`) : [`${prefix}${name}`];
    });

// ── 每道题要哪些文件 ────────────────────────────────────────────────────────
const notebooks = JSON.parse(readFileSync(join(ROOT, "src/data/practicalNotebooks.json"), "utf8")).notebooks;

/** 一道题首次打开要下载的全部文件（相对资源目录）。lock = pyodide-lock.json 里的 packages 表 */
function questionFiles(meta, qid, lock) {
  const files = CORE.map((c) => c.path);
  const seen = new Set();
  const stack = [...(meta.packages ?? [])];
  while (stack.length) {
    const p = stack.pop();
    if (seen.has(p)) continue;
    seen.add(p);
    const entry = lock?.[p];
    // sharedlib / ssl 已编进核心，没有单独的文件（算体积时跳过；实际加载由 Pyodide 自己按 lock 解析）
    if (!entry || entry.package_type === "sharedlib" || p === "ssl") continue;
    if (entry.file_name) files.push(`pyodide/${entry.file_name}`);
    stack.push(...(entry.depends ?? []));
  }
  for (const name of meta.pure ?? []) {
    const todo = [name];
    while (todo.length) {
      const n = todo.pop();
      const spec = PURE[n];
      if (!spec) die(`PURE 表里没有 ${n}（题 ${qid}）`);
      files.push(`pypi/${spec.file}`);
      todo.push(...spec.deps);
    }
  }
  if (meta.onnx) files.push(...ORT_FILES.map((f) => f.path));
  if (meta.cjkFont) files.push(FONT);
  for (const f of [...(meta.files ?? []), ...(meta.py ?? []), ...(meta.models ?? [])]) files.push(`materials/${qid}/${f}`);
  return files;
}

const loadLock = (outDir) => JSON.parse(readFileSync(join(outDir, "pyodide/pyodide-lock.json"), "utf8")).packages;

// ── 清单 ────────────────────────────────────────────────────────────────────
/** 资源目录里的 manifest.json：全部文件（含素材）的大小与 sha256，外加字体 */
async function writeDirManifest(outDir) {
  const files = {};
  for (const path of walk(outDir)) {
    if (path === "manifest.json") continue;
    files[path] = { size: statSync(join(outDir, path)).size, sha256: await sha256File(join(outDir, path)) };
  }
  files[FONT] = { size: statSync(FONT_FILE).size, sha256: await sha256File(FONT_FILE) };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify({ version: 1, note: "网页版运行时资源清单：路径相对资源根目录", files }, null, 1) + "\n");
  return files;
}

/** 应用用的清单：全部文件的大小与校验值、每道题首次打开要下载的全部文件 */
function writeAppManifest(outDir, files) {
  const lock = loadLock(outDir);
  const info = {
    _comment: "网页版运行时的资源清单（scripts/web-assets.mjs 生成，不要手改）。files = 全部资源文件的大小与 sha256（路径相对资源根目录）及其发布到 Release 时用的文件名 release；pure = 纯 Python 包及其依赖的 wheel 文件名；questions = 每道代码题首次打开要下载的全部文件。",
    pyodide: PYODIDE,
    ort: ORT,
    releaseTag: RELEASE_TAG,
    files: Object.fromEntries(
      Object.entries(files)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([path, info]) => [path, { ...info, release: releaseName(path, info.sha256) }]),
    ),
    pure: Object.fromEntries(["openpyxl", "seaborn", "imbalanced-learn"].map((n) => [n, [PURE[n].file, ...PURE[n].deps.map((d) => PURE[d].file)]])),
    questions: {},
  };
  let ok = true;
  for (const [qid, meta] of Object.entries(notebooks)) {
    const list = questionFiles(meta, qid, lock);
    const missing = list.filter((p) => !(p in files));
    if (missing.length) {
      console.log(`  ✗ ${qid} 缺文件：${missing.join("、")}`);
      ok = false;
    }
    info.questions[qid] = { files: list, bytes: list.reduce((n, p) => n + (files[p]?.size ?? 0), 0) };
  }
  mkdirSync(dirname(MANIFEST_APP), { recursive: true });
  writeFileSync(MANIFEST_APP, JSON.stringify(info, null, 1) + "\n");
  console.log(`\n✓ ${relative(ROOT, MANIFEST_APP)}：${Object.keys(info.questions).length} 道代码题`);
  for (const [qid, q] of Object.entries(info.questions)) console.log(`    ${qid.padEnd(6)} ${mb(q.bytes).padStart(9)}  ${q.files.length} 个文件`);
  return ok;
}

// ── 命令 ────────────────────────────────────────────────────────────────────
async function sync({ outDir, seed, materials }) {
  if (!existsSync(FONT_FILE)) die(`找不到字体 ${relative(ROOT, FONT_FILE)}：先运行 scripts/web-assets-font.py`);
  if (!materials) die(`没有素材目录：用 --materials 或环境变量 MATERIALS 指定「人工智能训练师三级上网素材」的位置`);
  if (!existsSync(materials)) die(`素材目录不存在：${materials}`);
  mkdirSync(outDir, { recursive: true });
  const copy = async (src, dest, sha) => {
    if (await fileOk(dest, undefined, sha)) return true;
    if (!existsSync(src)) return false;
    if (!(await fileOk(src, undefined, sha))) return false;
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    return true;
  };

  // 1. lock（后面的 wheel 清单与校验值都在里面）
  const lockPath = CORE[4];
  if (!(await copy(seed && join(seed, lockPath.path), join(outDir, lockPath.path), lockPath.sha256))) {
    if (!(await download(join(outDir, lockPath.path), PYODIDE_FULL.map((b) => b + "pyodide-lock.json"), { sha: lockPath.sha256, label: lockPath.path }))) die("pyodide-lock.json 拿不到");
  }
  const lock = loadLock(outDir);

  // 2. 每道题的文件清单（wheel 的校验值取自 lock）
  const jobs = [];
  for (const c of CORE) jobs.push({ path: c.path, size: c.size || undefined, sha: c.sha256, urls: [...(c.npm ? [PYODIDE_NPM + c.path.slice("pyodide/".length)] : []), ...PYODIDE_FULL.map((b) => b + c.path.slice("pyodide/".length))] });
  for (const f of ORT_FILES) jobs.push({ path: f.path, size: f.size, sha: f.sha256, urls: [ORT_NPM + f.path.slice("ort/".length), ...ORT_CDN.map((b) => b + f.path.slice("ort/".length))] });
  const wheelPaths = new Set();
  for (const meta of Object.values(notebooks)) for (const p of questionFiles(meta, "?", lock)) if (p.startsWith("pyodide/") && p.endsWith(".whl") || p.startsWith("pypi/")) wheelPaths.add(p);
  for (const path of wheelPaths) {
    const name = path.split("/").pop();
    if (path.startsWith("pyodide/")) jobs.push({ path, size: undefined, sha: Object.values(lock).find((e) => e.file_name === name)?.sha256, urls: PYODIDE_FULL.map((b) => b + name) });
  }
  for (const [name, spec] of Object.entries(PURE)) {
    const path = `pypi/${spec.file}`;
    const url = await pypiUrl(name, spec.file);
    jobs.push({ path, sha: spec.sha256, urls: url ? [url] : [] });
  }

  // 3. 逐个拿：先看已有镜像目录，再联网
  let failed = 0;
  for (const job of jobs) {
    const dest = join(outDir, job.path);
    if (await fileOk(dest, job.size, job.sha)) continue;
    if (seed && (await copy(join(seed, job.path), dest, job.sha))) {
      console.log(`  ✓ ${job.path}（来自 ${seed}）`);
      continue;
    }
    if (!job.urls.length || !(await download(dest, job.urls, { ...job, label: job.path }))) {
      failed++;
      console.log(`  ✗ ${job.path}`);
    }
  }

  // 4. 素材：从本机素材目录复制
  let copied = 0;
  for (const [qid, meta] of Object.entries(notebooks)) {
    for (const f of [...(meta.files ?? []), ...(meta.py ?? []), ...(meta.models ?? [])]) {
      const src = join(materials, qid, f);
      const dest = join(outDir, "materials", qid, f);
      if (!existsSync(src)) {
        failed++;
        console.log(`  ✗ 素材不存在：${src}`);
        continue;
      }
      if (existsSync(dest) && sizeOk(dest, statSync(src).size)) continue;
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(src, dest);
      copied++;
    }
  }
  console.log(`  素材：新复制 ${copied} 个文件`);

  const files = await writeDirManifest(outDir);
  const ok = writeAppManifest(outDir, files);
  const total = Object.values(files).reduce((n, f) => n + f.size, 0);
  console.log(`\n${failed || !ok ? "✗" : "✓"} 资源目录 ${outDir}：${Object.keys(files).length} 个文件，共 ${mb(total)}${failed ? `，${failed} 个没拿到（重新运行 sync 会接着补）` : ""}`);
  process.exit(failed || !ok ? 1 : 0);
}

async function check({ outDir }) {
  const manifestFile = join(outDir, "manifest.json");
  if (!existsSync(manifestFile)) die(`没有 ${manifestFile}：先运行 sync`);
  const { files } = JSON.parse(readFileSync(manifestFile, "utf8"));
  let bad = 0;
  for (const [path, { size, sha256 }] of Object.entries(files)) {
    if (!(await fileOk(path === FONT ? FONT_FILE : join(outDir, path), size, sha256))) {
      console.log(`  ✗ ${path}`);
      bad++;
    }
  }
  console.log(bad ? `✗ ${bad} 个文件缺失或损坏，重新运行 sync 会补齐` : `✓ ${Object.keys(files).length} 个文件完整（${manifestFile}）`);
  process.exit(bad ? 1 : 0);
}

async function manifest({ outDir }) {
  if (!existsSync(join(outDir, "pyodide/pyodide-lock.json"))) die(`资源目录不完整：${outDir}`);
  const ok = writeAppManifest(outDir, await writeDirManifest(outDir));
  process.exit(ok ? 0 : 1);
}

/** 跑一条 gh 命令：返回是否成功；capture 时拿回标准输出 */
function gh(args, capture = false) {
  const r = spawnSync("gh", args, capture ? { encoding: "utf8" } : { stdio: "inherit" });
  if (r.error) die(`运行 gh 失败（要先安装并 gh auth login）：${r.error.message}`);
  return r.status === 0 ? (capture ? r.stdout : true) : false;
}

/** git remote origin → 「账号/仓库」 */
function remoteRepo() {
  const r = spawnSync("git", ["remote", "get-url", "origin"], { encoding: "utf8", cwd: ROOT });
  const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\s*$/.exec(r.stdout ?? "");
  if (!m) die("认不出 git remote origin 的 GitHub 仓库（账号/仓库）");
  return `${m[1]}/${m[2]}`;
}

async function publish({ outDir, tag, dryRun }) {
  const manifestFile = join(outDir, "manifest.json");
  if (!existsSync(manifestFile)) die(`没有 ${manifestFile}：先运行 sync`);
  const { files } = JSON.parse(readFileSync(manifestFile, "utf8"));
  const items = Object.keys(files)
    .sort()
    .map((path) => ({
      path,
      name: releaseName(path, files[path].sha256),
      file: path === FONT ? FONT_FILE : join(outDir, path),
      size: files[path].size,
      // 文件名去掉末尾的内容哈希之后，与把斜杠换成 __ 的路径不一样，就是转写过字符的（素材里有中文名、空格）
      transcribed: path.replaceAll("/", "__").replace(/[^A-Za-z0-9._-]/g, "_") !== path.replaceAll("/", "__"),
    }));
  const names = items.map((i) => i.name);
  const clash = names.filter((n, i) => names.indexOf(n) !== i);
  if (clash.length) die(`Release 文件名撞了：${clash.join("、")}`);
  const renamed = items.filter((i) => i.transcribed);
  const total = items.reduce((n, i) => n + i.size, 0);
  console.log(`Release ${tag}：${items.length} 个文件，共 ${mb(total)}（其中 ${renamed.length} 个的文件名经过转写）`);
  if (dryRun) for (const i of renamed) console.log(`  ${i.path}  →  ${i.name}`);
  // 清单里也写上 release 名：铺平之后目录结构没有了，光看文件名认不出是哪个资源
  const withNames = Object.fromEntries(items.map((i) => [i.path, { ...files[i.path], release: i.name }]));
  const releaseManifest = JSON.stringify({ version: 1, note: "网页版运行时资源清单（Release 布局：files 的键是资源路径，release 是这里的文件名）", files: withNames }, null, 1) + "\n";
  if (dryRun) return;

  const repo = remoteRepo();
  const have = new Set();
  const view = gh(["release", "view", tag, "--repo", repo, "--json", "assets"], true);
  if (view) {
    for (const a of JSON.parse(view).assets ?? []) have.add(a.name);
  } else if (!gh(["release", "create", tag, "--repo", repo, "--title", "网页版运行时资源", "--notes", "纯网页版的代码题在浏览器里运行要下载的 Python 运行时、库、素材与模型，由 scripts/web-assets.mjs publish 上传。", "--prerelease", "--latest=false"])) {
    // 预发布、且不当「最新版」：桌面版的应用内更新跟着最新正式版走，不能被这个资源 Release 顶掉
    die(`创建 Release ${tag} 失败`);
  }
  const dir = mkdtempSync(join(tmpdir(), "atp-web-assets-"));
  let uploaded = 0;
  try {
    for (const i of items) {
      if (have.has(i.name)) continue;
      const staged = join(dir, i.name);
      copyFileSync(i.file, staged);
      if (!gh(["release", "upload", tag, staged, "--repo", repo, "--clobber"])) die(`上传 ${i.name} 失败；重新运行 publish 会从没传的接着传`);
      uploaded++;
      console.log(`  ✓ ${i.name}  ${mb(i.size)}`);
    }
    writeFileSync(join(dir, "manifest.json"), releaseManifest);
    if (!gh(["release", "upload", tag, join(dir, "manifest.json"), "--repo", repo, "--clobber"])) die("上传 manifest.json 失败");
    uploaded++;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\n✓ ${uploaded > 1 ? `上传 ${uploaded - 1} 个资源文件，` : ""}${uploaded ? "清单已更新" : "文件都在了"}：https://github.com/${repo}/releases/tag/${tag}`);
  // manifest.json 每次都重传：内容变了（素材、Pyodide 版本）的文件名字也变了，要重新部署网页才会用上新的名字
  if (have.size && items.some((i) => !have.has(i.name)))
    console.log("  有内容变过的文件是以新名字传的：提交新的 web/src/data/web-assets.json 并重新部署网页后才生效；Release 里旧名字的文件不影响使用，可以删掉");
  console.log("  Release 只是存放的地方（附件不带跨域头，浏览器不能直接下载）：部署时 pages.yml 会用 fetch 取回来随网页一起发布");
}

/**
 * 把 Release 里的资源取回来，还原成资源目录的目录结构。部署时用（pages.yml）：资源随网页一起发布、与页面同源，
 * 浏览器才取得到——Release 的附件不带跨域头（2026-12-12 实测），把 Release 地址直接交给运行时是不行的。
 * 以应用清单为准：清单里的文件都要取到，并且大小与 sha256 对得上，否则不让部署（运行时也是按这份清单核对的）。
 */
async function fetchRelease({ to, tag, repo, flat }) {
  const app = JSON.parse(readFileSync(MANIFEST_APP, "utf8")).files;
  const entries = Object.entries(app).sort(([a], [b]) => a.localeCompare(b));
  const flatFile = (info) => join(flat, info.release);
  const good = async (info) => existsSync(flatFile(info)) && (await fileOk(flatFile(info), info.size, info.sha256));
  mkdirSync(flat, { recursive: true });
  // 先看平铺目录里已经有哪些是对的（重跑时不重复下载）；不完整或不对的删掉，否则重新下载会被同名文件挡住
  let missing = [];
  for (const [path, info] of entries) {
    if (await good(info)) continue;
    rmSync(flatFile(info), { force: true });
    missing.push(path);
  }
  for (let round = 1; missing.length && round <= 3; round++) {
    if (round > 1) await new Promise((done) => setTimeout(done, 5000));
    console.log(`从 Release ${tag} 取 ${missing.length} 个文件${round > 1 ? `（第 ${round} 轮）` : ""}…`);
    // --pattern 按文件名精确匹配；名字里只有字母数字和 ._ -，不会被当成通配符
    gh(["release", "download", tag, "--repo", repo, "--dir", flat, "--skip-existing", ...missing.flatMap((p) => ["--pattern", app[p].release])]);
    const still = [];
    for (const path of missing) {
      if (await good(app[path])) continue;
      rmSync(flatFile(app[path]), { force: true });
      still.push(path);
    }
    missing = still;
  }
  if (missing.length) {
    die(`有 ${missing.length} 个文件没能从 Release ${tag} 取到（${missing.slice(0, 5).join("、")}${missing.length > 5 ? " 等" : ""}）：先确认运行过 publish；重新运行 fetch 会接着取`);
  }
  for (const [path, info] of entries) {
    mkdirSync(dirname(join(to, path)), { recursive: true });
    copyFileSync(flatFile(info), join(to, path));
  }
  const files = Object.fromEntries(entries.map(([path, { size, sha256 }]) => [path, { size, sha256 }]));
  writeFileSync(join(to, "manifest.json"), JSON.stringify({ version: 1, note: "网页版运行时资源清单：路径相对资源根目录（由 scripts/web-assets.mjs fetch 从 Release 还原）", files }, null, 1) + "\n");
  const total = entries.reduce((n, [, info]) => n + info.size, 0);
  const shown = relative(ROOT, to);
  console.log(`✓ ${shown.startsWith("..") ? to : shown}：${entries.length} 个文件，共 ${mb(total)}（取自 Release ${tag}，大小与 sha256 都已核对）`);
}

const [cmd, ...rest] = process.argv.slice(2);
const arg = (name, fallback) => {
  const hit = rest.find((a) => a === name || a.startsWith(`${name}=`));
  if (!hit) return fallback;
  if (hit !== name) return hit.slice(name.length + 1);
  const next = rest[rest.indexOf(name) + 1];
  return next && !next.startsWith("--") ? next : fallback;
};
const opts = { outDir: resolve(ROOT, arg("--out", OUT_DEFAULT)), seed: arg("--seed", process.env.WEB_ASSETS_SEED), materials: resolve(arg("--materials", process.env.MATERIALS ?? "")) };
if (cmd === "sync") await sync(opts);
else if (cmd === "check") await check(opts);
else if (cmd === "manifest") await manifest(opts);
else if (cmd === "publish") await publish({ outDir: opts.outDir, tag: arg("--tag", RELEASE_TAG), dryRun: rest.includes("--dry-run") });
else if (cmd === "fetch") {
  const tag = arg("--tag", RELEASE_TAG);
  await fetchRelease({
    to: resolve(ROOT, arg("--to", join("dist-web", "assets"))),
    tag,
    flat: resolve(arg("--flat", join(tmpdir(), `atp-web-assets-flat-${tag}`))),
    // CI 上没有 git remote，GitHub Actions 会给 GITHUB_REPOSITORY
    repo: arg("--repo", process.env.GITHUB_REPOSITORY) ?? remoteRepo(),
  });
} else {
  console.log(usage);
  process.exit(cmd ? 1 : 0);
}
