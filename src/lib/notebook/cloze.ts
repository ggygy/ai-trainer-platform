// 挖空对齐：把「已填写的单元格源码」对回模板，取出每个空位里填的内容。
// 做法：模板行里的下划线段换成捕获组、其余固定代码原样保留（NFKC 归一 + 去空白 + 引号宽容），
// 用它去匹配已填写的同一行；行数与模板不一致时退回整格匹配并标「低置信」。
// 纯函数、不 import JSON，离线脚本与界面共用。
import { BLANK_RUN, splitTrailingComment, type Blank, type NotebookSpec, type UnitLine } from "./template";

/**
 * 代码压缩（用于比对）：NFKC 归一（全角→半角等）、弯引号拉直，去掉字符串之外的空白。
 * 字符串里面的内容（包括空格、全角标点）原样保留——列名字符串少一个空格代码就跑不通。
 * map 给出「压缩后下标 → 原文下标」，匹配结果据此切回原文，填写内容保持用户原样。
 */
export function squashCode(text: string): { text: string; map: number[] } {
  let out = "";
  const map: number[] = [];
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const raw = text[i];
    // 弯引号一律当直引号（NFKC 不管它们），字符串内也一样，否则引号状态关不上
    const straight = /[\u2018\u2019\u201b]/.test(raw) ? "'" : /[\u201c\u201d]/.test(raw) ? '"' : raw;
    if (quote) {
      map.push(i);
      out += straight;
      if (straight === "\\" && i + 1 < text.length) {
        i++;
        map.push(i);
        out += text[i];
      } else if (straight === quote) quote = null;
      continue;
    }
    const ch = straight === raw ? (raw.normalize("NFKC")[0] ?? raw) : straight;
    if (ch === "'" || ch === '"') quote = ch;
    else if (/\s/.test(ch)) continue;
    map.push(i);
    out += ch;
  }
  return { text: out, map };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['"]/g, "['\"]");

/** 模板代码 → 正则片段数组：固定代码（已转义）与空位捕获组 (.*?) 交替 */
function segments(code: string): string[] {
  const parts: string[] = [];
  let last = 0;
  // 先按原文本切出固定段再各自压缩：避免「两个空位之间只有空格」被压成一个空位
  for (const m of code.matchAll(BLANK_RUN)) {
    parts.push(esc(squashCode(code.slice(last, m.index)).text));
    parts.push("(.*?)");
    last = (m.index ?? 0) + m[0].length;
  }
  parts.push(esc(squashCode(code.slice(last)).text));
  return parts;
}

/** 带捕获组下标执行；返回各捕获组在压缩文本里的 [起, 止) */
function execIndexed(pattern: string, text: string): [number, number][] | null {
  const m = new RegExp(pattern, "d").exec(text) as (RegExpExecArray & { indices: [number, number][] }) | null;
  return m ? m.indices.slice(1) : null;
}

const cut = (src: string, map: number[], a: number, b: number) => (a === b ? "" : src.slice(map[a], map[b - 1] + 1).trim());

/** 匹配单行：成功返回该行各空位（按出现顺序）的填写内容，固定代码对不上返回 null */
export function matchTemplateLine(templateLine: string, submittedLine: string): string[] | null {
  const tCode = splitTrailingComment(templateLine).code;
  const sCode = splitTrailingComment(submittedLine).code;
  const s = squashCode(sCode);
  const spans = execIndexed(`^(?:${segments(tCode).join("")})$`, s.text);
  return spans ? spans.map(([a, b]) => cut(sCode, s.map, a, b)) : null;
}

/** 匹配整格（行数与模板不一致时的兜底）：只要求模板的固定代码按序出现，末尾多写的内容不影响 */
export function matchTemplateCell(templateCell: string, submittedCell: string): string[] | null {
  const strip = (cell: string) =>
    cell
      .split("\n")
      .map((l) => splitTrailingComment(l).code)
      .join("\n");
  const sCode = strip(submittedCell);
  const s = squashCode(sCode);
  const spans = execIndexed(`^(?:${segments(strip(templateCell)).join("")})`, s.text);
  return spans ? spans.map(([a, b]) => cut(sCode, s.map, a, b)) : null;
}

export type Extraction = {
  /** 空位 id → 填写内容（未填或定位不到时为空串） */
  fills: string[];
  /** 仍是下划线的空位 */
  unfilled: number[];
  /** 固定代码与模板对不上的空位行（无法定位填写内容） */
  changed: UnitLine[];
  /** 行数与模板不一致，走了整格匹配 */
  lowConfidence: boolean;
};

export function extractFills(spec: NotebookSpec, submitted: string[]): Extraction {
  const fills: (string | null)[] = Array(spec.blanks.length).fill(null);
  const changed: UnitLine[] = [];
  let lowConfidence = false;

  const cells = new Set(spec.blanks.map((b) => b.cell));
  for (const cell of cells) {
    const mine = spec.blanks.filter((b) => b.cell === cell);
    const byLine = new Map<number, Blank[]>();
    for (const b of mine) {
      const list = byLine.get(b.line);
      if (list) list.push(b);
      else byLine.set(b.line, [b]);
    }
    const tLines = spec.cells[cell].replace(/\r\n?/g, "\n").split("\n");
    const sLines = (submitted[cell] ?? "").replace(/\r\n?/g, "\n").split("\n");
    const fallback: number[] = [];

    if (tLines.length === sLines.length) {
      for (const [line, bs] of byLine) {
        const res = matchTemplateLine(tLines[line], sLines[line]);
        if (res && res.length === bs.length) bs.forEach((b, i) => (fills[b.id] = res[i]));
        else fallback.push(line);
      }
    }

    if (tLines.length !== sLines.length || fallback.length) {
      const res = matchTemplateCell(spec.cells[cell], submitted[cell] ?? "");
      if (res && res.length === mine.length) {
        mine.forEach((b) => (fills[b.id] = res[b.id - mine[0].id]));
        lowConfidence = true;
      } else {
        for (const line of tLines.length === sLines.length ? fallback : [...byLine.keys()]) changed.push({ cell, line });
      }
    }
  }

  const unfilled: number[] = [];
  return {
    fills: fills.map((raw, id) => {
      const v = (raw ?? "").trim();
      if (v === "" || /^_+$/.test(v)) {
        if (raw !== null) unfilled.push(id);
        return "";
      }
      return v;
    }),
    unfilled,
    changed,
    lowConfidence,
  };
}

/** 把填写内容放回模板，得到可运行的单元格源码；未填的空位保留下划线（运行时会报 NameError，正好定位到该行） */
export function fillCode(spec: NotebookSpec, fills: (string | null | undefined)[]): string[] {
  return spec.cells.map((source, cell) => {
    const lines = source.split("\n");
    const mine = spec.blanks.filter((b) => b.cell === cell).sort((a, b) => b.line - a.line || b.start - a.start);
    for (const b of mine) {
      const l = lines[b.line];
      lines[b.line] = l.slice(0, b.start) + (fills[b.id] || l.slice(b.start, b.end)) + l.slice(b.end);
    }
    return lines.join("\n");
  });
}
