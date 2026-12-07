// 实操核对用到的规格数据：代码题模板 / 参考写法 / 预期输出 / 简答要点 / 填空模板。
// 界面与离线脚本共用这一个入口；判分逻辑本身不 import JSON，规格都从这里取了再传进去。
import answersJson from "../../data/practicalAnswers.json";
import blanksJson from "../../data/practicalBlanks.json";
import docsJson from "../../data/practicalDocs.json";
import expectedJson from "../../data/practicalExpected.json";
import notebooksJson from "../../data/practicalNotebooks.json";
import pointsJson from "../../data/practicalPoints.json";
import type { Expected } from "../notebook/expected";
import type { BlankRefs } from "../notebook/grade";
import { parseTemplate, type NotebookSpec } from "../notebook/template";
import type { PointsSpec } from "../shortanswer/match";

/** 代码题的模板与运行所需（practicalNotebooks.json 里的一道题） */
export type NotebookMeta = {
  cells: string[];
  /** 需要安装的 Python 包 */
  packages: string[];
  /** 素材文件 */
  files: string[];
  /** 模型文件 */
  models: string[];
  /** 本地 Python 模块 */
  py: string[];
  onnx?: boolean;
  cjkFont?: boolean;
  gbk?: boolean;
  pure?: string[];
  /** 模板自身的缺陷与已做的兼容 */
  defects?: string[];
};
/** 填空题模板（4.x）：blocks 里的 ⟦n⟧ 是第 n 个空 */
export type DocTemplate = {
  kind: "template";
  intro: string;
  blocks: { t: "h" | "p" | "li"; x: string }[];
  score: { per: number; total: number };
  /** 每空的参考写法、识别关键词、区分词（答案里一个区分词都没有时至多算「可能已覆盖」） */
  fills: { ref: string | null; keys: string[]; must?: string[] }[];
  context: string[];
};
/** 官方答题卷要填的字段 */
export type DocSheet = { kind: "sheet"; intro: string; fields: string[] };

const notebooks = (notebooksJson as { notebooks: Record<string, NotebookMeta> }).notebooks;
const blanks = (blanksJson as { blanks: Record<string, { ref: (string | undefined)[]; alts?: Record<number, string[]> }> }).blanks;
const expected = (expectedJson as { expected: Record<string, Expected> }).expected;
const points = (pointsJson as { points: Record<string, PointsSpec> }).points;
const docs = (docsJson as { docs: Record<string, DocTemplate | DocSheet> }).docs;

/** 官方参考答案原文（40 题；3.2.5 的代码取自官方题干） */
export const practicalReference = (answersJson as { answers: Record<string, string> }).answers;

/** 有代码模板的题号（升序） */
export const CODE_QUESTIONS = Object.keys(notebooks).sort();

const specs = new Map<string, NotebookSpec>();

/** 代码题的模板规格 + 每空参考写法；不是代码题返回 null */
export function codeSpec(q: string): { spec: NotebookSpec; refs: BlankRefs; meta: NotebookMeta } | null {
  const meta = notebooks[q];
  if (!meta) return null;
  let spec = specs.get(q);
  if (!spec) {
    spec = parseTemplate(meta.cells);
    specs.set(q, spec);
  }
  return { spec, refs: { ref: blanks[q]?.ref ?? [], alts: blanks[q]?.alts }, meta };
}

/** 代码题的预期输出（参考答案实跑的输出 + 结果文件清单 + 核对项） */
export const expectedOf = (q: string): Expected | null => expected[q] ?? null;

/** 简答评分要点（按答题卷的栏目分组）；没有的小题为空 */
export const pointsOf = (q: string): PointsSpec | null => points[q] ?? null;

/** docx 内容：4.x 是填空模板，其余是答题卷字段 */
export const docOf = (q: string): DocTemplate | DocSheet | null => docs[q] ?? null;
