// 考试相关 UI（选项行等）+ 通用组件再导出
import { CircleCheck, CircleX } from "lucide-react";
import { Badge, Btn, Card, Chip, Ghost } from "./ui";
export { Badge, Btn, Card, Chip, Ghost };

export function OptionRow({
  letter,
  text,
  selected,
  onClick,
  state,
}: {
  letter: string;
  text: string;
  selected: boolean;
  onClick: () => void;
  state?: "right" | "wrong";
}) {
  const rowCls =
    state === "right"
      ? "bg-ok-soft border-ok"
      : state === "wrong"
        ? "bg-bad-soft border-bad"
        : selected
          ? "bg-accent-soft border-accent"
          : "bg-surface border-line hover:border-ink3";
  const badgeCls =
    state === "right"
      ? "bg-ok text-white font-semibold"
      : state === "wrong"
        ? "bg-bad text-white font-semibold"
        : selected
          ? "bg-accent text-white font-semibold"
          : "bg-surface2 text-ink2";
  const textCls =
    state === "right"
      ? "text-ink1 font-medium"
      : state === "wrong"
        ? "text-ink1"
        : selected
          ? "text-accent-deep font-medium"
          : "text-ink1";
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-4 py-3 rounded-[10px] border text-left transition-colors ${rowCls}`}
    >
      <span className={`w-[26px] h-[26px] rounded-full flex items-center justify-center text-xs shrink-0 ${badgeCls}`}>
        {letter}
      </span>
      <span className={`text-sm leading-relaxed selectable ${textCls}`}>
        {text}
      </span>
      {state === "right" && <CircleCheck size={15} className="ml-auto text-ok shrink-0" />}
      {state === "wrong" && <CircleX size={15} className="ml-auto text-bad shrink-0" />}
    </button>
  );
}
