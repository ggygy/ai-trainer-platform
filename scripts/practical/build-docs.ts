// 答题卷与填空模板：素材目录里的 34 个 docx → 应用内可渲染的结构。
// 运行：npx tsx scripts/practical/build-docs.ts [--materials <素材目录>]   （依赖 macOS textutil，生成物入库后 CI 不需要再跑）
//  - 4.x：大纲 / 方案模板，下划线空位（5 个）转成行内标记 ⟦n⟧，并从参考答案里对齐出每空的参考写法与识别关键词
//  - 其余：官方答题卷的字段清单（界面在简答区上方提示「答题卷要填哪几项」）
// 输出：src/data/practicalDocs.json
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { plain } from "../../src/lib/text";
import { allTerms, keyTerms, unknownCounts } from "../../src/lib/shortanswer/keys.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const MATERIALS = argv.includes("--materials") ? argv[argv.indexOf("--materials") + 1] : join(ROOT, "../人工智能训练师三级上网素材");
const ANSWERS = JSON.parse(readFileSync(join(ROOT, "src/data/practicalAnswers.json"), "utf8")).answers as Record<string, string>;

/** 没有词表背书的未知词，至少要在两道题的参考答案里出现过才留作关键词 */
const CORPUS = unknownCounts(Object.values(ANSWERS));
const keepUnknown = (term: string) => (CORPUS.get(term) ?? 0) >= 2;

/** 填空题每空分值与题组总分（4.1 / 4.2 各 5 抽 1、共 5 分、每卷 5 空） */
const FILL_SCORE = { per: 1, total: 5 };

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
const squash = (s: string) => s.replace(/\s+/g, "");

type Block = { t: "h" | "p" | "li"; x: string };

/** docx → 段落序列：整段加粗的是标题；下划线空位（textutil 标成 span.s1）依次替换为 ⟦n⟧ */
function parseBlocks(q: string): { intro: string; blocks: Block[]; blanks: number } {
  const html = execFileSync("textutil", ["-convert", "html", "-stdout", join(MATERIALS, q, `${q}.docx`)], { encoding: "utf8" });
  const body = html.slice(html.indexOf("<body>"));
  const blocks: Block[] = [];
  let blanks = 0;
  for (const m of body.matchAll(/<(p|li)[^>]*>([\s\S]*?)<\/\1>/g)) {
    const inner = m[2];
    const heading = /^\s*<b>/.test(inner) && /<\/b>\s*$/.test(inner);
    let text = inner.replace(/<span class="s1">[\s\S]*?<\/span>\s*<\/span>/g, () => `⟦${++blanks}⟧`);
    text = decode(text.replace(/<[^>]+>/g, "")).replace(/\s*\n\s*/g, "").replace(/[ \t]{2,}/g, " ").trim();
    if (text) blocks.push({ t: heading ? "h" : (m[1] === "li" ? "li" : "p"), x: text });
  }
  return { intro: blocks[0]?.x ?? "", blocks: blocks.slice(1), blanks };
}

/**
 * 4.1.x：空位在「学习目标：⟦n⟧」上。模板与参考答案同构——每个模块的标题下一行就是学习目标，
 * 先按标题文字找（忽略空格），找不到（参考答案标题有笔误，如「常用数据清洗工具简」）就按模块顺序对应。
 */
function fillsForOutline(blocks: Block[], refLines: string[]): { fills: (string | null)[]; byOrder: number[]; own: string[] } {
  const modules: { heading: string; blanks: number[] }[] = [];
  blocks.forEach((b, i) => {
    const goal = blocks[i + 1]?.x ?? "";
    const m = [...goal.matchAll(/⟦(\d+)⟧/g)].map((x) => Number(x[1]));
    if (b.t === "h" && m.length) modules.push({ heading: b.x, blanks: m });
  });
  const refModules = refLines.flatMap((l, i) => (i > 0 && /^学习目标[:：]/.test(l.trim()) ? [{ heading: refLines[i - 1].trim(), goal: l.trim() }] : []));
  const fills: (string | null)[] = [];
  const own: string[] = [];
  const byOrder: number[] = [];
  modules.forEach((mod, k) => {
    const exact = refModules.find((r) => squash(r.heading) === squash(mod.heading));
    const hit = exact ?? refModules[k];
    if (!exact) byOrder.push(...mod.blanks);
    for (const n of mod.blanks) {
      fills[n - 1] = hit ? hit.goal.replace(/^学习目标[:：]\s*/, "") : null;
      own[n - 1] = mod.heading;
    }
  });
  return { fills, byOrder, own };
}

