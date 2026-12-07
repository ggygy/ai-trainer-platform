// 代码题的运行核对：把一次运行得到的输出与结果文件，对照基线里的核对项（关键数值 / 关键文字 / 应生成的文件）。
// 基线是参考答案的实跑结果（scripts/practical/capture-expected.py），核对项人工整理在 scripts/practical/expected-checks.json。
// 纯函数、不 import JSON：核对项与运行输出都由调用方传入。

/**
 * 一条核对项。取数位置二选一：cell = 某个单元格的输出，file = 某个结果文件的内容。
 * 取数方式二选一：text = 含这段文字的那一行；pattern = 对整段文本执行的正则（捕获组依次对应 value）。
 * 不给 value 时只要求文字出现。
 */
export type Check = {
  label?: string;
  cell?: number;
  file?: string;
  text?: string;
  pattern?: string;
  value?: number | (number | null)[];
  /** 数值容差（绝对值） */
  tol?: number;
  /** 官方口径「小数点后 N 位正确」：容差取该位的半个单位（N=1 → 0.05，N=3 → 0.0005） */
  decimals?: number;
  /** true = 数值与口径都是参考答案原文写明的；不给 = 参考答案没给这个数，取参考代码的实跑值 */
  official?: boolean;
  /** 容差的依据（非官方的模型指标：随库版本、平台实测有多大出入，所以放宽到这里） */
  tolNote?: string;
};

/** 一道题的预期输出：参考答案实跑的输出 + 应生成的结果文件 + 核对项 */
export type Expected = {
  cells: { stdout: string; images: number }[];
  files: { name: string; rows?: number }[];
  fileHeads: Record<string, string>;
  checks: Check[];
  seconds: number;
};

/**
 * 一次运行得到的输出：各单元格的 stdout 与工作目录里文本文件的内容。
 * filesKnown = false 表示看不到工作目录（比如只导出了 HTML），结果文件无从核对。
 */
export type RunOutput = {
  cells: { stdout: string; images?: number }[];
  /** 读得出内容的文本文件 */
  files: Record<string, string>;
  filesKnown: boolean;
  /** 工作目录里实际有的文件（含读不出内容的，如模型文件、大数据文件）；不给则认为 files 的键就是全部 */
  fileNames?: string[];
};

export type CheckResult = { ok: boolean; found: boolean; actual: (number | null)[] | null };
/** unknown = 这条核对项依赖的输出 / 文件不在手头，无从判断 */
export type CheckStatus = "pass" | "fail" | "unknown";
export type CheckOutcome = { check: Check; status: CheckStatus; result: CheckResult };

const NUM = /-?\d+(?:,\d{3})*(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

export function numbersIn(line: string): number[] {
  return (line.match(NUM) ?? []).map((n) => Number(n.replace(/,/g, "")));
}

function tolerance(check: Check): number {
  if (check.tol !== undefined) return check.tol;
  if (check.decimals) return 0.5 * 10 ** -check.decimals;
  return 0;
}

function within(check: Check, actual: number | null, expected: number | null): boolean {
  if (actual === null || expected === null) return actual === expected;
  return Math.abs(actual - expected) <= tolerance(check) + 1e-12;
}

/** 这条核对项要看的输出来源在不在手头 */
function sourceMissing(check: Check, run: RunOutput): boolean {
  if (check.cell !== undefined) return run.cells[check.cell] === undefined;
  if (check.file! in run.files) return false;
  // 文件在、只是内容没读出来 → 无从判断；看得到目录 → 没有就是没有；看不到目录 → 不知道
  return run.fileNames ? run.fileNames.includes(check.file!) : !run.filesKnown;
}

/** 执行一条核对项。found = 定位文字没找到（或文件不存在）；ok = 找到且数值在容差内 */
export function evalCheck(check: Check, run: RunOutput): CheckResult {
  const source = check.cell !== undefined ? (run.cells[check.cell]?.stdout ?? "") : (run.files[check.file ?? ""] ?? "");
  if (check.pattern) {
    const m = new RegExp(check.pattern, "m").exec(source);
    if (!m) return { ok: false, found: false, actual: null };
    const actual = m.slice(1).map((g) => (g === undefined ? null : Number(g.replace(/,/g, ""))));
    const expected = (Array.isArray(check.value) ? check.value : [check.value ?? null]) as (number | null)[];
    return { ok: expected.every((v, i) => within(check, actual[i] ?? null, v)), found: true, actual };
  }
  const lines = source.split("\n").filter((l) => l.includes(check.text ?? ""));
  if (!lines.length) return { ok: false, found: false, actual: null };
  if (check.value === undefined) return { ok: true, found: true, actual: null };
  const expected = Array.isArray(check.value) ? check.value : [check.value];
  for (const line of lines) {
    const actual = numbersIn(line);
    // 行上可能不止一个数（如「处理后数据行数: 305, 删除的行数: 13」）：每个期望值都能在行上找到即可
    if (expected.every((v) => v === null || actual.some((a) => within(check, a, v)))) return { ok: true, found: true, actual };
  }
  return { ok: false, found: true, actual: numbersIn(lines[0]) };
}

/** 逐条核对，并汇总成「输出是否与预期一致」：有未通过 → false；全部通过但有无从判断的 → null；全部通过 → true */
export function evalChecks(checks: readonly Check[], run: RunOutput): { outcomes: CheckOutcome[]; passed: number; failed: number; unknown: number; outputsOk: boolean | null } {
  const outcomes = checks.map((check): CheckOutcome => {
    if (sourceMissing(check, run)) return { check, status: "unknown", result: { ok: false, found: false, actual: null } };
    const result = evalCheck(check, run);
    return { check, status: result.ok ? "pass" : "fail", result };
  });
  const failed = outcomes.filter((o) => o.status === "fail").length;
  const unknown = outcomes.filter((o) => o.status === "unknown").length;
  return { outcomes, passed: outcomes.length - failed - unknown, failed, unknown, outputsOk: failed ? false : unknown ? null : true };
}

/** 应生成的结果文件是否都在（只是存在性，不看内容）；看不到工作目录时返回 null */
export function missingFiles(expected: readonly string[], run: RunOutput): string[] | null {
  if (!run.filesKnown && !run.fileNames) return null;
  return expected.filter((f) => !(f in run.files) && !run.fileNames?.includes(f));
}
