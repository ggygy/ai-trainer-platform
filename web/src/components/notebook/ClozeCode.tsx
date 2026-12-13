// 代码单元格的源码：官方模板原文，只读；下划线的空位是内联的空位（BlankSlot）。行号与核对结果里的「第 N 格第 M 行」一致。
// 模板代码和填写的内容都有语法高亮。空位的下划线颜色给出比对的结论（与参考一致 / 等价写法 / 写法不同 / 报错 / 没填）；报错行高亮。
// 手机上输入框的字号是 16px（免得聚焦时页面被放大），比代码字大：高度按各自字号算，行距在手机上略放大一点，空位不会压到上下两行。
import { useMemo } from "react";
import type { ReactNode } from "react";
import { tokenizePython } from "@app/lib/highlight";
import type { BlankEdit } from "@app/lib/notebook/blank-edit";
import type { FinalVerdict } from "@app/lib/notebook/grade";
import type { NotebookSpec } from "@app/lib/notebook/template";
import BlankSlot from "./BlankSlot";
import { tokenSpans } from "@app/components/py-tokens";

type Props = {
  spec: NotebookSpec;
  cell: number;
  fills: readonly string[];
  /** 触屏：空位只用来显示和点按，编辑在底部输入条里 */
  touch: boolean;
  onEdit: (id: number, edit: BlankEdit) => void;
  /** 触屏上点了一下空位（触屏的空位只用来显示和点按） */
  onTap: (id: number) => void;
  /** 空位获得了焦点 */
  onFocusBlank: (id: number) => void;
  /** 逐空静态比对的结论（没有核对过时不给） */
  verdicts?: Record<number, FinalVerdict>;
  /** 报错行（本格内的 0 基行号） */
  errorLine?: number | null;
  readOnly?: boolean;
};

export default function ClozeCode({ spec, cell, fills, touch, onEdit, onTap, onFocusBlank, verdicts, errorLine, readOnly = false }: Props) {
  const source = spec.cells[cell];
  const lines = source.split("\n");
  /** 每一行的 token（相对本行的偏移）。静态代码不随输入变化，算一次就够 */
  const lineTokens = useMemo(() => lines.map(tokenizePython), [source]);
  const blanks = spec.blanks.filter((b) => b.cell === cell);
  const unitOf = new Map(spec.units.flatMap((u) => u.blanks.map((b) => [b, u.label] as const)));
  const total = spec.blanks.length;

  // Tab / Shift+Tab（以及回车）在空位之间跳，不用鼠标去点下一个
  const jump = (id: number, delta: number) => {
    const next = Math.min(total - 1, Math.max(0, id + delta));
    if (next === id) return;
    const el = document.getElementById(`blank-${next}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  };

  /** 一行的内容：静态代码按 token 上色，空位换成 BlankSlot。片段拼起来与原文一字不差 */
  const lineView = (text: string, line: number): ReactNode[] => {
    const parts: ReactNode[] = [];
    let at = 0;
    for (const b of blanks) {
      if (b.line !== line) continue;
      if (b.start > at) parts.push(...tokenSpans(text, at, b.start, lineTokens[line], `c${cell}l${line}t${at}`));
      parts.push(
        <BlankSlot
          key={b.id}
          blank={b}
          value={fills[b.id] ?? ""}
          total={total}
          unit={unitOf.get(b.id)}
          verdict={verdicts?.[b.id]}
          touch={touch}
          readOnly={readOnly}
          onEdit={onEdit}
          onJump={jump}
          onTap={onTap}
          onFocus={onFocusBlank}
        />,
      );
      at = b.end;
    }
    if (at < text.length) parts.push(...tokenSpans(text, at, text.length, lineTokens[line], `c${cell}l${line}t${at}`));
    return parts;
  };

  // 太长的行折行显示（续行与行号后的代码对齐），不横向滚动：空位里填了长代码后，整行常常比卡片宽，
  // 横向滚动会把后面的代码和报错行挡在视野外
  return (
    <div className="rounded-lg bg-surface2" data-testid={`code-${cell}`}>
      <pre className="px-2 lg:px-3 py-2 font-mono text-[12px] lg:text-[11.5px] leading-[2.2] lg:leading-[1.9] text-ink2 selectable">
        {lines.map((text, line) => (
          <div key={line} className={`flex${line === errorLine ? " -mx-2 lg:-mx-3 px-2 lg:px-3 rounded bg-bad-soft" : ""}`}>
            <span className="w-8 shrink-0 text-right pr-3 text-ink3 select-none">{line + 1}</span>
            <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">{lineView(text, line)}</div>
          </div>
        ))}
      </pre>
    </div>
  );
}
