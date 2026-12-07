// 简答评分要点：参考答案（practicalAnswers.json）+ 答题卷字段（practicalDocs.json）→ 按小题分组的要点清单。
// 运行：npx tsx scripts/practical/build-points.ts
// 结构：小题（section，对应答题卷的一栏）→ 分组（group，参考答案里的「一、」「关键实施步骤：」等小标题）→ 要点（point）。
// 识别关键词由 keyTerms 自动提取初稿，再用 points-overrides.json 人工修订（替换 / 删除 / 新增小题）。
// 输出：src/data/practicalPoints.json
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { keyTerms, unknownCounts } from "../../src/lib/shortanswer/keys.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../..");
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const ANSWERS = read(join(ROOT, "src/data/practicalAnswers.json")).answers as Record<string, string>;
const DOCS = read(join(ROOT, "src/data/practicalDocs.json")).docs as Record<string, { kind: string; fields: string[] }>;
type Override = { keys?: Record<string, string[]>; drop?: string[]; extra?: Section[]; note?: string };
const OVERRIDES = read(join(HERE, "points-overrides.json")) as Record<string, Override>;

/** 没有词表背书的未知词，至少要在两道题的参考答案里出现过才留作关键词 */
const UNKNOWN_MIN = 2;
const CORPUS = unknownCounts(Object.values(ANSWERS));
const keepUnknown = (term: string) => (CORPUS.get(term) ?? 0) >= UNKNOWN_MIN;

type Rule = { need: number | null; perPoint: number | null; max: number | null; text: string };
type Point = { label: string | null; ref: string; keys: string[]; number?: { value: number; decimals: number }; numbers?: number[] };
type Group = { title: string | null; points: Point[] };
type Section = {
  id: string;
  title: string;
  /** 题目对这一栏的要求（取自参考答案的小标题句；没有则为空） */
  intro: string;
  groups: Group[];
  rule: Rule | null;
  note: string | null;
  /** 非官方：官方素材没给参考答案，由应用按同类题整理 */
  unofficial?: boolean;
};

type Line = { raw: string; numbered: boolean; body: string; label: string | null; rest: string | null };

const MARK = /^(\d{1,2}[.、．)）](?!\d)|[一二三四五六七八九十]+[、.）)]|[（(][一二三四五六七八九十\d]+[)）]|[-•·]|\d{1,2}(?=[ \t]+\S))\s*/;
const SECTION_MARK = /^[（(][一二两12][）)]\s*/;
const GROUP_CN = /^[一二三四五六七八九十]+、\s*/;
/** 把「标签：内容」切成两段。标签里可以带时间（「上午（06:00 - 12:00）：……」），时间里的冒号不作分隔 */
function splitLabel(body: string): { label: string; rest: string } | null {
  const zone = body.slice(0, 31).split(/[，。；]/)[0];
  for (let i = 0; i < zone.length; i++) {
    if (zone[i] !== "：" && zone[i] !== ":") continue;
    if (/\d{1,2}$/.test(zone.slice(0, i)) && /^\d{2}(?!\d|\.)/.test(body.slice(i + 1))) continue;
    const label = zone.slice(0, i).trim();
    if (label.length >= 2) return { label, rest: body.slice(i + 1).trim() };
  }
  return null;
}
const isLabelled = (s: string) => splitLabel(s) !== null;
const TERMINAL = /[。；：:!！？”）)]$/;
const KNOWN = /^(模型性能|模型性能评估.*|错误分析|改进建议|关键实施步骤|期望的优化效果|期望效果|期望优化效果|解决方案)$/;
/** 分类报告表的一行：「0（没有严重逾期） 0.95 0.99 0.97 26779」 */
const TABLE_ROW = /^[01][（(][^）)]{2,20}[）)]\s+\d/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;

/** 去掉汉字之间由 PDF 带出来的空格（「异 常 值 处 理 ：」），英文与汉字之间的保留 */
const despace = (s: string) => s.replace(/(?<=[\u4e00-\u9fa5，。；：、（）])[ \t]+(?=[\u4e00-\u9fa5，。；：、（）])/g, "");

