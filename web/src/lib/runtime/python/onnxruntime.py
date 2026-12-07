# onnxruntime 桥：Pyodide 里没有 onnxruntime，这个同名模块顶上。真正的推理由 onnxruntime-web 在另一个线程里做。
# 只做两件事：
#   1. InferenceSession / get_inputs / get_outputs：读 JS 侧预加载会话时登记的元数据；
#   2. run：按「模型 + 输入内容」查缓存，命中就同步返回；没命中就抛 _NeedInference，
#      由外层把请求交给推理线程，结果进缓存后把这一格从头再跑一遍（重跑那遍全部命中，输出里不会留下痕迹）。
# 模型文件不必写进虚拟文件系统：题目代码只拿它的文件名来建会话。
import hashlib
import json

import js
import numpy as np

# 这几个是 JS 侧的 Map（py-worker.ts 建）。桥模块只会被导入一次，所以 JS 侧必须始终用同一个对象、只清空不替换。
_registry = js.globalThis.atpOrtSessions  # 模型名 → 元数据 JSON
_cache = js.globalThis.atpOrtCache  # 缓存键 → Map（输出名 → {dtype, shape, data}）


class _NeedInference(Exception):
    def __init__(self, request):
        super().__init__("需要先在推理线程里算出结果")
        self.request = request


class _Node:
    def __init__(self, d):
        self.name = d["name"]
        self.type = d["type"]
        self.shape = d["shape"]

    def __repr__(self):
        return f"NodeArg(name={self.name!r}, type={self.type!r}, shape={self.shape!r})"


class InferenceSession:
    def __init__(self, path_or_bytes, providers=None, **kwargs):
        path = path_or_bytes if isinstance(path_or_bytes, str) else "<bytes>"
        if not _registry.has(path):
            known = [k for k in _registry.keys()]
            raise RuntimeError(f"模型 {path} 没有加载（本题的模型：{known or '无'}）")
        meta = json.loads(_registry.get(path))
        self._path = path
        self._inputs = [_Node(x) for x in meta["inputs"]]
        self._outputs = [_Node(x) for x in meta["outputs"]]

    def get_inputs(self, *a, **kw):
        return list(self._inputs)

    def get_outputs(self, *a, **kw):
        return list(self._outputs)

    def get_providers(self):
        return ["CPUExecutionProvider"]

    def run(self, output_names, input_feed, *a, **kw):
        names = [o.name for o in self._outputs] if output_names is None else [o.name if hasattr(o, "name") else o for o in output_names]
        key_parts = [self._path]
        feeds = []
        for name, arr in input_feed.items():
            arr = np.ascontiguousarray(arr)
            data = arr.tobytes()
            key_parts.append(f"{name}|{arr.dtype.str}|{tuple(arr.shape)}|{hashlib.sha256(data).hexdigest()}")
            feeds.append({"name": name, "dtype": str(arr.dtype), "shape": list(arr.shape), "data": data})
        key = "\n".join(key_parts)
        if not _cache.has(key):
            raise _NeedInference({"key": key, "model": self._path, "feeds": feeds})
        blob = _cache.get(key)
        return [np.frombuffer(v["data"], dtype=v["dtype"]).reshape(v["shape"]).copy() for v in (blob.get(o).to_py() for o in names)]


def get_all_providers():
    return ["CPUExecutionProvider"]


def get_available_providers():
    return ["CPUExecutionProvider"]


def get_device():
    return "CPU"
