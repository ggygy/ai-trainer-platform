// 简答要点对照：把用户的答案与评分要点逐条比对。
// 信号由强到弱：要点名命中 → 数值核对 → 关键词同窗命中 → 答案片段被参考原文覆盖 → 字符二元组相似度。
// 纯函数、不 import JSON：要点清单（practicalPoints.json 里的一道题）由调用方传入。
import { plain } from "../text";
import { allTerms } from "./keys";
import { numberVerdict, type NumberVerdict } from "./numbers";
import { estimate } from "./score";

export type Rule = { need: number | null; perPoint: number | null; max: number | null; text: string };
export type Point = {
  label: string | null;
  ref: string;
  keys: string[];
  /** 区分词（填空题）：同一份模板里各空的句式几乎一样，只差这几个词；答案里一个都没有时至多算「可能已覆盖」 */
  must?: string[];
  number?: { value: number; decimals: number };
  numbers?: number[];
};
export type Group = { title: string | null; points: Point[] };
export type Section = { id: string; title: string; intro: string; groups: Group[]; rule: Rule | null; note: string | null; unofficial?: boolean };
export type PointsSpec = { note: string | null; sections: Section[] };

/** hit = 基本确定已覆盖；maybe = 可能已覆盖（换了说法 / 只命中一部分），待本人确认；miss = 未覆盖 */
export type PointState = "hit" | "maybe" | "miss";

export type PointResult = {
  /** 栏 · 组 · 要点的序号，手动改判时用作键 */
  key: string;
  state: PointState;
  by: "manual" | "label" | "parts" | "number" | "keys" | "containment" | "similarity" | null;
  /** 匹配度 0~1（各信号里最大的那个） */
  score: number;
  /** 答案里对应的那一段 */
  excerpt: string | null;
  /** 在那一段里落着的关键词（给本人判断「是不是真的写到了」用） */
  hitKeys?: string[];
  /** 数值型要点：数值核对结论；其它要点带参考数值时是提示性结论（没写数值时为 null） */
  number: NumberVerdict | null;
  /** 填空题：这一空的区分词（答案里一个都没有时，结论至多是「可能已覆盖」） */
  must?: string[];
};

export type SectionResult = {
  key: string;
  title: string;
  total: number;
  hits: number;
  maybes: number;
  /** 估分；官方没写评分口径的小题为 null */
  score: number | null;
  max: number | null;
  /** 估分依据 */
  basis: string | null;
  points: PointResult[];
};

export type ShortAnswerResult = { sections: SectionResult[]; draft: string };

/** 关键词要在多长的范围内一起出现才算同一条（去掉标点后的字数） */
const KEY_WINDOW = 60;
/** 要点名拆开的词要在多近的范围里一起出现 */
const PARTS_WINDOW = 30;
/** 数值型要点：要点名后面多远以内写的数算它的值 */
const NEAR = 48;
/** 参考写法短于这个长度（「关键区域」「加密技术」）时没有足够的上下文算相似度：原样出现、或拆开的词都在才算 */
const BRIEF = 8;
/** 相似度达到此值算命中 / 可能命中 */
const SIM_HIT = 0.6;
const SIM_MAYBE = 0.42;
/** 答案片段被参考原文覆盖的比例达到此值才算（换了语序、删了修饰仍能认出来） */
const CONTAIN_HIT = 0.8;
const CONTAIN_MAYBE = 0.55;