/** 参考答案 → 行：折行接回、识别行首编号，标出「标签：内容」形态 */
function toLines(text: string): Line[] {
  // 保留原文的全角标点（界面原样展示）；匹配在归一化后的副本上做
  const raw = text.split("\n").map((l) => despace(l).trim()).filter(Boolean);
  const joined: string[] = [];
  for (const l of raw) {
    const prev = joined[joined.length - 1];
    // 上一行是短标题（「二、功能使用频率」）、或本行自己就是新条目 / 新标题时，不接
    const prevIsHeading = prev !== undefined && prev.length <= 16 && !/[，。；：]/.test(prev);
    const latinHeader = /^[A-Za-z][A-Za-z0-9 -]*$/.test(prev ?? "");
    const startsItem = MARK.test(l) || SECTION_MARK.test(l) || GROUP_CN.test(l) || KNOWN.test(l) || TABLE_ROW.test(l) || isLabelled(l) || latinHeader;
    if (prev !== undefined && !TERMINAL.test(prev) && !prevIsHeading && !startsItem) joined[joined.length - 1] = prev + l;
    else joined.push(l);
  }
  return joined.map((raw) => {
    const numbered = MARK.test(raw);
    const body = raw.replace(MARK, "").trim();
    const m = splitLabel(body);
    return { raw, numbered, body, label: m?.label ?? null, rest: m?.rest ?? null };
  });
}

const rule = (need: number | null, perPoint: number | null, max: number | null, text: string): Rule => ({ need, perPoint, max, text });

/** 答题卷栏位文字里的规则：「每正确回答1个规范点得1分，最高得2分」「答对3条以上正确得1分」 */
function sheetRule(field: string): Rule | null {
  const per = /每正确回答\s*\d+\s*[个条]?[^，,]*?得\s*(\d+)\s*分/.exec(field);
  const max = /最高得?\s*(\d+)\s*分/.exec(field);
  const above = /答对\s*(\d+)\s*条以上/.exec(field);
  if (per || max) return rule(above ? Number(above[1]) : null, per ? Number(per[1]) : null, max ? Number(max[1]) : null, field);
  if (above) return rule(Number(above[1]), null, 1, field);
  return null;
}

/** 参考答案里的规则说明：「（答对 2 点即可）」「（仅需回答 3 个优化方向和对应解决方案）」 */
function refRule(s: string): { need: number; text: string } | null {
  const m = /[（(]((?:答对|仅需回答)\s*(\d+)\s*[个条点][^）)]*)[）)]/.exec(s);
  return m ? { need: Number(m[2]), text: m[1] } : null;
}

/** 要点原文里的参考数值（3.1.x 分析报告用）：带小数点的、≥100 的整数、或带着「约 / 左右 / 平均」的两位整数；时间、日期里的不算 */
function refNumbers(s: string): number[] {
  const out: number[] = [];
  for (const m of s.matchAll(/(?<![\d:：\-/.])(\d+(?:\.\d+)?)(?![\d:：%])/g)) {
    const v = Number(m[1]);
    const around = s.slice(Math.max(0, m.index - 6), m.index + m[0].length + 3);
    if (m[1].includes(".") || v >= 100 || (v >= 10 && /约|左右|平均/.test(around))) out.push(v);
  }
  return [...new Set(out)];
}

function makePoint(label: string | null, ref: string, extra: Partial<Point> = {}): Point {
  // 要点名里的括注（「下午（13:00-18:00）时间段」的时间段）不进关键词
  const name = label?.replace(/[（(][^）)]*[）)]/g, "").trim();
  const keys = [...new Set([...(name ? keyTerms(name, 4, keepUnknown) : []), ...keyTerms(ref, 8, keepUnknown)])].slice(0, 8);
  const numbers = refNumbers(ref);
  return { label, ref, keys, ...(numbers.length ? { numbers } : {}), ...extra };
}

