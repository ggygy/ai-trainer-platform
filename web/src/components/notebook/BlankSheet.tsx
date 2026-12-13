// 触屏上填写空位的底部输入条：点代码里的空位时弹出。
// 代码行里的小输入框在手机上点不准，聚焦还会让页面放大，所以在屏幕底部给一个大一些的输入框，
// 外加一排手机键盘上不好打的符号键。括号引号配对、粘贴整理与电脑上一致；回车 / Tab 跳到下一个空。
import { useLayoutEffect, useMemo, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { tokenizePython } from "@app/lib/highlight";
import { insertChar, type BlankEdit } from "@app/lib/notebook/blank-edit";
import type { NotebookSpec } from "@app/lib/notebook/template";
import { Btn, Ghost } from "@app/components/ui";
import { tokenSpans } from "@app/components/py-tokens";
import useBlankEdit from "./useBlankEdit";

/** 手机键盘上要切到符号页才找得到的字符 */
const SYMBOLS = ["_", "(", ")", "[", "]", "'", '"', ",", "=", ":", "."];

type Props = {
  spec: NotebookSpec;
  /** 正在填的空 */
  id: number;
  value: string;
  onEdit: (id: number, edit: BlankEdit) => void;
  /** 上一个 / 下一个空 */
  onMove: (delta: number) => void;
  onClose: () => void;
};

export default function BlankSheet({ spec, id, value, onEdit, onMove, onClose }: Props) {
  const blank = spec.blanks[id];
  const edit = useBlankEdit<HTMLTextAreaElement>(value, (e) => onEdit(id, e));
  const line = spec.cells[blank.cell].split("\n")[blank.line];
  const lineTokens = useMemo(() => tokenizePython(line), [line]);
  const unit = spec.units.find((u) => u.blanks.includes(id))?.label;

  // 打开或切到别的空时：输入框拿到焦点（键盘才会弹出来）、光标放到末尾
  useLayoutEffect(() => {
    const el = edit.ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // 输入框跟着内容增高，最多约六行
  useLayoutEffect(() => {
    const el = edit.ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [value]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    edit.onKeyDown(e);
    if (e.defaultPrevented) return;
    if (e.key !== "Enter" && e.key !== "Tab") return;
    e.preventDefault();
    onMove(e.shiftKey ? -1 : 1);
  };

  /** 符号键：在光标处插入（括号引号走配对规则） */
  const tap = (ch: string) => {
    const el = edit.ref.current;
    if (!el) return;
    edit.commit(insertChar(value, el.selectionStart ?? value.length, el.selectionEnd ?? value.length, ch));
  };

  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={`填写第 ${id + 1} 空`}>
      <div className="absolute inset-0 bg-black/45" onClick={onClose} />
      <div
        className="absolute inset-x-0 bottom-0 flex flex-col rounded-t-[16px] bg-surface border-t border-line shadow-xl pb-[calc(env(safe-area-inset-bottom)+0.5rem)]"
        data-testid="slot-sheet"
      >
        <div className="flex items-start justify-between gap-2 pl-4 pr-2 pt-3 pb-2">
          <div className="min-w-0 text-[13px] font-semibold text-ink1 leading-snug">
            第 {id + 1} / {spec.blanks.length} 空
            <span className="block text-[11px] font-normal text-ink3 mt-0.5">
              第 {blank.cell + 1} 格第 {blank.line + 1} 行{unit ? ` · ${unit}` : ""}
            </span>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="p-2 -mr-1 rounded-lg text-ink3 hover:text-ink1 hover:bg-surface2">
            <X size={16} />
          </button>
        </div>
        {/* 这个空所在的代码行，空位处高亮 */}
        <pre className="mx-4 mb-2 font-mono text-[11px] leading-relaxed text-ink2 whitespace-pre overflow-x-auto selectable" data-testid="slot-context">
          {tokenSpans(line, 0, blank.start, lineTokens, "a")}
          <mark className="rounded bg-accent-soft text-accent-deep px-0.5">{value.trim() || "_".repeat(blank.end - blank.start)}</mark>
          {tokenSpans(line, blank.end, line.length, lineTokens, "b")}
        </pre>
        <div className="px-4">
          <textarea
            ref={edit.ref}
            value={value}
            rows={1}
            data-testid="fill-editor"
            onChange={(e) => onEdit(id, { value: e.target.value, caret: e.target.selectionStart ?? e.target.value.length })}
            onKeyDown={onKeyDown}
            onPaste={edit.onPaste}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="block w-full resize-none rounded-[10px] bg-surface2 px-3 py-2 font-mono leading-normal text-ink1 outline-none focus:ring-2 focus:ring-accent/30"
          />
        </div>
        {/* 按下时不抢焦点，键盘才不会收起 */}
        <div className="grid grid-cols-11 gap-1.5 px-4 pt-2.5" data-testid="symbol-keys">
          {SYMBOLS.map((s) => (
            <button key={s} type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => tap(s)} className="h-10 rounded-lg bg-surface2 font-mono text-[15px] text-ink1 active:bg-accent-soft">
              {s}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 px-4 pt-3 pb-1">
          <Ghost onClick={() => onMove(-1)} className="text-[13px]">
            上一个
          </Ghost>
          <Ghost onClick={() => onMove(1)} className="text-[13px]">
            下一个
          </Ghost>
          <div className="ml-auto">
            <Btn primary onClick={onClose}>
              完成
            </Btn>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
