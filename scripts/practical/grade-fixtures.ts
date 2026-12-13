// 核对逻辑的自动检查：拿 scripts/fixtures/ 里的样例过一遍判分内核，断言结论符合预期（桌面应用、网页版、离线脚本共用这一套内核）。
// 另外检查三个纯函数：语法高亮的分词、空位输入的辅助（括号引号配对、粘贴整理）、题目背景的排版（40 道题逐字核对）。
// 运行：npm run test:grade            纯静态，不需要 Python
//      npm run test:grade -- --run    另外在本机 Python 里实跑 1.1.1 的两个样例（需要应用装好的环境，见 grade-practical.ts 的 --run）
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import pointsJson from "../../src/data/practicalPoints.json";
import tasksJson from "../../src/data/practicalTasks.json";
import type { Store } from "../../src/lib/api";
import { backspace, displayWidth, insertChar, tidyPaste, typeChar } from "../../src/lib/notebook/blank-edit";
import { layoutBackground, type BackgroundBlock, type BackgroundFields, type BackgroundList, type BackgroundText } from "../../src/lib/practical/background";
import { layoutReference, referenceSummary, type RefBlock, type RefCode, type RefList, type RefPara } from "../../src/lib/practical/reference";
import { buildBackup, mergeBackup, mergeSummary, parseBackup } from "../../src/lib/backup";
import { checkNotebook } from "../../src/lib/notebook/check";
import { extractFills, fillCode } from "../../src/lib/notebook/cloze";
import { evalCheck, evalChecks, missingFiles, type Check, type RunOutput } from "../../src/lib/notebook/expected";
import { applyRuntime, gradeFills, gradeStatic, type FinalVerdict } from "../../src/lib/notebook/grade";
import { sliceTokens, tokenizePython } from "../../src/lib/highlight";
import { parseNotebookFile, type CellOutput } from "../../src/lib/notebook/import";
import { gradeShortAnswer, matchFill, type PointState } from "../../src/lib/shortanswer/match";
import { decimalsTolerance, numberVerdict } from "../../src/lib/shortanswer/numbers";
import { fillScore } from "../../src/lib/shortanswer/score";
import { CODE_QUESTIONS, codeSpec, docOf, expectedOf, pointsOf, practicalReference, type DocTemplate } from "../../src/lib/practical/specs";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../fixtures");
const read = (name: string) => readFileSync(join(FIXTURES, name), "utf8");
const RUN = process.argv.includes("--run");

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`  ✗ ${name}${detail !== undefined ? `：${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  }
}
function group(title: string) {
  console.log(`\n${title}`);
}
const states = (results: readonly { state: PointState }[]) => results.map((r) => r.state);
function tally(verdicts: Record<number, FinalVerdict>) {
  const out: Record<string, number> = {};
  for (const v of Object.values(verdicts)) out[v] = (out[v] ?? 0) + 1;
  return out;
}
const short = (q: string, draft: string, manual?: Record<string, boolean>) => gradeShortAnswer(pointsOf(q)!, draft, manual).sections;

// ── 规格数据自检 ───────────────────────────────────────────────────────────
group("规格数据");
check("代码题 20 道", CODE_QUESTIONS.length === 20, CODE_QUESTIONS.length);
const trouble: string[] = [];
let blanks = 0;
let checks = 0;
for (const q of CODE_QUESTIONS) {
  const { spec, refs } = codeSpec(q)!;
  const expected = expectedOf(q);
  blanks += spec.blanks.length;
  spec.blanks.forEach((b) => {
    if (!refs.ref[b.id]) trouble.push(`${q} 第 ${b.cell + 1} 格第 ${b.line + 1} 行没有参考写法`);
  });
  if (!expected) {
    trouble.push(`${q} 没有预期输出`);
    continue;
  }
  checks += expected.checks.length;
  const names = expected.files.map((f) => f.name);
  // 数据文件只记了行数、没存内容：核对项不能取它们的内容
  const baseline: RunOutput = { cells: expected.cells, files: expected.fileHeads, filesKnown: true, fileNames: names };
  const result = evalChecks(expected.checks, baseline);
  if (result.failed) trouble.push(`${q} 的基线自己就没通过 ${result.failed} 条核对项`);
  if (result.unknown) trouble.push(`${q} 有 ${result.unknown} 条核对项在基线里无从判断`);
  const absent = (missingFiles(names, { ...baseline, fileNames: names.slice(1) }) ?? []).join();
  if (absent !== (names[0] ?? "")) trouble.push(`${q} 结果文件清单对不上：少了第一个文件时报的是「${absent}」`);
  for (const c of expected.checks) {
    if (c.cell !== undefined && expected.cells[c.cell] === undefined) trouble.push(`${q} 核对项指向不存在的单元格 ${c.cell}`);
    if (c.file !== undefined && !names.includes(c.file)) trouble.push(`${q} 核对项指向不在清单里的文件 ${c.file}`);
  }
}
check("每道代码题都有参考写法，基线输出能通过全部核对项", trouble.length === 0, trouble.slice(0, 6));
console.log(`  代码题 ${CODE_QUESTIONS.length} 道 · 空位 ${blanks} 个 · 核对项 ${checks} 条`);

const pointQuestions = Object.keys((pointsJson as { points: Record<string, unknown> }).points);
let pointCount = 0;
const pointTrouble: string[] = [];
for (const q of pointQuestions) {
  for (const s of pointsOf(q)!.sections) {
    const total = s.groups.reduce((n, g) => n + g.points.length, 0);
    pointCount += total;
    // 「答对 K 条得 M 分」里的 K 不能比要点总数还多
    if (s.rule?.need != null && s.rule.need > total) pointTrouble.push(`${s.id} 要求答对 ${s.rule.need} 条，只有 ${total} 条要点`);
    for (const g of s.groups) {
      for (const p of g.points) {
        if (p.number && !(p.number.decimals >= 1 && p.number.decimals <= 6)) pointTrouble.push(`${s.id} 数值口径异常`);
        if (!p.label && !p.keys.length && !p.number && !p.numbers) pointTrouble.push(`${s.id} 有一条要点既没有要点名、关键词，也没有数值`);
      }
    }
  }
}
check("简答要点都有可识别的依据，评分口径与要点数对得上", pointTrouble.length === 0, pointTrouble.slice(0, 6));
console.log(`  简答要点 ${pointQuestions.length} 题 · ${pointCount} 条`);
check("3.2.5 的「人机交互优化方案」标成了非官方参考", pointsOf("3.2.5")!.sections.some((s) => s.unofficial === true));

const templates = ["4.1.1", "4.1.2", "4.1.3", "4.1.4", "4.1.5", "4.2.1", "4.2.2", "4.2.3", "4.2.4", "4.2.5"].map((q) => docOf(q) as DocTemplate);
check(
  "填空模板 10 份，每份 5 空，每空都有参考写法与区分词",
  templates.every((t) => t.kind === "template" && t.fills.length === 5 && t.fills.every((f) => f.ref && f.must?.length)),
);
check("填空题每空 1 分、每份 5 分", templates.every((t) => t.score.per === 1 && t.score.total === 5));

