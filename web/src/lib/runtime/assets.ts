// 静态资源的下载与缓存：Pyodide 核心与 wheel、onnxruntime-web、纯 Python 包、素材、模型、字体都经这里拿。
// 用在 Python 线程和推理线程里：装上一个 fetch 替身，Pyodide 内部发出的请求也会走到这里，
// 于是所有资源都走同一套「本地缓存 → 多个来源轮试 → 卡住检测 → 核对大小与 sha256」。
//
// 资源路径相对「资源根目录」（如 pyodide/pandas-….whl、materials/3.2.2/mnist.onnx），大小与校验值见 web/src/data/web-assets.json。
// 能提供某个路径的地址叫一个来源，按优先级依次去试：与应用放在一起的资源目录（或自己填的地址）是首选，其次是几个公开镜像——
// npm 镜像上只有 Pyodide 的三个核心文件（国内快），jsDelivr 有完整发行版；排在最后的兜底是发布资源的 GitHub Release
// （构建时用 VITE_ASSETS_RELEASE 指定，素材、模型、字体主要靠它），没有指定就没有这个来源。
// 网络会无预警停住（jsDelivr 在国内尤其明显），所以：15 秒没有响应、或读的过程中 15 秒没有新数据就中止换下一个来源，
// 来源支持断点续传就接着已收到的字节继续，下完核对大小与 sha256，成功的放进 Cache Storage。
import manifest from "../../data/web-assets.json";
import { keyOf, openAssetCache } from "./asset-cache";
import type { Bytes } from "./protocol";

export type AssetSource = {
  id: string;
  base: string;
  /** 这个来源对应的资源根目录下的子目录 */
  root: string;
  only?: RegExp;
  probe: string;
  /** 优先级，小的先试：自己的资源目录按填写的顺序，公开镜像在后面；同一级的几个镜像再按探测到的反应速度排 */
  tier: number;
  /** 与应用同源：页面本身就是从它那儿来的，不必靠探测判断连不连得上 */
  sameOrigin: boolean;
  /** 文件是平铺的 ASCII 名而不是目录结构（GitHub Release）：名字取自清单的 release 字段 */
  flat?: boolean;
};
type FileInfo = { size: number; sha256: string; release: string };

/** 构建时指定：发布资源的 GitHub Release 下载地址（以 / 结尾），见 scripts/web-assets.mjs publish；没指定就不设这个来源 */
const RELEASE: string = import.meta.env.VITE_ASSETS_RELEASE ?? "";

const JSDELIVR = ["https://testingcf.jsdelivr.net", "https://cdn.jsdelivr.net", "https://gcore.jsdelivr.net"];
const CONNECT_MS = 15_000;
const STALL_MS = 15_000;
const IMPORT_MS = 25_000;
const PROBE_MS = 6_000;
const MAX_TRIES = 8;
/** 一个来源连不上后，至少这段时间内先跳过它（否则每个文件都要先白等一次超时）；连续连不上就一次比一次放得久 */
const DOWN_MS = 60_000;
const PROGRESS_MS = 120;

const nativeFetch: typeof fetch = globalThis.fetch.bind(globalThis);
let sources: AssetSource[] = [];
let files: Record<string, FileInfo> = {};
/** 平铺来源的反查表：Release 里的文件名 → 资源路径 */
const flatNames = new Map<string, string>();
let cache: Cache | null = null;
/** 没有 Cache Storage 时的退路：只留小文件 */
const memory = new Map<string, Bytes>();
const inflight = new Map<string, Promise<Bytes>>();
const latency = new Map<string, number>();
const downUntil = new Map<string, number>();
/** 连续连不上的次数（成功一次就清零） */
const fails = new Map<string, number>();
let progress: ((path: string, loaded: number, total: number | null) => void) | null = null;
let installed = false;

