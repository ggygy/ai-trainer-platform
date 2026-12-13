// 参考答案的排版：把官方 PDF 里提取出来的参考答案（practicalAnswers.json）排成能读的样子。只调整空白与分组，一个字都不改。
//
// 提取出来的文字有三类毛病：① 段落被版面的硬换行切碎（一句写到页边就断，每行 34～41 个字宽）；② 代码被页边折断——
// 引号里的字符串断成两半、行尾注释的后半截掉到下一行；③ 结构全糊在一起——「（1）」小问、「一、」小标题、编号条目、
// 「标签：说明」都只是一行普通的字。
// 这里把能可靠认出来的结构还原出来；认不出来的原样成段——宁可不好看，也不乱断。
// 改了规则要跑 scripts/practical/grade-fixtures.ts 里「参考答案的排版」那组检查（40 道题逐字核对，没有丢字、加字、改字）。

/** 「标签：说明」。冒号留原文（全角、半角都有），text 是冒号后面的文字（可能为空：「关键实施步骤：」） */
export type RefLabel = { label: string; colon: string; text: string };
/** 「（1）」开头的一个小问。小问只有编号时 text 为空 */
export type RefPart = { kind: "part"; marker: string; label?: string; colon?: string; text: string };
/** 小标题、引导句：「一、数据准确性提升」「错误分析」「关键实施步骤：」 */
export type RefHeading = { kind: "heading"; text: string };
/** 一段文字；「标签：说明」这种把标签单独给出 */
export type RefPara = { kind: "para"; label?: string; colon?: string; text: string };
/** 编号条目：marker 是「1.」「3、」「1 过拟合」的序号（留原文；3.1.5 的序号前面带着「优化方向」几个字） */
export type RefList = { kind: "list"; items: { marker: string; label?: string; colon?: string; text: string }[] };
/** 参考代码。折断的行已接回；其余的行各占一行，空白行也留着 */
export type RefCode = { kind: "code"; lines: string[] };
/** 程序输出：2.2.1 的分类报告这类用空格对齐的表格 */
export type RefOutput = { kind: "output"; lines: string[] };
export type RefBlock = RefPart | RefHeading | RefPara | RefList | RefCode | RefOutput;

/** 中文、日文、韩文与全角标点 */
const WIDE_SRC = "\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u3000-\\u303f";
const WIDE = new RegExp(`[${WIDE_SRC}]`);
/** 一行有多宽：中文算 1，其余算半个 */
const width = (s: string) => [...s].reduce((n, ch) => n + (WIDE.test(ch) ? 1 : 0.5), 0);
/** PDF 正文一行的宽度：被折断的行都顶到了这儿（40 道题里最窄 34.5），标题、引导句这类本来就短的行最宽 32.5 */
const FULL = 34;
/** 这一行写完了：句末标点，或者冒号（后面另起内容） */
const END = /[。！？；：:]\s*$/;
const SENTENCE_END = /[。！？；]/;
/** 「（1）」「(2)」 */
const PART = /^([（(]\s*\d+\s*[)）])\s*(.*)$/;
const CN_HEADING = /^[一二三四五六七八九十]+[、.．]/;
/** 括号都配平了，行尾却是逗号、等号、运算符：在 Python 里这是不成立的一行，一定是被折断了 */
const DANGLING = /[=+*/%&|^,<>-]$|\b(?:and|or)$/;
const KEYWORDS = new Set("import from return del pass raise yield assert break continue global nonlocal with as and or not in is if else elif while for try except finally def class lambda".split(" "));

/** 中文之间被提取撑开的空格（两端对齐的版面留下的，如「异 常 值 处 理 ：」）去掉；字母数字与中文之间的空格原样保留 */
const squeeze = (s: string) => s.replace(new RegExp(`([${WIDE_SRC}])[ \\t]+(?=[${WIDE_SRC}])`, "g"), "$1");

/**
 * 把折断的后半行接回去时中间要不要补空格。前半行以字母数字、右括号、逗号、等号、运算符收尾，后半行以字母数字、左括号、引号开头的，
 * 补一个（页边把原来那个空格吃掉了：「…level of」＋「fitness ?'])」）；其余的紧接——中文之间没有空格，引号内部更是不能多出来一个
 */