// ── 参考答案本身 → 全部命中 ────────────────────────────────────────────────
group("参考答案本身");
{
  // 代码：把每空的参考写法填回模板再解析一遍
  const notSame: string[] = [];
  for (const q of CODE_QUESTIONS) {
    const { spec, refs } = codeSpec(q)!;
    const g = gradeStatic(spec, fillCode(spec, refs.ref.map((r) => r ?? "")), refs);
    const bad = Object.values(g.verdicts).filter((v) => v !== "same").length;
    if (bad || g.changed.length || g.lowConfidence) notSame.push(`${q} ${bad} 个空不是「与参考一致」${g.changed.length ? `，${g.changed.length} 行模板代码对不上` : ""}${g.lowConfidence ? "，行数对不上" : ""}`);
  }
  check(`20 道代码题：参考写法填回模板 → ${blanks} 个空全部「与参考一致」`, notSame.length === 0, notSame);

  // 简答：非官方参考思路的栏除外（官方没给那一部分的答案）
  const missed: string[] = [];
  for (const q of pointQuestions) {
    const spec = pointsOf(q)!;
    gradeShortAnswer(spec, practicalReference[q] ?? "").sections.forEach((s, si) => {
      if (spec.sections[si].unofficial) return;
      s.points.filter((p) => p.state !== "hit").forEach((p) => missed.push(`${spec.sections[si].id} 第 ${Number(p.key.split(".")[2]) + 1} 条 ${p.state}`));
    });
  }
  check("简答题：官方参考答案原文 → 每一条要点都命中", missed.length === 0, missed.slice(0, 8));

  const notHit = templates.flatMap((t) => t.fills.filter((f) => matchFill(f, f.ref!).state !== "hit").map((f) => f.ref));
  check("填空模板：参考写法原文 → 50 个空全部命中", notHit.length === 0, notHit);
}

// ── 代码题：静态逐空 ───────────────────────────────────────────────────────
group("代码题 · 静态逐空");
{
  const { spec, refs } = codeSpec("1.1.1")!;
  const ref = parseNotebookFile(read("1.1.1-ref.ipynb"), "1.1.1-ref.ipynb");
  const wrong = parseNotebookFile(read("1.1.1-sample-wrong.ipynb"), "1.1.1-sample-wrong.ipynb");
  const blankAt = (cell: number, line: number) => spec.blanks.find((b) => b.cell === cell && b.line === line)!;

  const a = checkNotebook(spec, refs, expectedOf("1.1.1"), ref);
  check("参考写法 → 22 个空全部「与参考一致」", Object.keys(a.grade.verdicts).length === 22 && Object.values(a.grade.verdicts).every((v) => v === "same"), tally(a.grade.verdicts));
  check("参考写法 → 满分", a.grade.scoreMax === 22 && a.grade.earned === 22 && a.grade.pending === 0 && a.grade.changed.length === 0);
  check("没带输出的 notebook 不做运行核对", a.run.ran === false && a.grade.verified === false && a.grade.outputsOk === null);

  const b = checkNotebook(spec, refs, expectedOf("1.1.1"), wrong).grade;
  const t = tally(b.verdicts);
  check("样例：填错 1 空、留空 1 空、等价写法 1 空，改动模板代码波及同一行的 3 空", t.diff === 1 && t.empty === 1 && t.alt === 1 && t.lost === 3 && t.same === 16, t);
  check("样例：改动模板代码的那一行被指出来", b.changed.length === 1 && b.changed[0].cell === 1 && b.changed[0].line === 2, b.changed);
  check("样例：得分 17 / 22，还有 1 分待运行验证", b.scoreMax === 22 && b.earned === 17 && b.pending === 1, [b.earned, b.pending]);
  const unitOf = (cell: number, line: number) => b.units.find((u) => spec.units.find((s) => s.id === u.id)!.blanks.includes(blankAt(cell, line).id))!;
  const alt = unitOf(2, 5);
  const lost = unitOf(1, 2);
  check("等价写法的空按满分计；留空、模板被改动的空不得分", alt.earned === alt.score && lost.earned === 0 && lost.failed === 3 && unitOf(2, 9).earned === 0, [alt, lost]);

  const byFills = gradeFills(spec, extractFills(spec, ref.cells.map((c) => c.code)).fills, refs);
  check("作答器里由输入框内容直接判分，与导入 notebook 的结论一致", JSON.stringify(byFills.verdicts) === JSON.stringify(a.grade.verdicts));
}

// ── 代码题：与运行结果合并 ─────────────────────────────────────────────────
group("代码题 · 与运行结果合并");
{
  const { spec, refs } = codeSpec("1.1.1")!;
  const wrong = parseNotebookFile(read("1.1.1-sample-wrong.ipynb"), "x.ipynb");
  const base = gradeStatic(spec, wrong.cells.map((c) => c.code), refs);
  const diff = spec.blanks.find((b) => b.cell === 1 && b.line === 6)!.id;
  check("样例里填错的那一空在第 2 格第 7 行，静态结论是「写法不同」", base.verdicts[diff] === "diff", base.verdicts[diff]);

  const errored = applyRuntime(spec, base, { cell: 1, line: 6, message: "KeyError: 'x'" }, false);
  check("报错落在「写法不同」的空上 → 判为运行报错", errored.verdicts[diff] === "error" && errored.runtimeError?.cell === 1 && errored.runtimeError.line === 6);
  check("报错的空不得分，也不再 pending", errored.pending === 0 && errored.earned === 17);

  const clean = applyRuntime(spec, base, null, true);
  check("没报错、输出与预期一致 → 「写法不同」的空全部通过（17 + 1 = 18 分，不再 pending）", clean.verdicts[diff] === "ok" && clean.earned === 18 && clean.pending === 0, [clean.earned, clean.pending]);
  check("手头的输出无从判断时同样放行", applyRuntime(spec, base, null, null).verdicts[diff] === "ok");

  const mismatch = applyRuntime(spec, base, null, false);
  check("输出与预期不一致 → 「写法不同」的空保持待验证，交本人对照输出", mismatch.verdicts[diff] === "diff" && mismatch.pending === 1 && mismatch.outputsOk === false);

  const elsewhere = applyRuntime(spec, base, { cell: 3, line: 0, message: "NameError: y" }, false);
  check("报错在别的行 → 待验证的空不受牵连，报错位置照记", elsewhere.verdicts[diff] === "diff" && elsewhere.runtimeError?.message === "NameError: y");
}

// ── 代码题：导入 HTML ──────────────────────────────────────────────────────
group("代码题 · 导出 HTML 的导入");
{
  const { spec, refs } = codeSpec("2.2.2")!;
  const expected = expectedOf("2.2.2")!;
  const ipynb = parseNotebookFile(read("2.2.2-ref.ipynb"), "2.2.2-ref.ipynb");
  const lab = parseNotebookFile(read("2.2.2-ran-lab.html"), "a.html");
  const classic = parseNotebookFile(read("2.2.2-ran-classic.html"), "a.html");
  check("JupyterLab 与经典两种模板导出的 HTML 都能读出代码单元格和输出", lab.cells.length === 1 && classic.cells.length === 1 && lab.ran && classic.ran);
  check("读出的代码与 .ipynb 一致", lab.cells[0].code === ipynb.cells[0].code && classic.cells[0].code === ipynb.cells[0].code);
  check("两种模板读出的输出一致，且不是空的", lab.cells[0].stdout === classic.cells[0].stdout && lab.cells[0].stdout.length === 721, lab.cells[0].stdout.length);
  check("HTML 里没有报错", lab.cells[0].error === null && classic.cells[0].error === null);

  const a = checkNotebook(spec, refs, expected, lab);
  check("HTML 里 21 个空全部「与参考一致」", Object.keys(a.grade.verdicts).length === 21 && Object.values(a.grade.verdicts).every((v) => v === "same"));
  check("2.2.2 的核对项都是结果文件里的数：只导入 HTML 时无从判断，也不算错", a.run.ran && a.run.failed === 0 && a.run.unknown === 4 && a.run.outputsOk === null && a.run.missingFiles === null, [a.run.failed, a.run.unknown]);

  const names = expected.files.map((f) => f.name);
  const b = checkNotebook(spec, refs, expected, lab, { contents: expected.fileHeads, names });
  check("补上运行目录里的结果文件 → 4 条核对项全部通过", b.run.passed === 4 && b.run.unknown === 0 && b.run.outputsOk === true && b.run.missingFiles?.length === 0, [b.run.passed, b.run.unknown]);
  const c = checkNotebook(spec, refs, expected, lab, {
    contents: Object.fromEntries(Object.entries(expected.fileHeads).filter(([n]) => n !== "2.2.2_report.txt")),
    names: names.filter((n) => n !== "2.2.2_report.txt"),
  });
  check("缺了结果文件 → 指出缺的是哪个", c.run.outputsOk === false && c.run.missingFiles?.join() === "2.2.2_report.txt", c.run.missingFiles);
}