/** 去掉全部空白后的参考答案，外加每个字符在原文里的位置与「是否行首」 */
function squashIndex(s: string): { sq: string; bol: boolean[] } {
  let sq = "";
  const bol: boolean[] = [];
  let atBol = true;
  for (const ch of s) {
    if (/\s/.test(ch)) {
      if (ch === "\n") atBol = true;
      continue;
    }
    sq += ch;
    bol.push(atBol);
    atBol = false;
  }
  return { sq, bol };
}

/**
 * 4.2.x：空位嵌在条目里。两种形态——
 *  值空位「数据清洗与预处理：⟦n⟧。」：标签要落在参考答案的行首（避免匹配到句中同样的字），取到句号为止
 *  标签空位「⟦n⟧：对标注员进行专业培训……」：用后面的说明定位，回到行首取标签
 */
// 值空位前面只有一个短语时（「清洗：⟦n⟧。」），这个短语就是该空的条目标签；嵌在长句里的空位没有标签
const LABEL = /^[^，。；：:]{1,14}$/;
function fillsForInline(blocks: Block[], ref: string): { fills: (string | null)[]; own: string[] } {
  const { sq, bol } = squashIndex(ref);
  const fills: (string | null)[] = [];
  const own: string[] = [];
  let cursor = 0;
  for (const b of blocks) {
    const m = /^(.*?)⟦(\d+)⟧(.*)$/.exec(b.x);
    if (!m) continue;
    const [, pre, n, post] = m;
    const p = squash(pre);
    const q = squash(post);
    let start = -1;
    let end = -1;
    if (p) {
      for (let i = cursor; (i = sq.indexOf(p, i)) >= 0; i++) {
        if (bol[i]) {
          start = i + p.length;
          break;
        }
      }
      if (start >= 0) end = q ? sq.indexOf(q, start) : sq.length;
    } else {
      const j = sq.indexOf(q, cursor);
      if (j >= 0) {
        end = j;
        start = j;
        while (start > 0 && !bol[start]) start--;
      }
    }
    if (start >= 0 && end > start && !/[。：]/.test(sq.slice(start, end))) {
      fills[Number(n) - 1] = sq.slice(start, end);
      cursor = end;
    } else fills[Number(n) - 1] = null;
    own[Number(n) - 1] = p && LABEL.test(p) ? p : "";
  }
  return { fills, own };
}

/** 两段文字的字二元组 Dice 相似度（0~1），用来找「句式几乎一样」的另一空 */
function alike(a: string, b: string): number {
  const grams = (s: string) => new Set([...s].map((_, i, all) => all.slice(i, i + 2).join("")).filter((g) => g.length === 2));
  const x = grams(a);
  const y = grams(b);
  let both = 0;
  for (const g of x) if (y.has(g)) both++;
  return x.size + y.size ? (2 * both) / (x.size + y.size) : 0;
}
/** 相似度到这个程度算「句式几乎一样」 */
const TWIN = 0.5;

/**
 * 每空的「区分词」：这一空的小节标题 / 条目标签 + 参考写法里出现、别的空没有的词。
 * 同一份模板里各空的参考句式常常一模一样，只差这个（「图像数据标注」 vs 「视频数据标注」）；
 * 答案里一个区分词都没有时，匹配只能给到「可能已覆盖」。
 * 有句式几乎一样的另一空时，以它为准（Matplotlib 与 Plotly 两空各有一半的词跟第三空重合，按「全体唯一」会一个区分词都剩不下）。
 */
