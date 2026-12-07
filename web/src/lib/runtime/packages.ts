// 每道代码题在浏览器里跑起来需要什么：装哪些包、哪些素材与模型、首次打开要下载多少。
// 数据来自 scripts/web-assets.mjs 生成的清单（web/src/data/web-assets.json）；题目自身的需要来自 practicalNotebooks.json。
import manifest from "../../data/web-assets.json";
import type { NotebookMeta } from "@app/lib/practical/specs";
import { cachedSet } from "./asset-cache";
import type { FileSpec, ModelSpec } from "./protocol";

export const FONT_PATH = "fonts/atp-sans-sc.otf";

export type QuestionAssets = {
  /** 要加载的 Pyodide 包 */
  packages: string[];
  /** 纯 Python 包的 wheel（资源路径） */
  wheels: string[];
  files: FileSpec[];
  models: ModelSpec[];
  /** 画图要用的中文字体（资源路径）；用不到为 null */
  font: string | null;
  /** 首次打开要下载的全部文件（资源路径） */
  expected: string[];
  /** 这些文件的总字节数 */
  bytes: number;
};

/** 资源路径里的文件名保持原样（中文、空格不转义），拼网址时再逐段转义 */
export function questionAssets(qid: string, meta: NotebookMeta): QuestionAssets {
  const pure = manifest.pure as Record<string, string[]>;
  const wheels = [...new Set((meta.pure ?? []).flatMap((name) => pure[name] ?? []))].map((file) => `pypi/${file}`);
  const files = [...new Set([...(meta.files ?? []), ...(meta.py ?? [])])].map((name) => ({ name, path: `materials/${qid}/${name}` }));
  const models = (meta.models ?? []).map((name) => ({ name, path: `materials/${qid}/${name}` }));
  const plan = (manifest.questions as Record<string, { files: string[]; bytes: number }>)[qid];
  return {
    packages: meta.packages,
    wheels,
    files,
    models,
    font: meta.cjkFont ? FONT_PATH : null,
    expected: plan?.files ?? [],
    bytes: plan?.bytes ?? 0,
  };
}

/** 计算量大（不在于下载）的题 */
const SLOW = new Set(["2.2.1"]);

/** 手机上跑这道题吃力的原因；不吃力返回 null */
export function heavyReason(qid: string, bytes: number): string | null {
  if (bytes > 100 * 1048576) return `要下载约 ${Math.round(bytes / 1048576)}MB 的模型`;
  if (SLOW.has(qid)) return "要在 15 万行数据上做过采样并训练两遍，计算量大";
  return null;
}

/** 模块脚本（入口 .mjs）由浏览器的模块加载器直接取，不进资源缓存，也不报告进度 */
const isModuleScript = (path: string) => path.endsWith(".mjs");

/** 还要下载多少：清单里的总大小减去已经在本地缓存里的 */
export async function downloadEstimate(expected: readonly string[]): Promise<{ total: number; remaining: number }> {
  const files = manifest.files as Record<string, { size: number }>;
  const hit = await cachedSet(expected.filter((p) => !isModuleScript(p)));
  let total = 0;
  let remaining = 0;
  for (const path of expected) {
    const size = files[path]?.size ?? 0;
    total += size;
    if (!isModuleScript(path) && !hit.has(path)) remaining += size;
  }
  return { total, remaining };
}

export const isModule = isModuleScript;

/** 下载进度里显示的名字：包名、模型名，而不是带版本号和哈希的文件名 */
export function assetLabel(path: string): string {
  if (path === "pyodide/pyodide.asm.wasm") return "Python 解释器";
  if (path === "pyodide/python_stdlib.zip") return "Python 标准库";
  if (path === "pyodide/pyodide.asm.mjs" || path === "pyodide/pyodide.mjs") return "Python 解释器";
  if (path === "pyodide/pyodide-lock.json") return "包清单";
  if (path.endsWith(".whl")) {
    const name = path.split("/").pop()!.split("-")[0];
    const shown: Record<string, string> = { scikit_learn: "scikit-learn", opencv_python: "opencv-python", python_dateutil: "dateutil", imbalanced_learn: "imbalanced-learn", sklearn_compat: "sklearn-compat", et_xmlfile: "et-xmlfile" };
    return `Python 库 ${shown[name] ?? name}`;
  }
  if (path.startsWith("ort/")) return "模型推理引擎";
  if (path.endsWith(".onnx")) return `模型 ${path.split("/").pop()}`;
  if (path.startsWith("materials/")) return `素材 ${path.split("/").pop()}`;
  if (path.startsWith("fonts/")) return "中文字体";
  return path.split("/").pop() ?? path;
}

export const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)}MB`;

/**
 * 用户填的资源根地址 → 规范化后的列表：换行或逗号分隔、按顺序尝试；去掉空白与空行，补上结尾的 /，重复的只留一个。
 * 写得不对的（不是 http/https 地址，或中间带空格）原样放进 bad，由界面提示。
 */
export function parseBases(text: string): { bases: string[]; bad: string[] } {
  const bases: string[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/[\n,]/)) {
    const line = raw.trim();
    if (!line) continue;
    if (!/^https?:\/\/\S+$/.test(line)) bad.push(line);
    else if (!bases.includes(line)) bases.push(line.endsWith("/") ? line : `${line}/`);
  }
  return { bases, bad };
}

/** 与应用放在一起的资源目录（构建时带上了资源、或开发服务器的 /assets/） */
export const selfAssetBase = (): string => `${location.origin}${import.meta.env.BASE_URL}assets/`;

/** 这次运行用的资源根地址：设置里填的优先，其次是与应用放在一起的 */
export function assetBases(custom: readonly string[] | undefined): string[] {
  const self = selfAssetBase();
  return custom?.length ? [...custom.filter((b) => b !== self), self] : [self];
}