// ── 运行核对 ───────────────────────────────────────────────────────────────
group("运行核对（核对项）");
{
  const expected = expectedOf("1.1.1")!;
  const baseline: RunOutput = { cells: expected.cells, files: expected.fileHeads, filesKnown: true };
  const ok = evalChecks(expected.checks, baseline);
  check("参考输出 → 9 条核对项全部通过", ok.passed === 9 && ok.failed === 0 && ok.unknown === 0 && ok.outputsOk === true, [ok.passed, ok.failed, ok.unknown]);

  // 把「高风险患者占比」那一格输出里的 0.413 改成 0.4：对应的核对项要失败，其余照常
  const cell = expected.checks.find((c) => c.value === 0.413)!.cell!;
  const mutated: RunOutput = { ...baseline, cells: expected.cells.map((c, i) => (i === cell ? { ...c, stdout: c.stdout.replace("0.413", "0.4") } : c)) };
  const bad = evalChecks(expected.checks, mutated);
  const failedLabels = bad.outcomes.filter((o) => o.status === "fail").map((o) => o.check.label ?? o.check.text);
  check("输出里的占比从 0.413 变成 0.4 → 只有这一条未通过", bad.failed === 1 && failedLabels[0] === "高风险患者占比" && bad.outputsOk === false, failedLabels);

  const none = evalChecks(expected.checks, { cells: [], files: {}, filesKnown: false });
  check("没有输出 → 全部无从判断，而不是判错", none.unknown === 9 && none.failed === 0 && none.outputsOk === null);

  const hit = (line: string, check: Check) => evalCheck(check, { cells: [{ stdout: line }], files: {}, filesKnown: false });
  const three = { cell: 0, text: "训练集得分", value: 0.826001578671067, decimals: 3 };
  check("「小数点后 3 位正确」：0.826 通过，0.827 不通过", hit("训练集得分: 0.826", three).ok && !hit("训练集得分: 0.827", three).ok);
  const one = { cell: 0, text: "recall", value: 0.95, decimals: 1 };
  check("「小数点后第 1 位正确」：0.94 通过，0.89 不通过", hit("recall 0.94", one).ok && !hit("recall 0.89", one).ok);
  check("容差 = 该位的半个单位", decimalsTolerance(1) === 0.05 && decimalsTolerance(3) === 0.0005);
  const row = { cell: 0, text: "处理后数据行数", value: [305, 13] };
  check("一行里有两个数：两个都对才算", hit("处理后数据行数: 305, 删除的行数: 13", row).ok && !hit("处理后数据行数: 305, 删除的行数: 14", row).ok);
  const pat = { cell: 0, pattern: "准确率[:：]\\s*(\\d+\\.\\d+)", value: 0.95 };
  check("正则取数", hit("准确率: 0.95", pat).ok && !hit("准确率: 0.90", pat).ok);
  const report = { file: "r.txt", text: "训练集得分", value: 0.826 };
  const dir = (output: Partial<RunOutput>) => evalChecks([report], { cells: [], files: {}, filesKnown: false, ...output });
  check("结果文件在、只是内容读不出来（模型文件、大数据文件）→ 无从判断；看得到目录又确实没有 → 未通过；看不到目录 → 无从判断", dir({ fileNames: ["r.txt"] }).unknown === 1 && dir({ filesKnown: true }).failed === 1 && dir({}).unknown === 1 && dir({ files: { "r.txt": "训练集得分: 0.826" }, fileNames: ["r.txt"] }).passed === 1, [dir({ fileNames: ["r.txt"] }), dir({ filesKnown: true })]);
  const text = { cell: 0, text: "清洗后的数据已保存" };
  check("只要求出现某句话", hit("清洗后的数据已保存到 a.csv", text).ok && !hit("保存失败", text).ok && hit("保存失败", text).found === false);

  check("数值核对：容差内 / 外；一个期望值时答案里有任意一个数在容差内即可", numberVerdict(0.826, 3, [0.826]).ok && !numberVerdict(0.826, 3, [0.827]).ok && numberVerdict([0.826, 0.79], 3, [0.79, 0.826]).ok);
  const off = numberVerdict([0.826, 0.79], 3, [0.826, 0.709]);
  check("数值核对：指出差的是哪个数", !off.ok && off.missing.join() === "0.79", off);
  check("数值核对：提示性数值的容差（2% 与 0.05 取大）", numberVerdict(5000, null, [4950]).ok && !numberVerdict(5000, null, [4800]).ok && numberVerdict(0.698, null, [0.72]).ok && !numberVerdict(0.698, null, [0.8]).ok);
}

// ── 简答要点对照 ───────────────────────────────────────────────────────────
group("简答要点对照");
{
  const draft = read("short-2.1.1-ref.txt");
  const ref = short("2.1.1", draft);
  check("参考答案原文 → 12 条要点全部命中", ref.every((s) => s.hits === s.total), ref.map((s) => [s.hits, s.total]));
  check("按「答对 2 点 / 3 点即可」估分：2 / 2、3 / 3", ref[0].score === 2 && ref[1].score === 3, ref.map((s) => [s.score, s.max]));

  const para = short("2.1.1", read("short-2.1.1-paraphrase.txt"));
  check("换一种说法 → 没有被判成「未覆盖」的", para.every((s) => states(s.points).every((x) => x !== "miss")), para.map((s) => states(s.points)));
  check("换一种说法 → 说法差别大的标为「可能已覆盖」，待本人确认", para.reduce((n, s) => n + s.maybes, 0) >= 3, para.map((s) => [s.hits, s.maybes]));
  check("「可能已覆盖」不计分：标注规范命中 5 条 → 估满 3 分；清洗规范按命中数给", para[1].score === 3 && para[0].score === para[0].hits, para.map((s) => [s.score, s.max]));

  const off = read("short-2.1.1-unrelated.txt");
  const unrelated = short("2.1.1", off);
  check("无关文本 → 全部未覆盖，估分 0", unrelated.every((s) => s.hits === 0 && s.maybes === 0 && s.score === 0), unrelated.map((s) => [s.hits, s.maybes]));

  const manual = short("2.1.1", off, { "0.0.0": true, "1.0.2": true });
  check("手动改判 → 记为已覆盖（只有改判的那两条）", manual[0].points[0].by === "manual" && manual[1].points.find((p) => p.key === "1.0.2")?.by === "manual" && manual.flatMap((s) => s.points).filter((p) => p.by === "manual").length === 2, manual.map((s) => s.points.map((p) => p.by)));
  // 认错了的也可以改判为「未覆盖」：不计分，估分随之下调
  const demoted = short("2.1.1", read("short-2.1.1-ref.txt"), { "0.0.0": false, "0.0.1": false });
  // 「每答对 1 点得 1 分，最高 2 分」：5 条改掉 2 条还剩 3 条，仍是满分；改掉 4 条只剩 1 分
  check("手动改判为未覆盖 → 不计分：5 条改掉 2 条仍是 2 / 2，改掉 4 条是 1 / 2", demoted[0].hits === 3 && demoted[0].score === 2 && demoted[0].points[0].by === "manual" && short("2.1.1", read("short-2.1.1-ref.txt"), { "0.0.0": false, "0.0.1": false, "0.0.2": false, "0.0.3": false })[0].score === 1, [demoted[0].hits, demoted[0].score]);
}