/** 「训练集得分: 0.826001578671067」→ 数值型要点；等号右端不是单个数时返回 null */
function metricPoint(label: string, rest: string, decimals: number): Point | null {
  const head = rest.split(/[\s,]+/)[0].replace(/[。；;]$/, "");
  return NUMBER.test(head) ? makePoint(label, `${label}: ${head}`, { number: { value: Number(head), decimals } }) : null;
}

const emptySection = (id: string, title: string, intro = ""): Section => ({ id, title, intro, groups: [], rule: null, note: null });

/** 往一个小题里逐行填要点。小标题开新分组；「标签：内容」成要点；带编号的短标题等着后面的段落当正文 */
function itemSink(section: Section, decimals?: number) {
  let pending: { label: string; body: string[] } | null = null;
  const cur = (): Group => {
    const g = section.groups[section.groups.length - 1];
    if (g) return g;
    section.groups.push({ title: null, points: [] });
    return section.groups[section.groups.length - 1];
  };
  /** 空分组接上新标题（「引入更先进的机器学习算法：」+「实施步骤：」），否则另起一组 */
  const heading = (title: string) => {
    const g = cur();
    if (g.title && g.points.length === 0) g.title = `${g.title} · ${title}`;
    else if (!g.title || g.title !== title) section.groups.push({ title, points: [] });
  };
  const add = (p: Point) => cur().points.push(p);
  /** 编号短标题后面跟了不止一段 → 当作分组，每段是一条要点；只有一段 → 合成一条带正文的要点 */
  const flush = () => {
    if (!pending) return;
    const { label, body } = pending;
    pending = null;
    if (body.length >= 2) {
      heading(label);
      for (const text of body) add(makePoint(null, text));
    } else add(makePoint(label, [label, ...body].join("\n")));
  };
  return {
    flush,
    add(p: Point) {
      flush();
      add(p);
    },
    line(l: Line, next?: Line) {
      const isParagraph = l.label === null && !l.numbered;
      if (pending && isParagraph) {
        pending.body.push(l.raw);
        return;
      }
      // 等不到正文的编号短标题是分组标题（「1 特征工程：」后面跟的是「增加更多相关特征：…」）
      if (pending && pending.body.length === 0) {
        const title = pending.label;
        pending = null;
        heading(title);
      } else flush();
      const shortTitle = l.label === null && !/[，。；：]/.test(l.body) && l.body.length <= 18;
      // 「一、用户活动模式」带编号也是小标题
      const isHeading =
        GROUP_CN.test(l.raw) ||
        (!l.numbered &&
          (KNOWN.test(l.body) ||
            (l.label !== null && l.rest === "") ||
            (shortTitle && next !== undefined && (next.numbered || isLabelled(next.body)))));
      if (isHeading) return heading(l.body.replace(GROUP_CN, "").replace(/[：:]$/, "").trim());
      if (l.numbered && l.label !== null && l.rest === "") {
        pending = { label: l.label, body: [] };
        return;
      }
      if (l.label !== null && l.rest !== null) {
        // 「优化方案包括：……」「主要原因包括：……」这类标签只是引语，不当作要点的名字
        const generic = /(包括|如下|为)$/.test(l.label);
        return add((decimals && metricPoint(l.label, l.rest, decimals)) || makePoint(generic ? null : l.label, l.body));
      }
      // 「1. 数据处理策略调整」后面紧跟条目 → 分组标题；「7. 数据清洗和标注规范文档」后面没有 → 自成一条要点
      if (l.numbered && shortTitle && next !== undefined && (next.numbered || isLabelled(next.body))) return heading(l.body);
      add(makePoint(null, l.body));
    },
  };
}

/** 代码题的参考答案前半段是代码，简答部分从固定标记开始 */
const START: Record<string, RegExp> = { "2.1": /（2）/, "2.2": /^[（(]2[）)]/m, "3.2": /^人机交互/m };
/** 找不到标记说明这道题没有官方的简答参考（返回 null） */
const shortText = (q: string): string | null => {
  const text = ANSWERS[q] ?? "";
  const re = START[q.slice(0, 3)];
  if (!re) return text || null;
  const m = re.exec(text);
  return m ? text.slice(m.index) : null;
};

