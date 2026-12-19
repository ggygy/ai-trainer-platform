// 模拟考试内存会话 + 后台倒计时 + 成绩页视图状态记忆（不落 localStorage，桌面端与网页版共用）
// 切到其他栏目时考试现场与倒计时保持运行，避免做题或整理错题被打断。
import { create } from "zustand";
import type { ExamMode } from "./api";

export type ExamQ = {
  key: string;
  type: "single" | "multi" | "judge";
  id: number;
  stem: string;
  options: [string, string][];
};

export type ExamConfig = {
  j: number;
  s: number;
  m: number;
  mode: ExamMode;
  durationSec: number;
  untimed?: boolean;
};

export type ReviewFilter = "all" | "wrong" | "blank" | "marked";

type ReportViewState = {
  reportOpenWrong: string | null;
  reportReviewIdx: number | null;
  reportExpandAll: boolean;
  reportShowAllExams: boolean;
};

type ExamSessionState = {
  config: ExamConfig | null;
  officialKey: Record<string, string> | null;
  paper: ExamQ[] | null;
  answers: Record<string, string[]>;
  marked: string[];
  cur: number;
  startedAt: number | null;
  deadline: number | null;
  seconds: number;
  elapsedMin: number;
  finished: boolean;
  saved: boolean;
  reviewFilter: ReviewFilter;
  autoNext: boolean;
  wrongInstant: boolean;
  revealedKeys: string[];
} & ReportViewState;

type ExamSessionActions = {
  startSession: (p: { config: ExamConfig; officialKey: Record<string, string> | null; paper: ExamQ[] }) => void;
  pickAnswer: (qKey: string, qType: ExamQ["type"], letter: string) => void;
  toggleMark: (qKey: string) => void;
  setCur: (index: number) => void;
  finishSession: () => void;
  markSaved: () => void;
  clearSession: () => void;
  setReviewFilter: (f: ReviewFilter) => void;
  setAutoNext: (v: boolean) => void;
  setWrongInstant: (v: boolean) => void;
  revealKey: (qKey: string) => void;
  setReportState: (patch: Partial<ReportViewState>) => void;
};

let timerId: number | null = null;

function stopTimer() {
  if (timerId !== null) {
    window.clearInterval(timerId);
    timerId = null;
  }
}

function tick() {
  const s = useExamSession.getState();
  if (!s.paper || s.finished || s.deadline === null) {
    stopTimer();
    return;
  }
  const remain = Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000));
  if (remain <= 0) {
    stopTimer();
    const elapsedMin = s.config ? Math.max(0, Math.round(s.config.durationSec / 60)) : 0;
    useExamSession.setState({ seconds: 0, elapsedMin, finished: true });
    return;
  }
  if (remain !== s.seconds) {
    useExamSession.setState({ seconds: remain });
  }
}

function startTimer() {
  stopTimer();
  timerId = window.setInterval(tick, 500);
}

const INITIAL_EXAM = {
  config: null as ExamConfig | null,
  officialKey: null as Record<string, string> | null,
  paper: null as ExamQ[] | null,
  answers: {} as Record<string, string[]>,
  marked: [] as string[],
  cur: 0,
  startedAt: null as number | null,
  deadline: null as number | null,
  seconds: 90 * 60,
  elapsedMin: 0,
  finished: false,
  saved: false,
  reviewFilter: "all" as ReviewFilter,
  revealedKeys: [] as string[],
};

export const useExamSession = create<ExamSessionState & ExamSessionActions>()((set) => ({
  ...INITIAL_EXAM,
  autoNext: true,
  wrongInstant: true,
  reportOpenWrong: null,
  reportReviewIdx: null,
  reportExpandAll: false,
  reportShowAllExams: false,

  startSession: ({ config, officialKey, paper }) => {
    const now = Date.now();
    const untimed = !!config.untimed;
    const deadline = untimed ? null : now + config.durationSec * 1000;
    set({
      config,
      officialKey,
      paper,
      answers: {},
      marked: [],
      cur: 0,
      startedAt: now,
      deadline,
      seconds: untimed ? 0 : config.durationSec,
      elapsedMin: 0,
      finished: false,
      saved: false,
      reviewFilter: "all",
      revealedKeys: [],
    });
    if (untimed) stopTimer();
    else startTimer();
  },

  pickAnswer: (qKey, qType, letter) =>
    set((s) => {
      const next = { ...s.answers };
      if (qType === "multi") {
        const curSel = next[qKey] ?? [];
        next[qKey] = curSel.includes(letter) ? curSel.filter((x) => x !== letter) : [...curSel, letter].sort();
      } else {
        next[qKey] = [letter];
      }
      return { answers: next };
    }),

  toggleMark: (qKey) =>
    set((s) => {
      const exists = s.marked.includes(qKey);
      return { marked: exists ? s.marked.filter((x) => x !== qKey) : [...s.marked, qKey] };
    }),

  setCur: (index) => set({ cur: index }),

  finishSession: () => {
    stopTimer();
    set((s) => {
      const now = Date.now();
      const untimed = !!s.config?.untimed;
      const remain = !untimed && s.deadline !== null ? Math.max(0, Math.ceil((s.deadline - now) / 1000)) : s.seconds;
      const elapsedMin = untimed
        ? s.startedAt !== null
          ? Math.max(0, Math.round((now - s.startedAt) / 60000))
          : 0
        : s.config
          ? Math.max(0, Math.round((s.config.durationSec - remain) / 60))
          : 0;
      return { seconds: remain, elapsedMin, finished: true };
    });
  },

  markSaved: () => set({ saved: true }),

  clearSession: () => {
    stopTimer();
    set({ ...INITIAL_EXAM });
  },

  setReviewFilter: (reviewFilter) => set({ reviewFilter }),

  setAutoNext: (autoNext) => set({ autoNext }),

  setWrongInstant: (wrongInstant) => set({ wrongInstant }),

  revealKey: (qKey) =>
    set((s) => (s.revealedKeys.includes(qKey) ? s : { revealedKeys: [...s.revealedKeys, qKey] })),

  setReportState: (patch) => set(patch),
}));
