// 把一段 Python 文本按分词结果拆成带颜色的片段（代码格、空位镜像、输入条、参考答案共用，桌面版与网页版都在用）；没被 token 盖住的字符原样输出，所以拼起来与原文一字不差。
import type { ReactNode } from "react";
import type { PyToken, PyTokenType } from "../lib/highlight";

/** 类名要写成完整的字面量，Tailwind 才会生成。颜色只用 code-* 这几种，别用 accent / ok / warn / bad：它们在作答器里表示核对结论 */
export const TONE: Record<PyTokenType, string> = {
  keyword: "text-code-keyword",
  string: "text-code-string",
  comment: "text-code-comment",
  def: "text-code-def",
};

/**
 * text[lo, hi) 这一段的片段。tokens 是相对 text 的偏移，可以越出这一段（会被裁到边界）——
 * 空位把一行代码切开时，跨过空位的 token（引号里的空位）在两侧各留一半。
 */
export function tokenSpans(text: string, lo: number, hi: number, tokens: readonly PyToken[], keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = lo;
  tokens.forEach((t, i) => {
    if (t.end <= at) return;
    const start = Math.max(t.start, at);
    const end = Math.min(t.end, hi);
    if (start >= end) return;
    if (start > at) out.push(text.slice(at, start));
    out.push(
      <span key={`${keyPrefix}-${i}`} data-token={t.type} className={TONE[t.type]}>
        {text.slice(start, end)}
      </span>,
    );
    at = end;
  });
  if (at < hi) out.push(text.slice(at, hi));
  return out;
}
