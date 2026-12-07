// 代码单元格的源码：官方模板原文，只读；下划线的空位是内联的输入框。行号与核对结果里的「第 N 格第 M 行」一致。
// 输入框的下划线颜色给出比对的结论（与参考一致 / 等价写法 / 写法不同 / 报错 / 没填）；报错行高亮。
// 手机上输入框的字号是 16px（免得聚焦时页面被放大），比代码字大：高度按各自字号算，行距在手机上略放大一点，空位不会压到上下两行。
import type { KeyboardEvent, ReactNode } from "react";
import type { FinalVerdict } from "@app/lib/notebook/grade";
import type { NotebookSpec } from "@app/lib/notebook/template";

type Props = {
  spec: NotebookSpec;
  cell: number;
  fills: readonly string[];
  onFill: (id: number, value: string) => void;
  /** 逐空静态比对的结论（没有核对过时不给） */
  verdicts?: Record<number, FinalVerdict>;
  /** 报错行（本格内的 0 基行号） */
  errorLine?: number | null;
  readOnly?: boolean;
};

/** 静态结论 → 输入框下划线颜色 */
const MARK: Record<FinalVerdict, string> = {
  same: "border-ok bg-ok-soft",
  alt: "border-ok bg-ok-soft",
  ok: "border-ok bg-ok-soft",
  close: "border-warn bg-warn-soft",
  diff: "border-warn bg-warn-soft",
  error: "border-bad bg-bad-soft",
  empty: "border-accent/50 bg-accent-soft",
  lost: "border-bad bg-bad-soft",
};

export default function ClozeCode({ spec, cell, fills, onFill, verdicts, errorLine, readOnly = false }: Props) {
  const lines = spec.cells[cell].split("\n");
  const blanks = spec.blanks.filter((b) => b.cell === cell);
  const unitOf = new Map(spec.units.flatMap((u) => u.blanks.map((b) => [b, u.label] as const)));
  const total = spec.blanks.length;

  // Tab / Shift+Tab（以及回车）在空位之间跳，不用鼠标去点下一个
  const jump = (e: KeyboardEvent<HTMLInputElement>, id: number) => {
    const delta = e.key === "Tab" ? (e.shiftKey ? -1 : 1) : e.key === "Enter" ? 1 : 0;
    if (!delta) return;
    e.preventDefault();
    document.getElementById(`blank-${id + delta}`)?.focus();
  };

  const lineView = (text: string, line: number): ReactNode[] => {
    const parts: ReactNode[] = [];
    let at = 0;
    for (const b of blanks) {
      if (b.line !== line) continue;
      if (b.start > at) parts.push(text.slice(at, b.start));
      const value = fills[b.id] ?? "";
      parts.push(
        <input
          key={b.id}
          id={`blank-${b.id}`}
          data-testid={`blank-${b.id}`}
          value={value}
          readOnly={readOnly}
          onChange={(e) => onFill(b.id, e.target.value)}
          onKeyDown={(e) => jump(e, b.id)}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={`第 ${b.id + 1} / ${total} 个空（第 ${cell + 1} 格第 ${line + 1} 行）`}
          title={unitOf.get(b.id)}
          style={{ width: `${Math.min(Math.max(value.length, 5) + 2, 64)}ch` }}
          className={`inline-block max-w-full h-[1.35em] lg:h-[1.55em] mx-0.5 px-1 rounded align-baseline outline-none border-0 border-b-2 text-ink1 focus:ring-1 focus:ring-accent ${
            MARK[verdicts?.[b.id] ?? "empty"]
          }`}
        />,
      );
      at = b.end;
    }
    if (at < text.length) parts.push(text.slice(at));
    return parts;
  };

  return (
    <div className="overflow-x-auto rounded-lg bg-surface2" data-testid={`code-${cell}`}>
      <pre className="px-2 lg:px-3 py-2 font-mono text-[12px] lg:text-[11.5px] leading-[2.2] lg:leading-[1.9] text-ink2 selectable min-w-max">
        {lines.map((text, line) => (
          <div key={line} className={line === errorLine ? "-mx-2 lg:-mx-3 px-2 lg:px-3 rounded bg-bad-soft" : undefined}>
            <span className="inline-block w-8 text-right pr-3 text-ink3 select-none">{line + 1}</span>
            {lineView(text, line)}
          </div>
        ))}
      </pre>
    </div>
  );
}
