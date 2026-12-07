// 估分：只按参考答案 / 答题卷里写明的官方口径折算，没有写明的小题只统计覆盖了几条、不给分。
import type { PointResult, Rule } from "./match";

/** 填空题（4.x）每空分值 */
export const FILL_PER_POINT = 1;

/** 官方口径 → 估分。每点 N 分且有上限 → min(命中数 × N, 上限)；「答对 K 条得 M 分」→ 命中数 ≥ K 才得分 */
export function estimate(rule: Rule | null, hits: number): { score: number | null; max: number | null; basis: string | null } {
  if (!rule) return { score: null, max: null, basis: null };
  const need = rule.need ?? 1;
  if (rule.perPoint) {
    const max = rule.max ?? Number.POSITIVE_INFINITY;
    const score = Math.min(hits * rule.perPoint, max);
    return { score: Number.isFinite(score) ? score : null, max: rule.max, basis: `每答对 1 点得 ${rule.perPoint} 分${rule.max ? `，最高 ${rule.max} 分` : ""}` };
  }
  if (rule.max) return { score: hits >= need ? rule.max : 0, max: rule.max, basis: `答对 ${need} 条以上得 ${rule.max} 分` };
  return { score: null, max: null, basis: `参考答案注明：${rule.text}` };
}

/** 填空题（每空 1 分）：可能已覆盖的空按一半计，待本人确认 */
export function fillScore(results: PointResult[]): { score: number; max: number; hits: number; maybes: number } {
  const hits = results.filter((r) => r.state === "hit").length;
  const maybes = results.filter((r) => r.state === "maybe").length;
  return { score: Math.round((hits + maybes * 0.5) * FILL_PER_POINT * 10) / 10, max: results.length * FILL_PER_POINT, hits, maybes };
}