const cleanTitle = (s: string) => s.replace(/[（(][^）)]*[）)]/g, "").replace(/[:：]$/, "").trim();

// ── 各题型的拼装 ────────────────────────────────────────────────────────────

/** 1.2.x / 3.2.x：按「（1）（2）」分小题；3.2.x 没有小题标记，开头那句总标题就是唯一的一栏 */
function assembleFlow(q: string, lines: Line[], fields: string[]): { note: string | null; sections: Section[] } {
  const sections: Section[] = [];
  let sink: ReturnType<typeof itemSink> | null = null;
  // sink 由 open 返回后再赋值：在闭包里赋值的话，TS 会一直把它当成 null
  const open = (field: string, intro: string) => {
    const ref = refRule(intro);
    const sheet = sheetRule(field);
    const sec = emptySection(`${q}-${sections.length + 1}`, field ? field.replace(/[（(][^）)]*[）)]\s*$/g, "").trim() : cleanTitle(intro), intro);
    sec.rule = sheet ? { ...sheet, need: sheet.need ?? ref?.need ?? null } : ref ? rule(ref.need, null, null, ref.text) : null;
    sec.note = ref?.text ?? null;
    sections.push(sec);
    return itemSink(sec);
  };
  for (const [i, l] of lines.entries()) {
    if (SECTION_MARK.test(l.raw)) {
      sink?.flush();
      sink = open(fields[sections.length] ?? "", l.raw.replace(SECTION_MARK, "").trim());
      continue;
    }
    if (!sink) {
      // 3.2.x：没有「（1）」标记，开头那句总标题就是这一栏的题目要求
      const asIntro = l.label !== null && l.rest === "";
      sink = open(fields[0] ?? "", asIntro ? l.raw : "");
      if (asIntro) continue;
    }
    sink.line(l, lines[i + 1]);
  }
  sink?.flush();
  return { note: null, sections };
}

/** 2.1.x：「数据清洗规范（答对 2 点即可）」+ 编号条目，一块对应答题卷的一栏 */
function assembleStandards(q: string, lines: Line[], fields: string[]): { note: string | null; sections: Section[] } {
  const sections: Section[] = [];
  let sink: ReturnType<typeof itemSink> | null = null;
  for (const [i, l] of lines.entries()) {
    const block = /^([^（(]+)[（(]([^）)]*答对[^）)]*)[）)]\s*$/.exec(l.raw);
    const bare = !l.numbered && l.label === null && l.raw.length <= 12 && lines[i + 1]?.numbered;
    if (block || bare) {
      const title = (block?.[1] ?? l.raw).trim();
      const previous = sections[sections.length - 1];
      // 2.1.5：参考答案把标注规范写成先后两块，并入同一栏
      if (previous && previous.title.includes(title)) continue;
      sink?.flush();
      const field = fields[sections.length] ?? "";
      const sheet = sheetRule(field);
      const ref = block ? refRule(l.raw) : null;
      const sec = emptySection(`${q}-${sections.length + 1}`, sheet?.text ?? title, "数据清洗和标注规范");
      sec.rule = sheet ? { ...sheet, need: sheet.need ?? ref?.need ?? null } : ref ? rule(ref.need, 1, null, ref.text) : null;
      sec.note = ref?.text ?? null;
      sections.push(sec);
      sink = itemSink(sec);
      continue;
    }
    sink?.line(l, lines[i + 1]);
  }
  sink?.flush();
  return { note: null, sections };
}

