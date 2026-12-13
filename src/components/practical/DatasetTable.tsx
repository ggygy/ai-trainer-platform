// Excel 分析题（3.1.x）的数据集：素材里的 xlsx 转成的表格。看各列的分布与均值、按列分组统计、排序翻看原始行，用来写分析报告。
// 数据按需加载（3.1.3 约 880KB），桌面端与网页版共用。
import { useEffect, useMemo, useState } from "react";
import { Badge, Card, CardHead, Chip, Ghost } from "../ui";

type Cell = string | number | null;
type Sheet = { name: string; columns: string[]; rows: Cell[][] };
type Dataset = { meta: { source: string; generatedBy: string }; sheets: Sheet[] };

const LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  "3.1.1": () => import("../../data/datasets/3.1.1.json"),
  "3.1.2": () => import("../../data/datasets/3.1.2.json"),
  "3.1.3": () => import("../../data/datasets/3.1.3.json"),
  "3.1.4": () => import("../../data/datasets/3.1.4.json"),
  "3.1.5": () => import("../../data/datasets/3.1.5.json"),
};

type ColStat = { name: string; count: number; numeric: boolean; time: boolean; mean?: number; min?: number; max?: number; top: [string, number][] };
const TOP_GROUPS = 30;
const isTime = (v: Cell) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}/.test(v);

/** 一个数保留 3 位小数就够写报告用（延迟 0.697、占比 0.413） */
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));

function stats(rows: Cell[][], col: number, name: string): ColStat {
  const values = rows.map((r) => r[col]).filter((v): v is string | number => v !== null && v !== undefined && v !== "");
  if (!values.length) return { name, count: 0, numeric: false, time: false, top: [] };
  if (values.every((v) => typeof v === "number")) {
    const nums = values as number[];
    return { name, count: nums.length, numeric: true, time: false, top: [], mean: nums.reduce((a, b) => a + b, 0) / nums.length, min: Math.min(...nums), max: Math.max(...nums) };
  }
  const counts = new Map<string, number>();
  for (const v of values) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
  // 时间列：列出现最多的几个时间点没有意义，给出起止范围（下面按小时分组才是有用的）
  const time = values.every((v) => typeof v === "string" && isTime(v));
  if (!time) return { name, count: values.length, numeric: false, time, top: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3) };
  const stamps = values.map((v) => Date.parse(String(v).replace(" ", "T"))).filter(Number.isFinite);
  return { name, count: values.length, numeric: false, time, top: [], min: Math.min(...stamps), max: Math.max(...stamps) };
}

/** 时间戳只留小时（「2024-09-15 19:28:00」→「19 时」），不是时间戳的原样返回 */
const hourOf = (s: string) => {
  const m = /[ T](\d{1,2}):\d{2}/.exec(s);
  return m ? `${m[1].padStart(2, "0")} 时` : s;
};

function groupStats(rows: Cell[][], groupCol: number, valueCol: number | null, byHour: boolean): { key: string; count: number; mean: number | null }[] {
  const map = new Map<string, { n: number; sum: number; nums: number }>();
  for (const r of rows) {
    const g = r[groupCol];
    const key = g === null || g === undefined || g === "" ? "（空）" : byHour ? hourOf(String(g)) : String(g);
    const v = valueCol === null ? null : r[valueCol];
    const e = map.get(key) ?? { n: 0, sum: 0, nums: 0 };
    e.n++;
    if (typeof v === "number") {
      e.sum += v;
      e.nums++;
    }
    map.set(key, e);
  }
  return [...map.entries()]
    .map(([key, e]) => ({ key, count: e.n, mean: e.nums ? e.sum / e.nums : null }))
    .sort((a, b) => a.key.localeCompare(b.key, "zh-Hans-CN", { numeric: true }));
}

/**
 * 换到一张表时的默认分组：有时间列就按小时看第一个数值列的均值（这几份素材都是按时间记录的，
 * 分析报告里的「各时段平均值」正是这个）；没有时间列就不分组。
 */
