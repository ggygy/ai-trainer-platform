// 代码题预期输出：实跑基线（expected.raw.json）+ 人工核对项（expected-checks.json）→ 应用数据。
// 运行：npx tsx scripts/practical/build-expected.ts
// 自检：每条核对项都必须在基线上通过，否则报错退出——基线或核对项改了要同步。
// 输出：src/data/practicalExpected.json（参考输出 + 应生成的文件 + 核对项），桌面版展示对照、网页版运行核对共用
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { evalCheck, type Check, type RunOutput } from "../../src/lib/notebook/expected.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../..");
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));

type RawRun = { ok: boolean; seconds: number; cells: { stdout: string; stderr: string; images: number; error: unknown }[]; files: string[]; fileHeads: Record<string, string>; fileRows: Record<string, number> };
type Raw = { meta: Record<string, unknown>; runs: Record<string, RawRun> };

const raw = read(join(HERE, "expected.raw.json")) as Raw;
const checks = read(join(HERE, "expected-checks.json")) as Record<string, Check[] | string>;

const expected: Record<string, object> = {};
let failed = 0;
for (const q of Object.keys(raw.runs).sort()) {
  const run = raw.runs[q];
  const list = (checks[q] as Check[] | undefined) ?? [];
  // 基线上所有来源都在：数据文件只记了行数（没有内容），核对项不能取它们的内容
  const output: RunOutput = { cells: run.cells, files: run.fileHeads, filesKnown: true, fileNames: run.files };
  const bad = list.filter((c) => !evalCheck(c, output).ok);
  failed += bad.length;
  // 预测结果明细（一列数字）对人工对照没有帮助，只带报告类文本的开头
  const fileHeads = Object.fromEntries(Object.entries(run.fileHeads).filter(([name]) => /report/i.test(name)));
  expected[q] = {
    cells: run.cells.map((c) => ({ stdout: c.stdout, images: c.images })),
    files: run.files.map((name) => ({ name, ...(run.fileRows[name] !== undefined ? { rows: run.fileRows[name] } : {}) })),
    fileHeads,
    checks: list,
    seconds: run.seconds,
  };
  console.log(`${bad.length ? "✗" : "✓"} ${q.padEnd(6)} 核对项 ${String(list.length).padStart(2)}  未过 ${bad.length}  ${bad.map((c) => c.label ?? c.text ?? c.pattern).join("；")}`);
}

if (failed) {
  console.error(`\n${failed} 条核对项在基线上未通过：核对项与 expected.raw.json 不一致，先修正再生成。`);
  process.exit(1);
}

writeFileSync(
  join(ROOT, "src/data/practicalExpected.json"),
  JSON.stringify(
    {
      meta: { ...raw.meta, generatedBy: "scripts/practical/build-expected.ts", note: "cells = 参考答案实跑输出；files = 应生成的结果文件（rows = 数据行数）；checks = 运行核对项：带 official 的数值与口径来自参考答案原文，其余取参考代码的实跑值" },
      expected,
    },
    null,
    1,
  ) + "\n",
);
// expected-checks.json 里除了题号还有一条 _comment 说明，不算核对项
const total = Object.values(checks).filter(Array.isArray).flat().length;
console.log(`\n✓ practicalExpected.json：${Object.keys(expected).length} 题，核对项 ${total} 条，全部在基线上通过`);
