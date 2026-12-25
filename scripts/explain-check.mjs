// 解析子代理的自检：写完 /tmp/atp-explain/out/batch-N.json 后跑 node scripts/explain-check.mjs N。
// 口径与 explain-merge.mjs 一致（条数、题型题号对应、why / opts 的有无与长度、换行、Markdown、官方卷题不得 doubt），
// 另外把规范里的软要求（150 字 / 60 字、判断词开头、自称官方）作为提醒打印。有问题退出码 1。
import { readFileSync } from "node:fs";

const n = process.argv[2];
if (!n) {
  console.error("用法：node scripts/explain-check.mjs <批号>");
  process.exit(2);
}
const inp = JSON.parse(readFileSync(`/tmp/atp-explain/in/batch-${n}.json`, "utf8"));
let out;
try {
  out = JSON.parse(readFileSync(`/tmp/atp-explain/out/batch-${n}.json`, "utf8"));
} catch (err) {
  console.error(`✗ 输出文件读不到或不是合法 JSON：${err.message}`);
  process.exit(1);
}
if (!Array.isArray(out)) {
  console.error("✗ 输出不是数组");
  process.exit(1);
}

const OFFICIAL_CLAIM = /官方|标准答案/; // 解析是 AI 生成的，不能拿「官方」背书；题目本身在问官方标准时会出现正常的「官方」，酌情判断
const MARKDOWN = /\*\*|^#\s|^-\s|`|\p{Extended_Pictographic}/u;
const bad = [];
const warn = [];
if (out.length !== inp.questions.length) bad.push(`条数 ${out.length} ≠ 输入 ${inp.questions.length}`);
const byKey = new Map(inp.questions.map((q) => [`${q.type}|${q.id}`, q]));
const seen = new Set();
for (const o of out) {
  const q = byKey.get(`${o?.type}|${o?.id}`);
  const tag = `${o?.type}#${o?.id}`;
  if (!q) {
    bad.push(`${tag}：输入里没有这一题`);
    continue;
  }
  if (seen.has(tag)) bad.push(`${tag}：重复`);
  seen.add(tag);
  const texts = [];
  if (typeof o.why !== "string" || o.why.trim().length < 8) bad.push(`${tag}：why 缺失或过短`);
  else {
    texts.push(["why", o.why]);
    if (o.why.length > 320) bad.push(`${tag}：why 太长（${o.why.length} 字）`);
    else if (o.why.length > 150) warn.push(`${tag}：why ${o.why.length} 字（规范 150 以内）`);
    if (/[\n\r\t]/.test(o.why)) bad.push(`${tag}：why 里有换行`);
    if (/(正确答案|本题)选\s*[A-E]/.test(o.why)) warn.push(`${tag}：why 里出现「选 X」`);
  }
  const letters = (q.options ?? []).map(([l]) => l);
  if (q.type === "judge") {
    if (o.opts) bad.push(`${tag}：判断题不该有 opts`);
  } else if (!o.opts || typeof o.opts !== "object") bad.push(`${tag}：缺 opts`);
  else {
    const right = new Set(q.ref.a.split(""));
    for (const l of letters) {
      const must = q.type === "multi" || !right.has(l); // 多选每项必写；单选错误的选项必写
      const v = o.opts[l];
      if (typeof v !== "string" || v.trim().length < 2) {
        if (must || v !== undefined) bad.push(`${tag}：opts 缺 ${l}`);
        continue;
      }
      texts.push([`opts.${l}`, v]);
      if (v.length > 150) bad.push(`${tag}：opts.${l} 太长`);
      else if (v.length > 60) warn.push(`${tag}：opts.${l} ${v.length} 字（规范 60 以内）`);
      if (/[\n\r\t]/.test(v)) bad.push(`${tag}：opts.${l} 里有换行`);
      if (/^(正确|错误|√|×)/.test(v)) warn.push(`${tag}：opts.${l} 以判断词开头`);
    }
    for (const l of Object.keys(o.opts)) if (!letters.includes(l)) bad.push(`${tag}：opts 多出不存在的选项 ${l}`);
  }
  for (const [what, s] of texts) {
    if (MARKDOWN.test(s)) bad.push(`${tag}：${what} 里有 Markdown / emoji`);
    const m = s.match(OFFICIAL_CLAIM);
    if (m) warn.push(`${tag}：${what} 自称官方「${m[0]}」`);
  }
  if (o.doubt && q.official) bad.push(`${tag}：官方卷背书的题不该有 doubt`);
}
for (const q of inp.questions) if (!seen.has(`${q.type}#${q.id}`)) bad.push(`${q.type}#${q.id}：没有输出`);

for (const w of warn) console.log(`提醒 ${w}`);
for (const b of bad) console.error(`✗ ${b}`);
console.log(`批次 ${n}：${out.length} 条，问题 ${bad.length}，提醒 ${warn.length}`);
const doubts = out.filter((o) => o.doubt);
if (doubts.length) console.log(`doubt ${doubts.length} 题：\n  ${doubts.map((o) => `${o.type}#${o.id}（参考答案 ${byKey.get(`${o.type}|${o.id}`)?.ref.a}）：${o.doubt}`).join("\n  ")}`);
process.exit(bad.length ? 1 : 0);
