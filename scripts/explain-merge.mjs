// 理论题解析第三步：校验 /tmp/atp-explain/out/batch-*.json，合并进 src/data/theoryExplain.json。
// 只写入通过校验的条目；缺漏、非法、doubt 逐条打印，方便补生成与人工复核。解析只用于展示，不参与判分。
// 人工复核的修订放 scripts/explain-overrides.json（同目录），最后合并、优先于子代理的输出。
// 用法：node scripts/explain-merge.mjs            # 合并（按 题型+题号 覆盖已有条目，可重复运行）
//       node scripts/explain-merge.mjs --check    # 只校验已入库的文件（不读 out/）；有缺漏或非法时退出码 1
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const load = (p) => JSON.parse(readFileSync(new URL(`src/data/${p}`, root), "utf8"));
const theory = load("theory.json");
const ai = load("aiAnswers.json");
const TARGET = new URL("src/data/theoryExplain.json", root);
const OUT = "/tmp/atp-explain/out";
const TYPES = ["judge", "single", "multi"];
const LABEL = { judge: "判断", single: "单选", multi: "多选" };

const bank = {}; // "题型|题号" → 题库原题
for (const t of TYPES) for (const q of theory[t]) bank[`${t}|${q.id}`] = q;
const lettersOf = (q) => (q.options ?? []).map(([l]) => l);

// 长度是硬上限（超出即非法），软上限只提醒：why 规范是 150 字，逐项 60 字
const HARD = { why: [8, 320], opt: [2, 150] };
const SOFT = { why: 200, opt: 90 };
// 解析是 AI 生成的，不能拿「官方」给自己背书；「官方排除」「官方搭配」这类更是拿答案当理由、没讲原因。
// 题目本身在问官方标准时会出现正常的「官方」，所以只提醒、人工看一眼
const OFFICIAL_CLAIM = /官方|标准答案/;
// 子代理引用讲义时的生硬说法，入库前统一成自然的表述（顺序有讲究：先处理带标点的固定搭配）
const WORDING = [
  [/与讲义口径一致/g, "与讲义一致"],
  [/讲义口径明确/g, "讲义明确"],
  [/讲义口径下/g, "按讲义的说法"],
  [/讲义口径。/g, "与讲义一致。"],
  [/讲义口径([，：])/g, "按讲义的说法$1"],
  [/(讲义口径|讲义给定)的/g, "讲义里的"],
  [/讲义给定/g, "讲义里"],
  [/讲义口径/g, "按讲义的说法，"],
];
const reworded = new Set();
const smooth = (s) => {
  let out = s;
  for (const [re, to] of WORDING) out = out.replace(re, to);
  if (out !== s) reworded.add(s);
  return out;
};
const MARKDOWN = /\*\*|^#\s|^-\s|^\*\s|`|\p{Extended_Pictographic}/u;
// 解析里点到答案的地方（「故选 C」「答案是 ×」「应选 ACD」），字母必须与参考答案一致
const ANSWER_MENTION = [/选\s*([A-E]{1,5})(?![A-Za-z])/g, /答案\s*[为是:：]?\s*([A-E√×]{1,5})/g];

