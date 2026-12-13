// 空位输入的辅助：括号引号自动配对、退格删掉空的一对、粘贴的内容整理成一行、按等宽字体估算显示宽度。
// 纯函数，电脑上的内联输入框和触屏上的输入条共用。光标位置都用 UTF-16 下标。

/** 改完之后的内容与光标位置 */
export type BlankEdit = { value: string; caret: number };

const OPEN: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
/** 右半边 → 左半边（引号两边相同） */
const CLOSE: Record<string, string> = { ")": "(", "]": "[", "}": "{", "'": "'", '"': '"' };
const PAIRED = /^[()\[\]{}'"]$/;
const EMPTY_PAIR = ["()", "[]", "{}", "''", '""'];
const isQuote = (ch: string) => ch === "'" || ch === '"';

/**
 * 按下一个字符键。返回改完之后的内容与光标；不需要处理（按原样输入即可）时返回 null。
 * - ( [ { ' " ：补上后一半，光标落在中间；有选中的文字就把它包起来
 * - ' " 只在前后都不是字母数字时才配对（it's 里的撇号、已有字符串的开头不配对）；括号后面紧跟字母数字时也只输入前一半
 * - 下一个字符就是自己要输入的右括号或引号：跳过去，不再插一个
 */
export function typeChar(value: string, from: number, to: number, ch: string): BlankEdit | null {
  if (!PAIRED.test(ch)) return null;
  const next = value[to] ?? "";
  if (from === to && CLOSE[ch] && next === ch) return { value, caret: to + 1 };
  const closer = OPEN[ch] ?? (isQuote(ch) ? ch : null);
  if (!closer) return null;
  if (from !== to) return { value: `${value.slice(0, from)}${ch}${value.slice(from, to)}${closer}${value.slice(to)}`, caret: to + 2 };
  const word = /\w/;
  const blocked = isQuote(ch) ? word.test(value[from - 1] ?? "") || word.test(next) : word.test(next);
  return blocked ? null : { value: `${value.slice(0, from)}${ch}${closer}${value.slice(to)}`, caret: from + 1 };
}

/** 在光标处插入一个字符（输入条的符号键用）：括号引号走配对规则，其余原样插入 */
export function insertChar(value: string, from: number, to: number, ch: string): BlankEdit {
  return typeChar(value, from, to, ch) ?? { value: value.slice(0, from) + ch + value.slice(to), caret: from + 1 };
}

/** 退格键：光标两侧正好是一个空的对时两个一起删；其它情况不处理 */
export function backspace(value: string, from: number, to: number): BlankEdit | null {
  if (from !== to || from < 1) return null;
  return EMPTY_PAIR.includes(value[from - 1] + value[from]) ? { value: `${value.slice(0, from - 1)}${value.slice(from + 1)}`, caret: from - 1 } : null;
}

/** 显示宽度，以等宽字体的一个半角字符为单位：中文、全角标点、表情占两个 */
export function displayWidth(text: string): number {
  let n = 0;
  for (const ch of text) n += /\p{Extended_Pictographic}|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u.test(ch) ? 2 : 1;
  return n;
}

/** 粘贴进空位的内容整理成一行：去掉换行和缩进、合并空白，去掉末尾多余的逗号和分号（填进模板会多出符号） */
export function tidyPaste(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/[\s,;]+$/, "")
    .trimStart();
}
