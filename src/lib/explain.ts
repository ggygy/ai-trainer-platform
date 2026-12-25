// 理论题解析（AI 生成，只用于展示，不参与判分——判分只看 answers.ts 的 refAnswer）。
// 官方卷的 190 题是 900 题库的子集但没存题号：调用方按归一化题干反查到题库题号后再来取；
// 两边选项顺序若不同，用 remapOpts 按选项文本把逐项分析的字母换过去。
import raw from "../data/theoryExplain.json";
import { norm } from "./text";

export type Explanation = { why: string; opts?: Record<string, string> };
type QType = "judge" | "single" | "multi";

const data = raw as unknown as {
  meta: { source: string; generatedAt: string; count: number };
  judge: Record<string, Explanation>;
  single: Record<string, Explanation>;
  multi: Record<string, Explanation>;
};

export function explainOf(type: QType, bankId: number): Explanation | undefined {
  return data[type][String(bankId)];
}

/**
 * 把按 from 选项写的逐项分析换到 to 的字母上（同一道题在官方卷里选项顺序可能不同）。
 * 文本对不上的条目丢掉；一条都剩不下就只留解析正文。
 */
export function remapOpts(ex: Explanation, from: [string, string][], to: [string, string][]): Explanation {
  if (!ex.opts) return ex;
  const letterByText = new Map(from.map(([letter, text]) => [norm(text), letter]));
  const opts: Record<string, string> = {};
  for (const [letter, text] of to) {
    const src = letterByText.get(norm(text));
    if (src !== undefined && ex.opts[src] !== undefined) opts[letter] = ex.opts[src];
  }
  return Object.keys(opts).length ? { why: ex.why, opts } : { why: ex.why };
}