/** 校验一条解析。返回 { clean, errors, warns, doubt }；clean 是可以入库的 { why, opts? } */
function validate(type, id, e) {
  const errors = [];
  const warns = [];
  const key = `${LABEL[type] ?? type}#${id}`;
  const q = bank[`${type}|${id}`];
  if (!q) return { errors: ["题库里没有这一题"] };
  if (!e || typeof e !== "object" || Array.isArray(e)) return { errors: ["不是对象"] };

  const text = (s) => (typeof s === "string" ? s.trim() : "");
  const checkText = (s, [lo, hi], soft, what) => {
    const v = text(s);
    if (!v) errors.push(`${what}为空`);
    if (/[\n\r\t]/.test(v)) errors.push(`${what}里有换行或制表符`);
    if (MARKDOWN.test(v)) errors.push(`${what}里有 Markdown / emoji`);
    if (v.length < lo || v.length > hi) errors.push(`${what}长度 ${v.length} 不在 ${lo}–${hi}`);
    else if (v.length > soft) warns.push(`${what}偏长（${v.length} 字）`);
    if (OFFICIAL_CLAIM.test(v)) warns.push(`${what}自称官方：「${v.match(OFFICIAL_CLAIM)[0]}」`);
    return smooth(v);
  };

  const why = checkText(e.why, HARD.why, SOFT.why, "why");
  const ref = ai[type]?.[String(id)]?.a ?? "";
  const right = new Set(ref.split(""));
  for (const re of ANSWER_MENTION) {
    re.lastIndex = 0;
    for (const m of why.matchAll(re)) {
      const said = m[1].split("");
      if (!said.length || !said.every((c) => right.has(c)))
        errors.push(`解析里写的答案「${m[0]}」与参考答案 ${ref || "（无）"}不一致`);
    }
  }

  let opts;
  const letters = lettersOf(q);
  if (e.opts !== undefined && e.opts !== null) {
    if (type === "judge") errors.push("判断题不该有 opts");
    else if (typeof e.opts !== "object" || Array.isArray(e.opts)) errors.push("opts 不是对象");
    else {
      opts = {};
      for (const [l, v] of Object.entries(e.opts)) {
        if (!letters.includes(l)) {
          errors.push(`opts 里有不存在的选项 ${l}`);
          continue;
        }
        opts[l] = checkText(v, HARD.opt, SOFT.opt, `opts.${l}`);
      }
      // 逐项分析的底线：多选每项都有；单选错误的选项都有（正确项界面已高亮，可以省）
      const need = letters.filter((l) => type === "multi" || !right.has(l));
      for (const l of need) if (!(l in opts)) errors.push(`opts 缺 ${l}`);
    }
  } else if (type !== "judge") errors.push("单选 / 多选缺 opts");

  if (typeof e.doubt === "string" && e.doubt.trim()) {
    if (errors.length === 0) warns.push(`doubt：${e.doubt.trim()}`);
  }
  return { clean: errors.length ? undefined : { why, ...(opts ? { opts } : {}) }, errors, warns, doubt: text(e.doubt) };
}

const readTarget = () => (existsSync(TARGET) ? JSON.parse(readFileSync(TARGET, "utf8")) : null);

if (process.argv.includes("--check")) {
  const data = readTarget();
  if (!data) {
    console.error("✗ src/data/theoryExplain.json 不存在");
    process.exit(1);
  }
  let bad = 0;
  let missing = 0;
  for (const t of TYPES) {
    const have = new Set(Object.keys(data[t] ?? {}));
    for (const q of theory[t]) {
      if (!have.has(String(q.id))) {
        missing++;
        continue;
      }
      const r = validate(t, q.id, data[t][String(q.id)]);
      if (!r.clean) {
        bad++;
        console.error(`✗ ${LABEL[t]}#${q.id}：${r.errors.join("；")}`);
      }
    }
    console.log(`${LABEL[t]} ${[...have].filter((k) => bank[`${t}|${k}`]).length}/${theory[t].length}`);
  }
  if (bad || missing) {
    console.error(`✗ 缺漏 ${missing} 题，非法 ${bad} 题`);
    process.exit(1);
  }
  console.log(`✓ ${data.meta?.count ?? "—"} 题解析全部通过校验`);
  process.exit(0);
}

// 合并：out/ 下每个文件是一批，逐条校验后按 题型+题号 覆盖
const existing = readTarget() ?? { meta: {}, judge: {}, single: {}, multi: {} };
const result = { judge: {}, single: {}, multi: {} };
for (const t of TYPES) for (const [k, v] of Object.entries(existing[t] ?? {})) result[t][k] = v;