/** 2.2.x：模型说明行 +「模型性能 / 错误分析 / 改进建议」三栏 */
function assembleModel(q: string, lines: Line[], fields: string[]): { note: string | null; sections: Section[] } {
  const sections: Section[] = [];
  let sink: ReturnType<typeof itemSink> | null = null;
  let note: string | null = null;
  let decimals = 3;
  let columns: string[] = [];
  for (const [i, l] of lines.entries()) {
    const spec = /[（(]说明[:：]([^）)]*)[）)]/.exec(l.raw);
    if (spec) {
      note = l.raw;
      const d = /小数点后\s*第?\s*(一|二|三|两|\d)\s*位/.exec(spec[1])?.[1];
      decimals = d ? Number("一二三".indexOf(d) + 1) || Number(d) : 3;
      if (/^模型性能/.test(l.raw)) {
        sink?.flush();
        const field = fields.find((f) => /模型性能/.test(f)) ?? "模型性能";
        sections.push(emptySection(`${q}-${sections.length + 1}`, field, "模型性能"));
        sink = itemSink(sections[sections.length - 1], decimals);
        columns = [];
      }
      continue;
    }
    if (["模型性能", "错误分析", "改进建议"].includes(l.body)) {
      sink?.flush();
      const field = fields.find((f) => f.replace(/^\d[、.]\s*/, "") === l.body) ?? l.body;
      sections.push(emptySection(`${q}-${sections.length + 1}`, field, l.body));
      sink = itemSink(sections[sections.length - 1], decimals);
      columns = [];
      continue;
    }
    if (!sink) continue;
    const table = /^([01])[（(]([^）)]{2,20})[）)]\s+((?:\d+(?:\.\d+)?\s*){3,6})$/.exec(l.raw);
    if (table) {
      const values = table[3].trim().split(/\s+/);
      values.forEach((v, k) => sink!.add(metricPoint(`类别 ${table[1]}（${table[2]}）· ${columns[k] ?? `指标${k + 1}`}`, v, decimals)!));
      continue;
    }
    if (/^[A-Za-z][A-Za-z0-9 -]*$/.test(l.raw)) {
      columns = l.raw.split(/\s+/);
      continue;
    }
    if (l.label !== null && l.rest !== null) {
      const m = metricPoint(l.label, l.rest, decimals);
      if (m) {
        sink.add(m);
        continue;
      }
    }
    sink.line(l, lines[i + 1]);
  }
  sink?.flush();
  return { note, sections };
}

