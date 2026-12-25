// 错题重练「即刻出答案」反馈框：展示对错结论、正确答案、来源、解析及「去看讲义」入口。
// 解析优先用逐题的解析面板（theoryExplain.json）；这题没有逐题解析时退回讲义【易考点】的出处句，再没有就列章节要点。
import { BookOpen, CircleCheck, CircleX } from "lucide-react";
import ExplainPanel from "./AnswerExplain";
import { Ghost } from "./ui";
import { chapterKeyPoints, questionExcerpt, srcLabel, type ResolvedQ } from "../lib/questions";

export default function WrongFeedback({
  q,
  picked,
  ok,
  onOpenLesson,
}: {
  q: ResolvedQ;
  picked: string[];
  ok: boolean;
  onOpenLesson?: (code: string) => void;
}) {
  const answered = picked.length > 0;
  const excerpt = q.explain ? undefined : questionExcerpt(q);
  const keyPoints = !q.explain && !excerpt && q.chapter ? chapterKeyPoints(q.chapter.code).slice(0, 3) : [];

  const boxCls = !answered
    ? "border-line bg-surface2"
    : ok
      ? "border-ok/35 bg-ok-soft"
      : "border-bad/35 bg-bad-soft";

  return (
    <div data-testid="wrong-feedback" className={`rounded-[12px] border p-3.5 mt-3 flex flex-col gap-2.5 min-w-0 ${boxCls}`}>
      <div className="flex items-center gap-2 flex-wrap">
        {!answered ? (
          <>
            <BookOpen size={15} className="text-accent shrink-0" />
            <span className="text-[13px] font-semibold text-ink1">参考答案与解析</span>
          </>
        ) : ok ? (
          <>
            <CircleCheck size={15} className="text-ok shrink-0" />
            <span className="text-[13px] font-semibold text-ok">回答正确</span>
            <span className="text-[11px] text-ink2">交卷后将自动移出错题本</span>
          </>
        ) : (
          <>
            <CircleX size={15} className="text-bad shrink-0" />
            <span className="text-[13px] font-semibold text-bad">回答错误</span>
            <span className="text-[11px] text-ink2">交卷后将保留在错题本中继续强化</span>
          </>
        )}
        <span className="flex-1" />
        {q.chapter && (
          <span className="flex items-center gap-1 text-[11px] text-ink3 min-w-0 break-words">
            <BookOpen size={12} className="shrink-0" /> 考点 {q.chapter.code} · {q.chapter.title}
          </span>
        )}
        {q.chapter && onOpenLesson && <Ghost onClick={() => onOpenLesson(q.chapter!.code)}>去看讲义</Ghost>}
      </div>

      <div className="text-xs text-ink2 flex items-center gap-1.5 flex-wrap">
        {answered && (
          <>
            你的答案：<b className={ok ? "text-ok" : "text-bad"}>{picked.join("")}</b>
            <span className="text-ink3">·</span>
          </>
        )}
        正确答案：<b className="text-ok">{q.answer ?? "--"}</b>
        <span className="text-ink3">· {srcLabel(q)}</span>
      </div>

      {q.explain ? (
        <ExplainPanel ex={q.explain} type={q.type} options={q.options} answer={q.answer ?? null} />
      ) : excerpt ? (
        <div className="rounded-[10px] bg-surface/80 border border-line/70 px-3 py-2.5">
          <div className="text-[11px] font-semibold text-accent-deep mb-1">考点解析（讲义【易考点】出处）</div>
          <div className="text-xs leading-relaxed text-ink1 selectable break-words">{excerpt.excerpt}</div>
        </div>
      ) : (
        keyPoints.length > 0 && (
          <div className="rounded-[10px] bg-surface/80 border border-line/70 px-3 py-2.5">
            <div className="text-[11px] font-semibold text-ink2 mb-1">所属章节核心要点（点击「去看讲义」查看完整讲解）</div>
            <div className="flex flex-col gap-1">
              {keyPoints.map((pt) => (
                <div key={pt} className="flex items-start gap-1.5 text-xs leading-relaxed text-ink2 selectable break-words">
                  <span className="w-1 h-1 rounded-full bg-accent mt-2 shrink-0" />
                  <span className="min-w-0 break-words">{pt}</span>
                </div>
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}