/** 关键词的等价说法：命中任意一个都算命中这个关键词 */
const KEY_ALIAS: Record<string, string[]> = {
  缺失值: ["空值", "空缺值", "缺省值", "nan", "null", "na"],
  重复值: ["重复行", "重复记录", "重复数据", "重复项", "重复样本"],
  异常值: ["离群值", "离群点", "异常数据", "异常点"],
  标准化: ["归一化"],
  归一化: ["标准化"],
  训练集: ["训练数据"],
  训练数据: ["训练集"],
  测试集: ["测试数据"],
  测试数据: ["测试集"],
  用户界面: ["界面", "ui"],
  个性化: ["定制化", "自定义"],
  响应时间: ["响应速度", "延迟", "耗时"],
  召回率: ["查全率", "recall"],
  过拟合: ["过度拟合", "overfitting"],
  欠拟合: ["underfitting"],
  数据清洗: ["数据清理"],
  准确性: ["准确度"],
  交叉验证: ["交叉检验"],
  数据标注: ["标注", "打标签", "贴标签", "做标签"],
  转换: ["转成", "转化", "变换"],
  检查: ["统计", "查看", "核对", "排查"],
  保存: ["存储", "存成", "另存", "导出", "写入", "存为", "存下来"],
  特征选择: ["特征筛选", "挑选特征", "选择特征", "特征挑选"],
  设定: ["设置", "定义", "设为", "定为"],
  数据加载: ["读取", "读入", "读进", "导入"],
  统计: ["查看", "计算", "汇总"],
  删除: ["删掉", "去掉", "去除", "删去"],
  数据来源: ["来源"],
  数据描述: ["描述"],
  数据划分: ["划分"],
  图像: ["图片", "影像"],
  视频: ["录像", "短片"],
  音频: ["语音", "声音"],
  文本: ["文字", "自然语言"],
  爬取: ["爬虫", "采集"],
  "AR/VR": ["增强现实", "虚拟现实"],
  卷积: ["cnn"],
  神经网络: ["cnn"],
};

const PUNCT = /[\s，。；：？！（）【】「」《》、,.;:?!()[\]<>"'“”‘’～·…—|/\\]/;

/** 折叠后的文本：text 用来匹配，src 是保留标点的原文（小写），map 是 text 每个字符在 src 里的下标（回取片段用） */
type Folded = { text: string; src: string; map: number[] };

/**
 * 参考写法里的并列选项：「Labelbox、VGGImageAnnotator(VIA)或LabelImg」「AR/VR」。写出其中任何一个都算对。
 * 只按「或」和斜线切（顿号多是要求齐全的列举，切开后写一个就算对就太宽了），选项内部再按顿号拆成工具名。
 */
function alternatives(ref: string): string[] {
  const parts = plain(ref).split(/或者|或|\//);
  if (parts.length < 2) return [];
  return parts.flatMap((p) => p.split("、")).map(fold).filter((u) => u.length >= 2);
}

/** 匹配用文本的折叠：小写、去空白标点，保留数字之间的小数点与数字前的负号；标点两侧都是数字时隔一个空格（「0.79」不会被后面的「2、」粘成 0.792） */
function foldMap(s: string): Folded {
  const src = plain(s).toLowerCase();
  let text = "";
  const map: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const prev = text[text.length - 1] ?? "";
    const next = src[i + 1] ?? "";
    if (PUNCT.test(c)) {
      if ((c === "." || c === "．") && /\d/.test(prev) && /\d/.test(next)) {
        text += ".";
        map.push(i);
      } else if ((c === "-" || c === "－") && !/[\da-z]/.test(prev) && /\d/.test(next)) {
        text += "-";
        map.push(i);
      } else if (/\d/.test(prev) && /\d/.test(next)) {
        text += " ";
        map.push(i);
      }
      continue;
    }
    text += c;
    map.push(i);
  }
  return { text, src, map };
}

const fold = (s: string): string => foldMap(s).text;

/** 从折叠位置回取原文片段（用于展示「答案里的这一段」） */
function excerpt(f: Folded, range: readonly [number, number]): string {
  const from = f.map[Math.max(0, range[0])] ?? 0;
  const to = f.map[Math.min(f.map.length - 1, Math.max(range[0], range[1] - 1))] ?? from;
  return f.src.slice(Math.max(0, from - 6), Math.min(f.src.length, to + 21)).trim();
}

/** 要点名的「核心」：去掉「的」和「优化 / 改进」这类尾缀（「数据同步性能的优化」→「数据同步性能」），本人常写得比参考短 */
function labelCore(label: string): string {
  const core = label.replace(/的/g, "").replace(/(优化|改进|提升|升级|增强)$/, "");
  return core.length >= 4 ? fold(core) : fold(label);
}

/** 栏目标题在本人答案里的写法候选（去掉序号、括注、「制定」），从长到短 */
function titleVariants(section: Section): string[] {
  const base = section.title.replace(/^\d+[、.．]\s*/, "").replace(/[（(][^）)]*[）)]/g, "").trim();
  const out = [base, base.replace(/^制定/, "")];
  if (/及|和|与|、/.test(base)) out.push(base.split(/及|和|与|、/)[0]);
  return [...new Set(out.filter((s) => s.length >= 3).map(fold))];
}

