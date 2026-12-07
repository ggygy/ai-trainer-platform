// 单元格的输出区：运行中 / 标准输出 / 图 / 标准错误 / 报错，以及「内容已过时」的提示。
import type { CellRun } from "../../lib/runtime/protocol";

type Props = {
  output: CellRun | null;
  /** 正在运行；elapsed 是已经跑了的秒数 */
  running?: boolean;
  elapsed?: number;
  /** 这一格的输出已经过时（它自己或前面的单元格改过、没重新运行） */
  stale?: boolean;
};

export default function CellOutput({ output, running = false, elapsed = 0, stale = false }: Props) {
  if (running) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 text-[11px] text-ink3" data-testid="cell-running">
        <span className="w-3 h-3 rounded-full border-2 border-accent border-t-transparent animate-spin" />
        运行中… {elapsed.toFixed(1)}s
      </div>
    );
  }
  if (!output) return null;
  const { stdout, images, stderr, error, truncated } = output;
  if (!stdout && !images.length && !error && !stderr) {
    return (
      <div className={`px-3 py-1.5 text-[11px] ${stale ? "text-ink3/70" : "text-ink3"}`} data-testid="cell-empty">
        （这一格没有输出）
      </div>
    );
  }
  return (
    <div className={`flex flex-col gap-2 px-3 py-2 border-t border-line ${stale ? "opacity-55" : ""}`} data-testid="cell-output">
      {stale && <div className="text-[11px] text-warn">内容已过时：这一格或它前面的单元格改过，需要重新运行。</div>}
      {stdout && (
        <>
          <pre className="font-mono text-[11.5px] leading-relaxed text-ink1 whitespace-pre-wrap break-words selectable max-h-80 overflow-y-auto">{stdout}</pre>
          {truncated && <div className="text-[11px] text-warn">输出太长，只显示了前 {stdout.length.toLocaleString()} 个字符。</div>}
        </>
      )}
      {images.map((png, i) => (
        <img key={i} src={`data:image/png;base64,${png}`} alt={`第 ${i + 1} 张图`} className="max-w-full rounded-lg border border-line bg-surface" />
      ))}
      {stderr && (
        <details className="text-[11px] text-ink3">
          <summary className="cursor-pointer">标准错误输出（警告、库的日志，{stderr.trim().split("\n").length} 行）</summary>
          <pre className="mt-1 font-mono leading-relaxed whitespace-pre-wrap break-words selectable max-h-40 overflow-y-auto">{stderr}</pre>
        </details>
      )}
      {error && (
        <div className="rounded-lg bg-bad-soft px-3 py-2 text-[11.5px] text-bad" data-testid="cell-error">
          <div className="font-mono break-words selectable">
            <b>{error.ename}</b>
            {error.evalue ? `: ${error.evalue}` : ""}
          </div>
          {error.trace.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer text-ink2">回溯</summary>
              <pre className="mt-1 font-mono leading-relaxed text-ink2 whitespace-pre-wrap break-words selectable max-h-56 overflow-y-auto">{error.trace.join("\n")}</pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
