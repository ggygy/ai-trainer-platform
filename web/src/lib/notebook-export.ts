// 网页版代码题作答器的纯函数：把运行结果整理成核对要的输入、导出 .ipynb、下载文件、统计数字。不依赖 React。
import type { NotebookSpec } from "@app/lib/notebook/template";
import type { RuntimeError } from "@app/lib/notebook/grade";
import type { RunOutput } from "@app/lib/notebook/expected";
import type { NotebookCheck } from "@app/lib/notebook/check";
import type { CellRun, RunFile } from "./runtime/protocol";

/** 还没运行过时的运行核对摘要（只做了逐空比对） */
export const NOT_RUN: NotebookCheck["run"] = { ran: false, passed: 0, failed: 0, unknown: 0, outcomes: [], outputsOk: null, missingFiles: null };

/** 各格的输出（按单元格序号，没跑过的格是 undefined）加上结果文件 → 核对逻辑要的输入 */
export function toRunOutput(cells: readonly (CellRun | undefined)[], files: readonly RunFile[]): RunOutput {
  return {
    cells: cells.map((c) => ({ stdout: c?.stdout ?? "", images: c?.images.length ?? 0 })),
    files: Object.fromEntries(files.flatMap((f) => (f.text !== null ? [[f.name, f.text] as const] : []))),
    filesKnown: true,
    fileNames: files.map((f) => f.name),
  };
}

/** 第一个报错的单元格 → 核对逻辑要的 RuntimeError；没有返回 null */
export function toRuntimeError(cells: readonly (CellRun | undefined)[]): RuntimeError | null {
  const at = cells.findIndex((c) => c?.error);
  const e = at >= 0 ? cells[at]?.error : null;
  return e ? { cell: at, line: e.line0 ?? -1, message: `${e.ename}: ${e.evalue}` } : null;
}

const blank = (value: string | undefined) => !value?.trim() || /^_+$/.test(value.trim());

/** 某个范围内的单元格里没填的空（空白或还是下划线） */
export function emptyBlanks(spec: NotebookSpec, fills: readonly string[], from: number, to: number): number[] {
  return spec.blanks.filter((b) => b.cell >= from && b.cell <= to && blank(fills[b.id])).map((b) => b.id);
}

/** 已经填了的空数 */
export const filledCount = (fills: readonly string[]) => fills.filter((f) => !blank(f)).length;

/** 文本文件的数据行数：与离线实跑的口径一致（总行数减去表头；文件以换行结尾时不算最后一个空行） */
export function dataRows(text: string): number {
  const lines = text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return Math.max(0, lines.length - 1);
}

/** 作答器的代码与输出 → Jupyter notebook（nbformat 4.4）。带输出的格可以交给「导入核对」再核一遍 */
export function toNotebook(sources: readonly string[], outputs: readonly (CellRun | undefined)[]): string {
  const cells = sources.map((source, i) => {
    const out = outputs[i];
    const result: unknown[] = [];
    if (out?.stdout) result.push({ output_type: "stream", name: "stdout", text: out.stdout });
    for (const png of out?.images ?? []) result.push({ output_type: "display_data", data: { "image/png": png }, metadata: {} });
    if (out?.stderr) result.push({ output_type: "stream", name: "stderr", text: out.stderr });
    if (out?.error) result.push({ output_type: "error", ename: out.error.ename, evalue: out.error.evalue, traceback: out.error.trace });
    return { cell_type: "code", execution_count: out && !out.error ? i + 1 : null, metadata: {}, outputs: result, source };
  });
  const notebook = {
    cells,
    metadata: { kernelspec: { display_name: "Python 3 (ipykernel)", language: "python", name: "python3" }, language_info: { name: "python" } },
    nbformat: 4,
    nbformat_minor: 4,
  };
  return JSON.stringify(notebook, null, 1) + "\n";
}

export function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 触发浏览器下载一个文件 */
export function downloadBlob(name: string, parts: BlobPart[], mime = "application/octet-stream"): void {
  const url = URL.createObjectURL(new Blob(parts, { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 过一会儿再释放：有的浏览器要等下载真正开始之后才能撤掉地址
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const fileMime = (name: string): string =>
  /\.txt$/i.test(name)
    ? "text/plain;charset=utf-8"
    : /\.csv$/i.test(name)
      ? "text/csv;charset=utf-8"
      : /\.json$/i.test(name)
        ? "application/json"
        : /\.(jpg|jpeg)$/i.test(name)
          ? "image/jpeg"
          : /\.png$/i.test(name)
            ? "image/png"
            : "application/octet-stream";

/** 下载一个运行生成的结果文件 */
export function downloadRunFile(file: RunFile): void {
  if (file.text !== null) downloadBlob(file.name, [file.text], fileMime(file.name));
  else if (file.b64) downloadBlob(file.name, [b64ToBytes(file.b64)], fileMime(file.name));
}

export const sizeText = (size: number): string => (size < 1024 ? `${size} B` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(1)} MB`);
