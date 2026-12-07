# 运行时在 Python 这一侧的辅助函数（不属于题目代码，由 py-worker.ts 调用）。
import os
import shutil
import sys
import zipfile


def install_wheel(src, dst):
    """把一个纯 Python 的 wheel 解包到 dst，并把 dst 挂到 sys.path 上。
    不走 micropip（依赖由资源清单带齐了），也不能把 wheel 直接当 zip 挂上去：
    有的包会用 open() 读自带的数据文件（如 imbalanced-learn 读 VERSION.txt），zip 导入只管得到 import，读不了文件。"""
    import importlib

    if not os.path.isdir(dst):
        os.makedirs(dst)
        with zipfile.ZipFile(src) as archive:
            # ZipFile.extract 会去掉绝对路径与 ..，不会写到 dst 之外
            archive.extractall(dst)
    if dst not in sys.path:
        sys.path.append(dst)
    importlib.invalidate_caches()


def reset_workdir(cwd, home):
    """恢复干净的工作目录：先离开它（文件系统不允许删除正在使用的目录），删掉重建，最后再切回去。"""
    os.chdir(home)
    shutil.rmtree(cwd, ignore_errors=True)
    os.mkdir(cwd)
    os.chdir(cwd)
