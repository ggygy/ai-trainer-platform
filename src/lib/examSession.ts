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
  deadline: number | null;
  seconds: number;
  finished: boolean;
  saved: boolean;
  reviewFilter: ReviewFilter;
  autoNext: boolean;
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
    useExamSession.setState({ seconds: 0, finished: true });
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
  deadline: null as number | null,
  seconds: 90 * 60,
  finished: false,
  saved: false,
  reviewFilter: "all" as ReviewFilter,
};

export const useExamSession = create<ExamSessionState & ExamSessionActions>()((set) => ({
  ...INITIAL_EXAM,
  autoNext: true,
  reportOpenWrong: null,
  reportReviewIdx: null,
  reportExpandAll: false,
  reportShowAllExams: false,

  startSession: ({ config, officialKey, paper }) => {
    const deadline = Date.now() + config.durationSec * 1000;
    set({
      config,
      officialKey,
      paper,
      answers: {},
      marked: [],
      cur: 0,
      deadline,
      seconds: config.durationSec,
      finished: false,
      saved: false,
      reviewFilter: "all",
    });
    startTimer();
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
      const remain = s.deadline !== null ? Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000)) : s.seconds;
      return { seconds: remain, finished: true };
    });
  },

  markSaved: () => set({ saved: true }),

  clearSession: () => {
    stopTimer();
    set({ ...INITIAL_EXAM });
  },

  setReviewFilter: (reviewFilter) => set({ reviewFilter }),

  setAutoNext: (autoNext) => set({ autoNext }),

  setReportState: (patch) => set(patch),
}));