/**
 * 按栏目标题把答案切成几段（「模型性能」「错误分析」「改进建议」各管各的），避免这一栏里的词串到那一栏。
 * 标题没按顺序出现的栏回落到全文；最前面的栏从答案开头算起。
 */
function sectionSpans(spec: PointsSpec, a: string): (readonly [number, number] | null)[] {
  const found: (number | null)[] = spec.sections.map(() => null);
  let cursor = 0;
  spec.sections.forEach((s, i) => {
    for (const v of titleVariants(s)) {
      const at = a.indexOf(v, cursor);
      if (at >= 0) {
        found[i] = at;
        cursor = at + v.length;
        break;
      }
    }
  });
  return found.map((p, i) => {
    if (p === null) return found.slice(0, i).some((x) => x !== null) ? null : ([0, a.length] as const);
    const next = found.slice(i + 1).find((x) => x !== null);
    return [p, next ?? a.length] as const;
  });
}

function allIndexes(hay: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) out.push(i);
  return out;
}

/** 等价说法按小写查：生成脚本里的英文关键词可能是小写的（「ar/vr」），词表里写的是「AR/VR」 */
const ALIASES = new Map(Object.entries(KEY_ALIAS).map(([k, v]) => [k.toLowerCase(), v]));

/** 某个关键词（连同等价说法）在答案里的全部出现位置 */
function keyPositions(a: string, key: string): number[] {
  return [key, ...(ALIASES.get(key.toLowerCase()) ?? [])].flatMap((k) => allIndexes(a, fold(k)));
}

/**
 * 几个词里最多有几个能同时落在一个窗口里（两指针扫一遍全部出现位置）；ratio = 这个数占全部词的比例，found = 窗口里的那几个词。
 * 窗口外的词不算：别处的「训练集」不能替这一条要点作证。
 */
function windowCoverage(a: string, terms: string[], window: number): { ratio: number; hit: number; found: string[]; start: number; end: number } {
  const events = terms
    .flatMap((k, i) => keyPositions(a, k).map((p) => ({ p, i })))
    .sort((x, y) => x.p - y.p);
  if (!events.length) return { ratio: 0, hit: 0, found: [], start: 0, end: 0 };
  let best = 0;
  let span = { start: events[0].p, end: events[0].p };
  let found: string[] = [];
  const count = new Map<number, number>();
  for (let right = 0, left = 0; right < events.length; right++) {
    count.set(events[right].i, (count.get(events[right].i) ?? 0) + 1);
    while (events[right].p - events[left].p > window) {
      const n = count.get(events[left].i) ?? 0;
      if (n <= 1) count.delete(events[left].i);
      else count.set(events[left].i, n - 1);
      left++;
    }
    if (count.size > best) {
      best = count.size;
      span = { start: events[left].p, end: events[right].p };
      found = [...count.keys()].sort((x, y) => x - y).map((i) => terms[i]);
    }
  }
  return { ratio: best / terms.length, hit: best, found, start: span.start, end: span.end };
}