function distinguishing(own: string[], fills: (string | null)[]): { must: string[]; twin: number }[] {
  const texts = own.map((o, i) => plain(`${o} ${fills[i] ?? ""}`).toLowerCase());
  const squeezed = texts.map((t) => t.replace(/\s+/g, ""));
  return texts.map((t, i) => {
    let twin = -1;
    let best = TWIN;
    squeezed.forEach((o, j) => {
      if (j !== i && alike(squeezed[i], o) > best) {
        best = alike(squeezed[i], o);
        twin = j;
      }
    });
    const others = twin >= 0 ? [texts[twin]] : texts.filter((_, j) => j !== i);
    return { must: allTerms(t).filter((term) => !others.some((o) => o.includes(term))), twin };
  });
}

const docs: Record<string, object> = {};
const report: string[] = [];
for (const q of readdirSync(MATERIALS).sort()) {
  if (!/^\d\.\d\.\d$/.test(q) || !existsSync(join(MATERIALS, q, `${q}.docx`))) continue;
  const { intro, blocks, blanks } = parseBlocks(q);
  if (blanks > 0) {
    const ref = ANSWERS[q] ?? "";
    const refLines = ref.split("\n").map((l) => l.trim()).filter(Boolean);
    const isOutline = blocks.every((b) => !/⟦\d+⟧/.test(b.x) || /^学习目标[:：]/.test(b.x));
    const located = isOutline ? fillsForOutline(blocks, refLines) : { ...fillsForInline(blocks, ref), byOrder: [] };
    const { fills, byOrder } = located;
    const pick = distinguishing(located.own, fills);
    const must = pick.map((p) => p.must);
    docs[q] = {
      kind: "template",
      intro,
      blocks,
      score: FILL_SCORE,
      fills: fills.map((f, i) => ({ ref: f, keys: f ? keyTerms(f, 6, keepUnknown) : [], ...(must[i].length ? { must: must[i] } : {}) })),
      context: blocks.filter((b) => /⟦\d+⟧/.test(b.x)).map((b) => b.x),
    };
    report.push(`# ${q}  ${blanks} 空  ${isOutline ? "大纲填空" : "句中填空"}`);
    fills.forEach((f, i) => {
      const mark = f ? (byOrder.includes(i + 1) ? "≈" : "✓") : "✗";
      report.push(`  ${mark} ${i + 1}. ${f ?? "（未对齐）"}`);
      const hint = pick[i].twin >= 0 ? `（与第 ${pick[i].twin + 1} 空句式相近）` : "";
      const words = must[i].length ? `区分词：${must[i].join(" / ")}` : "⚠ 没有区分词";
      if (f) report.push(`       关键词：${keyTerms(f, 6, keepUnknown).join(" / ")}    ${words}${hint ? `    ${hint}` : ""}`);
    });
  } else {
    const txt = execFileSync("textutil", ["-convert", "txt", "-stdout", join(MATERIALS, q, `${q}.docx`)], { encoding: "utf8" });
    const fields = txt
      .split("\n")
      .map((l) => l.replace(/^[\s•]+/, "").trim())
      .filter((l, i, arr) => l && !(i === 0 && arr[0] === l) && !/^请勿修改答题卷/.test(l));
    docs[q] = { kind: "sheet", intro, fields };
    report.push(`# ${q}  答题卷 ${fields.length} 项：${fields.slice(0, 6).join(" | ")}`);
  }
}

writeFileSync(
  join(ROOT, "src/data/practicalDocs.json"),
  JSON.stringify(
    {
      meta: {
        source: "人工智能训练师三级上网素材/<题号>/<题号>.docx（官方答题卷 / 填空模板）",
        generatedBy: "scripts/practical/build-docs.ts",
        note: "template = 含 5 个下划线空位的模板（blocks 里的 ⟦n⟧ 是第 n 个空位；fills[n-1] 是该空的参考写法、识别关键词 keys、区分词 must——答案里一个区分词都没有时至多算「可能已覆盖」）；sheet = 官方答题卷要填的字段",
      },
      docs,
    },
    null,
    1,
  ) + "\n",
);
console.log(`✓ practicalDocs.json：${Object.keys(docs).length} 份 docx（填空模板 ${Object.values(docs).filter((d) => (d as { kind: string }).kind === "template").length} 份）`);
console.log(report.join("\n"));
