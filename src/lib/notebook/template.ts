// 实操代码题模板解析：从 notebook 单元格源码里找出全部下划线空位，并按「带分值的注释」归并成计分单元。
// 纯函数、不直接 import JSON：规格由调用方传入，离线脚本与界面共用同一份逻辑。

/** 连续 4 个及以上下划线算一个空位（标识符里的单下划线不受影响） */
export const BLANK_RUN = /_{4,}/g;
const SCORE_RE = /(\d+(?:\.\d+)?)\s*分/;
/** 开启新语境的语句：后面的空位不再并入上一个单元 */
const BLOCK_OPENER = /^\s*(import\s|from\s|def\s|class\s|with\s|for\s|if\s|while\s|try\s*:|elif\s|else\s*:|return\b)/;

export type Blank = { id: number; cell: number; line: number; start: number; end: number };
export type UnitLine = { cell: number; line: number };
export type Unit = {
  id: number;
  /** 单元标题：带分值的注释原文；无分值时取最近的说明注释，再没有就取代码行本身 */
  label: string;
  /** 官方分值；模板没标注时为 null */
  score: number | null;
  /** 含空位的行（跨行语句的续行也在内） */
  lines: UnitLine[];
  blanks: number[];
};
/**
 * fixedScore：模板已给代码自带的分值（行尾或上方标了分值、但没有空位可填的行）。
 * 官方满分 = 各计分单元之和 + fixedScore，界面据此显示「可作答 X / 满分 Y」。
 */
export type NotebookSpec = { cells: string[]; blanks: Blank[]; units: Unit[]; fixedScore: number };

/** 把一行拆成「代码 + 行尾注释」（跳过字符串里的 #） */
export function splitTrailingComment(raw: string): { code: string; comment: string | null } {
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") return { code: raw.slice(0, i), comment: raw.slice(i + 1).trim() };
  }
  return { code: raw, comment: null };
}

/** 括号深度变化（不含注释），跳过字符串；>0 表示语句没写完 */
export function bracketDelta(code: string): number {
  let quote: string | null = null;
  let d = 0;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") d++;
    else if (ch === ")" || ch === "]" || ch === "}") d--;
  }
  return d;
}

/**
 * 解析模板单元格，得到空位表与计分单元。
 * 归并规则（对齐官方模板的写法「# 说明 N分」写在空位行上方或行尾）：
 * - 带分值的整行注释 → 其后第一条空位行开一个单元并认领分值；
 * - 行尾自带分值的空位行 → 单独成一个单元（以行为准）；
 * - 之后的空位行，只要没出现新的说明注释，就并入当前单元（中间夹一行 print 也算同一单元）；
 * - 出现新的说明注释 / 空行 / import、with 等新语句 / 距离太远 → 另起单元（无分值）；
 * - 括号未闭合或行尾运算符的续行始终跟随所属语句。
 */
export function parseTemplate(cells: string[]): NotebookSpec {
  const blanks: Blank[] = [];
  const units: Unit[] = [];
  const owners: number[] = []; // unit.id → 标注它的注释行号（判断后面是否换了说明注释）
  let fixedScore = 0;

  cells.forEach((source, cell) => {
    const lines = source.replace(/\r\n?/g, "\n").split("\n");
    let pending: { label: string; score: number } | null = null; // 最近一条带分值的整行注释，等下面的空位行来认领
    let current: Unit | null = null; // 正在累计的单元
    let lastComment: string | null = null; // 最近一条整行注释文本
    let lastCommentLine = -1;
    let depth = 0; // 括号深度 >0 表示语句跨行
    let prevOpen = false; // 上一行以 & | , = 等结尾，语句未完
    let gap = 0; // 当前单元最后一条空位行之后隔了几行无空位代码
    let blankSinceComment = false; // 上一条注释之后是否空过行

    const open = (label: string, score: number | null, owner: number): Unit => {
      const unit: Unit = { id: units.length, label, score, lines: [], blanks: [] };
      units.push(unit);
      owners.push(owner);
      return unit;
    };

    // 用 for 循环而不是 forEach：空位归属的状态在循环里改，循环结束后还要读（闭包里的赋值会让 TS 把它收窄成 null）
    for (const [line, raw] of lines.entries()) {
      const { code, comment } = splitTrailingComment(raw);
      const text = code.trim();
      const continuation = depth > 0 || prevOpen;
      const trailing = comment ? SCORE_RE.exec(comment) : null;

      if (text === "" && comment !== null && /^\s*#/.test(raw)) {
        if (trailing) pending = { label: comment, score: parseFloat(trailing[1]) };
        // 跨行语句中间的注释不改变空位的归属注释
        if (!continuation) {
          lastComment = comment;
          lastCommentLine = line;
          blankSinceComment = false;
        }
        continue;
      }
      if (text === "") {
        if (!continuation) current = null;
        blankSinceComment = true;
        prevOpen = false;
        continue;
      }

      const runs = [...code.matchAll(BLANK_RUN)];
      if (runs.length === 0) {
        if (trailing) fixedScore += parseFloat(trailing[1]);
        if (!continuation && BLOCK_OPENER.test(code)) current = null;
        if (!continuation) gap++;
      } else {
        const ids = runs.map((m) => {
          const id = blanks.length;
          blanks.push({ id, cell, line, start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
          return id;
        });
        // 行尾只有「N分」没说明文字时，标题借用上方的说明注释
        const trailingText = trailing ? comment!.replace(trailing[0], "").trim() : "";
        const sameBlock = () => current !== null && lastCommentLine <= owners[current.id] && !(current.score === null && gap >= 2);
        let unit: Unit;
        if (trailing) {
          unit = open(trailingText || `${lastComment ?? ""} ${trailing[1]}分`.trim(), parseFloat(trailing[1]), line);
        } else if (pending) {
          unit = open(comment ? `${pending.label}（${comment}）` : pending.label, pending.score, lastCommentLine);
        } else if (sameBlock()) {
          unit = current!;
        } else {
          // 说明注释隔着一个空格行之外才算「新鲜」：中间空过行的旧注释不再拿来当标题
          const fresh = lastComment !== null && !blankSinceComment && (!current || lastCommentLine > owners[current.id]);
          unit = open(fresh ? lastComment! : text.length > 48 ? `${text.slice(0, 48)}…` : text, null, lastCommentLine);
        }
        unit.lines.push({ cell, line });
        unit.blanks.push(...ids);
        pending = null;
        current = unit;
        gap = 0;
      }

      depth += bracketDelta(code);
      if (depth < 0) depth = 0;
      prevOpen = depth <= 0 && /[&|,=\\]$/.test(text);
    }
    // 单元格结束时仍未被空位行认领的分值，属于已给代码
    if (pending) fixedScore += pending.score;
  });

  return { cells, blanks, units, fixedScore };
}