function defaultGroup(columns: ColStat[]): { group: number; value: number } {
  const time = columns.findIndex((c) => c.time);
  if (time < 0) return { group: -1, value: -1 };
  const numeric = columns.findIndex((c) => c.numeric);
  return { group: time, value: numeric };
}

const selectClass = "px-2 py-1 rounded-md bg-surface2 border border-line text-[11px] text-ink1 outline-none max-w-[150px]";

export default function DatasetTable({ qid, previewRows = 30 }: { qid: string; previewRows?: number }) {
  const load = LOADERS[qid];
  const [data, setData] = useState<Dataset | null>(null);
  /** 没加载出来（网络中断或太慢）；retry 是点过几次重试，点一次重新加载 */
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [sheetAt, setSheetAt] = useState(0);
  const [preview, setPreview] = useState(false);
  const [sort, setSort] = useState<{ col: number; asc: boolean } | null>(null);
  // 分组统计：按哪一列分组（-1 = 不分组）、是否按小时、看哪一列的均值（-1 = 只计数）
  const [groupCol, setGroupCol] = useState(-1);
  const [byHour, setByHour] = useState(true);
  const [valueCol, setValueCol] = useState(-1);

  useEffect(() => {
    if (!load) return;
    let alive = true;
    setFailed(false);
    // 分包在网络差时会下载失败：不留在这句话上等，告诉用户并让他重试
    load().then(
      (m) => {
        if (alive) setData(m.default as Dataset);
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [load, retry]);

  const sheet = data?.sheets[sheetAt];
  const columns = useMemo(() => (sheet ? sheet.columns.map((name, c) => stats(sheet.rows, c, name)) : []), [sheet]);
  useEffect(() => {
    if (!columns.length) return;
    const d = defaultGroup(columns);
    setGroupCol(d.group);
    setValueCol(d.value);
    setByHour(true);
    setSort(null);
  }, [columns]);
  const sorted = useMemo(() => {
    if (!sheet || !sort) return sheet?.rows ?? [];
    const dir = sort.asc ? 1 : -1;
    return [...sheet.rows].sort((a, b) => {
      const x = a[sort.col];
      const y = b[sort.col];
      if (x === y) return 0;
      if (x === null || x === undefined || x === "") return 1;
      if (y === null || y === undefined || y === "") return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "zh-Hans-CN", { numeric: true })) * dir;
    });
  }, [sheet, sort]);
  const timeCol = columns[groupCol]?.time === true;
  const groups = useMemo(
    () => (sheet && groupCol >= 0 ? groupStats(sheet.rows, groupCol, valueCol >= 0 ? valueCol : null, timeCol && byHour) : []),
    [sheet, groupCol, valueCol, timeCol, byHour],
  );

  if (!load) return null;
  if (!sheet || !data)
    return failed ? (
      <div className="text-[11px] text-ink3" data-testid="dataset-failed">
        数据集没加载出来（网络中断或太慢）。
        <Ghost onClick={() => setRetry((n) => n + 1)}>重试</Ghost>
      </div>
    ) : (
      <div className="text-[11px] text-ink3">正在加载数据集…</div>
    );
  const file = data.meta.source.split("/").pop() ?? data.meta.source;
  const numericCols = columns.map((c, i) => (c.numeric ? i : -1)).filter((i) => i >= 0);

  return (
    <div className="flex flex-col gap-2.5" data-testid="dataset">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink1 truncate selectable" title={data.meta.source}>
          {file}
        </span>
        <span className="text-[11px] text-ink3 font-mono shrink-0">
          {sheet.rows.length} 行 × {sheet.columns.length} 列
        </span>
      </div>

      {data.sheets.length > 1 && (
        <div className="flex gap-1.5 flex-wrap">
          {data.sheets.map((s, i) => (
            <Chip
              key={s.name}
              active={i === sheetAt}
              onClick={() => setSheetAt(i)}
            >
              {s.name}
            </Chip>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1">
        {columns.map((c) => (
          <div key={c.name} className="text-[11px] leading-relaxed">
            <div className="text-ink1 selectable">{c.name}</div>
            <div className="text-ink3 font-mono">
              {c.count} 个值 ·{" "}
              {c.numeric
                ? `均值 ${fmt(c.mean!)} · 最小 ${fmt(c.min!)} · 最大 ${fmt(c.max!)}`
                : c.time
                  ? `最早 ${new Date(c.min!).toLocaleString("zh-CN", { hour12: false })} · 最晚 ${new Date(c.max!).toLocaleString("zh-CN", { hour12: false })}`
                  : c.top.map(([v, n]) => `${v} ${n}`).join(" · ") || "—"}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-line">
        <span className="text-[11px] text-ink2">分组统计</span>
        <select value={groupCol} onChange={(e) => setGroupCol(Number(e.target.value))} className={selectClass} aria-label="分组列">
          <option value={-1}>按哪一列分组</option>
          {sheet.columns.map((name, i) => (
            <option key={name} value={i}>
              {name}
            </option>
          ))}
        </select>
        {groupCol >= 0 && timeCol && (
          <Chip active={byHour} onClick={() => setByHour((v) => !v)}>
            {byHour ? "按小时" : "按完整时间"}
          </Chip>
        )}
        <select value={valueCol} onChange={(e) => setValueCol(Number(e.target.value))} className={selectClass} aria-label="统计列">
          <option value={-1}>只看数量</option>
          {numericCols.map((i) => (
            <option key={i} value={i}>
              {sheet.columns[i]} 的均值
            </option>
          ))}
        </select>
      </div>
      {groups.length > 0 && (
        <div className="rounded-lg bg-surface2 p-2 max-h-56 overflow-auto selectable">
          <table className="text-[11px] leading-relaxed w-full">
            <thead>
              <tr className="text-ink3">
                <th className="text-left font-medium pb-0.5">{byHour && timeCol ? "小时" : sheet.columns[groupCol]}</th>
                <th className="text-right font-medium pb-0.5">数量</th>
                {valueCol >= 0 && <th className="text-right font-medium pb-0.5">均值</th>}
              </tr>
            </thead>
            <tbody>
              {groups.slice(0, TOP_GROUPS).map((g) => (
                <tr key={g.key}>
                  <td className="text-ink1 font-mono">{g.key}</td>
                  <td className="text-right text-ink2 font-mono">{g.count}</td>
                  {valueCol >= 0 && <td className="text-right text-ink2 font-mono">{g.mean === null ? "—" : fmt(g.mean)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {groups.length > TOP_GROUPS && <div className="text-[10px] text-ink3 pt-1">共 {groups.length} 组，只列出前 {TOP_GROUPS} 组</div>}
        </div>
      )}

      <div>
        <Ghost onClick={() => setPreview((v) => !v)}>{preview ? "收起数据表" : "查看数据表（点表头排序）"}</Ghost>
      </div>
      {preview && (
        <div className="max-h-72 overflow-auto rounded-lg border border-line selectable">
          <table className="text-[11px] leading-relaxed border-collapse">
            <thead className="sticky top-0 bg-surface2">
              <tr>
                {sheet.columns.map((name, c) => (
                  <th
                    key={c}
                    onClick={() => setSort((s) => ({ col: c, asc: s?.col === c ? !s.asc : true }))}
                    className="px-2 py-1 text-left font-semibold text-ink1 whitespace-nowrap border-b border-line"
                  >
                    {name}
                    {sort?.col === c ? (sort.asc ? " ↑" : " ↓") : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.slice(0, previewRows).map((r, i) => (
                <tr key={i}>
                  {r.map((v, c) => (
                    <td key={c} className="px-2 py-1 text-ink2 whitespace-nowrap font-mono">
                      {v === null ? "" : String(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-2 py-1.5 text-[10px] text-ink3">
            显示{sort ? "排序后" : ""}前 {Math.min(previewRows, sorted.length)} 行，共 {sorted.length} 行
          </div>
        </div>
      )}
    </div>
  );
}

/** 实操页里包一层卡片 */
export function DatasetCard({ qid }: { qid: string }) {
  if (!(qid in LOADERS)) return null; // 不是 Excel 分析题
  return (
    <Card>
      <CardHead title="数据集" right={<Badge tone="accent">Excel</Badge>} />
      <DatasetTable qid={qid} />
    </Card>
  );
}