function buildSources(bases: string[]): AssetSource[] {
  // 页面与线程里都有 location（WorkerGlobalScope.location）
  const here: string = globalThis.location.origin;
  const list: AssetSource[] = bases.map((base, i) => {
    let sameOrigin = false;
    try {
      sameOrigin = new URL(base).origin === here;
    } catch {
      /* 写得不对的地址留给真正下载时报错 */
    }
    return { id: `self-${i}`, base, root: "", probe: "manifest.json", tier: i, sameOrigin };
  });
  const pyodide = `pyodide/v${manifest.pyodide}/full/`;
  list.push({ id: "npm-pyodide", base: `https://registry.npmmirror.com/pyodide/${manifest.pyodide}/files/`, root: "pyodide/", only: /^pyodide\.(mjs|asm\.mjs|asm\.wasm)$/, probe: "pyodide/pyodide.mjs", tier: 50, sameOrigin: false });
  JSDELIVR.forEach((h, i) => list.push({ id: `jsdelivr-pyodide-${i}`, base: `${h}/${pyodide}`, root: "pyodide/", probe: "pyodide/pyodide-lock.json", tier: 60, sameOrigin: false }));
  list.push({ id: "npm-ort", base: `https://registry.npmmirror.com/onnxruntime-web/${manifest.ort}/files/dist/`, root: "ort/", probe: "ort/ort-wasm-simd-threaded.mjs", tier: 70, sameOrigin: false });
  JSDELIVR.forEach((h, i) => list.push({ id: `jsdelivr-ort-${i}`, base: `${h}/npm/onnxruntime-web@${manifest.ort}/dist/`, root: "ort/", probe: "ort/ort-wasm-simd-threaded.mjs", tier: 80, sameOrigin: false }));
  // 兜底：排在镜像后面，镜像没有的（素材、模型、字体）才轮到它。模块脚本（.mjs）不从这里取：
  // 入口脚本会按目录名去 import 同目录的其它脚本（Pyodide 的 pyodide.asm.mjs、onnxruntime 的胶水脚本），
  // 平铺的文件名对不上；这几个脚本镜像上都有
  if (RELEASE) list.push({ id: "release", base: RELEASE, root: "", only: /^(?!.*\.mjs$)/, probe: "manifest.json", tier: 90, sameOrigin: false, flat: true });
  return list;
}

/** 设定资源根地址（按优先级）。bases 至少一个，都以 / 结尾 */
export function configureAssets(bases: string[]): void {
  sources = buildSources(bases);
  files = manifest.files as Record<string, FileInfo>;
  flatNames.clear();
  for (const [path, info] of Object.entries(files)) flatNames.set(info.release, path);
  void openAssetCache().then((c) => {
    cache = c;
  }, () => {});
}

export function setProgressListener(cb: typeof progress): void {
  progress = cb;
}

const serves = (s: AssetSource, path: string) => path.startsWith(s.root) && (!s.only || s.only.test(path.slice(s.root.length)));
/** 平铺来源按清单里记的文件名拼地址；不在清单里的只有探测用的 manifest.json，它就用自己的名字 */
const urlFor = (s: AssetSource, path: string) =>
  s.base + (s.flat ? (files[path]?.release ?? path) : path.slice(s.root.length).split("/").map(encodeURIComponent).join("/"));

/** 任意来源的地址 → 资源路径；不是资源地址返回 null。不看 only：地址落在哪个来源的范围内就归到哪个路径，再去别的来源找 */
export function canonicalPath(url: string): string | null {
  const clean = url.split(/[?#]/)[0];
  for (const s of sources) {
    if (!clean.startsWith(s.base)) continue;
    try {
      const rel = decodeURIComponent(clean.slice(s.base.length));
      if (s.flat) return flatNames.get(rel) ?? null;
      const path = s.root + rel;
      return path && !path.includes("/../") ? path : null;
    } catch {
      return null;
    }
  }
  return null;
}

function candidates(path: string, skip: Set<string>): AssetSource[] {
  const ok = sources.filter((s) => !skip.has(s.id) && serves(s, path));
  const now = Date.now();
  const alive = ok.filter((s) => (downUntil.get(s.id) ?? 0) <= now);
  // 都暂时连不上的话也只能再试一遍
  return [...(alive.length ? alive : ok)].sort((a, b) => rank(a) - rank(b));
}

/**
 * 排序依据：探测时完全没响应的来源排到最后，其余按优先级；同一级的几个镜像按探测到的反应速度排。
 * 反应速度只在同一级里分先后——不能让它跨过优先级：探测结果并不准（页面正忙时本站的地址会被量得很慢，
 * 而浏览器缓存里的响应只要 1 毫秒），一旦把公开镜像排到了自己的资源目录前面，本来几毫秒就能拿到的文件就要从境外慢慢下。
 * 与应用同源的地址不因为探测失败往后排：页面就是从它那儿来的，探测失败多半只是页面正忙。
 */
function rank(s: AssetSource): number {
  const ms = latency.get(s.id);
  const dead = !s.sameOrigin && (ms === undefined || ms >= 1e8);
  return (dead ? 1e9 : 0) + s.tier + Math.min(ms ?? 0, 999) / 1e4;
}

/** 启动时探一下各来源的反应速度与连通性。不让浏览器缓存应答，否则量到的是读缓存的速度 */
export async function probeSources(): Promise<void> {
  await Promise.all(
    sources.map(async (s) => {
      const t0 = performance.now();
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), PROBE_MS);
        const res = await nativeFetch(urlFor(s, s.probe), { signal: ctrl.signal, credentials: "omit", cache: "no-store" });
        clearTimeout(timer);
        // 404 也算活着（比如只部署了应用、没带资源目录），服务器故障才往后排
        latency.set(s.id, res.status >= 500 ? 1e9 : performance.now() - t0);
      } catch {
        latency.set(s.id, 1e9);
      }
    }),
  );
}

