// 代码题判分：静态逐空比对 → 按计分单元累加；再与运行结果合并成最终结论。
// 纯函数、不 import JSON：参考写法（refs）由调用方传入。
import { classifyFill, type FillVerdict } from "./compare";
import { extractFills, type Extraction } from "./cloze";
import type { NotebookSpec, UnitLine } from "./template";

/** 每个空位的参考写法与可接受等价写法（practicalBlanks.json 里的一道题） */
export type BlankRefs = { ref: (string | undefined)[]; alts?: Record<number, string[]> };

/** lost = 该行固定代码被改动，找不到空位；ok = 写法不同但运行通过；error = 运行报错定位到该空 */
export type FinalVerdict = FillVerdict | "lost" | "ok" | "error";

export type UnitGrade = {
  id: number;
  score: number | null;
  total: number;
  sure: number;
  pending: number;
  failed: number;
  earned: number;
  pendingScore: number;
};

export type RuntimeError = { cell: number; line: number; message: string };

export type Grade = {
  /** 空位 id → 结论 */
  verdicts: Record<number, FinalVerdict>;
  units: UnitGrade[];
  /** 可作答分值（各计分单元之和）；模板完全没标分值时为 null */
  scoreMax: number | null;
  /** 已确定得分 */
  earned: number;
  /** 仍待运行验证的空位涉及的分值上限 */
  pending: number;
  /** 模板已给代码自带的分值 */
  fixedScore: number;
  changed: UnitLine[];
  lowConfidence: boolean;
  /** 是否已合并运行结果 */
  verified: boolean;
  runtimeError: RuntimeError | null;
  /** 运行输出是否与预期一致：true / false；没跑过或手头的输出不足以判断时为 null */
  outputsOk: boolean | null;
};

export const VERDICT_LABEL: Record<FinalVerdict, string> = {
  same: "与参考一致",
  alt: "等价写法",
  ok: "写法不同，结果正确",
  close: "写法略有不同 · 待运行验证",
  diff: "写法不同 · 待运行验证",
  error: "运行报错",
  empty: "未填",
  lost: "模板代码被改动",
};

/** 静态判分：不依赖 Python，任何设备上即时可得 */
export function gradeStatic(spec: NotebookSpec, submitted: string[], refs: BlankRefs): Grade {
  const extraction: Extraction = extractFills(spec, submitted);
  return fromExtraction(spec, extraction, refs);
}

/** 用已提取的填写内容判分（作答器里填写内容直接来自输入框，省一次对齐） */
export function gradeFills(spec: NotebookSpec, fills: string[], refs: BlankRefs): Grade {
  const ids = spec.blanks.filter((b) => !fills[b.id]?.trim() || /^_+$/.test(fills[b.id].trim())).map((b) => b.id);
  return fromExtraction(spec, { fills, unfilled: ids, changed: [], lowConfidence: false }, refs);
}

function fromExtraction(spec: NotebookSpec, extraction: Extraction, refs: BlankRefs): Grade {
  const lost = new Set<number>();
  for (const { cell, line } of extraction.changed) {
    for (const b of spec.blanks) if (b.cell === cell && b.line === line) lost.add(b.id);
  }
  const verdicts: Record<number, FinalVerdict> = {};
  for (const b of spec.blanks) {
    verdicts[b.id] = lost.has(b.id) ? "lost" : classifyFill(extraction.fills[b.id] ?? "", refs.ref[b.id], refs.alts?.[b.id]);
  }
  const units = spec.units.map((u) => tally(u.id, u.score, u.blanks, verdicts));
  const scored = spec.units.filter((u) => u.score !== null);
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    verdicts,
    units,
    scoreMax: scored.length ? scored.reduce((n, u) => n + (u.score ?? 0), 0) : null,
    earned: round(units.reduce((n, u) => n + u.earned, 0)),
    pending: round(units.reduce((n, u) => n + u.pendingScore, 0)),
    fixedScore: spec.fixedScore,
    changed: extraction.changed,
    lowConfidence: extraction.lowConfidence,
    verified: false,
    runtimeError: null,
    outputsOk: null,
  };
}

function tally(id: number, score: number | null, blanks: number[], verdicts: Record<number, FinalVerdict>): UnitGrade {
  const vs = blanks.map((b) => verdicts[b]);
  const sure = vs.filter((v) => v === "same" || v === "alt" || v === "ok").length;
  const pending = vs.filter((v) => v === "close" || v === "diff").length;
  const total = vs.length || 1;
  const frac = score === null ? 0 : score / total;
  return {
    id,
    score,
    total: vs.length,
    sure,
    pending,
    failed: vs.length - sure - pending,
    earned: Math.round(frac * sure * 100) / 100,
    pendingScore: Math.round(frac * pending * 100) / 100,
  };
}

/**
 * 合并运行结果：报错行上的空位判为 error；没报错、输出也没发现问题时「写法不同」的空位全部通过。
 * 输出与预期不一致（outputsOk = false）时，「写法不同」的空位保持待验证，交给本人对照输出。
 * 报错落在已给代码行上时无法归因到具体空位，只记录位置，待验证的空位保持待验证。
 */
export function applyRuntime(spec: NotebookSpec, grade: Grade, error: RuntimeError | null, outputsOk: boolean | null): Grade {
  const verdicts: Record<number, FinalVerdict> = { ...grade.verdicts };
  if (error) {
    for (const b of spec.blanks) {
      if (b.cell === error.cell && b.line === error.line && (verdicts[b.id] === "close" || verdicts[b.id] === "diff")) verdicts[b.id] = "error";
    }
  } else if (outputsOk !== false) {
    for (const b of spec.blanks) if (verdicts[b.id] === "close" || verdicts[b.id] === "diff") verdicts[b.id] = "ok";
  }
  const units = spec.units.map((u) => tally(u.id, u.score, u.blanks, verdicts));
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    ...grade,
    verdicts,
    units,
    earned: round(units.reduce((n, u) => n + u.earned, 0)),
    pending: round(units.reduce((n, u) => n + u.pendingScore, 0)),
    verified: true,
    runtimeError: error,
    outputsOk,
  };
}
