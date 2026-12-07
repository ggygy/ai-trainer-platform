// 实操核对结果在 store 里的存法（practice[qKey].check）：切走再切回还能看到上次的核对结论与手动改判。
// 一道题可以同时有几种种类的结果（2.1.x 既有代码又有简答）。
import type { RunSummary } from "../notebook/check";
import type { Grade } from "../notebook/grade";
import type { PointResult, ShortAnswerResult } from "../shortanswer/match";

/** 简答对照。draft 是核对当时的答案原文（之后又改过就提示重新检查）；manual 是手动改判，键见 PointResult.key */
export type ShortCheck = { at: string; draft: string; manual: Record<string, boolean>; result: ShortAnswerResult };
/** 填空对照（4.x）。fills 是各空的答案；manual 的键是空位下标 */
export type FillsCheck = { at: string; fills: string[]; manual: Record<string, boolean>; result: PointResult[] };
/** 代码题导入核对。fills 是从导入的文件里逐空提取到的填写内容（展示「你写」用）；cells 是文件里的代码单元格数（与模板不一致时提示） */
export type CodeCheck = { at: string; file: string; cells: number; fills: string[]; grade: Grade; run: RunSummary };
export type PracticalCheck = { short?: ShortCheck; fills?: FillsCheck; code?: CodeCheck };