function mimeOf(path: string): string {
  if (path.endsWith(".wasm")) return "application/wasm";
  if (/\.(mjs|js)$/.test(path)) return "text/javascript";
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".zip") || path.endsWith(".whl")) return "application/zip";
  if (/\.(otf|ttf|ttc)$/.test(path)) return "font/otf";
  if (path.endsWith(".onnx")) return "application/octet-stream";
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (/\.(csv|txt|py)$/.test(path)) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

async function sha256Ok(bytes: Bytes, sha: string): Promise<boolean> {
  // 非安全源下没有 SubtleCrypto，这时只能不核对
  if (!globalThis.crypto?.subtle) return true;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === sha;
}

function concat(chunks: Uint8Array[], length: number): Bytes {
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function fromCache(path: string): Promise<Bytes | null> {
  const hit = await cache?.match(keyOf(path)).catch(() => undefined);
  return hit ? new Uint8Array(await hit.arrayBuffer()) : null;
}

/** 从各个来源下载一个文件，直到拿到完整的字节 */
async function pull(path: string): Promise<Bytes> {
  const info = files[path];
  const skip = new Set<string>();
  const errors: string[] = [];
  /** 上一次中途断掉时已经收到的字节（来源支持续传时接着用） */
  let partial: Bytes | null = null;
  let resumable = false;
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const list = candidates(path, skip);
    if (!list.length) break;
    const src = list[attempt % list.length];
    const url = urlFor(src, path);
    const ctrl = new AbortController();
    const chunks: Uint8Array[] = [];
    let got = 0;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fatal = false;
    let lastReport = 0;
    try {
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => ctrl.abort(), got === 0 ? CONNECT_MS : STALL_MS);
      };
      arm();
      const headers: Record<string, string> = {};
      const resume = partial !== null && resumable;
      if (resume) headers.Range = `bytes=${partial!.length}-`;
      const res = await nativeFetch(url, { signal: ctrl.signal, credentials: "omit", headers });
      if ([403, 404, 410, 451].includes(res.status)) {
        // 这个来源没有这个文件（比如 npm 镜像上没有标准库），换来源时不用再考虑它
        fatal = true;
        throw new Error(`HTTP ${res.status}`);
      }
      if (res.status !== 200 && !(res.status === 206 && resume)) throw new Error(`HTTP ${res.status}`);
      if (res.status === 206 && partial) {
        chunks.push(partial);
        got = partial.length;
      } else {
        partial = null;
      }
      resumable = res.status === 206 || /bytes/.test(res.headers.get("accept-ranges") ?? "");
      // 续传时 Content-Length 是剩余长度
      const length = Number(res.headers.get("content-length")) || null;
      const total = length === null ? (info?.size ?? null) : res.status === 206 ? got + length : length;
      reader = res.body?.getReader() ?? null;
      if (!reader) throw new Error("没有响应体");
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        arm();
        if (performance.now() - lastReport > PROGRESS_MS) {
          lastReport = performance.now();
          progress?.(path, got, total);
        }
      }
      const bytes = concat(chunks, got);
      if (info && bytes.length !== info.size) throw new Error(`大小不对（${bytes.length}，应为 ${info.size}）`);
      if (info && !(await sha256Ok(bytes, info.sha256))) throw new Error("校验值不对");
      fails.delete(src.id);
      if (cache) await cache.put(keyOf(path), new Response(bytes, { headers: { "Content-Type": mimeOf(path), "Content-Length": String(bytes.length) } })).catch(() => {});
      progress?.(path, bytes.length, bytes.length);
      return bytes;
    } catch (e) {
      const err = e as Error & { name?: string };
      errors.push(`${src.id}：${err.message || err.name || "失败"}`);
      // 连不上 / 超时 / 服务器故障：这个来源先放一放，别的文件别再白等它。只是没有这个文件（404）不算
      if (got === 0 && !fatal) {
        const n = fails.get(src.id) ?? 0;
        fails.set(src.id, n + 1);
        downUntil.set(src.id, Date.now() + DOWN_MS * 2 ** Math.min(n, 4));
      }
      partial = got > 0 && resumable ? concat(chunks, got) : null;
    } finally {
      clearTimeout(timer);
      reader?.cancel().catch(() => {});
    }
    if (fatal) skip.add(src.id);
  }
  throw new Error(`${path} 没下载下来（试了 ${Math.min(MAX_TRIES, errors.length)} 次）：${errors.slice(-3).join("；")}`);
}