const glue = (a: string, b: string) => ((/[0-9A-Za-z_)\],;=+*&|^<>%/#-]$/.test(a) && /^[0-9A-Za-z_([{'"`]/.test(b)) ? `${a} ${b}` : a + b);

// ── 代码 ───────────────────────────────────────────────────────────────────

type CodeState = { depth: number; quote: string | null };
/** outside：字符串和注释之外的部分；comment：行尾注释；assigns：最外层的等号有几个（==、>= 这些不算） */
type Scanned = { outside: string; comment: string | null; assigns: number; end: CodeState };
const START: CodeState = { depth: 0, quote: null };

/**
 * 扫一行代码：字符串和注释之外的部分、行尾注释，以及走到行尾时的状态（括号没配平、引号没闭合）。
 * state 是这一行开头时的括号深度
 */
function scan(line: string, state: CodeState): Scanned {
  const st = { ...state };
  let outside = "";
  let assigns = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (st.quote) {
      if (ch === "\\") i++;
      else if (ch === st.quote) st.quote = null;
      continue;
    }
    if (ch === "#") return { outside, comment: line.slice(i), assigns, end: st };
    // 夹在字母数字中间的撇号不算引号（英文里的 it's）；f'…' r"…" 的前缀只有一个字母，再往前不会紧挨着字母数字
    const apostrophe = ch === "'" && /\w/.test(line[i - 1] ?? "") && /\w/.test(line[i + 1] ?? "") && /\w/.test(line[i - 2] ?? "");
    if ((ch === '"' || ch === "'") && !apostrophe) st.quote = ch;
    else if ("([{".includes(ch)) st.depth++;
    else if (")]}".includes(ch)) st.depth = Math.max(0, st.depth - 1);
    else if (ch === "=" && !"=!<>".includes(line[i - 1] ?? "") && (line[i + 1] ?? "") !== "=" && st.depth === 0) assigns++;
    outside += ch;
  }
  return { outside, comment: null, assigns, end: st };
}

/**
 * 上一行的行尾注释没写完：后面那行只要是说明文字，或者干脆不是一句成立的代码（最外层好几个等号），
 * 就是这个注释的后半截。注释在页边被折断时，后半截可能是中文，也可能全是字母数字；下一行的第一个词太长放不下时，
 * 上一行会短很多，所以不按行宽判断
 */
function cutComment(prev: string, last: Scanned, next: string): boolean {
  if (!last.comment || SENTENCE_END.test(prev.trim())) return false;
  // 后面那行得像后半截：不是空行、注释、小问的编号，也不是写完了的一句（引导句）
  const t = next.trim();
  return !!t && !t.startsWith("#") && !PART.test(t) && !END.test(t);
}

/** 字符串和注释之外还有中文：这是说明文字，不是代码（代码里的中文只会出现在字符串和注释里） */
const isProseLine = (line: string) => [...scan(line, START).outside].some((ch) => WIDE.test(ch));

/** 程序输出里的一行：空格隔开的几列，没有代码的标点（分类报告）。「import pandas as pd」这样的不算 */
function isTableRow(line: string): boolean {
  const cells = line.trim().split(/\s+/);
  if (cells.length < 3) return false;
  if (!cells.every((c) => /^[\w.()\-\u2e80-\u9fff\uff00-\uffef]+$/.test(c))) return false;
  if (cells.filter((c) => /^-?\d+(?:\.\d+)?$/.test(c)).length >= 3) return true;
  return cells.every((c) => /^[\w.\-]+$/.test(c)) && !KEYWORDS.has(cells[0]) && !KEYWORDS.has(cells[1]);
}

type Segment = { kind: "code"; lines: string[] } | { kind: "line"; line: string };

/**
 * 把答案分成一段段代码和一行行说明文字，顺手把折断的代码接回去。只接能确定的：
 * ① 引号没闭合就换了行；② 行尾的注释没写完，后半截掉到了下一行；③ 括号配平了却以逗号、等号、运算符收尾。
 * 括号里换行的（「pipeline = Pipeline([」后面另起一行）分不清是原作者的写法还是被折断的，照原样留着——那样也还是成立的代码。
 */