{
  const spec = pointsOf("2.2.2")!;
  const ok = short("2.2.2", read("short-2.2.2-numbers-ok.txt"));
  check("模型性能写成 0.826 / 0.790（官方：小数点后 3 位正确）→ 命中", ok[0].hits === 2 && ok[0].points.every((p) => p.by === "number" && p.number?.ok === true), ok[0].points.map((p) => [p.state, p.by]));
  const off = short("2.2.2", read("short-2.2.2-numbers-off.txt"));
  check("模型性能写成 0.862 / 0.709 → 未覆盖，并给出参考数值", off[0].hits === 0 && off[0].points.every((p) => p.state === "miss" && p.number?.ok === false && p.number.missing.length === 1), off[0].points.map((p) => p.number));
  check("模型性能没写评分口径 → 只统计覆盖了几条，不给分", ok[0].score === null && ok[0].max === null);
  check("2.2.2 其余两栏：错误分析 3/3、改进建议 6/6", ok[1].hits === 3 && ok[2].hits === 6, ok.map((s) => [s.hits, s.total]));
  void spec;

  const isolated = short("2.2.2", "1、模型性能\n训练集得分: 0.826\n测试集得分: 0.790\n2、错误分析\n（略）\n3、改进建议\n（略）");
  check("「训练集 / 测试集」只出现在模型性能栏 → 不会被算成错误分析里的「过拟合」", isolated[0].hits === 2 && isolated[1].points[0].state === "miss", isolated[1].points.map((p) => p.state));

  const table = short("2.2.1", read("short-2.2.1-table.txt"))[0];
  const labels = pointsOf("2.2.1")!.sections[0].groups[0].points.map((p) => p.label);
  check("贴一张 sklearn 分类报告表格（官方：小数点后第 1 位正确）→ 8 条全部命中", table.hits === 8, table.points.map((p, i) => [labels[i], p.state]));
  const tableOff = short("2.2.1", read("short-2.2.1-table-off.txt"))[0];
  check("表里把 0.14 写成 0.41 → 只有「类别 1 的 recall」未覆盖", tableOff.hits === 7 && tableOff.points[5].state === "miss" && tableOff.points[5].number?.missing.join() === "0.14", tableOff.points.map((p) => p.state));
}

{
  const ref = short("3.1.3", read("short-3.1.3-ref.txt"));
  check("3.1.3 参考原文 → 分析报告 7/7、优化方向 6/6", ref[0].hits === 7 && ref[1].hits === 6, ref.map((s) => [s.hits, s.total]));
  const para = short("3.1.3", read("short-3.1.3-paraphrase.txt"));
  check("3.1.3 换一种说法 → 分析报告基本都认出来，优化方向认出写了的 3 条", para[0].hits + para[0].maybes >= 6 && para[1].hits === 3, para.map((s) => [s.hits, s.maybes, s.total]));
  check("「仅需回答 3 个优化方向」但没写分值 → 只提示覆盖了几条", para[1].score === null && para[1].basis?.includes("仅需回答 3 个") === true, para[1].basis);
  const withNumbers = para[0].points.filter((p) => p.number);
  check("带参考数值的要点：写了数就顺带核对（5000 步、1100 步、0.698 秒）", withNumbers.length >= 3 && withNumbers.every((p) => p.number?.ok), withNumbers.map((p) => p.number));
}

// ── 填空题 ─────────────────────────────────────────────────────────────────
group("填空题");
{
  const doc = docOf("4.1.1") as DocTemplate;
  const answers = read("fills-4.1.1.txt").trimEnd().split("\n");
  const results = doc.fills.map((f, i) => matchFill(f, answers[i] ?? ""));
  check("照参考填 / 换说法 → 已覆盖", [0, 1, 2, 4].every((i) => results[i].state === "hit"), states(results));
  check("把「视频数据标注」填到「图像」那一空 → 至多「可能已覆盖」，并点出缺的区分词", results[3].state === "maybe" && results[3].must?.includes("图像") === true, results[3]);
  const score = fillScore(results);
  check("「可能已覆盖」的空按一半计：4.5 / 5", score.hits === 4 && score.maybes === 1 && score.score === 4.5 && score.max === 5, score);

  const pandas = docOf("4.1.4") as DocTemplate;
  const shifted = pandas.fills.map((f, i) => matchFill(f, pandas.fills[(i + 1) % 5].ref!));
  check("4.1.4 五个空的答案整体错位一格 → 没有一个被判成已覆盖", shifted.every((r) => r.state !== "hit") && fillScore(shifted).hits === 0, states(shifted));
  const allShifted = templates.map((t) => t.fills.map((f, i) => matchFill(f, t.fills[(i + 1) % 5].ref!).state));
  check("10 份模板都把答案整体错位一格 → 50 个空里没有一个被判成已覆盖", allShifted.flat().every((s) => s !== "hit"), allShifted.map((s) => s.join("")));
  const exact = pandas.fills.map((f) => matchFill(f, f.ref!));
  check("4.1.4 照参考填 → 5 / 5", exact.every((r) => r.state === "hit") && fillScore(exact).score === 5, states(exact));
  const paraphrased = pandas.fills.map((f, i) => matchFill(f, i === 2 ? "学会用 Pandas 做数据转换" : f.ref!));
  check("4.1.4 第 3 空换说法（带着「转换」）→ 仍然 5 / 5", paraphrased.every((r) => r.state === "hit"), states(paraphrased));
  const empty = pandas.fills.map((f) => matchFill(f, ""));
  check("没填 → 全部未覆盖，0 分", empty.every((r) => r.state === "miss") && fillScore(empty).score === 0);

  // 4.2.5 是句中填空：短答案、并列选项
  const short = (docOf("4.2.5") as DocTemplate).fills.map((f, i) => matchFill(f, ["LabelImg", "CNN", "跨学科团队", "加密", "AR 和 VR"][i]));
  check("句中填空：「使用⟦1⟧等标注工具」只写其中一个、「AR/VR」写成「AR 和 VR」→ 已覆盖", short[0].state === "hit" && short[4].state === "hit" && short[2].state === "hit", states(short));
  check("句中填空：只写了半个（「加密技术」写成「加密」）→ 可能已覆盖", short[3].state === "maybe", states(short));
}

