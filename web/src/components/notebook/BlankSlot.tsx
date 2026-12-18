// 代码格里的一个空位。
// 电脑上：嵌在代码行里的输入框。宽度以原卷这段下划线的长度为底线，内容超过才向右伸展（打字时后面的代码不乱跳）；
//        填的内容有语法高亮——输入框的文字透明，上面盖一层同样排版的着色镜像，光标还是输入框自己的；
//        括号引号自动配对、粘贴的内容整理成一行。
// 触屏上：只用来显示和点按，点一下由作答器弹出底部输入条——代码行里的小输入框在手机上点不准，聚焦时还会让页面放大。
import { useMemo, useRef } from "react";
import type { KeyboardEvent } from "react";
import { tokenizePython } from "@app/lib/highlight";
import { displayWidth, type BlankEdit } from "@app/lib/notebook/blank-edit";
import type { FinalVerdict } from "@app/lib/notebook/grade";
import type { Blank } from "@app/lib/notebook/template";
import { tokenSpans } from "@app/components/py-tokens";
import useBlankEdit from "./useBlankEdit";

type Props = {
  blank: Blank;
  value: string;
  /** 这道题一共多少个空 */
  total: number;
  /** 所属的计分单元（题目要求），悬停时提示 */
  unit?: string;
  /** 核对之后的结论；没核对过不给 */
  verdict?: FinalVerdict;
  touch: boolean;
  readOnly?: boolean;
  onEdit: (id: number, edit: BlankEdit) => void;
  /** Tab / Shift+Tab / 回车：跳到前一个或后一个空 */
  onJump: (id: number, delta: number) => void;
  /** 触屏上点了一下 */
  onTap: (id: number) => void;
  onFocus: (id: number) => void;
};

/** 核对结论 → 下划线与底色 */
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
/** 最宽这么多字符，再长就在框里横向滚动 */
const MAX_CH = 80;

export default function BlankSlot({ blank, value, total, unit, verdict, touch, readOnly = false, onEdit, onJump, onTap, onFocus }: Props) {
  const { id, cell, line } = blank;
  const edit = useBlankEdit<HTMLInputElement>(value, (e) => onEdit(id, e));
  const mirror = useRef<HTMLSpanElement>(null);
  const tokens = useMemo(() => tokenizePython(value), [value]);
  /** 原卷里这段下划线的长度：空位的底线宽度 */
  const run = blank.end - blank.start;
  const filled = !!value.trim();
  const width = `${Math.min(Math.max(run, displayWidth(value)) + 2, MAX_CH)}ch`;
  // 核对过按结论着色；没核对过：空着是虚线，填了是灰色实线
  const look = verdict ? MARK[verdict] : filled ? "border-ink3/70 bg-surface" : MARK.empty;
  const content = filled ? tokenSpans(value, 0, value.length, tokens, `v${id}`) : "_".repeat(run);
  const label = `第 ${id + 1} / ${total} 个空（第 ${cell + 1} 格第 ${line + 1} 行）`;
  const style = { width };

  if (touch)
    return (
      <button
        type="button"
        id={`blank-${id}`}
        data-testid={`blank-${id}`}
        disabled={readOnly}
        onClick={() => onTap(id)}
        onFocus={() => onFocus(id)}
        aria-label={label}
        title={unit}
        style={style}
        // inline-flex：按钮自己 overflow hidden 的话基线会落到下边框上，里面的字比同一行的代码高出一截；
        // 按 inline-flex 排，基线取里面那个 span 的文字基线。截断（太长时打省略号）交给里面那层。
        // items-center + leading-normal：按钮里的行距继承代码行的 2.2 倍，而按钮只有 1.5em 高——不居中的话
        // 那一行从按钮顶上排起，基线落到下边框底下，字的下沿（和空着时的下划线）被边框盖住
        className={`inline-flex items-center max-w-full h-[1.5em] px-1.5 rounded-md align-baseline leading-normal text-left border-0 border-b-2 ${look}${
          filled ? "" : " border-dashed text-ink3/70"
        }`}
      >
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{content}</span>
      </button>
    );

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    edit.onKeyDown(e);
    if (e.defaultPrevented) return;
    const delta = e.key === "Tab" ? (e.shiftKey ? -1 : 1) : e.key === "Enter" ? 1 : 0;
    if (!delta) return;
    e.preventDefault();
    onJump(id, delta);
  };

  return (
    <span className="relative inline-block max-w-full align-baseline">
      <input
        ref={edit.ref}
        id={`blank-${id}`}
        data-testid={`blank-${id}`}
        value={value}
        readOnly={readOnly}
        onChange={(e) => onEdit(id, { value: e.target.value, caret: e.target.selectionStart ?? e.target.value.length })}
        onKeyDown={onKeyDown}
        onPaste={edit.onPaste}
        onFocus={() => onFocus(id)}
        // 内容比框长时输入框自己会横向滚动，镜像跟着滚，字才对得齐
        onScroll={(e) => {
          if (mirror.current) mirror.current.scrollLeft = e.currentTarget.scrollLeft;
        }}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        aria-label={label}
        title={unit}
        style={style}
        className={`blank-field inline-block max-w-full h-[1.35em] lg:h-[1.55em] px-1.5 rounded-md align-baseline outline-none border-0 border-b-2 text-transparent caret-ink1 focus:bg-surface focus:border-accent focus:ring-2 focus:ring-accent/20 ${look}${
          filled ? "" : " border-dashed"
        }`}
      />
      <span
        ref={mirror}
        aria-hidden
        className={`blank-mirror pointer-events-none absolute inset-0 z-10 flex items-center overflow-hidden whitespace-pre ${filled ? "text-ink1" : "text-ink3/70"}`}
      >
        <span className="px-1.5">{content}</span>
      </span>
    </span>
  );
}
