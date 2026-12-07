// 「运行资源地址」设置（网页版）：代码题在浏览器里运行所需的文件从哪里下载。
// 默认用与应用放在一起的 assets/ 目录，其次是几个公开镜像；一直很慢或失败时，在这里填自己的资源目录。
// 只有网页版用。入口在导航栏（电脑端侧栏底部、手机端顶栏）和运行失败时的提示里。
import { useEffect, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { Btn, Ghost } from "@app/components/ui";
import manifest from "../data/web-assets.json";
import { useStore } from "@app/lib/store";
import { clearAssetCache, cachedSet } from "../lib/runtime/asset-cache";
import { runtime } from "../lib/runtime/client";
import { mb, parseBases } from "../lib/runtime/packages";

const FILES = manifest.files as Record<string, { size: number }>;

// 开 / 关状态放在模块级：导航栏和作答器都要能打开它，弹窗本身只在 App 里挂一份
let open = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const read = () => open;
const close = () => {
  open = false;
  emit();
};
export const openAssetSettings = () => {
  open = true;
  emit();
};

export default function AssetSettings() {
  const isOpen = useSyncExternalStore(subscribe, read, read);
  const saved = useStore((s) => s.assetBases) ?? [];
  const setAssetBases = useStore((s) => s.setAssetBases);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [cached, setCached] = useState<{ count: number; bytes: number } | null>(null);

  // 每次打开都按已保存的地址和当前缓存情况重来一遍
  useEffect(() => {
    if (!isOpen) return;
    setText(saved.join("\n"));
    setError(null);
    setCached(null);
    let alive = true;
    const refresh = async () => {
      const hit = await cachedSet(Object.keys(FILES));
      if (!alive) return;
      setCached({ count: hit.size, bytes: [...hit].reduce((n, p) => n + (FILES[p]?.size ?? 0), 0) });
    };
    void refresh();
    return () => {
      alive = false;
    };
  }, [isOpen, saved]);

  // Esc 关闭
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);

  if (!isOpen) return null;

  const save = () => {
    const { bases, bad } = parseBases(text);
    if (bad.length) {
      setError(`这些地址写得不对（要以 http:// 或 https:// 开头、中间不能有空格）：${bad.join("、")}`);
      return;
    }
    const changed = bases.join("\n") !== saved.join("\n");
    setAssetBases(bases);
    // 运行环境是按旧地址加载的：换过地址就停掉，下次运行时按新地址重新加载（已下载且完好的文件缓存还在，不用重下）
    if (changed) runtime.stop("资源地址已更新");
    close();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-settings-title"
      className="fixed inset-0 z-50 bg-black/40 flex items-end lg:items-center justify-center p-2 lg:p-6"
      onClick={close}
    >
      <div
        className="w-full max-w-lg max-h-full overflow-y-auto bg-surface rounded-[14px] border border-line p-4 lg:p-5 flex flex-col gap-3"
        onClick={(e) => e.stopPropagation()}
        data-testid="asset-settings"
      >
        <div className="flex items-center justify-between">
          <div id="asset-settings-title" className="text-[15px] font-semibold text-ink1">
            运行资源地址
          </div>
          <button onClick={close} aria-label="关闭" className="p-1.5 rounded-lg text-ink3 hover:text-ink1 hover:bg-surface2">
            <X size={16} />
          </button>
        </div>
        <div className="text-xs text-ink2 leading-relaxed">
          代码题要在浏览器里运行，需要下载 Python 运行环境、用到的库和题目素材（每道题第一次约 20～140MB，下载过一次就留在本机）。
          默认从本站的 <span className="font-mono">assets/</span> 目录下载，没有的再找发布资源的 GitHub Release 和公共镜像；一直很慢或失败的话，可以填自己的资源目录。
        </div>
        <label htmlFor="asset-bases" className="text-xs text-ink2">
          自定义资源目录（每行一个，按顺序尝试；留空用默认）
        </label>
        <textarea
          id="asset-bases"
          data-testid="asset-bases"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          spellCheck={false}
          autoComplete="off"
          rows={3}
          placeholder="https://example.com/atp-assets/"
          className="w-full rounded-lg bg-surface2 p-3 text-[13px] font-mono text-ink1 outline-none focus:ring-1 focus:ring-accent resize-y selectable"
        />
        {error && (
          <div className="text-[12px] text-bad leading-relaxed break-all" data-testid="asset-bases-error">
            {error}
          </div>
        )}
        <div className="text-[11px] text-ink3 leading-relaxed">
          地址以 / 结尾（没写会自动补上）；目录里要有 <span className="font-mono">manifest.json</span> 和 <span className="font-mono">pyodide/ pypi/ ort/ materials/ fonts/</span>
          ，由仓库里的 <span className="font-mono">scripts/web-assets.mjs</span> 生成。保存后运行环境会按新地址重新加载。
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line">
          <span className="text-[11px] text-ink3">{cached ? `本机已缓存 ${cached.count} 个文件（${mb(cached.bytes)}）` : "正在查看本机缓存…"}</span>
          <Ghost
            onClick={() => {
              void clearAssetCache().then(() => setCached({ count: 0, bytes: 0 }));
            }}
            className="text-[12px]"
          >
            清空缓存
          </Ghost>
        </div>
        <div className="flex items-center justify-end gap-3">
          <Ghost onClick={() => setText("")} className="text-[12px]">
            恢复默认
          </Ghost>
          <Btn primary onClick={save}>
            保存
          </Btn>
        </div>
      </div>
    </div>
  );
}
