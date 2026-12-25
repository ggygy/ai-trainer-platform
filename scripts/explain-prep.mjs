// 理论题解析第一步：把 900 题按章节分批导出到 /tmp/atp-explain/in/，供并行子代理逐题写解析。
// 每批带上所涉章节的讲义正文与官方细目点作为事实依据；撰写规范（PROMPT）写在同目录的 PROMPT.md。
// 第二步由子代理写 /tmp/atp-explain/out/batch-N.json（写完跑 scripts/explain-check.mjs N 自检），
// 第三步 scripts/explain-merge.mjs 校验合并入库。
// 用法：node scripts/explain-prep.mjs（重新分批，in/ 下的旧文件先清掉）
import { readFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";

// 撰写规范：原样写到 /tmp/atp-explain/in/PROMPT.md，每个子代理写之前先读它。
// 解析在界面上是纯文本（仓库没有 Markdown 渲染），所以这里一并约定不用 Markdown、不换行。
const PROMPT = `# 理论题解析撰写规范

你在给「人工智能训练师（三级）」考证的考生讲题。逐题为输入文件里的每道题写解析，输出一个 JSON 数组。

## 输入（/tmp/atp-explain/in/batch-N.json）
- chapters：本批题目涉及的章节，各带讲义正文 body 与官方细目点 points。解析的事实依据优先取自这里，术语也以讲义为准。
- questions：题目列表。每题有 type（judge 判断 / single 单选 / multi 多选）、id、stem、options（[字母, 文本] 的数组，判断题没有）、
  ref（参考答案 a 与置信度 c）、official（true 表示官方卷里有同一题、答案有官方背书）、chapter（所属章节代码，未打标的题为 null）。

## 输出（/tmp/atp-explain/out/batch-N.json，N 与输入相同）
UTF-8 的 JSON 数组，题目顺序与输入一致，每题一个对象、不多不少：

  {"type":"single","id":12,"why":"……","opts":{"A":"……","B":"……","D":"……"}}

- why：必填。
- opts：单选、多选必填；判断题不要这个字段。
- doubt：仅当你有把握认为参考答案有误时才加（见下）。
文件里只有这个数组：不要注释、不要说明文字、不要 Markdown 代码围栏。

## 写 why
- 2–4 句（按句号算）、总共不超过 150 个汉字，一段话，不换行。
- 直接讲正确答案为什么对、这题考的是什么、判断的关键在哪。像老师讲课那样口语化，先给结论再说原因。
- 不要以「正确答案是 X」「本题选 X」这类话开头或收尾——答案在界面上单独显示，这里只讲原因。
  需要点到某个选项时写选项的内容而不是字母，例如：「一定职业」才是狭义职业道德的范围。
- 解析是 AI 生成的，不要拿「官方」给自己背书：不写「官方口径」「官方原文」「官方配对」，也不写「官方排除」「官方没这样搭配」——
  这是拿答案当理由，没有讲原因。依据讲义时写「讲义里」，并直接说清为什么对、为什么错；通行的定义直接陈述就行（题目本身在问某个官方标准时除外）。
- 判断题答 ×：说清楚原题错在哪，并写出正确的说法（「应为……」「……才是……」）。
- 多选题：说明入选的这几项共同满足什么标准、不该选的那几项问题出在哪（概括地说，逐条放在 opts 里）。
- 数字、条文、分类（「四项」「三种」）要准确：讲义里有的以讲义为准，讲义没有的用行业通识，拿不准的不要写具体数字。

## 写 opts
- 每个选项一条，键是字母，值是一句话（不超过 60 个汉字），不换行。
- 正确的选项：说它对在哪（可以很短）；错误的选项：说它错在哪，必要时给出正确表述。
- 单选题：错误的选项必须都有，正确的那个可以省略（界面已经高亮），也可以给一句。
- 多选题：每个选项都要有。
- 不要用「正确」「错误」「√」「×」这类判断词开头——界面已经用 ✓ / × 标出对错，直接写原因。
- 不要只把选项原文复述一遍（「A 是职业活动」不算解析）。

## 文字
- 中文；术语与讲义保持一致；需要强调的关键词用「」标出。
- 纯文本：不要用 Markdown（星号、井号、以减号开头的列表、反引号），不要用 emoji，不要换行。
- 英文术语保留原文（如 Pipeline、AUC），首次出现时可以用中文解释。
- 字符串里的英文双引号要转义；中文内容请用「」，避免这个问题。

## doubt
动笔前先自己独立判断一遍。如果你有把握参考答案是错的：照常按参考答案写解析（界面以参考答案为准），
另加一个字段 "doubt":"我认为应为 B：……"，写明你的答案和理由。official 为 true 的题有官方答案背书，不要写 doubt。没有把握就不要写。

## 写完自查
- 条数与输入一致，type、id 一一对应。
- 整个文件能被 JSON.parse 解析。
- 在仓库根目录跑 node scripts/explain-check.mjs N（N 是批号）：「问题」必须为 0，「提醒」逐条看——偏长的压缩一下，
  「自称官方」「以判断词开头」「why 里出现选 X」的改掉。
`;

const root = new URL("../", import.meta.url);
const load = (p) => JSON.parse(readFileSync(new URL(`src/data/${p}`, root), "utf8"));
const theory = load("theory.json");
const ai = load("aiAnswers.json");
const tags = load("questionTags.json");
const lessons = load("lessons.json");
const syllabus = load("syllabus.json");
const mock = load("mock190.json");

const TYPES = ["judge", "single", "multi"];
const MAX = 64; // 每批题数上限
const DIR = "/tmp/atp-explain";
const IN = `${DIR}/in`;
const OUT = `${DIR}/out`;

// 官方卷题在 900 题库中的指纹（与 review2-prep.mjs 同口径：题干归一化后相同即同题）
const norm = (s) =>
  s
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/，/g, ",")
    .replace(/：/g, ":")
    .trim();
