// 把一份已作答的代码题核对一遍：静态逐空比对，再合并手头已有的运行输出（导入的 notebook / HTML 里带的，或运行时实跑出来的）。
// 纯函数、不 import JSON：模板、参考写法、预期输出都由调用方传入。
import { evalChecks, missingFiles, type CheckOutcome, type Expected, type RunOutput } from "./expected";
import { applyRuntime, gradeStatic, type BlankRefs, type Grade, type RuntimeError } from "./grade";
import type { SubmittedNotebook } from "./import";
import type { NotebookSpec } from "./template";

export type RunSummary = {
  /** 带没带运行输出 */
  ran: boolean;
  passed: number;
  failed: number;
  /** 无从判断的核对项数（比如只导出了 HTML，看不到结果文件） */
  unknown: number;
  outcomes: CheckOutcome[];
  /** 输出是否与预期一致；没跑过或无从判断时为 null */
  outputsOk: boolean | null;
  /** 应生成却不在的文件；看不到文件时为 null */
  missingFiles: string[] | null;
};
export type NotebookCheck = { grade: Grade; run: RunSummary };

const NOT_RUN: RunSummary = { ran: false, passed: 0, failed: 0, unknown: 0, outcomes: [], outputsOk: null, missingFiles: null };

/** 合并一次运行：输出对照核对项、结果文件对照清单，报错定位到行 */
export function mergeRun(spec: NotebookSpec, grade: Grade, expected: Expected | null, run: RunOutput, error: RuntimeError | null): NotebookCheck {
  const checked = expected?.checks?.length ? evalChecks(expected.checks, run) : { outcomes: [], passed: 0, failed: 0, unknown: 0, outputsOk: null };
  const absent = expected ? missingFiles(expected.files.map((f) => f.name), run) : null;
  const outputsOk = absent?.length ? false : checked.outputsOk;
  const summary: RunSummary = {
    ran: true,
    passed: checked.passed,
    failed: checked.failed,
    unknown: checked.unknown,
    outcomes: checked.outcomes,
    outputsOk,
    missingFiles: absent,
  };
  return { grade: applyRuntime(spec, grade, error, outputsOk), run: summary };
}

/**
 * 核对导入的 notebook（.ipynb 或导出的 HTML）。
 * 文件里带输出时顺带核对输出；files 给出运行目录里的文本文件时，再核对结果文件（离线实跑 / 浏览器运行时用）。
 */
export function checkNotebook(spec: NotebookSpec, refs: BlankRefs, expected: Expected | null, submitted: SubmittedNotebook, files?: { contents: Record<string, string>; names: string[] }): NotebookCheck {
  const grade = gradeStatic(spec, submitted.cells.map((c) => c.code), refs);
  if (!submitted.ran && !files) return { grade, run: NOT_RUN };
  const at = submitted.cells.findIndex((c) => c.error);
  const first = at >= 0 ? submitted.cells[at].error : null;
  const error = first ? { cell: at, line: first.line0 ?? -1, message: `${first.ename}: ${first.evalue}` } : null;
  const run: RunOutput = { cells: submitted.cells.map((c) => ({ stdout: c.stdout, images: c.images })), files: files?.contents ?? {}, filesKnown: !!files, fileNames: files?.names };
  return mergeRun(spec, grade, expected, run, error);
}