// ── 学习数据的导出 / 导入（成绩报告页）─────────────────────────────────────
group("学习数据的导出 / 导入");
{
  const base = (): Store => ({
    practice: { "2.2-0": { done: true, lastAt: "2026-12-01" } },
    history: [{ date: "2026-12-01", score: 80, theory: null, practical: null, minutes: 60 }],
    wrongBook: [{ id: "s5", type: "单选", text: "题干", count: 1 }],
    answerKey: { judge: { "1": "√" } },
    theoryDone: { s5: "2026-12-01" },
    mastered: {},
    materialDir: "/somewhere/materials",
    materialDirCustom: true,
    mockProfile: { ticket: "绝不能导出的凭据" },
    practicalAnswers: { "2.2-0": "旧草稿" },
    practicalFills: {},
  });
  const exported = buildBackup(base());
  check(
    "导出含全部学习数据，不含素材目录与模拟平台登录信息",
    ["answerKey", "history", "mastered", "practice", "practicalAnswers", "practicalFills", "theoryDone", "wrongBook"].every((k) => k in exported) &&
      Object.keys(exported).length === 8 &&
      !JSON.stringify(exported).includes("凭据") &&
      !JSON.stringify(exported).includes("/somewhere"),
    Object.keys(exported),
  );

  check("读不了的 JSON 报错", parseBackup("{oops").ok === false && parseBackup("[1,2]").ok === false);
  check("没有学习数据的 JSON 报错", parseBackup('{"foo":1}').ok === false);
  const picked = parseBackup(JSON.stringify({ history: [null, { date: "x" }], practicalFills: { "4.1-0": ["a", 1, null], "4.2-0": "不是数组" }, wrongBook: [{ id: 5 }, { text: "没有 id" }, { id: "s9", count: 2 }] }));
  check(
    "结构不对的字段与条目被忽略，其余照常读入",
    picked.ok && picked.data.history?.length === 1 && JSON.stringify(picked.data.practicalFills) === '{"4.1-0":["a","1",""]}' && picked.data.wrongBook?.length === 1,
    picked,
  );

  const cur = base();
  const inc = {
    practice: { "2.2-0": { done: false, lastAt: "2026-11-01", check: { short: undefined } }, "3.2-3": { done: true, lastAt: "2026-11-02" } },
    history: [...cur.history, { date: "2026-11-03", score: 70, theory: null, practical: null, minutes: 55 }],
    wrongBook: [{ id: "s5", type: "单选", text: "题干", count: 4 }, { id: "s6", type: "单选", text: "新错题", count: 1 }, { id: "s7", type: "单选", text: "次数更少", count: 1 }],
    practicalAnswers: { "2.2-0": "别处的草稿", "2.2-3": "新增草稿" },
    practicalFills: { "4.1-0": ["", "b", "", "", ""] },
    answerKey: { judge: { "2": "×" }, single: { "1": "A" } },
  };
  const { patch, report } = mergeBackup(cur, inc);
  const p2 = { ...cur, ...patch } as Store;
  check("考试场次按内容去重后追加", patch.history?.length === 2 && report.history === 1, patch.history);
  check("错题同 id 取较大次数，新的追加", p2.wrongBook.find((w) => w.id === "s5")?.count === 4 && p2.wrongBook.find((w) => w.id === "s6")?.count === 1 && p2.wrongBook.length === 3, p2.wrongBook);
  check("实操进度按键合并（导入的为准），核对结果跟着进来", p2.practice["2.2-0"].done === false && p2.practice["3.2-3"].done === true && "check" in p2.practice["2.2-0"], p2.practice);
  check("简答草稿、填空、导入答案按键合并", p2.practicalAnswers["2.2-0"] === "别处的草稿" && p2.practicalAnswers["2.2-3"] === "新增草稿" && p2.practicalFills["4.1-0"]?.[1] === "b" && p2.answerKey.judge?.["1"] === "√" && p2.answerKey.judge?.["2"] === "×" && p2.answerKey.single?.["1"] === "A", [p2.practicalAnswers, p2.practicalFills, p2.answerKey]);
  check("汇总报数", mergeSummary(report) === "考试记录 1 场、错题 2 条、实操进度 2 题、简答草稿 2 题、填空与代码作答 1 题、导入答案 2 条", mergeSummary(report));
  const again = mergeBackup({ ...base(), ...patch }, inc);
  check("同一份文件再导一次：没有变化就不产生写入", Object.keys(again.patch).length === 0 && mergeSummary(again.report) === "", again);

  // 网页版代码作答器的填写内容（practicalCodeFills）：导出时有才带上（桌面版的导出保持原样），导入时与填空一起计入「填空与代码作答」
  const withCode = base();
  withCode.practicalCodeFills = { "1.1-0": ["pd.read_csv('a.csv')", ""] };
  const ex2 = buildBackup(withCode);
  check("代码作答内容有才导出", "practicalCodeFills" in ex2 && ex2.practicalCodeFills?.["1.1-0"]?.[0] === "pd.read_csv('a.csv')" && !("practicalCodeFills" in buildBackup(base())), ex2.practicalCodeFills);
  const codeIn = parseBackup(JSON.stringify({ practicalCodeFills: { "1.1-0": ["x", 2], "2.1-0": "不是数组" } }));
  check("读入代码作答内容：结构不对的条目跳过", codeIn.ok && Object.keys(codeIn.data.practicalCodeFills ?? {}).length === 1 && codeIn.data.practicalCodeFills?.["1.1-0"]?.[1] === "2", codeIn);
  const m3 = mergeBackup(base(), codeIn.ok ? codeIn.data : {});
  check("代码作答内容并入 store，计入填空与代码作答", m3.patch.practicalCodeFills?.["1.1-0"]?.length === 2 && m3.report.fills === 1 && mergeSummary(m3.report) === "填空与代码作答 1 题", m3);
}

// ── 语法高亮的分词（网页版作答器与参考答案用）────────────────────────────────
{
  group("语法高亮的分词");
  const toks = (text: string) => tokenizePython(text).map((t) => `${t.type}:${text.slice(t.start, t.end)}`);
  const same = (got: unknown, want: unknown) => JSON.stringify(got) === JSON.stringify(want);
  const t1 = toks("import pandas as pd");
  check("关键字按整词匹配，import / as 都认", same(t1, ["keyword:import", "keyword:as"]), t1);
  check("名字里包含关键字不算（important、portrait）", tokenizePython("important = portrait").length === 0);
  const t2 = toks("x = True; y = None; z = False");
  check("True / None / False 算关键字", same(t2, ["keyword:True", "keyword:None", "keyword:False"]), t2);
  const t3 = toks("print(x); len = 1; range(3)");
  check("被调用的内建函数算关键字，同名的变量不算；数值与字符串同色", same(t3, ["keyword:print", "string:1", "keyword:range", "string:3"]), t3);
  const t4 = toks(`print("保存为 'a.csv'")`);
  check("双引号里的单引号：整段是一个字符串", same(t4, ["keyword:print", `string:"保存为 'a.csv'"`]), t4);
  const t5 = toks("x = 'a#b'  # 说明 2分");
  check("字符串里的 # 不算注释，行尾注释到行尾为止", same(t5, ["string:'a#b'", "comment:# 说明 2分"]), t5);
  const t6 = toks("bins = [0, 18.5, 24, np.inf]");
  check("数值与字符串同色，属性名 np.inf 不受影响", same(t6, ["string:0", "string:18.5", "string:24"]), t6);
  const fstr = "f'均方误差: {__________}\\n'";
  check("f 字符串整体算一个字符串（空位在花括号里也一样）", same(toks(fstr), [`string:${fstr}`]), toks(fstr));
  const quoted = "cleaned_file_path = '__________'";
  const q = quoted.indexOf("'");
  const before = sliceTokens(tokenizePython(quoted), 0, q + 1);
  const after = sliceTokens(tokenizePython(quoted), quoted.length - 1, quoted.length);
  check("引号里的空位：字符串跨过空位，裁开后两侧的引号仍着色", before.length === 1 && before[0].start === q && after.length === 1 && after[0].type === "string", [before, after]);
  const broken = "x = (t == ' 高 风 险 患 者\n').mean())\nprint(x)";
  const tb = tokenizePython(broken);
  const eol = broken.indexOf("\n");
  check("没闭合的字符串到行尾为止，不串到下一行", tb[0]?.end === eol && tb[1]?.start === eol + 1 && tb.some((t) => broken.slice(t.start, t.end) === "print"), tb);
  const td = toks("def show(*args, **kwargs):");
  check("def 后面的名字单独着色", same(td, ["keyword:def", "def:show"]), td);
  const t7 = toks("open(path, 'rb')");
  check("引号里的 rb 不是字符串前缀", same(t7, ["keyword:open", "string:'rb'"]), t7);
  const raw = toks("re.compile(r'\\d+')");
  check("带前缀的字符串", same(raw, ["string:r'\\d+'"]), raw);
  const t8 = toks("# 创建新列'RiskLevel'，根据住院天数判断风险等级 3分\nrisk_counts = data['RiskLevel'].value_counts()");
  check("注释里的引号不影响下一行", same(t8, ["comment:# 创建新列'RiskLevel'，根据住院天数判断风险等级 3分", "string:'RiskLevel'"]), t8);
  check(
    "20 道题的模板：注释都不跨行",
    CODE_QUESTIONS.every((q) => codeSpec(q)!.spec.cells.every((c) => tokenizePython(c).every((t) => t.type !== "comment" || !c.slice(t.start, t.end).includes("\n")))),
  );
  // 参考答案的代码块：整块都是代码，逐行分词（哪几行是代码由 lib/practical/reference.ts 分好）
  const lt = toks("y = df['daily_steps'] # 替换为实际的目标变量名称");
  check("参考答案的代码行：字符串、注释都认出来", same(lt, ["string:'daily_steps'", "comment:# 替换为实际的目标变量名称"]), lt);
  const fstrLine = "xgb_report_file.write(f'XGBoost 训练集得分: {xgb_model.score(X_train, y_train)}\\n')";
  check("参考答案的代码行：f'…' 是字符串（前缀后面紧跟着字母，不是英文撇号）", same(toks(fstrLine), [`string:f'XGBoost 训练集得分: {xgb_model.score(X_train, y_train)}\\n'`]), toks(fstrLine));
}

