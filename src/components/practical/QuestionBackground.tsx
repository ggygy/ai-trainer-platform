// 题目背景：官方任务书里的情境说明。桌面版与网页版共用。
// 背景从不到一百字到近六百字，长的一直塞在一个固定高度的小框里滚动：读不全，也没有提示还有下文。
// 现在默认只露出开头几行（底部渐隐），点「展开全文」看全部；短的不用展开，也就没有这个按钮。
// 能认出来的字段表、条目列表排成列表（规则见 lib/practical/background.ts，文字与官方原文逐字相同）。
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { layoutBackground, type BackgroundBlock } from "../../lib/practical/background";

/** 收起时露出的高度：正文 12px、行高 1.625，正好 4 行 */
const COLLAPSED = "max-h-[78px]";
/** 结尾的任务交代（「你作为…」「现要求…」）字色深一点，一眼能找到让你做什么 */
const TASK = /^(你作为|现要求|现提供)/;

export default function QuestionBackground({ text }: { text: string }) {
  const blocks = useMemo(() => layoutBackground(text), [text]);
  const [open, setOpen] = useState(false);
  /** 内容比露出的高度长——才需要「展开全文」。量出来，不按字数猜（窗口变宽变窄会变） */
  const [long, setLong] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const el = body.current;
    if (!el || open) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, open]);

  if (!blocks.length) return null;

  const render = (b: BackgroundBlock, i: number) => {
    if (b.kind === "text")
      return (
        <p key={i} className={`text-xs leading-relaxed selectable ${i === blocks.length - 1 && TASK.test(b.text) ? "font-medium text-ink1" : "text-ink2"}`}>
          {b.text}
        </p>
      );
    if (b.kind === "fields")
      return (
        <dl key={i} className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 rounded-md bg-surface px-2.5 py-1.5" data-testid="background-fields">
          {b.items.map((f, j) => (
            <Fragment key={`${f.name}-${j}`}>
              <dt className="font-mono text-[11px] leading-[1.7] text-ink1 selectable">
                {f.name}
                <span className="text-ink3">{f.colon}</span>
              </dt>
              <dd className="text-[11px] leading-[1.7] text-ink2 selectable">{f.desc}</dd>
            </Fragment>
          ))}
        </dl>
      );
    const ordered = b.items[0]?.marker !== undefined;
    const labelled = !ordered && b.items[0]?.label !== undefined;
    const Tag = ordered ? "ol" : "ul";
    return (
      <Tag key={i} className="flex flex-col gap-1">
        {b.items.map((it, j) => (
          <li key={j} className={labelled ? "pl-3 -indent-3" : "flex items-start gap-1.5"}>
            {!labelled && (it.marker ? <span className="shrink-0 font-mono text-[11px] leading-relaxed text-accent">{it.marker}</span> : <span aria-hidden className="w-[5px] h-[5px] mt-[7px] rounded-full bg-ink3 shrink-0" />)}
            <span className="text-xs leading-relaxed text-ink2 selectable">
              {it.label !== undefined && <b className="font-semibold text-ink1">{it.label}{it.colon}</b>}
              {it.text}
            </span>
          </li>
        ))}
      </Tag>
    );
  };

  return (
    <div className="rounded-lg bg-surface2" data-testid="question-background">
      <div className="flex items-center justify-between gap-2 pl-3 pr-1.5 pt-1.5">
        <span className="text-[11px] font-semibold text-ink3">题目背景</span>
        {long && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={id}
            data-testid="background-toggle"
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[12px] font-medium text-accent hover:text-accent-deep hover:bg-accent-soft"
          >
            {open ? "收起" : "展开全文"}
            {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        )}
      </div>
      <div className="px-3 pb-3 pt-0.5">
        <div id={id} ref={body} className={`relative space-y-1.5 overflow-hidden ${open ? "" : COLLAPSED}`}>
          {blocks.map(render)}
          {long && !open && <div aria-hidden className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface2 to-transparent" />}
        </div>
      </div>
    </div>
  );
}
