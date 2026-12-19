import { useEffect, useMemo, useRef, useState } from "react";
import { Timer, Flag, RotateCw, FileSpreadsheet, BadgeCheck, Sparkles, X, CircleCheck, CircleX } from "lucide-react";
import { Badge, Btn, Card, Chip, Ghost, OptionRow } from "../components/exam-ui";
import ExamReview, { type ReviewItem } from "../components/ExamReview";
import WrongFeedback from "../components/WrongFeedback";
import theory from "../data/theory.json";
import { aiStats, officialPaper, refAnswer } from "../lib/answers";
import type { ExamMode } from "../lib/api";
import { useExamSession, type ExamQ as Q, type ReviewFilter } from "../lib/examSession";
import { JUDGE_OPTIONS, isCorrect, resolveQuestion } from "../lib/questions";
import { useStore } from "../lib/store";

const bank = theory as unknown as { judge: { id: number; stem: string }[]; single: Q[]; multi: Q[] };

function shuffle<T>(arr: T[], n: number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

function buildPaper(judgeN: number, singleN: number, multiN: number): Q[] {
  const j: Q[] = shuffle(bank.judge, judgeN).map((q) => ({ key: `j${q.id}`, type: "judge", id: q.id, stem: q.stem, options: [] }));
  const s: Q[] = shuffle(bank.single, singleN).map((q) => ({ key: `s${q.id}`, type: "single", id: q.id, stem: q.stem, options: q.options }));
  const m: Q[] = shuffle(bank.multi, multiN).map((q) => ({ key: `m${q.id}`, type: "multi", id: q.id, stem: q.stem, options: q.options }));
  return [...j, ...s, ...m];
}

/** 第5部分官方模拟卷 → 与 Q 同构（选项字母按序生成），保持官方顺序不洗牌 */
function buildOfficialPaper(): { paper: Q[]; key: Record<string, string> } {
  const pair = (opts: string[]) => opts.map((t, i) => [String.fromCharCode(65 + i), t] as [string, string]);
  const j: Q[] = officialPaper.judge.map((q) => ({ key: `oj${q.n}`, type: "judge", id: q.n, stem: q.stem, options: [] }));
  const s: Q[] = officialPaper.single.map((q) => ({ key: `os${q.n}`, type: "single", id: q.n, stem: q.stem, options: pair(q.options) }));
  const m: Q[] = officialPaper.multi.map((q) => ({ key: `om${q.n}`, type: "multi", id: q.n, stem: q.stem, options: pair(q.options) }));
  const key: Record<string, string> = {};
  for (const q of [...j, ...s, ...m]) {
    const src = q.type === "judge" ? officialPaper.judge : q.type === "single" ? officialPaper.single : officialPaper.multi;
    key[q.key] = src.find((x) => x.n === q.id)!.answer;
  }
  return { paper: [...j, ...s, ...m], key };
}

/** 错题本 → 重练卷：oj/os/om+卷内序号 取官方卷题（官方答案判分），j/s/m+题库id 取 900 题库题
 *  （用户导入 > AI 参考判分）；判分答案统一收进 answerMap 走 ResultScreen 的 officialKey 通路 */
function buildWrongPaper(): { paper: Q[]; key: Record<string, string> } | null {
  const wb = useStore.getState().wrongBook;
  if (!wb.length) return null;
  const store = useStore.getState();
  const pair = (opts: string[]) => opts.map((t, i) => [String.fromCharCode(65 + i), t] as [string, string]);
  const paper: Q[] = [];
  const key: Record<string, string> = {};
  for (const w of wb) {
    let mo: RegExpMatchArray | null;
    if ((mo = w.id.match(/^o([jsm])(\d+)$/))) {
      // 官方卷错题：type 由 jsm 决定，id 为卷内序号 n
      const type = mo[1] === "j" ? "judge" : mo[1] === "s" ? "single" : "multi";
      const n = parseInt(mo[2]);
      const q: { n: number; stem: string; answer: string; options?: string[] } | undefined =
        type === "judge"
          ? officialPaper.judge.find((x) => x.n === n)
          : (type === "single" ? officialPaper.single : officialPaper.multi).find((x) => x.n === n);
      if (!q) continue;
      const prefix = `o${mo[1]}`;
      paper.push({ key: `${prefix}${n}`, type, id: n, stem: q.stem, options: type === "judge" ? [] : pair(q.options ?? []) });
      key[`${prefix}${n}`] = q.answer;
    } else if ((mo = w.id.match(/^([jsm])(\d+)$/))) {
      const type = mo[1] === "j" ? "judge" : mo[1] === "s" ? "single" : "multi";
      const id = parseInt(mo[2]);
      const q: { id: number; stem: string; options?: [string, string][] } | undefined =
        type === "judge"
          ? bank.judge.find((x) => x.id === id)
          : bank[type === "single" ? "single" : "multi"].find((x) => x.id === id);
      if (!q) continue;
      const ans = refAnswer(store, type, id)?.a;
      if (!ans) continue; // 无任何参考答案的题无法判分，跳过
      paper.push({ key: `${mo[1]}${id}`, type, id, stem: q.stem, options: q.options ?? [] });
      key[`${mo[1]}${id}`] = ans;
    }
  }
  return paper.length ? { paper, key } : null;
}

type Mode = ExamMode;

export default function TheoryExam({
  autoPaper,
  onAutoPaperHandled,
  onOpenLesson,
  onHome,
}: {
  autoPaper?: "official" | "wrong" | null;
  onAutoPaperHandled?: () => void;
  onOpenLesson?: (code: string) => void;
  /** 结果页「返回首页」由外壳接管（网页版改地址栏而不整页重载）；不传则回到无参数路径 */
  onHome?: () => void;
}) {
  const config = useExamSession((s) => s.config);
  const officialKey = useExamSession((s) => s.officialKey);
  const paper = useExamSession((s) => s.paper);
  const answers = useExamSession((s) => s.answers);
  const markedList = useExamSession((s) => s.marked);
  const cur = useExamSession((s) => s.cur);
  const seconds = useExamSession((s) => s.seconds);
  const elapsedMin = useExamSession((s) => s.elapsedMin);
  const finished = useExamSession((s) => s.finished);
  const reviewFilter = useExamSession((s) => s.reviewFilter);
  const autoNext = useExamSession((s) => s.autoNext);
  const wrongInstant = useExamSession((s) => s.wrongInstant);
  const revealedKeys = useExamSession((s) => s.revealedKeys);
  const startSession = useExamSession((s) => s.startSession);
  const pickAnswer = useExamSession((s) => s.pickAnswer);
  const toggleMark = useExamSession((s) => s.toggleMark);
  const setCur = useExamSession((s) => s.setCur);
  const finishSession = useExamSession((s) => s.finishSession);
  const clearSession = useExamSession((s) => s.clearSession);
  const setReviewFilter = useExamSession((s) => s.setReviewFilter);
  const setAutoNext = useExamSession((s) => s.setAutoNext);
  const setWrongInstant = useExamSession((s) => s.setWrongInstant);
  const revealKey = useExamSession((s) => s.revealKey);
  const store = useStore();
  const marked = useMemo(() => new Set(markedList), [markedList]);
  const [sheetOpen, setSheetOpen] = useState(false); // 手机端答题卡抽屉（桌面端答题卡常驻右栏）
  const autoNextTimer = useRef<number | null>(null);
  const activeQ = paper && !finished ? paper[cur] : null;
  const resolvedActiveQ = useMemo(
    () => (activeQ ? resolveQuestion(store, activeQ.key) : null),
    [store, activeQ?.key],
  );

  const clearAutoNext = () => {
    if (autoNextTimer.current !== null) {
      window.clearTimeout(autoNextTimer.current);
      autoNextTimer.current = null;
    }
  };
  useEffect(() => () => clearAutoNext(), []);

  const start = (j: number, s: number, m: number) => {
    clearAutoNext();
    startSession({
      config: { j, s, m, mode: "normal", durationSec: Math.round(((j + s + m) * 90 * 60) / 190) },
      officialKey: null,
      paper: buildPaper(j, s, m),
    });
  };

  const startOfficial = () => {
    clearAutoNext();
    const { paper, key } = buildOfficialPaper();
    startSession({
      config: { j: 40, s: 140, m: 10, mode: "official", durationSec: officialPaper.meta.durationMin * 60 },
      officialKey: key,
      paper,
    });
  };

  const startWrong = () => {
    const r = buildWrongPaper();
    if (!r) return;
    clearAutoNext();
    const cnt = (t: Q["type"]) => r.paper.filter((q) => q.type === t).length;
    startSession({
      config: {
        j: cnt("judge"),
        s: cnt("single"),
        m: cnt("multi"),
        mode: "wrong",
        durationSec: 0,
        untimed: true,
      },
      officialKey: r.key,
      paper: r.paper,
    });
  };

  useEffect(() => {
    if (autoPaper === "official") {
      startOfficial();
      onAutoPaperHandled?.();
    } else if (autoPaper === "wrong") {
      startWrong();
      onAutoPaperHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPaper]);

  if (!paper || !config)
    return <StartScreen onStart={start} onOfficial={startOfficial} onWrong={startWrong} />;
  if (finished)
    return (
      <ResultScreen
        paper={paper}
        answers={answers}
        elapsedMin={elapsedMin}
        officialKey={config.mode !== "normal" ? officialKey : null}
        mode={config.mode}
        again={() => {
          clearAutoNext();
          clearSession();
        }}
        marked={marked}
        reviewFilter={reviewFilter}
        onReviewFilterChange={setReviewFilter}
        onOpenLesson={onOpenLesson}
        onHome={() => {
          clearAutoNext();
          clearSession();
          if (onHome) onHome();
          else location.assign(location.pathname);
        }}
      />
    );

  const q = paper[cur];
  const answered = Object.keys(answers).filter((k) => answers[k]?.length).length;
  const isWrongMode = config.mode === "wrong";
  const isWrongInstant = isWrongMode && wrongInstant;
  const curPicked = answers[q.key] ?? [];
  const curRight = officialKey?.[q.key] ?? resolvedActiveQ?.answer ?? null;
  const isRevealed =
    isWrongInstant &&
    (q.type === "multi"
      ? revealedKeys.includes(q.key)
      : curPicked.length > 0 || revealedKeys.includes(q.key));
  const curOk = isCorrect(curRight, curPicked);
  const showTimer = !isWrongMode && !config.untimed;

  const pick = (letter: string) => {
    pickAnswer(q.key, q.type, letter);
    clearAutoNext();
    if (isWrongInstant) {
      if (q.type !== "multi") revealKey(q.key);
      return;
    }
    if (autoNext && q.type !== "multi" && cur < paper.length - 1) {
      const fromIdx = cur;
      autoNextTimer.current = window.setTimeout(() => {
        autoNextTimer.current = null;
        const st = useExamSession.getState();
        if (st.cur === fromIdx && !st.finished && st.paper && fromIdx + 1 < st.paper.length) {
          st.setCur(fromIdx + 1);
        }
      }, 220);
    }
  };
  // 跳题后顺手收起手机端答题卡，并取消尚未触发的自动切题
  const jump = (i: number) => {
    clearAutoNext();
    setCur(i);
    setSheetOpen(false);
  };
  const abandon = () => {
    clearAutoNext();
    clearSession();
  };
  const finish = () => {
    clearAutoNext();
    finishSession();
  };

  return (
    <div className="flex flex-col gap-3 lg:gap-4 p-3 lg:p-5 lg:px-7 h-full">
      {/* 手机端题量说明与「交卷」收进底部操作栏，头部只留模式、计时和「放弃」 */}
      <div className="min-h-14 lg:h-14 lg:py-0 shrink-0 py-2 bg-surface border border-line rounded-xl px-3 lg:px-5 flex flex-wrap lg:flex-nowrap items-center justify-between gap-y-2">
        <div className="flex items-center gap-3">
          <span className="text-[15px] font-bold text-ink1">理论模拟考试</span>
            {config.mode === "official" && <Badge tone="ok">官方全真卷</Badge>}
            {config.mode === "wrong" && <Badge tone="warn">错题重练</Badge>}
            {config.mode === "normal" && <Badge tone="accent">模拟模式</Badge>}
          <span className="hidden md:inline text-xs text-ink3">
            判断 {config.j} · 单选 {config.s} · 多选 {config.m}
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          {showTimer && (
            <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-bad-soft">
              <Timer size={15} className="text-bad" />
              <span className="font-mono text-sm font-bold text-bad tracking-wider">{fmt(seconds)}</span>
            </div>
          )}
          <Btn onClick={abandon}>放弃</Btn>
          <span className="hidden lg:inline-flex">
            <Btn primary onClick={finish}>
              交卷
            </Btn>
          </span>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-3 lg:gap-4 flex-1 min-h-0">
        {/* 题目卡片内部滚动，避免解析反馈展开时撑破整页 */}
        <Card className="flex-1 min-w-0 flex flex-col !p-4 lg:!p-6 overflow-y-auto">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2.5">
              <Chip active>{q.type === "single" ? "单选" : q.type === "multi" ? "多选" : "判断"}</Chip>
              <span className="text-[13px] font-medium text-ink2">
                第 {cur + 1} / {paper.length} 题
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {isWrongMode && (
                <button
                  type="button"
                  data-testid="instant-feedback-toggle"
                  aria-pressed={wrongInstant}
                  onClick={() => {
                    clearAutoNext();
                    setWrongInstant(!wrongInstant);
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    wrongInstant ? "bg-accent-soft text-accent-deep" : "bg-surface2 text-ink3 hover:text-ink2"
                  }`}
                  title="开启后，作答或点击「直接看答案」会立刻显示答案、解析与「去看讲义」入口"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${wrongInstant ? "bg-accent" : "bg-ink3"}`} />
                  即刻出答案
                </button>
              )}
              {!isWrongInstant && (
                <button
                  type="button"
                  data-testid="auto-next-toggle"
                  aria-pressed={autoNext}
                  onClick={() => {
                    if (autoNext) clearAutoNext();
                    setAutoNext(!autoNext);
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    autoNext ? "bg-accent-soft text-accent-deep" : "bg-surface2 text-ink3 hover:text-ink2"
                  }`}
                  title="开启后，单选和判断题点选选项将自动跳转下一题"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${autoNext ? "bg-accent" : "bg-ink3"}`} />
                  自动切题
                </button>
              )}
              <button
                onClick={() => toggleMark(q.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                  marked.has(q.key) ? "bg-warn-soft text-warn" : "bg-surface2 text-ink2"
                }`}
              >
                <Flag size={13} /> {marked.has(q.key) ? "已标记疑问" : "标记疑问"}
              </button>
            </div>
          </div>

          <div className="text-[15px] font-medium leading-relaxed text-ink1 mt-4 selectable">
            {q.type === "judge" ? `${q.stem}（正确打 √，错误打 ×）` : q.stem}
          </div>

          <div className="flex flex-col gap-2.5 mt-4">
            {q.type === "judge" ? (
              <>
                {["√", "×"].map((v) => {
                  const selected = curPicked[0] === v;
                  const state =
                    isRevealed && curRight
                      ? curRight === v
                        ? "right"
                        : selected
                          ? "wrong"
                          : undefined
                      : undefined;
                  return (
                    <JudgeRow
                      key={v}
                      label={v === "√" ? "正确 √" : "错误 ×"}
                      selected={selected}
                      state={state}
                      onClick={() => pick(v)}
                    />
                  );
                })}
              </>
            ) : (
              q.options.map(([letter, text]) => {
                const selected = curPicked.includes(letter);
                const state =
                  isRevealed && curRight
                    ? curRight.includes(letter)
                      ? "right"
                      : selected
                        ? "wrong"
                        : undefined
                    : undefined;
                return (
                  <OptionRow
                    key={letter}
                    letter={letter}
                    text={text}
                    selected={selected}
                    state={state}
                    onClick={() => pick(letter)}
                  />
                );
              })
            )}
          </div>

          {isWrongInstant && !isRevealed && (
            <div className="flex items-center gap-3 mt-3">
              {q.type === "multi" && (
                <Btn primary onClick={() => revealKey(q.key)} disabled={curPicked.length === 0}>
                  确认答案
                </Btn>
              )}
              <Ghost onClick={() => revealKey(q.key)}>直接看答案</Ghost>
            </div>
          )}

          {isWrongInstant && isRevealed && resolvedActiveQ && (
            <WrongFeedback
              q={{ ...resolvedActiveQ, answer: curRight }}
              picked={curPicked}
              ok={curOk}
              onOpenLesson={onOpenLesson}
            />
          )}

          <div className="flex-1" />
          <div className="hidden lg:flex items-center justify-between pt-3">
            <div className="flex gap-2.5">
              <Btn onClick={() => jump(Math.max(0, cur - 1))} disabled={cur === 0}>
                上一题
              </Btn>
              <Btn primary onClick={() => jump(Math.min(paper.length - 1, cur + 1))} disabled={cur === paper.length - 1}>
                下一题
              </Btn>
            </div>
            <span className="text-[11px] text-ink3">交卷后自动判分并收录错题</span>
          </div>
        </Card>

        {sheetOpen && <div className="fixed inset-0 z-50 bg-black/45 lg:hidden" onClick={() => setSheetOpen(false)} />}
        {/* 答题卡：桌面端常驻右栏；手机端由底部操作栏的「答题卡」唤起，盖满整屏 */}
        <Card
          className={`flex-col lg:flex w-[300px] shrink-0 ${
            sheetOpen
              ? "max-lg:fixed max-lg:inset-x-3 max-lg:top-3 max-lg:bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] max-lg:z-50 max-lg:w-auto max-lg:flex"
              : "max-lg:hidden"
          }`}
        >
          <div className="flex items-center justify-between mb-3">
            <span className="text-[15px] font-semibold text-ink1">答题卡</span>
            <div className="flex items-center gap-3">
              <span className="text-xs text-ink3">已答 {answered}/{paper.length}</span>
              <button onClick={() => setSheetOpen(false)} className="lg:hidden p-1 text-ink3 hover:text-ink1" aria-label="关闭答题卡">
                <X size={16} />
              </button>
            </div>
          </div>
          <div className="flex gap-1.5 mb-3">
            <Chip active>判断</Chip>
            <Chip>单选</Chip>
            <Chip>多选</Chip>
          </div>
          <div className="flex-1 overflow-y-auto">
            <div className="grid grid-cols-8 lg:grid-cols-7 gap-1.5">
              {paper.map((p, i) => {
                const isCur = i === cur;
                const done = answers[p.key]?.length > 0;
                const mk = marked.has(p.key);
                return (
                  <button
                    key={p.key}
                    onClick={() => jump(i)}
                    className={`h-6 rounded-md text-[10px] flex items-center justify-center ${
                      isCur
                        ? "bg-accent text-white font-semibold"
                        : mk
                          ? "bg-warn-soft text-warn"
                          : done
                            ? "bg-accent-soft text-accent-deep"
                            : "bg-surface2 text-ink3"
                    }`}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-3 border-t border-line mt-3">
            {[
              ["bg-accent", "当前题"],
              ["bg-accent-soft", "已作答"],
              ["bg-warn-soft", "已标记"],
              ["bg-surface2", "未作答"],
            ].map(([c, l]) => (
              <div key={l} className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-sm ${c}`} />
                <span className="text-[11px] text-ink3">{l}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* 手机端底部操作栏：翻题、答题卡、交卷不用滚动就能点到 */}
      <div className="grid grid-cols-4 gap-2 shrink-0 lg:hidden">
        <Btn className="!px-2 !justify-center" onClick={() => jump(Math.max(0, cur - 1))} disabled={cur === 0}>
          上一题
        </Btn>
        <Btn className="!px-2 !justify-center" onClick={() => setSheetOpen(true)}>
          答题卡
        </Btn>
        <Btn className="!px-2 !justify-center" primary onClick={() => jump(Math.min(paper.length - 1, cur + 1))} disabled={cur === paper.length - 1}>
          下一题
        </Btn>
        <Btn className="!px-2 !justify-center" primary onClick={finish}>
          交卷
        </Btn>
      </div>
    </div>
  );
}

function JudgeRow({
  label,
  selected,
  onClick,
  state,
}: {
  label: string;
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
      ? "bg-ok text-white"
      : state === "wrong"
        ? "bg-bad text-white"
        : selected
          ? "bg-accent text-white"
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
      className={`flex items-center gap-3 px-4 py-3 rounded-[10px] border text-left transition-colors ${rowCls}`}
    >
      <span className={`w-[26px] h-[26px] rounded-full flex items-center justify-center text-xs ${badgeCls}`}>
        {state === "right" ? "✓" : state === "wrong" ? "×" : selected ? "✓" : "?"}
      </span>
      <span className={`text-sm ${textCls}`}>{label}</span>
      {state === "right" && <CircleCheck size={15} className="ml-auto text-ok shrink-0" />}
      {state === "wrong" && <CircleX size={15} className="ml-auto text-bad shrink-0" />}
    </button>
  );
}

function StartScreen({
  onStart,
  onOfficial,
  onWrong,
}: {
  onStart: (j: number, s: number, m: number) => void;
  onOfficial: () => void;
  onWrong: () => void;
}) {
  const answerKey = useStore((s) => s.answerKey);
  const importAnswers = useStore((s) => s.importAnswers);
  const clearAnswers = useStore((s) => s.clearAnswers);
  const wrongN = useStore((s) => s.wrongBook.length);
  const [preset, setPreset] = useState<"official" | "full" | "half" | "quick">("official");
  const [answerText, setAnswerText] = useState("");
  const presets = {
    official: { label: "官方全真卷", desc: "第5部分模拟卷 190 题 · 官方答案自动判分", official: true },
    full: { label: "全真模拟", desc: "判断 40 + 单选 140 + 多选 10 · 90 分钟", official: false },
    half: { label: "半卷练习", desc: "判断 20 + 单选 70 + 多选 5 · 45 分钟", official: false },
    quick: { label: "快速刷题", desc: "判断 10 + 单选 30 + 多选 5 · 20 分钟", official: false },
  };
  const keyCount = Object.values(answerKey ?? {}).reduce((n, m) => n + Object.keys(m ?? {}).length, 0);
  const ai = aiStats();

  const doImport = () => {
    const parsed: Record<string, string> = {};
    const re = /(\d+)\s*[\.、]?\s*([ABCDE√×对错]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(answerText))) parsed[m[1]] = m[2].toUpperCase();
    importAnswers(parsed);
    setAnswerText("");
  };

  return (
    <div className="p-4 lg:p-7 h-full overflow-y-auto">
      <div className="text-xl font-bold text-ink1">理论模拟考试</div>
      <div className="text-xs text-ink3 mt-1">官方复习题库已导入：判断 {bank.judge.length} · 单选 {bank.single.length} · 多选 {bank.multi.length}，共 {bank.judge.length + bank.single.length + bank.multi.length} 题；另有第5部分官方模拟卷 190 题（含官方答案）</div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4 mt-5 lg:mt-6">
        {(Object.keys(presets) as (keyof typeof presets)[]).map((k) => {
          const p = presets[k];
          return (
            <Card key={k} className={`cursor-pointer ${preset === k ? "!border-accent ring-1 ring-accent" : ""}`} pad={false}>
              <div className="w-full text-left p-5" onClick={() => setPreset(k)}>
                <div className="flex items-center gap-1.5">
                  <span className="text-[15px] font-semibold text-ink1">{p.label}</span>
                  {p.official && <BadgeCheck size={14} className="text-ok shrink-0" />}
                </div>
                <div className="text-xs text-ink2 mt-1.5 leading-relaxed">{p.desc}</div>
                <Btn
                  primary
                  className="mt-4 w-full !justify-center"
                  onClick={() => (p.official ? onOfficial() : onStart(p === presets.full ? 40 : p === presets.half ? 20 : 10, p === presets.full ? 140 : p === presets.half ? 70 : 30, p === presets.full ? 10 : p === presets.half ? 5 : 5))}
                >
                  <Timer size={14} /> 开始考试
                </Btn>
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="mt-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 lg:gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <RotateCw size={15} className="text-warn shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[15px] font-semibold text-ink1">错题重练</span>
                <Badge tone={wrongN ? "warn" : "muted"}>{wrongN ? `${wrongN} 题待重练` : "暂无错题"}</Badge>
              </div>
              <div className="text-xs text-ink2 mt-1 leading-relaxed">
                用错题本出一张专属卷：交卷后答对的题自动移出错题本，答错的保留并累计次数，直到清空为止。
              </div>
            </div>
          </div>
          <Btn primary onClick={onWrong} disabled={!wrongN}>
            <RotateCw size={14} /> 开始重练
          </Btn>
        </div>
      </Card>

      <Card className="mt-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles size={15} className="text-accent" />
            <div className="text-[15px] font-semibold text-ink1">答案来源说明</div>
          </div>
        </div>
        <div className="text-xs text-ink2 mt-2 leading-relaxed">
          刷题判分按 <b>用户导入答案 &gt; AI 参考答案</b> 的优先级合并：AI 参考答案已逐题复核，官方模拟卷 190 题已按官方答案校准（高置信 {ai.high} · 中 {ai.medium} · 低 {ai.low}），
          低置信题判分仅供参考；如从其他渠道核对出官方答案，粘贴导入后将自动覆盖（当前已导入 {keyCount} 条）。官方全真卷判分不受影响，始终以卷内官方答案为准。
        </div>
      </Card>

      <Card className="mt-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[15px] font-semibold text-ink1">官方答案导入（可选，优先级最高）</div>
            <div className="text-xs text-ink3 mt-1">如从其他渠道核对出官方答案，按全真卷连续编号粘贴：判断 1-40 填 √/× · 单选 41-180 · 多选 181-190，自动解析分节保存。</div>
          </div>
        </div>
        <div className="flex flex-col lg:flex-row gap-2.5 mt-3">
          <textarea
            value={answerText}
            onChange={(e) => setAnswerText(e.target.value)}
            placeholder={"示例：\n1. √\n41. A\n181. ABC"}
            className="flex-1 h-24 rounded-[10px] bg-surface2 p-3 text-[13px] font-mono text-ink1 outline-none focus:ring-1 focus:ring-accent resize-none selectable"
          />
          <div className="flex lg:flex-col gap-2 shrink-0">
            <Btn primary onClick={doImport} disabled={!answerText.trim()}>
              解析导入
            </Btn>
            <Btn onClick={clearAnswers}>
              <RotateCw size={13} /> 清空答案
            </Btn>
          </div>
        </div>
      </Card>

      <div className="flex items-start gap-2 mt-5 text-xs text-ink3">
        <FileSpreadsheet size={14} className="mt-0.5 shrink-0" />
        理论机考真实规则：90 分钟 · 共 190 题（140 单选 + 10 多选 + 40 判断），从约 1200 题题库中抽取；本平台题库为官方公开复习题 900 题 + 官方模拟卷 190 题。
      </div>
    </div>
  );
}

function ResultScreen({
  paper,
  answers,
  elapsedMin,
  officialKey,
  mode,
  again,
  marked,
  reviewFilter,
  onReviewFilterChange,
  onOpenLesson,
  onHome,
}: {
  paper: Q[];
  answers: Record<string, string[]>;
  elapsedMin: number;
  officialKey: Record<string, string> | null;
  mode: Mode;
  again: () => void;
  marked: Set<string>;
  reviewFilter: ReviewFilter;
  onReviewFilterChange: (f: ReviewFilter) => void;
  onOpenLesson?: (code: string) => void;
  onHome?: () => void;
}) {
  const store = useStore();
  const verdict = useMemo(() => {
    const perQ = paper.map((q) => {
      const right = (officialKey ? officialKey[q.key] : refAnswer(store, q.type, q.id)?.a) ?? null;
      const ans = answers[q.key] ?? [];
      const ok = isCorrect(right, ans);
      const ref = officialKey ? ({ a: officialKey[q.key], src: "user" as const } ) : refAnswer(store, q.type, q.id);
      return { q, ok, right, ans, src: ref?.src ?? "ai", conf: ref && "conf" in ref ? ref.conf : undefined };
    });
    let score = 0, total = 0, userN = 0, aiLow = 0;
    for (const v of perQ) {
      const w = mode === "official"
        ? officialPaper.meta.scores[v.q.type === "judge" ? "judge" : v.q.type === "single" ? "single" : "multi"]
        : 1;
      total += w;
      if (v.ok) score += w;
      if (v.src === "user") userN++;
      if (mode === "normal" && v.src === "ai" && v.conf === "low") aiLow++;
    }
    return { perQ, score: total ? Math.round((score / total) * 100) : 0, userN, aiLow };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper, answers, officialKey, mode, store]);

  const correct = verdict.perQ.filter((v) => v.ok).length;
  const minutes = elapsedMin;
  const savedRef = useRef(false);

  // 逐题回顾：题面/选项/考点按 key 从题库还原，判分答案以本场实际判定（right）为准
  const reviewItems = useMemo<ReviewItem[]>(
    () =>
      verdict.perQ.map((v) => {
        const resolved = resolveQuestion(store, v.q.key);
        const q = resolved
          ? { ...resolved, answer: v.right }
          : { key: v.q.key, type: v.q.type, id: v.q.id, official: v.q.key.startsWith("o"), stem: v.q.stem, options: v.q.type === "judge" ? JUDGE_OPTIONS : v.q.options, answer: v.right, src: null };
        return { q, picked: v.ans, ok: v.ok, marked: marked.has(v.q.key) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [verdict, marked],
  );

  useEffect(() => {
    if (savedRef.current || useExamSession.getState().saved) return; // StrictMode 双跑 & 切页返回均避免重复记录成绩
    savedRef.current = true;
    useExamSession.getState().markSaved();
    // 刷题统计：官方卷 190 题不属于 900 题库不计入；错题卷只计 j/s/m 题库题
    const theoryKeys =
      mode === "official"
        ? []
        : verdict.perQ
            .filter((v) => answers[v.q.key]?.length && /^[jsm]\d+$/.test(v.q.key))
            .map((v) => v.q.key);
    const wrong = verdict.perQ
      .filter((v) => !v.ok)
      .slice(0, 20)
      .map((v) => ({ id: v.q.key, type: v.q.type === "single" ? "单选" : v.q.type === "multi" ? "多选" : "判断", text: v.q.stem.slice(0, 40), count: 1 }));
    // 错题重练：答对的题交卷后移出错题本（未作答的保留）
    const removeWrongKeys = mode === "wrong" ? verdict.perQ.filter((v) => v.ok).map((v) => v.q.key) : undefined;
    const detail = {
      mode,
      keys: paper.map((q) => q.key),
      answers: Object.fromEntries(Object.entries(answers).filter(([, a]) => a?.length)),
      marked: [...marked],
      correct,
      total: paper.length,
    };
    useStore.getState().submitExam({ score: verdict.score, minutes, wrong, theoryKeys, removeWrongKeys, detail });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const answered = Object.values(answers).filter((a) => a?.length).length;

  return (
    <div className="p-4 lg:p-7 h-full overflow-y-auto">
      <div className="text-xl font-bold text-ink1">考试结束</div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4 mt-5">
        <Card className="col-span-2 lg:col-span-1 flex items-center gap-3 lg:gap-4">
          <ScoreDonut value={verdict.score} unscored={false} />
          <div>
            <div className="text-sm font-semibold text-ink1">
              {mode === "official" ? "官方卷得分" : mode === "wrong" ? "错题重练得分" : "综合得分"}
            </div>
            <div className="text-xs text-ink3 mt-1">
              答对 {correct}/{paper.length} ·{" "}
              {mode === "official"
                ? "官方答案判定"
                : mode === "wrong"
                  ? "官方/AI 参考答案混合判定 · 答对已移出错题本"
                  : `AI/导入答案判定（低置信 ${verdict.aiLow} 题）`}
            </div>
          </div>
        </Card>
        <Stat label="作答完成" value={`${answered}/${paper.length}`} />
        <Stat label="答题用时" value={`${minutes} 分钟`} />
        <Stat label="标记疑问" value={`${marked.size} 题`} />
      </div>
      <div className="flex flex-wrap items-center gap-3 mt-5">
        <Btn primary onClick={again}>
          再来一场
        </Btn>
        {/* 深链接（?page=exam&paper=official）下 reload 会重新进考试，回到无参数路径才是真的“返回首页” */}
        <Btn onClick={onHome}>返回首页</Btn>
        <span className="max-lg:basis-full text-[11px] text-ink3">本场逐题数据已保存，之后可在「成绩错题 → 模拟考记录」随时回看</span>
      </div>

      <Card className="mt-5">
        <ExamReview
          items={reviewItems}
          filter={reviewFilter}
          onFilterChange={onReviewFilterChange}
          onOpenLesson={onOpenLesson}
        />
      </Card>
    </div>
  );
}

function ScoreDonut({ value, unscored }: { value: number; unscored: boolean }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative w-[70px] h-[70px]">
      <svg viewBox="0 0 70 70" className="w-full h-full -rotate-90">
        <circle cx="35" cy="35" r={r} fill="none" stroke="#F1F4F9" strokeWidth="8" />
        <circle cx="35" cy="35" r={r} fill="none" stroke={unscored ? "#93A0B8" : "#2563EB"} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(value / 100) * c} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center text-sm font-bold text-ink1">{unscored ? "--" : value}</div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <div className="text-xs text-ink2">{label}</div>
      <div className="text-2xl font-bold text-ink1 mt-2">{value}</div>
    </Card>
  );
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}