// ── 空位输入的辅助（网页版作答器用）────────────────────────────────────────
{
  group("空位输入的辅助");
  const same = (got: unknown, want: unknown) => JSON.stringify(got) === JSON.stringify(want);
  const a = typeChar("", 0, 0, "(");
  check("左括号补上右括号，光标落在中间", same(a, { value: "()", caret: 1 }), a);
  const b = typeChar("abc", 0, 3, "'");
  check("有选中的文字就把它包起来", same(b, { value: "'abc'", caret: 5 }), b);
  const c = typeChar("()", 1, 1, ")");
  check("下一个字符就是右括号时跳过去，不再插一个", same(c, { value: "()", caret: 2 }), c);
  const d = typeChar("x = ", 4, 4, "'");
  check("引号成对，光标落在中间", same(d, { value: "x = ''", caret: 5 }), d);
  check("it's 里的撇号不配对", typeChar("it", 2, 2, "'") === null);
  check("引号后面紧跟字母时不配对（已经有一个字符串的开头）", typeChar("abc'", 0, 0, "'") === null);
  check("括号后面紧跟字母数字时只输入前一半", typeChar("abc", 0, 0, "(") === null);
  check("右括号按原样输入", typeChar("", 0, 0, ")") === null && typeChar("(", 1, 1, "]") === null);
  const e = backspace("()", 1, 1);
  check("退格删掉空的一对", same(e, { value: "", caret: 0 }), e);
  check("退格遇到一对里有内容、或有选中区域时不处理", backspace("(a)", 2, 2) === null && backspace("()", 0, 2) === null);
  check("中文按两个字符宽计算，字母数字算一个", displayWidth("'高风险患者'") === 12 && displayWidth("abc") === 3 && displayWidth("") === 0, displayWidth("'高风险患者'"));
  check("粘贴：多行压成一行，去掉缩进和末尾多余的符号；括号里合法的尾逗号保留", tidyPaste("pd.read_csv(\n    'a.csv',\n);") === "pd.read_csv( 'a.csv', )");
  check("粘贴：普通的一行只去掉首尾空白", tidyPaste("  x.tail()  ") === "x.tail()");
  check("粘贴：Windows 换行与空行", tidyPaste("a = 1\r\n\r\n  b = 2\r\n") === "a = 1 b = 2");
  const f = insertChar("", 0, 0, "[");
  const g = insertChar("ab", 1, 1, "_");
  check("输入条的符号键：括号引号走配对规则，其余原样插入", same(f, { value: "[]", caret: 1 }) && same(g, { value: "a_b", caret: 2 }), [f, g]);
}

// ── 题目背景的排版（桌面版与网页版的实操页共用）──────────────────────────────
// 官方任务书的背景是从 PDF 提取的，卡片标题写的是「官方原文」：排完版必须与原文逐字相同，只认得出结构的才排成列表
{
  group("题目背景的排版");
  const squash = (s: string) => s.replace(/\s+/g, "");
  const words = (b: BackgroundBlock) =>
    b.kind === "text" ? b.text : b.kind === "fields" ? b.items.map((i) => i.name + i.colon + i.desc).join("") : b.items.map((i) => (i.marker ?? "") + (i.label ?? "") + (i.colon ?? "") + i.text).join("");
  const layout = Object.entries(tasksJson).map(([q, t]) => ({ q, source: t.background ?? "", blocks: layoutBackground(t.background ?? "") }));
  const of = (q: string) => layout.find((x) => x.q === q)!;
  const lists = (q: string) => of(q).blocks.filter((b): b is BackgroundList => b.kind === "list");
  const fields = (q: string) => (of(q).blocks.find((b): b is BackgroundFields => b.kind === "fields"))?.items ?? [];

  const changed = layout.filter((x) => squash(x.blocks.map(words).join("")) !== squash(x.source)).map((x) => x.q);
  check("40 道题的背景排完版后与原文逐字相同（不计空白）", layout.length === 40 && changed.length === 0, changed);
  const dataSets = ["1.1.1", "1.1.2", "1.1.3", "1.1.4", "1.1.5"];
  check("1.1.x 的五张字段表都认出来了，别的题没有被误认", dataSets.every((q) => fields(q).length >= 5) && layout.filter((x) => fields(x.q).length).length === 5);
  const f114 = fields("1.1.4");
  check(
    "1.1.4 的字段表：10 个字段，名称与说明对得上",
    f114.length === 10 && f114[0].name === "UserID" && f114[0].colon === ":" && f114[0].desc === "用户ID" && f114[9].name === "LoginFrequency" && f114[9].desc === "登录频率（每日、每周、每月）",
    f114,
  );
  const f113 = fields("1.1.3");
  check("1.1.3 的字段表：说明里的「0: 否，1: 是」不会被当成字段", f113.length === 9 && f113.some((i) => i.name === "Default" && i.desc === "是否违约（0: 否，1: 是）"), f113.map((i) => i.name));
  const flows = ["3.2.1", "3.2.2", "3.2.3", "3.2.4"];
  check(
    "3.2.x 的「1)…； 2)…」排成带编号的四步，编号留原文",
    flows.every((q) => lists(q).length === 1 && lists(q)[0].items.length === 4 && lists(q)[0].items[0].marker === "1)" && lists(q)[0].items[0].text.startsWith("加载")),
    flows.map((q) => lists(q)[0]?.items.map((i) => i.marker)),
  );
  check("3.2.1 第 3 步的内容", lists("3.2.1")[0].items[2].marker === "3)" && lists("3.2.1")[0].items[2].text === "使用“resnet.onnx”模型对加载的图片进行识别；", lists("3.2.1")[0].items[2]);
  const l421 = lists("4.2.1");
  check(
    "4.2.1 前后两个列表都认出来了：先是四句一条的目标，再是带标签的五条业务需求",
    l421.length === 2 && l421[0].items.length === 4 && l421[0].items.every((i) => i.marker === undefined && i.label === undefined) && l421[1].items.length === 5 && l421[1].items[0].label === "顾客行为分析" && l421[1].items[0].colon === "：" && l421[1].items[0].text.startsWith("收集顾客购物习惯"),
    l421.map((l) => l.items.length),
  );
  check(
    "4.2.x 的目标 / 业务需求都排成带标签的条目",
    ["4.2.2", "4.2.3", "4.2.4", "4.2.5"].every((q) => lists(q).length === 1 && lists(q)[0].items.length >= 4 && lists(q)[0].items.every((i) => i.label !== undefined && i.label.length <= 16)),
  );
  check("短的背景原样一段（1.2.2）", of("1.2.2").blocks.length === 1 && of("1.2.2").blocks[0].kind === "text");
  check("分号后面没有空格的并列句不硬拆成列表（1.2.1）", of("1.2.1").blocks.length === 1 && of("1.2.1").blocks[0].kind === "text");
  check("3.2.5 的引导句后面没有条目，不当列表", of("3.2.5").blocks.length === 2 && lists("3.2.5").length === 0);
  check("1.1.5：叙述、字段引导句、字段表、任务交代四块（引导句前原文没有空格）", JSON.stringify(of("1.1.5").blocks.map((b) => b.kind)) === JSON.stringify(["text", "text", "fields", "text"]));
  const t212 = of("2.1.2").blocks.filter((b): b is BackgroundText => b.kind === "text");
  check("「现要求…」紧贴在句号后面也另起一段（2.1.2）", of("2.1.2").blocks.length === 2 && t212.length === 2 && t212[1].text.startsWith("现要求") && !t212[0].text.includes("现要求"), t212.map((b) => b.text.slice(-12)));
  check("4.2.4 最长的一道：6 条业务需求一条不少", lists("4.2.4")[0].items.length === 6 && lists("4.2.4")[0].items[5].label === "持续学习与更新");
  check("空背景不产出任何块", layoutBackground("  \n ").length === 0);
  check(
    "凑不够三条的不当列表；只有一个字段的不是字段表",
    layoutBackground("原因包括：甲。乙。").length === 1 && layoutBackground("数据包含以下字段： a: 甲 说明文字 b: 乙").length === 1,
  );
}