/** 取一个资源的完整字节：先看缓存，再下载；同一个文件并发请求只下载一次 */
export function fetchAsset(path: string): Promise<Bytes> {
  const running = inflight.get(path);
  if (running) return running;
  const task = (async () => {
    const small = memory.get(path);
    if (small) return small;
    const hit = await fromCache(path);
    if (hit) return hit;
    const bytes = await pull(path);
    if (bytes.length <= 1 << 20) memory.set(path, bytes);
    return bytes;
  })().finally(() => inflight.delete(path));
  inflight.set(path, task);
  return task;
}

/** 按地址拿到一个模块脚本（Pyodide 入口、onnxruntime-web 入口）：模块脚本走不了 fetch，只能挑一个来源去 import，失败换下一个。
 * 同时告诉调用方用的是哪个来源——入口脚本之后，同目录的其它模块脚本还得从同一个来源取 */
export async function importAsset<T>(path: string): Promise<{ module: T; source: AssetSource }> {
  const skip = new Set<string>();
  const errors: string[] = [];
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    // 失败的来源已经加进 skip，每次都取排在最前面的可用来源
    const src = candidates(path, skip)[0];
    if (!src) break;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const module = (await Promise.race([
        import(/* @vite-ignore */ urlFor(src, path)),
        new Promise<never>((_, bad) => {
          timer = setTimeout(() => bad(new Error(`${IMPORT_MS / 1000}s 内没加载完`)), IMPORT_MS);
        }),
      ])) as T;
      return { module, source: src };
    } catch (e) {
      errors.push(`${src.id}：${(e as Error).message}`);
      downUntil.set(src.id, Date.now() + DOWN_MS);
      skip.add(src.id);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${path} 加载失败：${errors.join("；") || "没有可用的来源"}`);
}

/** 某一类资源的目录地址：Pyodide、onnxruntime-web 会以它为基准去取同目录的其它脚本
 * （自己的资源目录是 <根>/pyodide/、<根>/ort/；镜像的地址本身已经指到这个目录里） */
export const dirUrl = (s: AssetSource, root: string) => s.base + root.slice(s.root.length);

/** 装上 fetch 替身：之后凡是指向资源地址的请求都改走 fetchAsset。必须在加载 Pyodide 之前调用 */
export function installAssetFetch(): void {
  if (installed) return;
  installed = true;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = canonicalPath(url);
    if (!path || (init?.method && init.method.toUpperCase() !== "GET")) return nativeFetch(input, init);
    const bytes = await fetchAsset(path);
    return new Response(bytes, { status: 200, headers: { "Content-Type": mimeOf(path), "Content-Length": String(bytes.length) } });
  }) as typeof fetch;
}
