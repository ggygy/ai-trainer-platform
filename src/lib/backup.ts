// 学习数据的导出 / 导入（成绩报告页）。导出是本机全部学习数据的快照；导入把快照并进现有数据，不清空已有内容。
// 不含素材目录（与设备相关）和模拟平台登录信息（凭据只留在本机）。
import type { Store } from "./api";

/** 导出文件里的学习数据部分：各版本导出的 JSON 都按这个结构认，缺的字段跳过 */
export type Backup = Pick<Store, "practice" | "history" | "wrongBook" | "answerKey" | "theoryDone" | "mastered" | "practicalAnswers" | "practicalFills" | "practicalCodeFills">;

export function buildBackup(s: Store): Backup {
  return {
    practice: s.practice,
    history: s.history,
    wrongBook: s.wrongBook,
    answerKey: s.answerKey,
    theoryDone: s.theoryDone,
    mastered: s.mastered,
    practicalAnswers: s.practicalAnswers,
    practicalFills: s.practicalFills,
    // 网页版代码题作答器里填的内容：有才带上，桌面版的导出保持原样
    ...(s.practicalCodeFills && Object.keys(s.practicalCodeFills).length ? { practicalCodeFills: s.practicalCodeFills } : {}),
  };
}

/** 「题号 → 字符串数组」这类表的读取：结构不对的条目跳过，数组里的值一律转成字符串 */
function readFillMap(raw: unknown): Record<string, string[]> | undefined {
  if (!isRecord(raw)) return undefined;
  return Object.fromEntries(
    Object.entries(raw)
      .filter(([, v]) => Array.isArray(v))
      .map(([k, v]) => [k, (v as unknown[]).map((x) => String(x ?? ""))]),
  );
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 读导出的 JSON：结构不对的字段与条目直接忽略，一个可导入的字段都没有才报错 */
export function parseBackup(text: string): { ok: true; data: Partial<Backup> } | { ok: false; message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: "不是有效的 JSON 文件" };
  }
  if (!isRecord(raw)) return { ok: false, message: "文件内容不是学习数据" };
  const out: Partial<Backup> = {};
  if (isRecord(raw.practice)) out.practice = raw.practice as Backup["practice"];
  if (Array.isArray(raw.history)) out.history = raw.history.filter(isRecord) as unknown as Backup["history"];
  if (Array.isArray(raw.wrongBook)) out.wrongBook = raw.wrongBook.filter((w) => isRecord(w) && typeof w.id === "string") as unknown as Backup["wrongBook"];
  if (isRecord(raw.answerKey)) out.answerKey = raw.answerKey as Backup["answerKey"];
  if (isRecord(raw.theoryDone)) out.theoryDone = raw.theoryDone as Backup["theoryDone"];
  if (isRecord(raw.mastered)) out.mastered = raw.mastered as Backup["mastered"];
  if (isRecord(raw.practicalAnswers)) out.practicalAnswers = raw.practicalAnswers as Backup["practicalAnswers"];
  for (const key of ["practicalFills", "practicalCodeFills"] as const) {
    const table = readFillMap(raw[key]);
    // 字段不存在就不要占位，否则「一个可导入的字段都没有」的判断永远不成立
    if (table) out[key] = table;
  }
  if (!Object.keys(out).length) return { ok: false, message: "这个文件里没有可导入的学习数据，请选择本应用「导出报告」生成的 JSON" };
  return { ok: true, data: out };
}

/** 导入带来的变化条数（给界面上报数用） */
export type MergeReport = { history: number; wrong: number; practice: number; drafts: number; fills: number; answers: number; mastered: number };

/** 按键合并两张表：导入的覆盖同键的旧值。返回合并后的表与内容有变化的键数 */
function mergeMap<V>(current: Record<string, V>, incoming: Record<string, V> | undefined): { merged: Record<string, V>; changed: number } {
  const merged = { ...current };
  let changed = 0;
  for (const [k, v] of Object.entries(incoming ?? {})) {
    if (merged[k] !== v) changed++;
    merged[k] = v;
  }
  return { merged, changed };
}