const files = existsSync(OUT) ? readdirSync(OUT).filter((f) => /^batch-\d+\.json$/.test(f)).sort((a, b) => parseInt(a.match(/\d+/)) - parseInt(b.match(/\d+/))) : [];
const invalid = [];
const warns = [];
const doubts = [];
let merged = 0;
for (const f of files) {
  let arr;
  try {
    arr = JSON.parse(readFileSync(`${OUT}/${f}`, "utf8"));
  } catch (err) {
    invalid.push({ file: f, key: "整个文件", errors: [`JSON 解析失败：${err.message}`] });
    continue;
  }
  if (!Array.isArray(arr)) {
    invalid.push({ file: f, key: "整个文件", errors: ["不是数组"] });
    continue;
  }
  let okN = 0;
  for (const e of arr) {
    const r = validate(e?.type, e?.id, e);
    const key = `${LABEL[e?.type] ?? e?.type}#${e?.id}`;
    if (!r.clean) invalid.push({ file: f, key, errors: r.errors });
    else {
      result[e.type][String(e.id)] = r.clean;
      okN++;
      merged++;
    }
    for (const w of r.warns ?? []) warns.push(`${f} ${key}：${w}`);
    if (r.doubt) doubts.push(`${key}（参考答案 ${ai[e.type]?.[String(e.id)]?.a ?? "—"}）：${r.doubt}`);
  }
  console.log(`${f}：${okN}/${arr.length} 条通过`);
}

// 人工复核后的修订（scripts/explain-overrides.json）最后合并，优先于子代理的输出
const OVERRIDES = new URL("explain-overrides.json", import.meta.url);
if (existsSync(OVERRIDES)) {
  const ov = JSON.parse(readFileSync(OVERRIDES, "utf8"));
  for (const t of TYPES) {
    for (const [id, e] of Object.entries(ov[t] ?? {})) {
      const r = validate(t, Number(id), e);
      if (!r.clean) invalid.push({ file: "explain-overrides.json", key: `${LABEL[t]}#${id}`, errors: r.errors });
      else result[t][String(Number(id))] = r.clean;
      for (const w of r.warns ?? []) warns.push(`explain-overrides.json ${LABEL[t]}#${id}：${w}`);
    }
  }
}

const missing = [];
let total = 0;
for (const t of TYPES) {
  const ids = Object.keys(result[t]).map(Number).sort((a, b) => a - b);
  result[t] = Object.fromEntries(ids.map((i) => [String(i), result[t][String(i)]]));
  total += ids.filter((i) => bank[`${t}|${i}`]).length;
  for (const q of theory[t]) if (!(String(q.id) in result[t])) missing.push(`${t[0]}${q.id}`);
}

const meta = {
  source: "AI 生成 · 解析，待人工校验",
  generatedAt: new Date().toISOString().slice(0, 10),
  count: total,
  note: "解析与逐项分析由子代理按 scripts/explain-prep.mjs 的撰写规范生成，scripts/explain-merge.mjs 校验后合并；只用于展示，不参与判分（答案见 aiAnswers.json）。",
};
writeFileSync(TARGET, JSON.stringify({ meta, ...result }, null, 2) + "\n");

console.log(`\n本次合并 ${merged} 条 → theoryExplain.json：${total}/900（${TYPES.map((t) => `${LABEL[t]} ${Object.keys(result[t]).length}/300`).join(" · ")}）`);
if (files.length === 0) console.log(`（${OUT}/ 下没有 batch-*.json）`);
if (reworded.size) console.log(`措辞归一 ${reworded.size} 处（讲义口径 / 讲义给定 → 讲义里…）`);
// 缺得不多时逐个列出方便补生成；成片缺的时候只报各题型的数量
if (missing.length <= 40) console.log(`缺漏 ${missing.length} 题：${missing.join(" ")}`);
else if (missing.length) {
  const byType = TYPES.map((t) => `${LABEL[t]} ${missing.filter((k) => t.startsWith(k[0])).length}`);
  console.log(`缺漏 ${missing.length} 题（${byType.join(" · ")}，逐个列出见 --check）`);
}
if (invalid.length) {
  console.log(`\n非法 ${invalid.length} 条（未写入）：`);
  for (const x of invalid) console.log(`  ${x.file} ${x.key}：${x.errors.join("；")}`);
}
if (warns.length) console.log(`\n提醒 ${warns.length} 条：\n  ${warns.join("\n  ")}`);
if (doubts.length) console.log(`\ndoubt ${doubts.length} 题（参考答案可能存疑，未自动改动）：\n  ${doubts.join("\n  ")}`);