/** 3.1.x：「（1）分析报告」按「一、二、三」分组；「（2）」每条优化方向连同解决方案合成一个要点 */
function assembleReport(q: string, lines: Line[], fields: string[]): { note: string | null; sections: Section[] } {
  const sections: Section[] = [];
  let sink: ReturnType<typeof itemSink> | null = null;
  let direction: { label: string; body: string[] } | null = null;
  const flushDirection = () => {
    if (direction) sink!.add(makePoint(direction.label, [`优化方向：${direction.label}`, ...direction.body].join("\n")));
    direction = null;
  };
  for (const [i, l] of lines.entries()) {
    if (SECTION_MARK.test(l.raw)) {
      flushDirection();
      sink?.flush();
      const intro = l.raw.replace(SECTION_MARK, "").trim();
      const field = fields.find((f) => intro.startsWith(f.replace(/[（(].*$/, ""))) ?? cleanTitle(intro);
      const ref = refRule(intro);
      const sheet = sheetRule(field);
      const sec = emptySection(`${q}-${sections.length + 1}`, sheet?.text ?? cleanTitle(field), intro);
      sec.rule = sheet ?? (ref ? rule(ref.need, null, null, ref.text) : null);
      sec.note = ref?.text ?? null;
      sections.push(sec);
      sink = itemSink(sec);
      continue;
    }
    if (!sink) continue;
    if (/优化方向/.test(sections[sections.length - 1].title) || /优化方向/.test(sections[sections.length - 1].intro)) {
      const title = l.body.replace(/^优化方向\s*\d{0,2}\s*[.、：:]?\s*/, "").replace(/[：:]$/, "").trim();
      if (/^优化方向/.test(l.raw) || (l.numbered && title && !/[，。；]/.test(title) && title.length <= 30)) {
        flushDirection();
        direction = { label: title, body: [] };
      } else if (direction) direction.body.push(l.raw);
      continue;
    }
    sink.line(l, lines[i + 1]);
  }
  flushDirection();
  sink?.flush();
  return { note: null, sections };
}

const MODE: Record<string, (q: string, lines: Line[], fields: string[]) => { note: string | null; sections: Section[] }> = {
  "1.2": assembleFlow,
  "2.1": assembleStandards,
  "2.2": assembleModel,
  "3.1": assembleReport,
  "3.2": assembleFlow,
};

const out: Record<string, { note: string | null; sections: Section[] }> = {};
const report: string[] = [];
for (const q of Object.keys(ANSWERS).sort()) {
  const mode = MODE[q.slice(0, 3)];
  const over = OVERRIDES[q];
  const text = shortText(q);
  // 有官方简答参考的按题型解析；没有的（3.2.5 第 2 题）只带人工整理的非官方栏
  if (!mode || (!text && !over?.extra)) continue;
  let note: string | null = null;
  let sections: Section[] = [];
  if (text) {
    if (DOCS[q]?.kind !== "sheet") continue;
    ({ note, sections } = mode(q, toLines(text), DOCS[q].fields));
  }
  for (const s of sections) {
    for (const g of s.groups) {
      g.points = g.points.filter((p) => !(over?.drop ?? []).some((d) => p.label === d || p.ref.startsWith(d)));
      for (const p of g.points) {
        const hit = Object.entries(over?.keys ?? {}).find(([k]) => p.label === k || p.ref.startsWith(k));
        if (hit) p.keys = hit[1];
      }
    }
    s.groups = s.groups.filter((g) => g.points.length > 0);
  }
  out[q] = { note: over?.note ?? note, sections: [...sections, ...(over?.extra ?? [])] };

  report.push(`# ${q}${note ? `  〔${note}〕` : ""}`);
  for (const s of out[q].sections) {
    report.push(`  ■ ${s.id} ${s.title}${s.unofficial ? "（非官方）" : ""}${s.intro ? ` ｜ ${s.intro.slice(0, 60)}` : ""}`);
    if (s.rule) report.push(`    规则：需 ${s.rule.need ?? "—"} · 每点 ${s.rule.perPoint ?? "—"} · 上限 ${s.rule.max ?? "—"}${s.note ? `  〔${s.note}〕` : ""}`);
    for (const g of s.groups) {
      if (g.title) report.push(`    ▸ ${g.title}`);
      for (const p of g.points) {
        const label = p.label ? `【${p.label}】` : "";
        const num = p.number ? ` ＝${p.number.value}（${p.number.decimals} 位小数）` : p.numbers ? `  数值 ${p.numbers.join("/")}` : "";
        report.push(`      ${label}${p.ref.replace(/\n/g, " ⏎ ").slice(0, 90)}${num}`);
        report.push(`         关键词：${p.keys.join(" / ")}`);
      }
    }
  }
}

writeFileSync(
  join(ROOT, "src/data/practicalPoints.json"),
  JSON.stringify(
    {
      meta: {
        source: "src/data/practicalAnswers.json（官方参考答案）+ <题号>.docx 答题卷栏位",
        generatedBy: "scripts/practical/build-points.ts（关键词初稿自动提取，人工修订见 scripts/practical/points-overrides.json）",
        note: "section = 答题卷的一栏；rule = 官方评分口径（need 答对几条即可 / perPoint 每点分值 / max 该栏上限），没有写明规则的小题只统计覆盖了几条、不估分；number = 需按小数位核对的数值；unofficial = 官方未给参考答案",
      },
      points: out,
    },
    null,
    1,
  ) + "\n",
);
const count = Object.values(out).flatMap((o) => o.sections).flatMap((s) => s.groups).flatMap((g) => g.points).length;
console.log(`✓ practicalPoints.json：${Object.keys(out).length} 题 / ${Object.values(out).flatMap((o) => o.sections).length} 栏 / ${count} 条要点`);
console.log(report.join("\n"));