// ── 参考答案的排版（桌面版与网页版的实操页共用）──────────────────────────────
// 参考答案是从官方 PDF 提取的：段落被版面的硬换行切碎，代码被页边折断，结构（小问、标题、编号、标签）全糊在一起。
// 排完版必须与原文逐字相同（不计空白），只接回能确定的折断、只把认得出的结构排成列表 / 代码块
{
  group("参考答案的排版");
  const squash = (s: string) => [...s].filter((ch) => !/\s/.test(ch)).join("");
  const labeled = (x: { label?: string; colon?: string; text: string }) => (x.label ?? "") + (x.colon ?? "") + x.text;
  const words = (b: RefBlock) =>
    b.kind === "code" || b.kind === "output"
      ? b.lines.join("")
      : b.kind === "list"
        ? b.items.map((i) => i.marker + labeled(i)).join("")
        : b.kind === "heading"
          ? b.text
          : b.kind === "para"
            ? labeled(b)
            : b.marker + labeled(b);
  const layout = Object.entries(practicalReference).map(([q, source]) => ({ q, source, blocks: layoutReference(source) }));
  const kindsOf = (blocks: RefBlock[]) => blocks.map((b) => b.kind).join(",");
  const linesOf = (source: string) => layoutReference(source).flatMap((b) => (b.kind === "code" || b.kind === "output" ? b.lines : []));
  const of = (q: string) => layout.find((x) => x.q === q)!.blocks;
  const kinds = (q: string) => kindsOf(of(q));
  const paras = (q: string) => of(q).filter((b): b is RefPara => b.kind === "para");
  const lists = (q: string) => of(q).filter((b): b is RefList => b.kind === "list");
  const headings = (q: string) => of(q).filter((b) => b.kind === "heading").map((b) => b.text);
  const code = (q: string) => of(q).filter((b): b is RefCode => b.kind === "code").flatMap((b) => b.lines);
  const hasLine = (q: string, part: string) => code(q).some((l) => l.includes(part));

  const changed = layout.filter((x) => squash(x.blocks.map(words).join("")) !== squash(x.source)).map((x) => x.q);
  check("40 道题的参考答案排完版后与原文逐字相同（不计空白）", layout.length === 40 && changed.length === 0, changed);

  // 说明文字
  check("1.2.1：两个小问、带标签的两段、引导句、两组编号条目", kinds("1.2.1") === "part,para,para,part,heading,list,heading,list", kinds("1.2.1"));
  const p121 = paras("1.2.1");
  check(
    "1.2.1：被折断的行接回成整段，标签单独给出",
    p121.length === 2 && p121[0].label === "情感识别准确性不高" && p121[0].colon === "：" && p121[0].text === "用户发现系统对评价的情感倾向判断不准确，导致分析结果与实际情况存在偏差。这会让用户感到不满，因为他们依赖情感识别来获取准确的用户反馈，不准确的结果会影响他们的决策。",
    p121[0],
  );
  const l121 = lists("1.2.1");
  check(
    "1.2.1：两组编号条目各 4 条，序号留原文，折断的行接回",
    l121.length === 2 && l121.every((l) => l.items.length === 4) && l121[0].items[3].marker === "4." && l121[1].items[1].text === "系统响应速度得到显著加快，用户体验得到显著提升，使用户能够更快速地获取情感识别结果。",
    l121.map((l) => l.items.map((i) => i.marker + i.text)),
  );
  const b122 = of("1.2.2")[0];
  check("1.2.2：小问只有编号时 text 为空；三处折断都接回", b122.kind === "part" && b122.marker === "（1）" && b122.text === "" && paras("1.2.2")[0].text === "数据准确性受环境干扰大，异常预警响应慢，数据处理效率低。", b122);
  const p311 = paras("3.1.1");
  check(
    "3.1.1：写满一行又没有句号，后面以「标签：」开头的是另一段，不接",
    p311.some((p) => p.label === "响应时间较短的功能" && p.text === "查询新闻") && !p311.some((p) => p.text.includes("查天气响应时间")),
    p311.map((p) => labeled(p)),
  );
  const l314 = lists("3.1.4")[0];
  check("3.1.4：时刻「7：30」里的冒号不是标签", l314.items[0].label === undefined && l314.items[0].text.startsWith("早上 7：30 分的平均血压值最高"), l314.items[0]);
  const l213 = lists("2.1.3")[0];
  check(
    "2.1.3：中文之间被版面撑开的空格去掉，字母数字两边的保留",
    l213.items[1].label === "异常值处理" && l213.items[1].text === "使用箱线图对每个数值变量进行可视化，识别潜在的异常值。" && l213.items[4].text === " 将经过清洗和处理后的数据保存为新的 CSV 文件，以便后续使用。",
    l213.items[1],
  );
  const b421 = of("4.2.1");
  check("4.2.1：前后都不是编号的「1. 数据源确定」是小标题；20 条带标签的段落", b421[0].kind === "heading" && b421[1].kind === "heading" && b421[1].text === "1. 数据源确定" && lists("4.2.1").length === 0 && paras("4.2.1").filter((p) => p.label !== undefined).length === 20, kinds("4.2.1"));
  const l211 = lists("2.1.1");
  check("2.1.1：挨着编号的第 7 条仍是条目（没有标签）", l211.length === 2 && l211[1].items.length === 7 && l211[1].items[6].label === undefined && l211[1].items[6].text === "数据清洗和标注规范文档", l211[1].items[6]);
  check("4.1.1：只有标签的「内容：」是引导句；章名是小标题", headings("4.1.1").filter((h) => h === "内容：").length === 8 && headings("4.1.1").includes("Label Studio 简介与安装") && paras("4.1.1")[0].label === "学习目标", headings("4.1.1"));
  const l315 = lists("3.1.5");
  check("3.1.5：「优化方向 1.」的序号连同前面的字一起留原文", l315.length === 8 && l315.every((l) => l.items.length === 1) && l315[0].items[0].marker === "优化方向 1." && l315[7].items[0].marker === "优化方向 8.", l315.map((l) => l.items[0].marker));
  const out221 = of("2.2.1").find((b) => b.kind === "output");
  check("2.2.1：分类报告是程序输出（三行）", out221?.kind === "output" && out221.lines.length === 3 && out221.lines[0] === "precision recall f1-score support", out221);
  check("2.2.5：「1.特征选择问题:」序号后没有空格也认得出；半角冒号也是分隔符", lists("2.2.5")[0].items[0].marker === "1." && lists("2.2.5")[0].items[0].label === "特征选择问题" && lists("2.2.5")[0].items[0].colon === ":", lists("2.2.5")[0].items[0]);

  // 代码
  check("1.1.1：引号里被折断的字符串接回一行；说明文字没有混进代码块", kinds("1.1.1") === "heading,code" && hasLine("1.1.1", "(x == ' 高 风 险 患 者').mean())") && code("1.1.1").length === 35, kinds("1.1.1"));
  check(
    "行尾注释的后半截接回：中文的（1.1.3）、字母数字的（3.2.3）、只剩一个 # 的（3.2.3）",
    hasLine("1.1.3", "#LoanAmount 数据的合理性审核") && hasLine("3.2.3", "N=batch size, C=channels, H=height, W=width") && hasLine("3.2.3", "# ort_session.get_inputs()[0].name 是获取模型的第一个输入的名字") && kinds("3.2.3") === "heading,code,heading,list",
    code("3.2.3").filter((l) => /batch size|get_inputs\(\)\[0\]\.name 是/.test(l)),
  );
  check(
    "括号里换行的不动：那也还是成立的代码（1.1.2 的「)」、2.2.2 的 Pipeline、2.2.4 的 XGBoost 参数）",
    code("1.1.2").includes(")") && code("2.2.2").includes("('scaler', StandardScaler()),") && code("2.2.4").includes("learning_rate=0.05, # 降低学习率"),
    code("2.2.4").slice(41, 46),
  );
  check(
    "括号配平了却以等号收尾的接回（2.1.5）；页边吃掉的空格补回来（2.1.1 的 model year、2.2.3 的实参）",
    hasLine("2.1.5", "data_cleaned['How do you describe your current level of fitness ?'] = label_encoder.fit_transform(data_cleaned['How do you describe your current level of fitness ?'])") &&
      hasLine("2.1.1", "'acceleration', 'model year', 'origin']") &&
      hasLine("2.2.3", "{mean_squared_error(y_test, y_pred_xgb)}\\n')"),
    code("2.1.1").filter((l) => l.includes("model")),
  );
  check(
    "中文只在字符串里的是代码：f'XGBoost 训练集得分: …' 不是说明文字",
    kinds("2.2.3").startsWith("part,code,part,") && hasLine("2.2.3", "xgb_report_file.write(f'XGBoost 训练集得分: {xgb_model.score(X_train, y_train)}\\n')") && hasLine("2.2.3", "xgb_report_file.write(f'XGBoost 均方误差(MSE): {mean_squared_error(y_test, y_pred_xgb)}\\n')"),
    kinds("2.2.3"),
  );
  check("2.1.4：小问、代码、小问、标题、编号条目的顺序", kinds("2.1.4") === "part,code,part,heading,list,heading,list", kinds("2.1.4"));
  check("3.2.5：代码里的空行留着，结尾的空行去掉；非官方的那一问照样排出来", code("3.2.5").filter((l) => !l.trim()).length === 10 && code("3.2.5")[code("3.2.5").length - 1].trim() !== "" && kinds("3.2.5") === "heading,code,part", kinds("3.2.5"));
  const stray = layout.filter((x) => code(x.q).some((l) => /^[（(]\s*\d+\s*[)）]/.test(l))).map((x) => x.q);
  check("小问的编号不会混进代码块", stray.length === 0, stray);

  // 收起时的那句话
  check("收起时的那句话：有几个小问、多长", referenceSummary(of("1.2.1")) === "2 个小问 · 约 617 字" && referenceSummary(of("1.1.1")) === "参考代码 35 行" && referenceSummary(of("2.2.1")) === "2 个小问 · 代码 49 行 · 约 479 字", [
    referenceSummary(of("1.2.1")),
    referenceSummary(of("1.1.1")),
    referenceSummary(of("2.2.1")),
  ]);

  // 规则本身（不依赖题库的几个小例子）
  const fill = (n: number) => "甲".repeat(n);
  const text = (blocks: RefBlock[]) => blocks.map(words).join("|");
  check(
    "一行写满了、又没写完一句，后面是同一句的后半截；没写满的、写满但以句号收尾的，都另起一段",
    text(layoutReference(`${fill(38)}\n乙。`)) === `${fill(38)}乙。` && text(layoutReference("甲乙丙\n丁戊。")) === "甲乙丙|丁戊。" && text(layoutReference(`${fill(38)}。\n乙。`)) === `${fill(38)}。|乙。`,
    [text(layoutReference(`${fill(38)}\n乙。`)), text(layoutReference(`${fill(38)}。\n乙。`))],
  );
  check(
    "后半截以「标签：」开头的不接（标签至少两个字）；只以半个词开头的照接",
    text(layoutReference(`${fill(36)}\n标签：说明`)) === `${fill(36)}|标签：说明` && text(layoutReference(`${fill(38)}\n案：`)) === `${fill(38)}案：`,
    [text(layoutReference(`${fill(36)}\n标签：说明`)), text(layoutReference(`${fill(38)}\n案：`))],
  );
  check("只有字符串里有中文的是代码；整段注释也算代码", kindsOf(layoutReference("x = f'中文 {a}'\n# 注释\ny = 1")) === "code" && linesOf("x = f'中文 {a}'\n# 注释\ny = 1").length === 3);
  check("空答案不产出任何块", layoutReference("  \n ").length === 0);
}