/** 切二元组的原料：汉字一字一个单位，英文数字串整体一个单位（resnet.onnx 不会被拆成 res / esn 这种碎片） */
function tokens(s: string): string[] {
  return s.match(/[a-z0-9_.%+]+|./gs) ?? [];
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = tokens(s);
  for (let i = 0; i < t.length - 1; i++) {
    const g = t[i] + "\u0000" + t[i + 1];
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

function dice(a: Map<string, number>, b: Map<string, number>): number {
  let inter = 0;
  let total = 0;
  for (const n of a.values()) total += n;
  for (const n of b.values()) total += n;
  if (!total) return 0;
  for (const [g, n] of a) inter += Math.min(n, b.get(g) ?? 0);
  return (2 * inter) / total;
}

type Spot = { score: number; start: number; end: number };
const STEP = 4;

function scan(a: string, lengths: number[], measure: (part: string) => number): Spot {
  let best: Spot = { score: 0, start: 0, end: 0 };
  for (const len of lengths) {
    for (let i = 0; i + 4 <= a.length; i += STEP) {
      const end = Math.min(a.length, i + len);
      const score = measure(a.slice(i, end));
      if (score > best.score) best = { score, start: i, end };
      if (end >= a.length) break;
    }
  }
  return best;
}

/** 参考写法很短、答案也不长（填空题的「结构化的」 vs「结构化数据」）：没有窗口可滑，整段比 */
function wholeDice(ref: string, a: string): number {
  return a.length >= 2 && a.length <= ref.length + 8 ? dice(bigrams(ref), bigrams(a)) : 0;
}

/** 参考原文与答案里最像的一段（长度相近的滑动窗口）的相似度 */
function bestWindow(ref: string, a: string): Spot {
  if (ref.length < 8 || a.length < 4) return { score: 0, start: 0, end: 0 };
  const want = bigrams(ref);
  return scan(a, [ref.length, Math.round(ref.length * 1.5)], (part) => dice(want, bigrams(part)));
}

/** 答案里的一段话有多大比例出现在参考原文里（答案片段的二元组被参考原文覆盖的比例） */
function containment(ref: string, a: string): Spot {
  if (a.length < 6) return { score: 0, start: 0, end: 0 };
  const have = new Set(bigrams(ref).keys());
  return scan(a, [10, 16, 24], (part) => {
    let hit = 0;
    let total = 0;
    for (const [g, n] of bigrams(part)) {
      total += n;
      if (have.has(g)) hit += n;
    }
    return total >= 6 ? hit / total : 0;
  });
}

/** 一条要点的比对中间结果：range 是答案里对应片段的折叠位置 */
type Raw = { state: PointState; by: PointResult["by"]; score: number; range: readonly [number, number] | null; number: NumberVerdict | null; hitKeys: string[] };
const MISS: Raw = { state: "miss", by: null, score: 0, range: null, number: null, hitKeys: [] };

/** 数值型要点（模型性能）：先找要点名后面的数，找不到再看全文有没有容差内的数 */
function matchNumber(label: string, want: { value: number; decimals: number }, a: string): Raw {
  const found = allIndexes(a, fold(label));
  const near = found.flatMap((p) => (a.slice(p, p + NEAR).match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number));
  const verdict = numberVerdict(want.value, want.decimals, near.length ? near : (a.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number));
  const where = found[0] ?? 0;
  // 写了要点名但没写数 → 提示补数值；写了数但不在口径内 → 未覆盖
  const state: PointState = verdict.ok ? "hit" : found.length && !near.length ? "maybe" : "miss";
  return { state, by: "number", score: verdict.ok ? 1 : 0, range: found.length ? [where, where + NEAR] : null, number: verdict, hitKeys: [] };
}

function matchPoint(point: Point, a: string): Raw {
  if (point.number && point.label) return matchNumber(point.label, point.number, a);
  const label = point.label !== null && point.label.trim() !== "" ? fold(point.label) : "";
  const core = point.label ? labelCore(point.label) : "";
  const labelAt = label ? a.indexOf(label) : -1;
  const coreAt = label && labelAt < 0 ? a.indexOf(core) : -1;
  const named = labelAt >= 0 || coreAt >= 0;
  const ref = fold(point.ref);
  // 没有要点名的短参考写法（填空题的「关键区域」）：答案里原样出现就算对
  const brief = !point.label && !point.number && ref.length < BRIEF;
  const whole = brief ? a.indexOf(ref) : -1;
  // 没有要点名、参考写法是并列选项：答案就是其中一项（「使用⟦1⟧等标注工具」填「LabelImg」）
  const alt = !point.label && !point.number ? alternatives(point.ref).findIndex((u) => a.includes(u) || (a.length >= 2 && u.includes(a))) : -1;
  // 要点名没原样出现，但拆开的词都在（「目标变量设定」→「设定为目标变量」）：全部都在算命中，大半在至少提醒本人
  const partTerms = point.label ? allTerms(point.label) : brief ? allTerms(point.ref) : [];
  const parts = !named && partTerms.length ? windowCoverage(a, partTerms, PARTS_WINDOW) : { ratio: 0, hit: 0, found: [], start: 0, end: 0 };
  const keys = point.keys.filter(Boolean);
  const cov = windowCoverage(a, keys, KEY_WINDOW);
  const sim = named ? { score: 1, start: 0, end: 0 } : brief ? { score: wholeDice(ref, a), start: 0, end: a.length } : bestWindow(ref, a);
  const cont = keys.length && !named ? containment(ref, a) : { score: 0, start: 0, end: 0 };
  // 关键词多的要点，「可能」的门槛也高：避免「模型性能」栏里的训练集 / 测试集串到「错误分析」栏
  const maybeAt = keys.length >= 5 ? 0.6 : 0.5;
  const twoPlus = keys.length >= 2;
  // 短参考写法没有别的信号可看：拆开的词出现一半就提醒本人对照，全出现就算命中
  const partHit = parts.ratio >= 1 && (parts.hit >= 2 || brief);
  const partMaybe = parts.ratio >= (brief ? 0.5 : 0.6) && (parts.hit >= 2 || brief);

  let state: PointState = "miss";
  let by: PointResult["by"] = null;
  let spot: Spot = { score: cov.ratio, start: cov.start, end: cov.end };
  if (named) {
    state = "hit";
    by = "label";
    const at = labelAt >= 0 ? labelAt : coreAt;
    spot = { score: 1, start: at, end: at + (labelAt >= 0 ? label.length : core.length) };
  } else if (whole >= 0 || alt >= 0) {
    state = "hit";
    by = "containment";
    const unit = alt >= 0 ? alternatives(point.ref)[alt] : ref;
    const from = a.indexOf(unit) >= 0 ? a.indexOf(unit) : 0;
    spot = { score: 1, start: from, end: from + unit.length };
  } else if (twoPlus && cov.ratio >= 0.75) {
    state = "hit";
    by = "keys";
  } else if (partHit) {
    state = "hit";
    by = "parts";
    spot = { score: 1, start: parts.start, end: parts.end };
  } else if (sim.score >= SIM_HIT) {
    state = "hit";
    by = "similarity";
    spot = sim;
  } else if (cont.score >= CONTAIN_HIT && (!keys.length || cov.ratio >= (twoPlus ? 0.34 : 1))) {
    state = "hit";
    by = "containment";
    spot = cont;
  } else if (keys.length && cov.ratio >= maybeAt) {
    state = "maybe";
    by = "keys";
  } else if (partMaybe) {
    state = "maybe";
    by = "parts";
    spot = { score: parts.ratio, start: parts.start, end: parts.end };
  } else if (sim.score >= SIM_MAYBE) {
    state = "maybe";
    by = "similarity";
    spot = sim;
  } else if (cont.score >= CONTAIN_MAYBE && (!keys.length || cov.ratio >= (twoPlus ? 0.2 : 1))) {
    state = "maybe";
    by = "containment";
    spot = cont;
  }

  // 带参考数值的要点（3.1.x 分析报告）：命中后再提醒数值对不对（没写数值时不作判断）
  let number: NumberVerdict | null = null;
  if (point.numbers?.length && state !== "miss") {
    const around = a.slice(Math.max(0, spot.start - 12), Math.min(a.length, spot.end + NEAR));
    const seen = (around.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (seen.length) number = numberVerdict(point.numbers, null, seen);
  }
  const score = Math.max(cov.ratio, sim.score, state === "miss" ? 0 : cont.score);
  const range: Raw["range"] = state === "miss" ? null : [spot.start, spot.end];
  // 填空题的区分词一个都没出现：哪怕句式再像，也只能提醒本人对照（把「视频数据标注的方法和技巧」填到「图像」那一空就是这种情况）。
  // 区分词本身是并列写法时（「AR/VR」），写出其中一项也算出现。
  const shown = (m: string) => keyPositions(a, m).length > 0 || alternatives(m).some((u) => a.includes(u) || (a.length >= 2 && u.includes(a)));
  if (state === "hit" && point.must?.length && !point.must.some(shown)) state = "maybe";
  // 窗口里没落着的词不算命中，免得「只在文件名里出现过 csv」这种被当成写到了「保存为 CSV」
  const hitKeys = state === "miss" ? [] : cov.found;
  return { state, by, score: Math.round(score * 100) / 100, range, number, hitKeys };
}

/**
 * 中间结果 → 对外的结论：片段回取原文。
 * manual：true = 本人改判为已覆盖，false = 改判为未覆盖，undefined = 按自动比对
 */
function toResult(f: Folded, raw: Raw, from: number, key: string, manual: boolean | undefined, must?: string[]): PointResult {
  const state: PointState = manual === undefined ? raw.state : manual ? "hit" : "miss";
  return {
    key,
    state,
    by: manual === undefined ? raw.by : "manual",
    score: manual === undefined ? raw.score : manual ? 1 : 0,
    excerpt: raw.range ? excerpt(f, [raw.range[0] + from, raw.range[1] + from]) : null,
    number: raw.number,
    ...(raw.hitKeys.length ? { hitKeys: raw.hitKeys } : {}),
    ...(must ? { must } : {}),
  };
}

/** 单个填空（4.x）：没有要点名，看参考写法是否原样出现、关键词、相似度与区分词。key 是空位序号，手动改判时用 */
export function matchFill(fill: { ref: string | null; keys: string[]; must?: string[] }, answer: string, key = "", manual?: boolean): PointResult {
  const f = foldMap(answer);
  return toResult(f, f.text ? matchPoint({ label: null, ref: fill.ref ?? "", keys: fill.keys, must: fill.must }, f.text) : MISS, 0, key, manual, fill.must);
}

/** 一道题的简答对照。manual = 本人手动改判（键见 PointResult.key：true 算已覆盖，false 算未覆盖，没有的按自动比对） */
export function gradeShortAnswer(spec: PointsSpec, draft: string, manual: Record<string, boolean> = {}): ShortAnswerResult {
  const f = foldMap(draft);
  const spans = f.text ? sectionSpans(spec, f.text) : [];
  const sections = spec.sections.map((s, si): SectionResult => {
    const from = spans[si]?.[0] ?? 0;
    const part = spans[si] ? f.text.slice(from, spans[si]![1]) : f.text;
    const points: PointResult[] = [];
    s.groups.forEach((g, gi) => {
      g.points.forEach((p, pi) => {
        const key = `${si}.${gi}.${pi}`;
        points.push(toResult(f, part ? matchPoint(p, part) : MISS, from, key, manual[key]));
      });
    });
    const hits = points.filter((p) => p.state === "hit").length;
    const maybes = points.filter((p) => p.state === "maybe").length;
    const est = estimate(s.rule, hits);
    return { key: String(si), title: s.title, total: points.length, hits, maybes, score: est.score, max: est.max, basis: est.basis, points };
  });
  return { sections, draft };
}
