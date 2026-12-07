// 实操答案离线核对：不打开应用，直接把作答文件交给判分内核（桌面应用、网页版用的是同一套代码）。
// 运行：npm run grade -- <文件> [选项]        （等价于 npx tsx scripts/grade-practical.ts）
//
//   文件可以是
//     xxx.ipynb       代码题的 notebook（文件名就是题号时不用再写 --question）
//     xxx.html        Jupyter「Download as / Export as → HTML」导出的代码题（里面带的输出会一并核对）
//     xxx.txt / .md   简答题的答案文本（配合 --question）
//   或者用
//     --export <json> 桌面应用「导出报告」得到的 JSON，一次核对里面所有实操题
//     --fills "a|b|c" 填空题（4.x）各空的答案，竖线分隔
//   选项
//     --question 题号  如 2.1.1
//     --run            代码题在本机 Python 里实跑并核对输出（需要应用装好的环境；解释器可用环境变量 ATP_PYTHON 指定）
//     --json <路径>    把核对结果另存为机器可读的 JSON
//     --quiet          只打印结论，不逐条展开

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { checkNotebook, type NotebookCheck } from "../src/lib/notebook/check";
import { extractFills } from "../src/lib/notebook/cloze";
import { VERDICT_LABEL, type Grade } from "../src/lib/notebook/grade";
import { parseNotebookFile, type CellOutput, type SubmittedNotebook } from "../src/lib/notebook/import";
import { gradeShortAnswer, matchFill, type PointResult, type ShortAnswerResult } from "../src/lib/shortanswer/match";
import { fillScore } from "../src/lib/shortanswer/score";
import { codeSpec, docOf, expectedOf, pointsOf } from "../src/lib/practical/specs";
import { QUESTION_GROUPS, type QuestionGroup } from "../src/data/content";

// 帮助文本就是本文件开头的注释块，改一处即可
const SOURCE = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n");
const HELP = SOURCE.slice(0, SOURCE.findIndex((l) => !l.startsWith("//")))
  .map((l) => l.replace(/^\/\/ ?/, ""))
  .join("\n")
  .trim();
const QUESTION_ID = /^(\d\.\d)\.(\d)$/;
/** 文件名里的题号：在开头，或者跟在分隔符后面（「2.1.1-我的作答.ipynb」「short-2.1.1-ref.txt」都认） */
const FILE_ID = /^(?:[^]*?[-_ ])?(\d\.\d\.\d)(?![\d.])/;
const NOTEBOOK_FILE = /\.(ipynb|html?)$/i;
const DEFAULT_PYTHON = join(homedir(), "Library/Application Support/AI Trainer Prep/venv/bin/python");

type Args = { file?: string; question?: string; run?: boolean; json?: string; export?: string; fills?: string[]; quiet?: boolean };

function parseArgs(argv: string[]): Args {
  const a: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--run") a.run = true;
    else if (v === "--quiet") a.quiet = true;
    else if (v === "--question") a.question = argv[++i];
    else if (v === "--json") a.json = argv[++i];
    else if (v === "--export") a.export = argv[++i];
    else if (v === "--fills") a.fills = (argv[++i] ?? "").split("|");
    else if (v === "-h" || v === "--help") a.file = "--help";
    else if (!v.startsWith("-") && !a.file) a.file = v;
    else fail(`无法识别的参数：${v}`);
  }
  return a;
}

function fail(message: string): never {
  console.error(`✗ ${message}\n\n${HELP}`);
  process.exit(1);
}

const title = (q: string): string => {
  const m = QUESTION_ID.exec(q);
  const group: QuestionGroup | undefined = m ? QUESTION_GROUPS.find((g) => g.id === m![1]) : undefined;
  return group?.titles[Number(m![2]) - 1] ?? "";
};

// ── 代码题 ─────────────────────────────────────────────────────────────────

type RunResult = { cells: { stdout: string; stderr: string; images: number; error: { ename: string; evalue: string; line0: number | null } | null }[]; files: string[]; fileHeads: Record<string, string>; fileRows: Record<string, number>; seconds: number };