// ── 可选：本机实跑 ─────────────────────────────────────────────────────────
if (RUN) {
  group("本机实跑（--run）");
  const python = process.env.ATP_PYTHON ?? join(homedir(), "Library/Application Support/AI Trainer Prep/venv/bin/python");
  if (!existsSync(python)) {
    check(`找不到应用的 Python 环境：${python}`, false);
  } else {
    const { spec, refs } = codeSpec("1.1.1")!;
    const expected = expectedOf("1.1.1")!;
    const runner = join(dirname(fileURLToPath(import.meta.url)), "run-notebook.py");
    type Run = { cells: { stdout: string; error: { ename: string; evalue: string; line0: number | null } | null }[]; files: string[]; fileHeads: Record<string, string>; fileRows: Record<string, number> };
    const grade = (name: string) => {
      const submitted = parseNotebookFile(read(name), name);
      const out = JSON.parse(execFileSync(python, [runner, "1.1.1", join(FIXTURES, name)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Run;
      // 实跑的输出按单元格顺序对应回文件里的代码单元格（两边都跳过了空白单元格）
      const cells: CellOutput[] = submitted.cells.map((c, i) => ({ ...c, stdout: out.cells[i]?.stdout ?? "", error: out.cells[i]?.error ?? null }));
      return { check: checkNotebook(spec, refs, expected, { cells, ran: true }, { contents: out.fileHeads, names: out.files }), rows: out.fileRows };
    };
    const a = grade("1.1.1-ref.ipynb");
    check("参考写法实跑 → 没有报错，9 条核对项全过，结果文件齐全，满分", a.check.grade.runtimeError === null && a.check.run.outputsOk === true && a.check.run.passed === 9 && a.check.grade.earned === 22, [a.check.run.passed, a.check.run.failed, a.check.run.missingFiles]);
    check("参考写法实跑 → 结果文件行数与基线一致", a.rows["2.1.1_cleaned_data.csv"] === expected.files.find((f) => f.name === "2.1.1_cleaned_data.csv")?.rows, a.rows);
    const b = grade("1.1.1-sample-wrong.ipynb");
    const wrong = spec.blanks.find((x) => x.cell === 1 && x.line === 6)!.id;
    check("样例实跑 → 报错定位到填错的那一空", b.check.grade.verdicts[wrong] === "error" && b.check.grade.runtimeError?.cell === 1, b.check.grade.runtimeError);
    check("样例实跑 → 输出与预期不一致", b.check.run.outputsOk === false && b.check.run.failed > 0, [b.check.run.passed, b.check.run.failed]);
  }
}

console.log(`\n${failed ? `✗ ${failed} 项未通过` : "✓ 全部通过"}（通过 ${passed} 项${RUN ? "，含本机实跑" : ""}）`);
process.exit(failed ? 1 : 0);
