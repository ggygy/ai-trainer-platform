# 单元格执行器：在浏览器里模仿 Jupyter 内核的行为，一格格地执行题目代码。
# 与离线实跑（scripts/practical/nbrun.py）保持同一套口径，输出才能对照：
#   - 所有单元格共用一个全局命名空间（同一个内核）
#   - 单元格最后一个表达式不是 None 就显示它的文本表示（行尾带分号时不显示，与 Jupyter 一致）
#   - plt.show() 时把当前打开的图渲染成 PNG 并关掉；单元格结束时还开着的图也渲染出来
#     （兼容垫片 runtime-prelude.py 把 show 改成了「只关不画」，这里在关之前先把图截下来）
#   - 出错返回 ename / evalue / line0（本格内的 0 基行号）和给人看的回溯
#   - onnxruntime 桥抛 _NeedInference 时返回 {"need": …}，外层把请求交给推理线程，结果进缓存后把这一格从头再跑
import ast
import base64
import contextlib
import io
import os
import sys
import traceback

MAX_STREAM = 20000  # 单元格 stdout 保留的上限（字符）；核对项都在前面的输出里
MAX_IMAGES = 20
TEXT_SUFFIX = (".txt", ".csv", ".json", ".log", ".tsv", ".ini", ".cfg", ".yaml", ".yml", ".py", "")
TEXT_LIMIT = 2_000_000
BINARY_LIMIT = 16_000_000

_ns = {"__name__": "__main__"}
_outputs = []  # 本格的输出，按出现顺序：(种类, 内容)，种类 = stream / image
_stream = io.StringIO()


def _jupyter_defaults():
    """对齐 Jupyter 内核里的 pandas 默认值。pandas 导入时发现自己在 Jupyter 内核里，会把 display.max_columns 设成 20；
    这里没有 IPython，默认是 0（按终端宽度自动截断），宽表会被截成省略号，和答题卷里看到的换行分块不一样。"""
    try:
        import pandas as pd

        if pd.get_option("display.max_columns") == 0:
            pd.set_option("display.max_columns", 20)
    except Exception:  # noqa: BLE001
        pass


def reset():
    """清空命名空间（「重启内核」）"""
    _ns.clear()
    _ns["__name__"] = "__main__"
    _jupyter_defaults()


def bind():
    """接上 matplotlib 的 show。兼容垫片每道题都会重新执行一遍、把 show 换回「只关不画」，所以这里也要每次重新接；
    当前已经是自己的 show 时就不重复包一层。"""
    try:
        import matplotlib.pyplot as plt

        if getattr(plt.show, "_atp_runner", False):
            return
        prev = plt.show

        def show(*args, **kwargs):
            _flush()
            _outputs.extend(("image", png) for png in _figures())
            return prev(*args, **kwargs)

        show._atp_runner = True
        plt.show = show
    except Exception:  # noqa: BLE001
        pass


def _flush():
    """把到现在为止的 stdout 记成一段输出（图、报错出现之前的文字要排在它们前面）"""
    text = _stream.getvalue()
    _stream.seek(0)
    _stream.truncate(0)
    if text:
        _outputs.append(("stream", text))


_fig_errors = []  # 渲染图时的报错：不算单元格报错，但要写进标准错误让人看见


def _figures():
    """把还开着的图渲染成 PNG（base64）并关掉。某一张渲染失败不抛出（Jupyter 里画图的错也只显示在输出里），
    但要记下来写进标准错误——否则图凭空消失，连一句提示都没有"""
    # 只在题目代码已经导入过 pyplot 时才收图：没导入过就不可能有图。这里不去导入 matplotlib——多数题不声明这个包，
    # 导入会失败，失败又会被下面的 except 记成「图没能生成」，每一格都凭空多一行报错
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return []
    out = []
    try:
        for num in plt.get_fignums()[:MAX_IMAGES]:
            try:
                b = io.BytesIO()
                plt.figure(num).savefig(b, format="png", bbox_inches="tight")
                out.append(base64.b64encode(b.getvalue()).decode("ascii"))
            except Exception as e:  # noqa: BLE001
                _fig_errors.append(f"第 {num} 张图没能生成：{type(e).__name__}: {e}")
        plt.close("all")
    except Exception as e:  # noqa: BLE001
        _fig_errors.append(f"图没能生成：{type(e).__name__}: {e}")
    return out