function segment(text: string): Segment[] {
  const raw = text.replace(/\r\n?/g, "\n").split("\n");
  const out: Segment[] = [];
  /**
   * 当前这一段代码；base 是它最后一行开头的括号深度，last / state 是这一行（接回之后）的扫描结果。open 为 false 时还没有代码。
   * 括号深度跨行累计（「xgb_model = XGBRegressor(」后面的几行都在括号里），引号不累计——没闭合就换行的是被折断了，由调用处接回去
   */
  const cur: { open: boolean; lines: string[]; base: number; last: Scanned | null; state: CodeState } = { open: false, lines: [], base: 0, last: null, state: START };
  const close = () => {
    while (cur.lines.length && !cur.lines[cur.lines.length - 1].trim()) cur.lines.pop();
    if (cur.lines.length) out.push({ kind: "code", lines: cur.lines });
    cur.open = false;
    cur.lines = [];
    cur.last = null;
    cur.state = START;
  };
  /** 新的一行 */
  const push = (line: string) => {
    cur.open = true;
    cur.base = cur.state.depth;
    cur.lines.push(line);
    cur.last = scan(line, { depth: cur.base, quote: null });
    cur.state = cur.last.end;
  };
  /** 接到上一行后面（整行重新扫一遍） */
  const extend = (line: string) => {
    cur.lines[cur.lines.length - 1] = glue(cur.lines[cur.lines.length - 1], line);
    cur.last = scan(cur.lines[cur.lines.length - 1], { depth: cur.base, quote: null });
    cur.state = cur.last.end;
  };
  /** 后面最近的非空行还是代码（空行要留在代码里） */
  const moreCode = (from: number) => {
    for (let j = from; j < raw.length; j++) {
      const t = raw[j].trim();
      if (!t) continue;
      return !PART.test(t) && !isTableRow(raw[j]) && (!isProseLine(raw[j]) || t.startsWith("#"));
    }
    return false;
  };

  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    const t = line.trim();
    if (cur.open && cur.last) {
      const prev = cur.lines[cur.lines.length - 1];
      const last = cur.last;
      const state = cur.state;
      if (state.quote && t.includes(state.quote)) {
        extend(line);
      } else if (cutComment(prev, last, line) && (isProseLine(line) || scan(line, START).assigns >= 2)) {
        extend(line);
      } else if (t && state.depth === 0 && !state.quote && DANGLING.test(last.outside.trimEnd())) {
        extend(line);
      } else if (t && !isProseLine(line) && !PART.test(t) && !isTableRow(line)) {
        push(line);
      } else if (t.startsWith("#")) {
        push(line);
      } else if (!t && moreCode(i + 1)) {
        push("");
      } else {
        close();
        if (t) out.push({ kind: "line", line });
      }
    } else if (!t) {
      continue;
    } else if ((!t.startsWith("#") && !isProseLine(line) && !PART.test(t) && !isTableRow(line)) || (t.startsWith("#") && moreCode(i + 1))) {
      push(line);
    } else {
      out.push({ kind: "line", line });
    }
  }
  close();
  return out;
}

// ── 说明文字 ───────────────────────────────────────────────────────────────

/** 行首的编号：返回序号和余下的文字；不是编号行返回 null */
function numbered(line: string): [string, string] | null {
  let m = /^(\d{1,2}\s*[.、．)）])(?!\d)\s*/.exec(line);
  if (m) return [m[1], line.slice(m[0].length)];
  // 「1 过拟合：」——序号后面没有标点
  m = /^(\d{1,2})\s+(?=[\u4e00-\u9fff])/.exec(line);
  if (m) return [m[1], line.slice(m[0].length)];
  // 3.1.5：「优化方向 1. 智能调度与温控系统优化：」
  m = /^优化方向\s+\d{1,2}\s*[.、．]\s*/.exec(line);
  if (m) return [m[0].trim(), line.slice(m[0].length)];
  return null;
}

/**
 * 「标签：说明」。标签不长（括号配平、里面没有句读），冒号可以是全角的，也可以是半角的（时刻「06:00」里的不算）。
 * 冒号后面可以没有字（「内容：」）。认不出来的返回 null
 */
function labelled(line: string): RefLabel | null {
  let at = -1;
  let colon = "";
  for (let i = 0; i < Math.min(line.length, 21); i++) {
    const ch = line[i];
    // 夹在两个数字中间的冒号是时刻（「06:00」「7：30」），不是分隔符
    if (ch === "：" || ch === ":") {
      if (/\d/.test(line[i - 1] ?? "") && /\d/.test(line[i + 1] ?? "")) continue;
      at = i;
      colon = ch;
      break;
    }
  }
  if (at <= 0) return null;
  const label = line.slice(0, at);
  if (/[。！？；，]/.test(label) || (label.match(/[（(]/g)?.length ?? 0) !== (label.match(/[)）]/g)?.length ?? 0)) return null;
  return { label, colon, text: line.slice(at + 1) };
}

/**
 * 接在上一行后面的判断用到：这一行是不是明显另起了一块——小问、编号、中文数字的小标题，
 * 或者「标签：说明」这样开头的一行（标签至少两个字；接续行只会以「案：」这种半个词开头）
 */
const startsBlock = (line: string) => PART.test(line) || numbered(line) !== null || CN_HEADING.test(line) || (labelled(line)?.label.length ?? 0) >= 2;

type Node =
  | { kind: "part"; marker: string; label?: string; colon?: string; text: string }
  | { kind: "heading"; text: string }
  | { kind: "para"; label?: string; colon?: string; text: string }
  | { kind: "item"; marker: string; label?: string; colon?: string; text: string }
  | { kind: "row"; line: string };

