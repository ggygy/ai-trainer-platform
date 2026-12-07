// 网页版 Python 运行时的调试入口：不经过界面，直接准备一道题、运行、核对。给 web/scripts/runtime-test.mjs 驱动，也给人工排查用。
// 页面是 web/dev/harness.html（开发服务器 http://localhost:5173/dev/harness.html），不进构建产物。
//   await harness.run("2.2.3")            填入参考答案、从头运行、按核对项评判
//   await harness.run("2.2.3", { fills })  用指定的填写内容运行
//   harness.setBases([...])               换资源根地址（比如验证镜像回退时指到一个不完整的地址）
//   harness.state()                        运行时的当前状态
import { codeSpec, expectedOf } from "@app/lib/practical/specs";
import { fillCode } from "@app/lib/notebook/cloze";
import { evalChecks, missingFiles } from "@app/lib/notebook/expected";
import { runtime } from "../lib/runtime/client";
import { questionAssets } from "../lib/runtime/packages";
import type { CellRun, RunFile } from "../lib/runtime/protocol";

type Options = { fills?: (string | null)[]; to?: number; skipPrepare?: boolean };

let bases: string[] = [];

const harness = {
  state: () => runtime.getState(),
  stop: () => runtime.stop("调试页停止"),
  setBases: (list: string[]) => {
    bases = list;
  },

  /** 准备 + 运行 + 核对。返回给人看的结果，不含图片与文件内容（太长）。trace 是准备期间状态说明的变化，用来看走了哪些来源 */
  async run(qid: string, opts: Options = {}) {
    const got = codeSpec(qid);
    if (!got) throw new Error(`${qid} 不是代码题`);
    const assets = questionAssets(qid, got.meta);
    const t0 = performance.now();
    const trace: string[] = [];
    let last = "";
    const timer = setInterval(() => {
      const m = runtime.getState().message;
      if (m && m !== last) {
        last = m;
        trace.push(`${Math.round(performance.now() - t0)}ms ${m}`);
      }
    }, 120);
    try {
      if (!opts.skipPrepare) await runtime.prepare(qid, assets, bases.length ? bases : [`${location.origin}/assets/`]);
    } finally {
      clearInterval(timer);
    }
    const prepMs = Math.round(performance.now() - t0);
    const cells = fillCode(got.spec, opts.fills ?? got.refs.ref);
    const to = opts.to ?? cells.length - 1;
    const t1 = performance.now();
    // 每格跑完的回调（应该在整体完成之前就逐格到达）
    const progress: { index: number; ms: number }[] = [];
    const r = await runtime.run(cells, 0, to, (index, out) => progress.push({ index, ms: out.ms }));
    const runMs = Math.round(performance.now() - t1);
    const expected = expectedOf(qid);
    const ordered = Object.keys(r.cells)
      .map(Number)
      .sort((a, b) => a - b)
      .map((i) => r.cells[i]);
    const run = {
      cells: ordered.map((c) => ({ stdout: c.stdout, images: c.images.length })),
      files: Object.fromEntries(r.files.flatMap((f) => (f.text !== null ? [[f.name, f.text] as const] : []))),
      filesKnown: true,
      fileNames: r.files.map((f) => f.name),
    };
    const checked = expected ? evalChecks(expected.checks, run) : { outcomes: [], passed: 0, failed: 0, unknown: 0, outputsOk: null };
    const missing = expected ? missingFiles(expected.files.map((f) => f.name), run) : null;
    const error = ordered.find((c: CellRun) => c.error)?.error ?? null;
    return {
      qid,
      prepMs,
      runMs,
      workerRunMs: r.ms,
      progress,
      trace: trace.slice(0, 80),
      ok: !error && checked.failed === 0 && checked.unknown === 0 && !missing?.length,
      checks: { passed: checked.passed, failed: checked.failed, unknown: checked.unknown, failedItems: checked.outcomes.filter((o) => o.status !== "pass").map((o) => ({ label: o.check.label ?? o.check.text, status: o.status, expected: o.check.value, actual: o.result.actual })) },
      missing,
      error,
      cells: ordered.map((c) => ({ stdout: c.stdout.slice(0, 3000), truncated: c.truncated, images: c.images.length, stderr: c.stderr.slice(0, 300), ms: c.ms, error: c.error ? { ...c.error, trace: c.error.trace.slice(-6) } : null })),
      files: r.files.map((f: RunFile) => ({ name: f.name, size: f.size, text: f.text?.slice(0, 200) ?? null })),
      state: runtime.getState(),
    };
  },
};

declare global {
  interface Window {
    harness: typeof harness;
  }
}
window.harness = harness;
const log = document.getElementById("log");
if (log) log.textContent = "就绪。例：await harness.run('1.1.1')\n";
export type Harness = typeof harness;