/**
 * 把导入的数据并进现有数据：各类记录按键合并，考试场次按内容去重后追加，错题同 id 取较大的累计次数。
 * 返回要写进 store 的字段。
 */
export function mergeBackup(cur: Store, inc: Partial<Backup>): { patch: Partial<Store>; report: MergeReport } {
  const report: MergeReport = { history: 0, wrong: 0, practice: 0, drafts: 0, fills: 0, answers: 0, mastered: 0 };
  const patch: Partial<Store> = {};

  if (inc.history) {
    const seen = new Set(cur.history.map((h) => JSON.stringify(h)));
    const added = inc.history.filter((h) => {
      const key = JSON.stringify(h);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    report.history = added.length;
    if (added.length) patch.history = [...cur.history, ...added];
  }

  if (inc.wrongBook?.length) {
    const merged = [...cur.wrongBook];
    let changed = false;
    for (const w of inc.wrongBook) {
      const i = merged.findIndex((x) => x.id === w.id);
      if (i < 0) {
        merged.push(w);
        report.wrong++;
        changed = true;
      } else if (w.count > merged[i].count) {
        merged[i] = { ...merged[i], count: w.count };
        changed = true;
      }
    }
    if (changed) patch.wrongBook = merged;
  }

  if (inc.practice) {
    const practice = { ...cur.practice };
    for (const [k, v] of Object.entries(inc.practice)) {
      const old = cur.practice[k];
      // 进度条目至少要有 done 与 lastAt；文件里缺的沿用现有的值
      const next: Store["practice"][string] = {
        ...old,
        ...v,
        done: typeof v.done === "boolean" ? v.done : (old?.done ?? false),
        lastAt: typeof v.lastAt === "string" ? v.lastAt : (old?.lastAt ?? ""),
      };
      if (JSON.stringify(next) === JSON.stringify(old)) continue;
      practice[k] = next;
      report.practice++;
    }
    if (report.practice) patch.practice = practice;
  }

  const drafts = mergeMap(cur.practicalAnswers, inc.practicalAnswers);
  report.drafts = drafts.changed;
  if (drafts.changed) patch.practicalAnswers = drafts.merged;
  const mastered = mergeMap(cur.mastered, inc.mastered);
  report.mastered = mastered.changed;
  if (mastered.changed) patch.mastered = mastered.merged;
  const theoryDone = mergeMap(cur.theoryDone, inc.theoryDone);
  if (theoryDone.changed) patch.theoryDone = theoryDone.merged;

  if (inc.answerKey) {
    const judge = mergeMap(cur.answerKey.judge ?? {}, inc.answerKey.judge);
    const single = mergeMap(cur.answerKey.single ?? {}, inc.answerKey.single);
    const multi = mergeMap(cur.answerKey.multi ?? {}, inc.answerKey.multi);
    report.answers = judge.changed + single.changed + multi.changed;
    if (report.answers) patch.answerKey = { judge: judge.merged, single: single.merged, multi: multi.merged };
  }

  for (const key of ["practicalFills", "practicalCodeFills"] as const) {
    const incoming = inc[key];
    if (!incoming) continue;
    const table = { ...cur[key] };
    let changed = 0;
    for (const [k, v] of Object.entries(incoming)) {
      if (JSON.stringify(table[k]) === JSON.stringify(v)) continue;
      table[k] = v;
      changed++;
    }
    report.fills += changed;
    if (changed) patch[key] = table;
  }

  return { patch, report };
}

/** 导入带来的变化，一句话列出来；没有变化返回空串 */
export function mergeSummary(r: MergeReport): string {
  const parts = [
    r.history ? `考试记录 ${r.history} 场` : "",
    r.wrong ? `错题 ${r.wrong} 条` : "",
    r.practice ? `实操进度 ${r.practice} 题` : "",
    r.drafts ? `简答草稿 ${r.drafts} 题` : "",
    r.fills ? `填空与代码作答 ${r.fills} 题` : "",
    r.answers ? `导入答案 ${r.answers} 条` : "",
    r.mastered ? `掌握标记 ${r.mastered} 个` : "",
  ].filter(Boolean);
  return parts.join("、");
}
