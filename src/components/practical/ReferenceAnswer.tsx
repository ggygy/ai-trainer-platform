// 参考答案：官方参考答案的展示，桌面版与网页版共用。
// 答案是从官方 PDF 提取的。以前整段塞在一个固定高度的小框里、用等宽字体显示，读到一半要在框里再滚，中文还被版面的硬换行切得七零八落。
// 现在展开后排满整张卡片（跟外面的栏目一起滚）：说明文字用正文字体，代码单独成块并上色，小问 / 标题 / 编号条目 /「标签：说明」各归各的样子，
// 结构的认法见 lib/practical/reference.ts。默认收起（先自己作答），点右上角展开；?ref=1 进来就是展开的。
// 网页版的右栏在宽屏上有一千多像素，一行一百来个字不好读：正文最宽 860px（桌面应用的左栏只有 400px，不受影响）。
import { useMemo, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Badge, Card, CardHead } from "../ui";
import { tokenizePython } from "../../lib/highlight";
import { layoutReference, referenceSummary, type RefBlock } from "../../lib/practical/reference";
import { tokenSpans } from "../py-tokens";

type Props = {
  /** 题号，如「2.2.1」。官方没公布参考答案时提示里用 */
  qid: string;
  /** 参考答案原文（practicalAnswers.json）；没有就是空串 */
  text: string;
  open: boolean;
  onToggle: () => void;
};

/** 块与块的间距：小问之间隔一条线，标题前面留白，段落之间小一点 */
function gapBefore(prev: RefBlock | undefined, cur: RefBlock): string {
  if (!prev) return "";
  if (cur.kind === "part") return "mt-3 border-t border-line pt-2.5";
  // 「关键实施步骤：」「内容：」这类引导句是紧接着上一块说的，不用留那么多白
  const lead = cur.kind === "heading" && /[：:]$/.test(cur.text);
  if (cur.kind === "heading") return prev.kind === "part" || lead ? "mt-1.5" : "mt-3";
  return prev.kind === "part" || prev.kind === "heading" ? "mt-1.5" : cur.kind === "para" ? "mt-2" : "mt-1.5";
}

/** 段落里的文字：反引号包起来的片段（列名、参数名）用等宽字体。反引号留着，文字与原文一字不差 */
function inline(text: string): ReactNode {
  if (!text.includes("`")) return text;
  return text.split(/(`[^`]+`)/).map((part, i) =>
    part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
      <code key={i} className="font-mono text-[11px] text-ink1">
        {part}
      </code>
    ) : (
      part
    ),
  );
}

/** 「标签：说明」：标签加粗，说明照常；说明只是一个数的（得分、误差）用等宽字体 */
function Labelled({ label, colon, text }: { label?: string; colon?: string; text: string }) {
  return (
    <>
      {label !== undefined && (
        <>
          <b className="font-semibold text-ink1">{label}</b>
          {colon}
        </>
      )}
      {label !== undefined && /^-?\d+(?:\.\d+)?$/.test(text.trim()) ? <span className="font-mono text-ink1">{text}</span> : inline(text)}
    </>
  );
}

/** 一段参考代码。折断的行已经接回（lib/practical/reference.ts）；太长的行折行显示，续行缩进一点，看得出是同一行 */
function CodeBlock({ lines }: { lines: string[] }) {
  const tokens = useMemo(() => lines.map(tokenizePython), [lines]);
  return (
    <pre data-testid="reference-code" className="code-font rounded-lg bg-surface2 px-3 py-2 text-[12px] leading-[21px] text-ink2 lg:text-[11.5px] lg:leading-5">
      {tokens.map((toks, i) => (
        <div key={i} className="min-h-[21px] whitespace-pre-wrap break-words lg:min-h-5" style={{ paddingLeft: "2ch", textIndent: "-2ch" }}>
          {lines[i] ? tokenSpans(lines[i], 0, lines[i].length, toks, `l${i}`) : null}
        </div>
      ))}
    </pre>
  );
}

export default function ReferenceAnswer({ qid, text, open, onToggle }: Props) {
  const blocks = useMemo(() => (text ? layoutReference(text) : []), [text]);

  const view = (b: RefBlock, i: number): ReactNode => {
    const cls = gapBefore(blocks[i - 1], b);
    switch (b.kind) {
      case "part":
        return (
          <div key={i} className={`flex items-start gap-1.5 ${cls}`}>
            <span className="shrink-0 text-xs font-bold leading-relaxed text-accent">{b.marker}</span>
            {(b.label !== undefined || b.text) && (
              <span className="min-w-0 text-xs font-semibold leading-relaxed text-ink1">
                {b.label !== undefined && (
                  <>
                    <b>{b.label}</b>
                    {b.colon}
                  </>
                )}
                {b.text}
              </span>
            )}
          </div>
        );
      case "heading":
        return (
          <div key={i} className={`text-xs font-semibold leading-relaxed text-ink1 ${cls}`}>
            {b.text}
          </div>
        );
      case "para":
        return (
          <p key={i} className={`text-xs leading-relaxed text-ink2 ${cls}`}>
            <Labelled label={b.label} colon={b.colon} text={b.text} />
          </p>
        );
      case "list":
        return (
          <ol key={i} className={`grid grid-cols-[max-content_1fr] gap-x-2 gap-y-1.5 ${cls}`}>
            {b.items.map((it, j) => (
              // li 设成 contents：序号和文字各占一格，同一个列表里的序号上下对齐
              <li key={j} className="contents">
                <span className="text-right font-mono text-[11px] font-semibold leading-relaxed text-accent">{it.marker}</span>
                <span className="min-w-0 text-xs leading-relaxed text-ink2">
                  <Labelled label={it.label} colon={it.colon} text={it.text} />
                </span>
              </li>
            ))}
          </ol>
        );
      case "code":
        return (
          <div key={i} className={cls}>
            <CodeBlock lines={b.lines} />
          </div>
        );
      case "output":
        return (
          <pre key={i} className={`code-font rounded-lg bg-surface2 px-3 py-2 text-[11.5px] leading-5 text-ink2 whitespace-pre-wrap break-words ${cls}`}>
            {b.lines.join("\n")}
          </pre>
        );
    }
  };

  return (
    <Card>
      <CardHead
        title="参考答案（对照自评）"
        right={
          <div className="flex shrink-0 items-center gap-2">
            {text ? <Badge tone="ok">官方</Badge> : <Badge tone="warn">暂缺</Badge>}
            {text && (
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                data-testid="reference-toggle"
                className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-accent hover:bg-accent-soft hover:text-accent-deep"
              >
                {open ? "收起答案" : "展开参考答案"}
                {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            )}
          </div>
        }
      />
      {!text ? (
        <div className="text-xs leading-relaxed text-ink3">官方未公布本题（{qid}）参考答案，可对照题目要求与同组题目答案自评。</div>
      ) : !open ? (
        <div className="rounded-lg bg-surface2 px-3 py-2.5 text-xs leading-relaxed text-ink2">
          先自己作答，做完再展开对照。<span className="text-ink3">{referenceSummary(blocks)}</span>
        </div>
      ) : (
        <div data-testid="reference-answer" className="flex w-full max-w-[860px] flex-col selectable">
          {blocks.map(view)}
        </div>
      )}
    </Card>
  );
}