function parseLine(line: string): Node {
  if (isTableRow(line)) return { kind: "row", line };
  const text = squeeze(line).trim();
  const part = PART.exec(text);
  if (part) {
    const l = labelled(part[2]);
    return l && !l.text.trim() ? { kind: "part", marker: part[1], label: l.label, colon: l.colon, text: "" } : { kind: "part", marker: part[1], text: part[2] };
  }
  const num = numbered(text);
  if (num) {
    const l = labelled(num[1]);
    return l ? { kind: "item", marker: num[0], ...l } : { kind: "item", marker: num[0], text: num[1] };
  }
  const l = labelled(text);
  if (l) return l.text.trim() ? { kind: "para", ...l } : { kind: "heading", text };
  if (CN_HEADING.test(text) || (width(text) <= 30 && !SENTENCE_END.test(text))) return { kind: "heading", text };
  return { kind: "para", text };
}

/** 连续的说明文字 → 各种块 */
function layoutProse(lines: string[], out: RefBlock[]): void {
  // 先接回被折断的行：上一行（的最后一个物理行）顶到了页边、又没写完一句，这一行也不是明显另起的一块，那就是同一句的后半截
  const logical: { line: string; tail: string }[] = [];
  for (const line of lines) {
    const prev = logical[logical.length - 1];
    if (prev && width(prev.tail) >= FULL && !END.test(prev.tail) && !isTableRow(line) && !startsBlock(line.trim())) {
      prev.line = glue(prev.line, line);
      prev.tail = line;
    } else {
      logical.push({ line, tail: line });
    }
  }
  const nodes = logical.map(({ line }) => parseLine(line));
  // 前后都不是编号的「1. 数据源确定」是小标题（4.2.x），不是只有一条的列表
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.kind !== "item" || n.label !== undefined || SENTENCE_END.test(n.text) || width(n.text) > 16) continue;
    if (nodes[i - 1]?.kind === "item" || nodes[i + 1]?.kind === "item") continue;
    nodes[i] = { kind: "heading", text: squeeze(logical[i].line).trim() };
  }

  let items: RefList["items"] | null = null;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.kind === "item") {
      (items ??= []).push({ marker: n.marker, label: n.label, colon: n.colon, text: n.text });
      continue;
    }
    if (items) {
      out.push({ kind: "list", items });
      items = null;
    }
    const before = out[out.length - 1];
    if (n.kind === "row") {
      if (before?.kind === "output") before.lines.push(n.line);
      else out.push({ kind: "output", lines: [n.line] });
    } else if (n.kind === "part") out.push({ kind: "part", marker: n.marker, label: n.label, colon: n.colon, text: n.text });
    else if (n.kind === "heading") out.push({ kind: "heading", text: n.text });
    else out.push({ kind: "para", label: n.label, colon: n.colon, text: n.text });
  }
  if (items) out.push({ kind: "list", items });
}

/** 排版。所有块的文字拼起来与原文逐字相同（不计空白） */
export function layoutReference(text: string): RefBlock[] {
  const out: RefBlock[] = [];
  let prose: string[] = [];
  for (const seg of segment(text)) {
    if (seg.kind === "code") {
      layoutProse(prose, out);
      prose = [];
      out.push({ kind: "code", lines: seg.lines });
    } else {
      prose.push(seg.line);
    }
  }
  layoutProse(prose, out);
  return out;
}

/** 收起时的一句话：这份答案有多长（不透露内容） */
export function referenceSummary(blocks: RefBlock[]): string {
  const count = (s: string) => s.replace(/\s/g, "").length;
  let chars = 0;
  let code = 0;
  let parts = 0;
  for (const b of blocks) {
    if (b.kind === "code") code += b.lines.filter((l) => l.trim()).length;
    else if (b.kind === "output") chars += count(b.lines.join(""));
    else if (b.kind === "heading") chars += count(b.text);
    else if (b.kind === "part") {
      parts++;
      chars += count(b.marker + (b.label ?? "") + (b.colon ?? "") + b.text);
    } else if (b.kind === "para") chars += count((b.label ?? "") + (b.colon ?? "") + b.text);
    else for (const it of b.items) chars += count(it.marker + (it.label ?? "") + (it.colon ?? "") + it.text);
  }
  // 只有代码、说明文字只有开头那一句「Python 参考代码（…）：」的，不说字数
  if (code && chars < 60) return `参考代码 ${code} 行`;
  return [parts ? `${parts} 个小问` : "", code ? `代码 ${code} 行` : "", `约 ${chars} 字`].filter(Boolean).join(" · ");
}
