// 网页版的实操题页：题目要求 + 作答 + 答案核对，桌面应用实操页里的核对卡片原样复用。
// 代码题先不在浏览器里运行：在自己的 Jupyter 里做完，把 .ipynb / 导出的 HTML 交进来逐空核对。
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, CircleCheck, Timer } from "lucide-react";
import { Badge, Btn, Card, CardHead, Ghost } from "@app/components/ui";
import ShortAnswerCheck, { AnswerPrompt } from "@app/components/practical/ShortAnswerCheck";
import OutlineFill from "@app/components/practical/OutlineFill";
import NotebookImportCheck from "@app/components/practical/NotebookImportCheck";
import { DatasetCard } from "@app/components/practical/DatasetTable";
import { QUESTION_GROUPS, practicalTasks, taskSteps } from "@app/data/content";
import { practicalRef } from "@app/lib/answers";
import { codeSpec } from "@app/lib/practical/specs";
import { useStore } from "@app/lib/store";

type Props = {
  groupId: string;
  idx: number;
  /** ?ref=1：进来就展开参考答案 */
  showRef?: boolean;
  /** 切题：由外壳改地址栏（顶掉当前地址，返回键回到题目列表而不是上一题） */
  onSwitch?: (groupId: string, idx: number) => void;
};

export default function PracticalWeb({ groupId, idx, showRef = false, onSwitch }: Props) {
  const group = QUESTION_GROUPS.find((g) => g.id === groupId) ?? QUESTION_GROUPS[3];
  const qKey = `${group.id}-${idx}`;
  const qid = `${group.id}.${idx + 1}`;
  const title = group.titles[idx] ?? group.titles[0];
  // 题目要求优先用官方任务书原文（40 题全覆盖），缺失时退回题组概括
  const official = practicalTasks[qid];
  const steps = official?.requirements?.length ? official.requirements : taskSteps(group.id);
  const refText = practicalRef.answers[qid] ?? "";

  const practicalAnswers = useStore((s) => s.practicalAnswers);
  const savePracticalAnswer = useStore((s) => s.savePracticalAnswer);
  const markPracticeDone = useStore((s) => s.markPracticeDone);
  const done = useStore((s) => s.practice[qKey]?.done);

  const [answer, setAnswer] = useState(practicalAnswers[qKey] ?? "");
  const [openRef, setOpenRef] = useState(showRef);
  const [seconds, setSeconds] = useState(120 * 60);

  // 简答草稿落库（与桌面应用实操页同一套）：切题先把旧题立即保存（防抖窗口内的输入不丢），再加载新题已存内容
  const prevQKey = useRef(qKey);
  useEffect(() => {
    if (prevQKey.current !== qKey) {
      savePracticalAnswer(prevQKey.current, answer);
      prevQKey.current = qKey;
      setAnswer(practicalAnswers[qKey] ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKey]);
  useEffect(() => {
    const t = setTimeout(() => savePracticalAnswer(qKey, answer), 600);
    return () => clearTimeout(t);
  }, [qKey, answer]);

  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, []);

  // 切题回到顶部：手机端整页滚动，电脑端两列各自滚动
  const rootRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const el of [rootRef.current, leftRef.current, rightRef.current]) if (el) el.scrollTop = 0;
  }, [qKey]);

  const switchTo = (delta: number) => {
    const flat = QUESTION_GROUPS.flatMap((g) => g.titles.map((_, i) => ({ group: g.id, idx: i })));
    const pos = flat.findIndex((x) => x.group === group.id && x.idx === idx) + delta;
    if (pos >= 0 && pos < flat.length) onSwitch?.(flat[pos].group, flat[pos].idx);
  };

  return (
    <div ref={rootRef} className="flex flex-col gap-3.5 p-3 lg:p-5 lg:px-6 h-full overflow-y-auto lg:overflow-visible">
      <div className="shrink-0 bg-surface border border-line rounded-xl px-3 lg:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0 flex-1 basis-[240px]">
          <span className="px-2.5 py-1 rounded-md bg-accent-soft text-accent text-[13px] font-bold shrink-0">{qid}</span>
          <span className="text-sm font-bold text-ink1 leading-snug">{title}</span>
          <span className="shrink-0">
            <Badge tone="accent">实操模拟</Badge>
          </span>
        </div>
        <div className="flex items-center gap-2.5 w-full lg:w-auto">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-bad-soft shrink-0">
            <Timer size={15} className="text-bad" />
            <span className="font-mono text-sm font-bold text-bad tracking-wider">{fmt(seconds)}</span>
          </div>
          <select
            aria-label="切换题目"
            value={qKey}
            onChange={(e) => {
              const [g, i] = e.target.value.split("-");
              onSwitch?.(g, parseInt(i));
            }}
            className="min-w-0 flex-1 lg:flex-none max-w-full px-3 py-2 rounded-lg bg-surface border border-line text-xs text-ink2 outline-none"
          >
            {QUESTION_GROUPS.flatMap((g) =>
              g.titles.map((t, i) => (
                <option key={`${g.id}-${i}`} value={`${g.id}-${i}`}>
                  {g.id}.{i + 1} {t.slice(0, 18)}
                </option>
              )),
            )}
          </select>
          <Btn className="shrink-0" primary={!done} onClick={() => markPracticeDone(qKey)} disabled={done}>
            {done && <CircleCheck size={14} />}
            {done ? "已完成" : "标记完成"}
          </Btn>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-3.5 flex-none lg:flex-1 lg:min-h-0">
        {/* 左列：题目与简答 */}
        <div ref={leftRef} className="flex flex-col gap-3.5 lg:w-[400px] lg:shrink-0 lg:overflow-y-auto lg:pb-1">
          <Card>
            <CardHead title="题目要求（官方原文）" right={<Badge tone="accent">{group.score}</Badge>} />
            {official && (
              <div className="text-[10px] text-ink3 -mt-1">
                官方考核时间 {official.minutes ?? "—"} 分钟{official.equipment ? ` · ${official.equipment}` : ""}
              </div>
            )}
            {official?.background && (
              <div className="text-[11px] leading-relaxed text-ink2 bg-surface2 rounded-lg p-2.5 max-h-24 overflow-y-auto selectable">
                {official.background}
              </div>
            )}
            <div className="flex flex-col gap-2">
              {steps.map((s, i) => (
                <div key={i} className="flex items-start gap-2.5">
                  <span className="w-[18px] h-[18px] rounded-full bg-surface2 text-ink2 text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                    {i + 1}
                  </span>
                  <span className="text-xs leading-relaxed text-ink2 selectable">{s}</span>
                </div>
              ))}
            </div>
            {(official?.skills.length ?? 0) + (official?.quality.length ?? 0) > 0 && (
              <div className="mt-1 pt-2 border-t border-line">
                <div className="text-[10px] font-semibold text-ink3 mb-1">评分要点（技能要求 / 质量指标）</div>
                {[...(official?.skills ?? []), ...(official?.quality ?? [])].map((s2, i) => (
                  <div key={i} className="text-[10px] text-ink3 leading-relaxed">
                    · {s2}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {group.form !== "填空" && (
            <Card>
              <CardHead title="简答区" right={<Badge tone="warn">简答</Badge>} />
              <div className="text-xs text-ink2 mb-2">按题目要求简述思路或结论，内容自动保存在当前浏览器。</div>
              <AnswerPrompt qid={qid} />
              <textarea
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="在此输入你的答案…"
                className="w-full h-40 lg:h-24 rounded-lg bg-surface2 p-3 text-[13px] text-ink1 outline-none focus:ring-1 focus:ring-accent resize-y selectable"
              />
            </Card>
          )}
          {/* 核对卡片：不是对应题型的组件自己不渲染；key 带上种类，切题时各自重置内部状态 */}
          <ShortAnswerCheck key={`short-${qKey}`} qKey={qKey} qid={qid} draft={answer} />
        </div>

        {/* 右列：导入核对、代码模板、填空、数据集与参考答案 */}
        <div ref={rightRef} className="flex flex-col gap-3.5 flex-1 min-w-0 lg:overflow-y-auto lg:pb-1">
          <NotebookImportCheck key={`code-${qKey}`} qKey={qKey} qid={qid} />
          <TemplateCard qid={qid} />
          <OutlineFill key={`fill-${qKey}`} qKey={qKey} qid={qid} />
          <DatasetCard qid={qid} />
          <Card>
            <CardHead title="参考答案（对照自评）" right={refText ? <Badge tone="ok">官方</Badge> : <Badge tone="warn">暂缺</Badge>} />
            {refText ? (
              <>
                <button onClick={() => setOpenRef((v) => !v)} className="text-xs text-accent mb-2 hover:underline text-left">
                  {openRef ? "▾ 收起答案" : "▸ 完成后展开官方参考代码与预期输出"}
                </button>
                {openRef && (
                  <pre className="text-[11px] leading-relaxed text-ink2 whitespace-pre-wrap break-words font-mono max-h-96 overflow-y-auto bg-surface2 rounded-lg p-3 selectable">
                    {refText}
                  </pre>
                )}
              </>
            ) : (
              <div className="text-xs text-ink3 leading-relaxed">官方未公布本题（{qid}）参考答案，可对照题目要求与同组题目答案自评。</div>
            )}
          </Card>
        </div>
      </div>

      <div className="shrink-0 flex items-center justify-between gap-3">
        <Ghost onClick={() => switchTo(-1)}>
          <ChevronLeft size={13} className="inline" /> 上一题
        </Ghost>
        <span className="text-[11px] text-ink3">共 40 题 · 作答与核对结果自动保存</span>
        <Ghost onClick={() => switchTo(1)}>
          下一题 <ChevronRight size={13} className="inline" />
        </Ghost>
      </div>
    </div>
  );
}

/** 代码题模板（只读）：下划线空位高亮，悬停看它属于哪个计分单元；行号对应核对结果里的「第 N 格第 M 行」 */
function TemplateCard({ qid }: { qid: string }) {
  const got = codeSpec(qid);
  const [open, setOpen] = useState(false);
  if (!got) return null;
  const { spec } = got;
  const scored = spec.units.filter((u) => u.score !== null);
  const max = scored.length ? scored.reduce((n, u) => n + (u.score ?? 0), 0) : null;
  const unitOf = new Map(spec.units.flatMap((u) => u.blanks.map((b) => [b, u.label] as const)));
  const lines = (cell: number) =>
    spec.cells[cell]
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((text, line) => {
        const parts: ReactNode[] = [];
        let at = 0;
        for (const b of spec.blanks) {
          if (b.cell !== cell || b.line !== line) continue;
          if (b.start > at) parts.push(text.slice(at, b.start));
          parts.push(
            <span key={b.id} title={unitOf.get(b.id)} className="rounded-sm bg-accent-soft text-accent">
              {text.slice(b.start, b.end)}
            </span>,
          );
          at = b.end;
        }
        if (at < text.length) parts.push(text.slice(at));
        return parts;
      });

  return (
    <Card>
      <CardHead
        title="代码模板"
        right={
          <Badge tone="muted">
            {spec.blanks.length} 个空{max !== null ? ` · 可作答 ${max} 分` : ""}
          </Badge>
        }
      />
      <div className="text-[11px] text-ink3 leading-relaxed mb-2">
        官方考卷的单元格原文，高亮的下划线就是要填的空（悬停可看它属于哪个计分单元）。
        {max === null ? "这道题的模板没有逐空标分值。" : spec.fixedScore > 0 ? `模板已给的代码另含 ${spec.fixedScore} 分。` : ""}
      </div>
      <button onClick={() => setOpen((v) => !v)} className="text-xs text-accent hover:underline text-left">
        {open ? "▾ 收起模板" : "▸ 展开模板"}
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {spec.cells.map((_, cell) => (
            <div key={cell} className="rounded-lg bg-surface2 overflow-x-auto">
              <div className="sticky left-0 px-3 pt-2 text-[10px] text-ink3">第 {cell + 1} 格</div>
              <pre className="px-3 pb-2 font-mono text-[11px] leading-relaxed text-ink2 selectable">
                {lines(cell).map((parts, li) => (
                  <Fragment key={li}>
                    <span className="inline-block w-6 text-right pr-2 text-ink3 select-none">{li + 1}</span>
                    {parts}
                    {"\n"}
                  </Fragment>
                ))}
              </pre>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}