const officialStems = new Set();
for (const t of TYPES) for (const q of mock[t]) officialStems.add(`${t}|${norm(q.stem)}`);

const chapters = syllabus.domains.flatMap((d) => d.chapters);
const chapterInfo = (c) => ({
  code: c.code,
  title: lessons.lessons[c.code].title,
  points: c.points,
  body: lessons.lessons[c.code].body,
});

// 按章节归堆（章节顺序同细目表），未打标的题排在最后
const piles = chapters.map((c) => ({ chapter: c, qs: [] }));
const untagged = { chapter: null, qs: [] };
for (const t of TYPES) {
  for (const q of theory[t]) {
    const code = tags[t][String(q.id)];
    const a = ai[t][String(q.id)];
    const row = { type: t, id: q.id, stem: q.stem, ref: a ? { a: a.a, c: a.c } : null, official: officialStems.has(`${t}|${norm(q.stem)}`), chapter: code ?? null };
    if (q.options) row.options = q.options;
    const pile = code ? (piles.find((p) => p.chapter.code === code) ?? untagged) : untagged;
    pile.qs.push(row);
  }
}

// 一堆超过上限就等分成几片；之后按顺序贪心装批，尽量不跨章
const units = [];
for (const pile of [...piles, untagged]) {
  if (!pile.qs.length) continue;
  const k = Math.ceil(pile.qs.length / MAX);
  const per = Math.ceil(pile.qs.length / k);
  for (let i = 0; i < k; i++) units.push({ chapter: pile.chapter, qs: pile.qs.slice(i * per, (i + 1) * per) });
}
const batches = [];
let cur = null;
for (const u of units) {
  if (cur && cur.qs.length + u.qs.length <= MAX) {
    cur.qs.push(...u.qs);
    if (u.chapter) cur.chapters.add(u.chapter);
  } else {
    cur = { qs: [...u.qs], chapters: new Set(u.chapter ? [u.chapter] : []) };
    batches.push(cur);
  }
}

rmSync(IN, { recursive: true, force: true });
mkdirSync(IN, { recursive: true });
mkdirSync(OUT, { recursive: true });

const chapterList = chapters.map((c) => `${c.code} ${lessons.lessons[c.code].title}`).join("\n");
const report = [];
let officialTotal = 0;
batches.forEach((b, i) => {
  const n = i + 1;
  // 同批内按题型、题号排，子代理可以按题型统一处理
  const qs = [...b.qs].sort((x, y) => (x.type === y.type ? x.id - y.id : TYPES.indexOf(x.type) - TYPES.indexOf(y.type)));
  const payload = { batch: n, chapters: [...b.chapters].map(chapterInfo), questions: qs };
  // 未打标的题没有章节可依：给出全部章节名，让解析知道考试范围
  if (!b.chapters.size) payload.syllabusChapters = chapterList;
  writeFileSync(`${IN}/batch-${n}.json`, JSON.stringify(payload, null, 1) + "\n");
  const byType = qs.reduce((m, q) => ((m[q.type] = (m[q.type] ?? 0) + 1), m), {});
  const scope = b.chapters.size ? [...b.chapters].map((c) => c.code).join("+") : "未打标";
  const official = qs.filter((q) => q.official).length;
  officialTotal += official;
  report.push(
    `batch-${n}: ${String(qs.length).padStart(3)} 题  ${scope}  ${JSON.stringify(byType)}  官方卷背书 ${official}`,
  );
});

writeFileSync(`${IN}/PROMPT.md`, PROMPT);
console.log(report.join("\n"));
console.log(`共 ${batches.reduce((s, b) => s + b.qs.length, 0)} 题（官方卷背书 ${officialTotal}）/ ${batches.length} 批 → ${IN}/`);
const done = existsSync(OUT) ? readdirSync(OUT).filter((f) => f.endsWith(".json")) : [];
console.log(`输出目录 ${OUT}/：已有 ${done.length} 个文件${done.length ? `（${done.join(" ")}）` : ""}`);