def _trace_text(e, cell_file):
    """只保留从题目代码开始的部分（Jupyter 也不显示执行器自己的调用栈），最多留 16 行"""
    if isinstance(e, SyntaxError):
        # 语法错误没有调用栈，按 Jupyter 的样子指出出错的那一行
        caret = " " * max(0, (e.offset or 1) - 1) + "^"
        return [f'  File "{cell_file}", line {e.lineno}', f"    {(e.text or '').rstrip()}", f"    {caret}", f"{type(e).__name__}: {e.msg}"]
    try:
        text = "".join(traceback.format_exception(type(e), e, e.__traceback__))
    except Exception:  # noqa: BLE001
        text = f"{type(e).__name__}: {e}"
    at = text.find(f'  File "{cell_file}"')
    lines = (text[at:] if at >= 0 else text).splitlines()
    return lines[-16:]


def _done():
    """汇总本格到现在的输出：文字拼成一段 stdout（超长截断），图按出现顺序排列"""
    _flush()
    stream = "".join(content for kind, content in _outputs if kind == "stream")
    out = {"stdout": stream[:MAX_STREAM], "truncated": len(stream) > MAX_STREAM, "images": [c for k, c in _outputs if k == "image"], "stderr": "", "error": None}
    return out


def begin(index, source):
    """执行第 index 格。返回 {"done": {stdout, images, …}} 或 {"need": 推理请求}。"""
    import onnxruntime as _ort

    _outputs.clear()
    _fig_errors.clear()
    _stream.seek(0)
    _stream.truncate(0)
    cell_file = f"<cell {index}>"
    err_buf = io.StringIO()
    try:
        tree = ast.parse(source)
        last = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
        # 行尾带分号时 Jupyter 不显示最后一个表达式的值
        tail = source.rstrip().split("\n")[-1].rstrip()
        suppress = last is not None and tail.endswith(";")
        with contextlib.redirect_stdout(_stream), contextlib.redirect_stderr(err_buf):
            exec(compile(tree, cell_file, "exec"), _ns)
            if last is not None and not suppress:
                value = eval(compile(last, cell_file, "eval"), _ns)
                if value is not None:
                    try:
                        _stream.write(repr(value) + "\n")
                    except Exception as e:  # noqa: BLE001
                        _stream.write(f"<repr 失败: {e}>\n")
    except Exception as e:  # noqa: BLE001
        if isinstance(e, _ort._NeedInference):
            return {"need": e.request}
        tb = traceback.extract_tb(e.__traceback__)
        line0 = next((f.lineno - 1 for f in reversed(tb) if f.filename == cell_file), None)
        if line0 is None and isinstance(e, SyntaxError):
            line0 = (e.lineno - 1) if e.lineno else None
        out = _done()
        out["error"] = {
            "ename": type(e).__name__,
            "evalue": (e.msg if isinstance(e, SyntaxError) else str(e))[:2000] or "语法错误",
            "line0": line0,
            "trace": _trace_text(e, cell_file),
        }
        out["stderr"] = _stderr_text(err_buf)
        return {"done": out}
    out = _done()
    # 没报错：单元格结束时还开着的图也显示出来（内联后端的行为）
    out["images"] = out["images"] + _figures()
    out["stderr"] = _stderr_text(err_buf)
    return {"done": out}


def _stderr_text(err_buf):
    """这一格的标准错误（保留末尾一段），后面接上渲染图时的报错"""
    text = err_buf.getvalue()[-4000:]
    if _fig_errors:
        text += ("" if not text or text.endswith("\n") else "\n") + "\n".join(_fig_errors) + "\n"
    return text


def collect(inputs, cwd):
    """列出工作目录里运行后新生成的文件。文本文件带内容（先按 UTF-8、再按 GBK 解码），
    二进制文件（图片、模型）带 base64；核对用的文件名清单在 names 里。"""
    files = []
    for root, dirs, names in os.walk(cwd):
        dirs[:] = [d for d in dirs if d != "__pycache__"]
        for name in names:
            p = os.path.join(root, name)
            rel = os.path.relpath(p, cwd)
            if rel in inputs:
                continue
            size = os.path.getsize(p)
            item = {"name": rel, "size": size, "text": None, "b64": None}
            try:
                if os.path.splitext(name)[1].lower() in TEXT_SUFFIX and size <= TEXT_LIMIT:
                    raw = open(p, "rb").read()
                    for enc in ("utf-8", "gbk"):
                        try:
                            item["text"] = raw.decode(enc)
                            break
                        except UnicodeDecodeError:
                            continue
                    if item["text"] is None:
                        item["text"] = raw.decode("utf-8", "replace")
                elif size <= BINARY_LIMIT:
                    with open(p, "rb") as fh:
                        item["b64"] = base64.b64encode(fh.read()).decode("ascii")
            except Exception:  # noqa: BLE001
                pass
            files.append(item)
    return {"names": sorted(f["name"] for f in files), "files": files}
