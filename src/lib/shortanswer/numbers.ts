// 数值核对：模型性能按官方口径「小数点后 N 位正确」，分析报告里的参考数值只做提示性比对。
// 纯函数，简答对照与代码题运行核对共用。

export type NumberVerdict = {
  ok: boolean;
  /** 答案 / 输出里找到的数 */
  actual: number[];
  expected: number[];
  /** 没对上的期望值 */
  missing: number[];
};

/** 官方口径「小数点后 N 位正确」的容差：该位的半个单位（N=1 → 0.05，N=3 → 0.0005） */
export function decimalsTolerance(decimals: number): number {
  return 0.5 * 10 ** -decimals;
}

/**
 * decimals = 需核对到小数点后几位；null = 提示性数值（容差取 2% 与 0.05 里较大的那个）。
 * expected 只有一个值时，actual 里有一个数在容差内即算对；有多个值时（亮度、色温各一个）每个都要对上，没对上的列在 missing 里。
 */
export function numberVerdict(expected: number | number[], decimals: number | null, actual: number[], tol?: number): NumberVerdict {
  const wants = Array.isArray(expected) ? expected : [expected];
  const near = (a: number, b: number) => {
    const limit = tol ?? (decimals !== null ? decimalsTolerance(decimals) : Math.max(0.05, Math.abs(b) * 0.02));
    return Math.abs(a - b) <= limit + 1e-12;
  };
  const missing = wants.filter((b) => !actual.some((a) => near(a, b)));
  return { ok: missing.length === 0 && actual.length > 0, actual, expected: wants, missing };
}
