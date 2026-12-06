// 代码题的运行核对：把一次运行的输出与结果文件，对照基线里的核对项（关键数值 / 关键文字 / 应生成的文件）。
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
};

/** 一次运行得到的输出：各单元格的 stdout 与工作目录里文本文件的内容 */
export type RunOutput = {
  cells: { stdout: string; images?: number }[];
  files: Record<string, string>;
};

export type CheckResult = { ok: boolean; found: boolean; actual: (number | null)[] | null };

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

/** 应生成的结果文件是否都在（只是存在性，不看内容） */
export function missingFiles(expected: readonly string[], produced: readonly string[]): string[] {
  return expected.filter((f) => !produced.includes(f));
}
