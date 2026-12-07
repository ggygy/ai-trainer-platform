# 运行环境兼容垫片（不属于题目代码）：官方模板按旧版库编写，这里让它在新版库下原样可跑。
# 离线实跑（scripts/practical/capture-expected.py）与网页版 Pyodide 运行时共用本文件，执行在题目代码之前。
# 可以在同一个解释器里反复执行（网页版每打开一道题、每装一批新包都会再执行一遍）：每个补丁都带「已打过」标记，
# 不会把补丁当原函数再包一层——那样一层套一层，最后递归溢出。
import warnings

warnings.filterwarnings("ignore")

# Pillow 10 起移除了 Image.ANTIALIAS（3.2.3 模板在用）
try:
    import PIL.Image as _img

    if not hasattr(_img, "ANTIALIAS"):
        _img.ANTIALIAS = _img.LANCZOS
except Exception:
    pass

# pandas 3 起移除了 fillna(method=…)（1.1.2 模板在用）与 DataFrame.applymap（2.2.3 模板在用）
try:
    import pandas as _pd

    def _patch_fillna(cls, series):
        if getattr(cls.fillna, "_atp_patched", False):
            return
        orig = cls.fillna

        def fillna(self, value=None, *, method=None, axis=None, inplace=False, limit=None, **kw):
            if method is None:
                return orig(self, value, axis=axis, inplace=inplace, limit=limit, **kw)
            fn = self.ffill if method in ("ffill", "pad") else self.bfill
            filled = fn(limit=limit) if series else fn(axis=axis or 0, limit=limit)
            if inplace:
                self._update_inplace(filled)
                return None
            return filled

        fillna._atp_patched = True
        cls.fillna = fillna

    _patch_fillna(_pd.DataFrame, False)
    _patch_fillna(_pd.Series, True)
    if not hasattr(_pd.DataFrame, "applymap"):
        _pd.DataFrame.applymap = _pd.DataFrame.map

    # pandas 3 起整列赋值不再自动升类型：df.loc[:, 整数列] = 含缺失的浮点数组 会报 TypeError（2.1.5 模板在用）。
    # 按旧版行为处理：删掉该列后在原位重新插入，让列类型随新值变化。
    if _pd.__version__ >= "3":
        _LocIndexer = _pd.core.indexing._LocIndexer
        if not getattr(_LocIndexer.__setitem__, "_atp_patched", False):
            _orig_loc_setitem = _LocIndexer.__setitem__

            def _loc_setitem(self, key, value):
                try:
                    return _orig_loc_setitem(self, key, value)
                except TypeError:
                    whole, col = (key if isinstance(key, tuple) and len(key) == 2 else (None, None))
                    obj = self.obj
                    if whole != slice(None) or not isinstance(col, str) or col not in obj.columns:
                        raise
                    pos = obj.columns.get_loc(col)
                    rebuilt = obj.drop(columns=[col])
                    rebuilt.insert(pos, col, value)
                    obj._update_inplace(rebuilt)

            _loc_setitem._atp_patched = True
            _LocIndexer.__setitem__ = _loc_setitem
except Exception:
    pass

# 无界面环境：matplotlib 用 Agg 后端。plt.show() 不弹窗，但要把当前打开的图关掉——
# Jupyter 内核里 show() 的语义就是「显示并关闭」，只关不画才不会让后面的 plt.plot 接着画在同一张图上
# （2.1.4 模板两次 show() 之间没有新建图）。网页版运行时会在关之前把图截下来给用户看。
try:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as _plt

    def _close_on_show(*args, **kwargs):
        _plt.close("all")

    _plt.show = _close_on_show
except Exception:
    pass

# 2.1.4 模板写死了 Windows 字体路径 C:/Windows/Fonts/simhei.ttf：系统里没有这个文件时，
# 把 FontProperties 的字体文件重定向到可用的中文字体（优先环境变量 ATP_CJK_FONT——网页版运行时写进去的；或常见系统字体）
try:
    import os

    import matplotlib.font_manager as _fm

    _cjk = next(
        (p for p in [os.environ.get("ATP_CJK_FONT"), "/System/Library/Fonts/STHeiti Medium.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc", "C:/Windows/Fonts/simhei.ttf"] if p and os.path.exists(p)),
        None,
    )
    if _cjk and not getattr(_fm.FontProperties, "_atp_patched", False):
        _OrigFP = _fm.FontProperties

        class _FP(_OrigFP):
            def __init__(self, *args, **kwargs):
                fname = kwargs.get("fname")
                if fname and not os.path.exists(fname):
                    kwargs["fname"] = _cjk
                super().__init__(*args, **kwargs)

        _FP._atp_patched = True
        _fm.FontProperties = _FP
except Exception:
    pass
