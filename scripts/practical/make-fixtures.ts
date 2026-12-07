// 生成核对用的夹具（scripts/fixtures/）：代码题样例 notebook + 简答题参考原文。
// 运行：npx tsx scripts/practical/make-fixtures.ts
//   （1.1.1-ref.ipynb 由 build-notebooks.ts --out 生成后拷进 fixtures；2.2.2 的两个 HTML 是在应用环境里跑完 2.2.2-ref.ipynb 后用 nbconvert 导出的）
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { fillCode } from "../../src/lib/notebook/cloze";
import { codeSpec, practicalReference } from "../../src/lib/practical/specs";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../fixtures");

// ── 代码题：在「参考答案填好」的 1.1.1 里故意填错 1 空、留空 1 空、改动 1 行模板自带的代码、换 1 种等价写法，其余照参考 ──
{
  const got = codeSpec("1.1.1");
  if (!got) throw new Error("找不到 1.1.1 的代码题规格");
  const { spec, refs } = got;
  const at = (cell: number, line: number, nth = 0) => spec.blanks.filter((b) => b.cell === cell && b.line === line)[nth].id;

  const fills = refs.ref.map((f) => f ?? "");
  fills[at(1, 6)] = "risk_counts['高风险患者'] / 900"; // 填错：分母应是 len(data)
  fills[at(2, 9)] = ""; // 留空
  fills[at(2, 5, 2)] = "bmi_bins"; // 等价写法：参考写的是 bins=bmi_bins
  const cells = fillCode(spec, fills);
  // 改动模板自带的代码：这一行有三个空位，被改的是空位之外的固定文字，三个空位都对不上了
  cells[1] = cells[1].replace("'高风险患者', '低风险患者')", "'高风险', '低风险')");

  const ref = JSON.parse(readFileSync(join(FIXTURES, "1.1.1-ref.ipynb"), "utf8")) as { nbformat: number; nbformat_minor: number; metadata: object };
  const notebook = {
    ...ref,
    cells: cells.map((source) => ({ cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: source.split("\n").map((l, i, a) => l + (i < a.length - 1 ? "\n" : "")) })),
  };
  writeFileSync(join(FIXTURES, "1.1.1-sample-wrong.ipynb"), JSON.stringify(notebook, null, 1) + "\n");
  console.log("✓ scripts/fixtures/1.1.1-sample-wrong.ipynb");
}

// ── 简答题：参考答案的简答部分原文（「参考原文 → 全部要点命中」的基准）──
const SHORT_PARTS: Record<string, string> = { "2.1.1": "（2）数据清洗和标注规范", "2.2.2": "线性回归模型（说明", "3.1.3": "（1）分析报告" };
for (const [q, mark] of Object.entries(SHORT_PARTS)) {
  const ref = practicalReference[q];
  const at = ref.indexOf(mark);
  if (at < 0) throw new Error(`${q} 的参考答案里找不到「${mark}」`);
  writeFileSync(join(FIXTURES, `short-${q}-ref.txt`), `${ref.slice(at).trim()}\n`);
  console.log(`✓ scripts/fixtures/short-${q}-ref.txt`);
}
