// Python 源码的语法高亮分词：给网页版代码题作答器（模板代码、填写的内容）和参考答案用。纯函数、不依赖 React。
// 只认一眼能分清的四类：注释、字符串（数值同色）、关键字（含被调用的内建函数）、def / class 后面的名字；其余不上色。
// 容错优先：模板是挖空后的官方代码，参考答案是 PDF 里提取的，都可能有没闭合的引号——没闭合的字符串到行尾为止，不影响下一行。
// 偏移是 UTF-16 下标，与空位表（Blank.start / end）同口径。

export type PyTokenType = "comment" | "string" | "keyword" | "def";
export type PyToken = { type: PyTokenType; start: number; end: number };

const KEYWORDS = new Set(
  "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(
    " ",
  ),
);
/** 只在后面跟着左括号时才算（免得把同名的变量也染上） */
const BUILTINS = new Set(
  "abs all any bool dict enumerate float format frozenset int isinstance len list map max min open print range repr round set sorted str sum tuple type zip".split(
    " ",
  ),
);
const IDENT = /[A-Za-z_]\w*/y;
const NUMBER = /(?:0[bBoOxX][0-9a-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?|\.\d[\d_]*(?:[eE][+-]?\d+)?)[jJ]?/y;
/** 字符串前缀：r / b / u / f 的单字母或两两组合，后面紧跟着引号 */
const PREFIX = /[rRbBuUfF]{1,2}(?=['"])/y;
const isWord = (ch: string | undefined) => !!ch && /[A-Za-z0-9_]/.test(ch);

/** 从 from 起读一个字符串字面量，记进 out，返回它结束的位置。start 是整个字面量（含前缀）的起点，quoteAt 是引号的位置 */
function readString(text: string, start: number, quoteAt: number, out: PyToken[]): number {
  const q = text[quoteAt];
  const triple = text.startsWith(q + q + q, quoteAt);
  let k = quoteAt + (triple ? 3 : 1);
  while (k < text.length) {
    if (text[k] === "\\") {
      k += 2; // 转义：反斜杠和它后面那个字符都不参与配对
    } else if (triple ? text.startsWith(q + q + q, k) : text[k] === q) {
      k += triple ? 3 : 1;
      break;
    } else if (text[k] === "\n") {
      break; // 单引号字符串跨不了行：走到这儿说明引号没闭合
    } else {
      k++;
    }
  }
  const end = Math.min(k, text.length);
  out.push({ type: "string", start, end });
  return end;
}

/** 分词。返回的 token 按出现顺序排列、互不重叠；没被任何 token 盖住的字符按原样显示 */
export function tokenizePython(text: string): PyToken[] {
  const out: PyToken[] = [];
  /** 上一个标识符或关键字（中间只隔着空白）；遇到别的符号就清掉。用来认出 def / class 后面的名字 */
  let lastWord: string | null = null;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "#") {
      let end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      out.push({ type: "comment", start: i, end });
      i = end;
      continue;
    }
    if (!isWord(text[i - 1])) {
      if (ch === '"' || ch === "'") {
        i = readString(text, i, i, out);
        lastWord = null;
        continue;
      }
      PREFIX.lastIndex = i;
      const prefix = PREFIX.exec(text);
      if (prefix) {
        i = readString(text, i, i + prefix[0].length, out);
        lastWord = null;
        continue;
      }
      if (/\d/.test(ch) || (ch === "." && /\d/.test(text[i + 1] ?? ""))) {
        NUMBER.lastIndex = i;
        const num = NUMBER.exec(text);
        if (num) {
          out.push({ type: "string", start: i, end: i + num[0].length });
          i += num[0].length;
          lastWord = null;
          continue;
        }
      }
    }
    IDENT.lastIndex = i;
    const ident = IDENT.exec(text);
    if (ident) {
      const word = ident[0];
      let type: PyTokenType | null = null;
      if (KEYWORDS.has(word)) type = "keyword";
      else if (BUILTINS.has(word) && /^\s*\(/.test(text.slice(i + word.length, i + word.length + 8))) type = "keyword";
      else if (lastWord === "def" || lastWord === "class") type = "def";
      if (type) out.push({ type, start: i, end: i + word.length });
      lastWord = word;
      i += word.length;
      continue;
    }
    if (!/\s/.test(ch)) lastWord = null;
    i++;
  }
  return out;
}

/** 落在 [from, to) 这一段里的 token，裁到这一段的边界（token 跨过空位时，空位两侧各留一半） */
export function sliceTokens(tokens: readonly PyToken[], from: number, to: number): PyToken[] {
  const out: PyToken[] = [];
  for (const t of tokens) {
    if (t.end <= from) continue;
    if (t.start >= to) break;
    out.push({ type: t.type, start: Math.max(t.start, from), end: Math.min(t.end, to) });
  }
  return out;
}

export type LineTokens = { code: boolean; tokens: PyToken[] };

/** 中文、日文、韩文和全角标点：代码里它们只会出现在字符串或注释里 */
const PROSE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;

/** 一行里字符串和注释之外的部分（与分词器不同，这里的单引号夹在两个字母数字之间时不算引号：英文里的 it's） */
function outsideStrings(line: string): string {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
    } else if (ch === "#") break;
    else if ((ch === '"' || ch === "'") && !(/\w/.test(line[i - 1] ?? "") && /\w/.test(line[i + 1] ?? ""))) quote = ch;
    else out += ch;
  }
  return out;
}

/**
 * 给「说明文字 + 代码」混排的文本（参考答案）逐行分词。说明文字的行不上色：去掉字符串和注释之后还有中文的，
 * 或者连一个两个字母以上的名字都没有的（只有题号、数字），都当作说明文字。
 */
export function highlightLines(text: string): LineTokens[] {
  const all = tokenizePython(text);
  let at = 0;
  return text.split("\n").map((line) => {
    const bare = outsideStrings(line);
    // 像代码的样子：有至少一个两个字母以上的名字，或者是一个赋值（a = 1）
    const code = !PROSE.test(bare) && (/[A-Za-z_]{2,}/.test(bare) || /^\s*[A-Za-z_]\w*\s*=[^=]/.test(bare));
    const tokens = code ? sliceTokens(all, at, at + line.length).map((t) => ({ ...t, start: t.start - at, end: t.end - at })) : [];
    at += line.length + 1;
    return { code, tokens };
  });
}