function runLocally(q: string, notebookPath: string): RunResult {
  const python = process.env.ATP_PYTHON || DEFAULT_PYTHON;
  if (!existsSync(python)) fail(`找不到应用的 Python 环境（${python}）。先在应用的环境助手里安装，或用环境变量 ATP_PYTHON 指定解释器。`);
  const script = join(dirname(fileURLToPath(import.meta.url)), "practical", "run-notebook.py");
  let out: string;
  try {
    out = execFileSync(python, [script, q, notebookPath], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    const fatal = err.stdout ? (JSON.parse(err.stdout).fatal as string | undefined) : undefined;
    fail(fatal ?? `实跑失败：${(err.stderr || err.stdout || String(e)).slice(-600)}`);
  }
  return JSON.parse(out) as RunResult;
}

const MARK: Record<PointResult["state"], string> = { hit: "✔", maybe: "~", miss: "✘" };
const BY: Record<NonNullable<PointResult["by"]>, string> = {
  manual: "手动改判",
  label: "写到了要点名",
  parts: "参考里的用词都写到了",
  number: "数值在口径内",
  keys: "关键词命中",
  containment: "说法与参考一致",
  similarity: "与参考原文相近",
};

function codeReport(q: string, check: NotebookCheck, submitted: SubmittedNotebook, lines: string[], quiet: boolean) {
  const { spec, refs } = codeSpec(q)!;
  const g = check.grade;
  const extraction = extractFills(spec, submitted.cells.map((c) => c.code));
  const count = (v: Grade["verdicts"][number]) => Object.values(g.verdicts).filter((x) => x === v).length;
  const where = (id: number) => {
    const b = spec.blanks[id];
    return `第 ${b.cell + 1} 格第 ${b.line + 1} 行`;
  };

  if (g.changed.length) {
    lines.push(`  ⚠ 有 ${g.changed.length} 处模板自带的代码与原题不一致（考试要求不能改动模板代码，只在下划线处填写）：`);
    for (const c of g.changed.slice(0, 8)) lines.push(`      第 ${c.cell + 1} 格第 ${c.line + 1} 行`);
  }
  if (g.lowConfidence) lines.push("  ⚠ 单元格的行数与模板对不上，空位是按整格匹配的，结论仅供参考");
  lines.push(`  逐空核对：与参考一致 ${count("same")} · 等价写法 ${count("alt")} · 写法不同 ${count("close") + count("diff")} · 未填 ${count("empty")} · 模板代码被改动 ${count("lost")}${g.verified ? ` · 结果正确 ${count("ok")} · 运行报错 ${count("error")}` : ""}`);
  if (g.scoreMax !== null) lines.push(`  得分：${g.earned} / ${g.scoreMax} 分${g.fixedScore ? `（模板已给的代码另含 ${g.fixedScore} 分）` : ""}${g.pending ? `；还有 ${g.pending} 分的空写法不同，${g.verified ? (g.outputsOk === false ? "输出与预期不一致，请对照下面的输出" : "请对照输出确认") : "需要运行验证"}` : ""}`);
  else lines.push(`  这道题的模板没有逐空标分值：${spec.blanks.length} 个空里 ${count("same") + count("alt") + count("ok")} 个确定没问题${g.pending ? `，${count("close") + count("diff")} 个写法不同待确认` : ""}`);

  if (!quiet) {
    for (const u of spec.units) {
      const vs = u.blanks.map((id) => g.verdicts[id]);
      if (vs.every((v) => v === "same")) continue;
      // 标题本身是「说明 2分（左闭右开）」这样的注释原文时，不再重复标分值
      lines.push(`  ▸ ${u.label}${u.score !== null && !new RegExp(`(^|[^\\d.])${u.score}\\s*分`).test(u.label) ? `（${u.score} 分）` : ""}`);
      for (const id of u.blanks) {
        const v = g.verdicts[id];
        if (v === "same") continue;
        const mine = (extraction.fills[id] ?? "").replace(/\s+/g, " ").trim();
        const ref = [refs.ref[id], ...(refs.alts?.[id] ?? [])].filter(Boolean).join("  或  ");
        const detail: Record<string, string> = {
          same: "",
          alt: `你写：${mine}`,
          ok: `你写：${mine}`,
          close: `你写：${mine}    参考：${ref}`,
          diff: `你写：${mine}    参考：${ref}`,
          empty: `参考：${ref}`,
          lost: `参考：${ref}（这一行的模板代码被改动，空位对不上了）`,
          error: `你写：${mine}    参考：${ref}`,
        };
        lines.push(`      ${v === "alt" || v === "ok" ? "✔" : v === "close" ? "~" : "✘"} ${where(id).padEnd(10)} ${VERDICT_LABEL[v]}${detail[v] ? `\n          ${detail[v].slice(0, 160)}` : ""}`);
      }
    }
  }

  const r = check.run;
  if (!r.ran) {
    lines.push(`  运行核对：文件里没有运行输出${q && !submitted.ran ? "（加 --run 可在本机实跑）" : ""}`);
  } else {
    if (g.runtimeError) lines.push(`  运行报错：第 ${g.runtimeError.cell + 1} 格${g.runtimeError.line >= 0 ? `第 ${g.runtimeError.line + 1} 行` : ""}  ${g.runtimeError.message}`);
    const verdict = r.outputsOk === null ? "输出里能核对的都一致" : r.outputsOk ? "输出与预期一致" : "输出与预期不一致";
    lines.push(`  运行核对：${verdict}（核对项通过 ${r.passed}${r.failed ? ` · 未通过 ${r.failed}` : ""}${r.unknown ? ` · 无从判断 ${r.unknown}` : ""}）`);
    if (r.missingFiles?.length) lines.push(`  缺少结果文件：${r.missingFiles.join("、")}`);
    for (const o of r.outcomes) {
      if (o.status === "pass" || quiet) continue;
      const at = o.check.cell !== undefined ? `第 ${o.check.cell + 1} 格输出` : o.check.file;
      if (o.status === "unknown") lines.push(`      ? ${o.check.label ?? o.check.text ?? o.check.pattern}（${at} 不在手头，无从核对）`);
      else {
        lines.push(`      ✗ ${o.check.label ?? o.check.text ?? o.check.pattern}：${o.check.official ? "官方" : "参考"} ${fmt(o.check.value)}，${o.result.found ? `实际 ${fmt(o.result.actual)}` : `在${at}里没找到`}`);
        if (o.check.tolNote) lines.push(`        （${o.check.tolNote}）`);
      }
    }
  }
}

const fmt = (v: unknown): string => (Array.isArray(v) ? v.join(" / ") : String(v ?? "—"));

// ── 简答 / 填空 ────────────────────────────────────────────────────────────

function shortReport(q: string, draft: string, lines: string[], quiet: boolean): ShortAnswerResult | null {
  const spec = pointsOf(q);
  if (!spec) return null;
  const r = gradeShortAnswer(spec, draft);
  lines.push("【简答题】");
  if (!draft.trim()) lines.push("  （没有填写内容）");
  if (spec.note) lines.push(`  说明：${spec.note}`);
  r.sections.forEach((s, si) => {
    const src = spec.sections[si];
    const rule = src.rule ? `${src.rule.perPoint ? `每答对 1 点得 ${src.rule.perPoint} 分` : src.rule.need ? `答对 ${src.rule.need} 条即可` : ""}${src.rule.max ? `，最高 ${src.rule.max} 分` : ""}` : "官方未写明评分口径，只统计覆盖了几条";
    lines.push(`  ▸ ${src.title}${src.unofficial ? "（非官方参考思路）" : ""}`);
    if (src.intro) lines.push(`      要求：${src.intro}`);
    lines.push(`      覆盖 ${s.hits}/${s.total} 条${s.maybes ? `，另有 ${s.maybes} 条可能已覆盖` : ""}${s.score !== null ? `  → 估分 ${s.score}/${s.max}` : ""}  （${rule}）`);
    if (quiet) return;
    const groupOf = (p: PointResult) => src.groups[Number(p.key.split(".")[1])];
    const pointOf = (p: PointResult) => groupOf(p)!.points[Number(p.key.split(".")[2])];
    let lastGroup: string | null | undefined;
    for (const p of s.points) {
      const group = groupOf(p);
      if (group?.title !== lastGroup && group?.title) lines.push(`      ◦ ${group.title}`);
      lastGroup = group?.title;
      const pt = pointOf(p)!;
      lines.push(`      ${MARK[p.state]} ${pt.label ? `【${pt.label}】` : ""}${pt.ref.replace(/\n/g, " ").slice(0, 70)}${p.by ? `  ← ${BY[p.by]}${p.hitKeys?.length ? `（${p.hitKeys.join("、")}）` : ""}` : ""}`);
      if (p.excerpt) lines.push(`          你的答案：${p.excerpt.replace(/\s+/g, " ").slice(0, 90)}`);
      if (p.number) lines.push(`          参考数值 ${fmt(p.number.expected)}：你写的 ${fmt(p.number.actual)}${p.number.ok ? "，吻合" : `，对不上（差 ${fmt(p.number.missing)}）`}`);
    }
  });
  return r;
}

function fillsReport(q: string, fills: string[], lines: string[]) {
  const doc = docOf(q);
  if (!doc || doc.kind !== "template") return;
  const results = doc.fills.map((f, i) => matchFill(f, fills[i] ?? ""));
  const s = fillScore(results);
  lines.push(`【填空题】每空 1 分：确定 ${s.hits} 空${s.maybes ? ` · 可能 ${s.maybes} 空` : ""} → 约 ${s.score}/${s.max} 分`);
  doc.fills.forEach((f, i) => {
    lines.push(`  ${MARK[results[i].state]} 第 ${i + 1} 空  你填：${(fills[i] ?? "（未填）").slice(0, 60)}`);
    if (results[i].state !== "hit") {
      lines.push(`        参考：${f.ref ?? ""}`);
      // 已经像命中、只差区分词的，把区分词点出来
      if (results[i].state === "maybe" && f.must?.length && results[i].score >= 0.5) lines.push(`        这句话跟别的空太像了，没看到这一空特有的词：${f.must.slice(0, 4).join(" / ")}`);
    }
  });
}

// ── 入口 ───────────────────────────────────────────────────────────────────

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.file === "--help" || (!args.file && !args.export && !args.fills)) {
    console.log(HELP);
    return;
  }
  const results: Record<string, unknown> = {};
  const finish = () => {
    if (args.json) {
      writeFileSync(args.json, JSON.stringify({ gradedAt: new Date().toISOString(), results }, null, 2) + "\n");
      console.log(`\n核对结果已保存：${args.json}`);
    }
  };

  if (args.export) {
    if (!existsSync(args.export)) fail(`找不到文件：${args.export}`);
    const data = JSON.parse(readFileSync(args.export, "utf8")) as { practicalAnswers?: Record<string, string>; practicalFills?: Record<string, string[]> };
    if (!data.practicalAnswers) fail("这个 JSON 里没有实操简答草稿（practicalAnswers）。请用桌面应用「成绩报告 → 导出报告」里包含实操数据的导出。");
    const ids = Object.keys(data.practicalAnswers).map((k) => k.replace(/^(\d\.\d)-(\d+)$/, (_, g: string, i: string) => `${g}.${Number(i) + 1}`)).filter((q) => QUESTION_ID.test(q)).sort();
    if (!ids.length) fail("导出的 JSON 里没有实操简答草稿。");
    for (const q of ids) {
      const lines: string[] = [`\n实操答案核对 · ${q}《${title(q)}》`];
      const entry: Record<string, unknown> = {};
      const short = shortReport(q, data.practicalAnswers![`${q.slice(0, 3)}-${Number(q.slice(4)) - 1}`] ?? "", lines, !!args.quiet);
      if (short) entry.short = short;
      const fills = data.practicalFills?.[q];
      if (fills) {
        fillsReport(q, fills, lines);
        entry.fills = fills;
      }
      results[q] = entry;
      console.log(lines.join("\n"));
    }
    finish();
    return;
  }

  const q = args.question ?? (args.file ? FILE_ID.exec(args.file.split("/").pop() ?? "")?.[1] : undefined);
  if (args.fills) {
    if (!q) fail("填空题需要 --question 指定题号，如 --question 4.1.1");
    const lines: string[] = [`\n实操答案核对 · ${q}《${title(q)}》`];
    fillsReport(q, args.fills, lines);
    results[q] = { fills: args.fills };
    console.log(lines.join("\n"));
    finish();
    return;
  }
  if (!args.file || !existsSync(args.file)) fail(`找不到文件：${args.file ?? "（未指定）"}`);
  if (!q) fail("无法从文件名认出题号，请用 --question 指定，如 --question 2.1.1");
  const lines: string[] = [`\n实操答案核对 · ${q}《${title(q)}》`];
  const text = readFileSync(args.file, "utf8");

  // 按文件类型分流：.ipynb / HTML 是代码题的 notebook，其余一律当简答文本（2.1.x 这类题既有代码又有简答）
  if (NOTEBOOK_FILE.test(args.file)) {
    const got = codeSpec(q);
    if (!got) fail(`${q} 不是代码题，没有可以核对的 notebook。简答请存成 .txt 再传，并用 --question 指定题号。`);
    const { spec, refs } = got;
    const submitted = parseNotebookFile(text, args.file);
    if (!submitted.cells.length) fail("这个文件里没有代码单元格。");
    if (submitted.cells.length !== spec.cells.length) lines.push(`  ⚠ 文件里有 ${submitted.cells.length} 个代码单元格，模板是 ${spec.cells.length} 个。如果中间加过单元格，请删掉再导出，否则空位对不上。`);
    let check = checkNotebook(spec, refs, expectedOf(q), submitted);
    if (args.run) {
      const run = runLocally(q, args.file);
      // 实跑的输出按单元格顺序对应回本人文件里的代码单元格（两边都跳过了空白单元格）
      const cells: CellOutput[] = submitted.cells.map((c, i) => ({ ...c, stdout: run.cells[i]?.stdout ?? "", error: run.cells[i]?.error ?? null }));
      const files = { contents: run.fileHeads, names: run.files };
      check = checkNotebook(spec, refs, expectedOf(q), { cells, ran: true }, files);
      lines.push(`【代码题】${args.file}（已在本机实跑，用时 ${run.seconds} 秒）`);
      const product: string[] = [];
      for (const f of expectedOf(q)?.files ?? []) {
        if (f.rows === undefined) continue;
        const rows = run.fileRows[f.name];
        product.push(`  产物 ${f.name}：${rows === undefined ? "没有生成" : rows === f.rows ? `${rows} 行，与参考一致` : `${rows} 行，参考是 ${f.rows} 行（清洗口径不同时会有差异）`}`);
      }
      codeReport(q, check, submitted, lines, !!args.quiet);
      lines.push(...product);
    } else {
      lines.push(`【代码题】${args.file}`);
      codeReport(q, check, submitted, lines, !!args.quiet);
    }
    results[q] = { code: { grade: check.grade, run: check.run } };
    console.log(lines.join("\n"));
    finish();
    return;
  }

  if (codeSpec(q)) lines.push("  （这道题还有代码部分，这里只核对了简答；代码请传 .ipynb 或导出的 HTML）");
  const short = shortReport(q, text, lines, !!args.quiet);
  if (short) results[q] = { short };
  else lines.push("这道题没有简答评分要点。代码题请传 .ipynb 或导出的 HTML。");
  console.log(lines.join("\n"));
  finish();
}

main();
