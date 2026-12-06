// 代码填写内容与参考写法的比对：归一化后相等 → 一致；否则按字符二元组相似度给「接近 / 不同」。
// 「接近 / 不同」只是静态印象，最终对错交给运行核对（见 grade.ts）。
import { squashCode } from "./cloze";
import { splitTrailingComment } from "./template";

/** 代码写法归一化：去注释 + 引号统一（含弯引号）+ NFKC + 去字符串外空白 + 去行尾分号；字符串内容原样保留 */
export function normalizeCode(s: string): string {
  const code = splitTrailingComment(s)
    .code.replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/"/g, "'");
  return squashCode(code).text.replace(/;+$/, "");
}

/** 字符二元组 Dice 相似度（0~1），对短字符串也稳定 */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const ga = grams(a);
  const gb = grams(b);
  let inter = 0;
  let total = 0;
  for (const n of ga.values()) total += n;
  for (const n of gb.values()) total += n;
  for (const [g, n] of ga) inter += Math.min(n, gb.get(g) ?? 0);
  return (2 * inter) / total;
}

export type FillVerdict = "empty" | "same" | "alt" | "close" | "diff";

/** 写法略有不同但可能是等价写法的相似度门槛 */
export const CLOSE_AT = 0.75;

export function classifyFill(fill: string, ref: string | undefined, alts: readonly string[] = []): FillVerdict {
  const f = normalizeCode(fill);
  if (f === "" || /^_+$/.test(f)) return "empty";
  if (ref !== undefined && f === normalizeCode(ref)) return "same";
  if (alts.some((a) => f === normalizeCode(a))) return "alt";
  if (ref !== undefined && similarity(f, normalizeCode(ref)) >= CLOSE_AT) return "close";
  return "diff";
}
