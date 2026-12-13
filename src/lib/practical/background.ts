// 题目背景的排版：官方任务书里的情境说明。卡片标题写的是「官方原文」，所以这里只调整空白和分组，一个字都不改。
//
// 这些背景是从 PDF 提取的，分段、字段表、条目列表都被压成了一段用空格隔开的文字（1.1.x 的「PatientID: 患者ID Age: 年龄 …」、
// 3.2.x 的「1)加载…； 2)…；」、4.2.x 的「顾客行为分析：…。 库存优化：…。」全连在一起）。
// 显示时把能可靠认出来的结构还原出来；认不出来的原样输出——宁可不好看，也不乱断。
// 改了规则要跑 scripts/practical/grade-fixtures.ts 里「题目背景的排版」那组检查（40 道题逐字核对，没有丢字、加字、改字）。

/** 一段文字 */
export type BackgroundText = { kind: "text"; text: string };
/** 「…包含以下字段：」后面的字段表（1.1.x 的数据集说明）。引导句自己是一段文字，排在前面的 text 块里 */
export type BackgroundFields = { kind: "fields"; items: { name: string; colon: string; desc: string }[] };
/**
 * 「……包括：」后面的条目。带 1) 2) 编号的（marker）、带「标签：」的（label + colon），或者一句一条的；编号和冒号都留原文
 */
export type BackgroundList = { kind: "list"; items: { marker?: string; label?: string; colon?: string; text: string }[] };
export type BackgroundBlock = BackgroundText | BackgroundFields | BackgroundList;

/**
 * 这些句子在原文里是另起一行的（任务交代、模型说明、数据集说明），提取时被接到了上一段后面。
 * 前面有空格的一律另起一段；「现要求 / 现提供 / 我们提供 / 这里提供」即使紧贴在句号后面（提取时空格丢了）也另起一段；
 * 「你作为 / AI模型说明」紧贴句号时是接着上一句说的（1.1.5 开头），保持原样
 */
const NEW_PARAGRAPH = /\s(?=(?:你作为|现要求|现提供|我们提供|这里提供|AI ?模型说明))|(?<=。)(?=(?:现要求|现提供|我们提供|这里提供))/;
/** 字段表的引导句 */
const FIELDS_LEAD = /^(.*包含以下字段[：:])\s*(.*)$/;
/** 「字段名: 说明」：字段名是英文标识符，紧跟半角冒号 */
const FIELD = /(?:^|\s)([A-Za-z_][A-Za-z0-9_]*)\s*([：:])\s*/g;
/** 条目列表的引导句：「……包括：」「……如下：」「……为：」。后面凑不够三条就不当列表 */
const LIST_LEAD = /^(.*?(?:包括|如下|为)[：:])\s*(.*)$/;
/** 条目之间：句号或分号后面跟着空格 */
const ITEM_SPLIT = /(?<=[。；;])\s+/;
/** 「1)」「2）」这样的编号 */
const ORDERED = /^(\d+\s*[)）.、])\s*/;
/** 「标签：说明」：标签不长、中间没有空白，冒号可以是全角或半角 */
const LABELLED = /^([^\s：:]{2,16})([：:])(.*)$/;
const MIN_ITEMS = 3;

/** 引导句（「……包括：」「……包含以下字段：」）前面的叙述单独成段：lead 是「叙述。引导句：」时拆成两段 */
function pushLead(out: BackgroundBlock[], lead: string) {
  const at = lead.lastIndexOf("。");
  if (at < 0 || at === lead.length - 1) out.push({ kind: "text", text: lead });
  else out.push({ kind: "text", text: lead.slice(0, at + 1) }, { kind: "text", text: lead.slice(at + 1).trim() });
}

/** 一段条目归成哪一种列表 */
function toList(items: string[]): BackgroundList {
  const numbered = items.map((t) => ORDERED.exec(t));
  if (numbered.every((m) => m !== null)) return { kind: "list", items: items.map((t, i) => ({ marker: numbered[i]![1], text: t.slice(numbered[i]![0].length) })) };
  const labels = items.map((t) => LABELLED.exec(t));
  if (labels.every((m) => m !== null)) return { kind: "list", items: labels.map((m) => ({ label: m![1], colon: m![2], text: m![3].trim() })) };
  return { kind: "list", items: items.map((text) => ({ text })) };
}

function parseFields(rest: string): BackgroundFields["items"] {
  const found: { name: string; colon: string; start: number; end: number }[] = [];
  for (const m of rest.matchAll(FIELD)) found.push({ name: m[1], colon: m[2], start: m.index + (m[0].startsWith(" ") ? 1 : 0), end: m.index + m[0].length });
  // 第一个字段必须紧跟在引导句后面，中间夹着别的文字就不当字段表
  if (!found.length || found[0].start !== 0) return [];
  return found.map((f, i) => ({ name: f.name, colon: f.colon, desc: rest.slice(f.end, found[i + 1]?.start ?? rest.length).trim() }));
}

function parseParagraph(p: string, out: BackgroundBlock[]) {
  const fields = FIELDS_LEAD.exec(p);
  if (fields) {
    const items = parseFields(fields[2]);
    if (items.length >= MIN_ITEMS) {
      pushLead(out, fields[1]);
      out.push({ kind: "fields", items });
      return;
    }
  }
  let rest = p;
  // 一段里可能有前后两个列表（4.2.x：「目标包括：…」之后又是「业务需求包括：…」），所以循环着往后找
  for (let guard = 0; rest && guard < 10; guard++) {
    const m = LIST_LEAD.exec(rest);
    if (!m) break;
    const items = m[2] ? m[2].split(ITEM_SPLIT) : [];
    // 条目里又出现一句引导句，说明前一个列表到这儿就结束了
    let n = 0;
    while (n < items.length && !LIST_LEAD.test(items[n])) n++;
    if (n < MIN_ITEMS) break;
    pushLead(out, m[1]);
    out.push(toList(items.slice(0, n)));
    rest = items.slice(n).join(" ");
  }
  if (rest) out.push({ kind: "text", text: rest });
}

/** 把一段背景文字分成若干块。空白折叠成单个空格；所有块的文字拼起来与原文逐字相同（不计空白） */
export function layoutBackground(text: string): BackgroundBlock[] {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return [];
  const out: BackgroundBlock[] = [];
  for (const p of flat.split(NEW_PARAGRAPH)) if (p.trim()) parseParagraph(p.trim(), out);
  return out;
}
