#!/usr/bin/env python3
# 网页版代码题画图用的中文字体：把思源黑体（Noto Sans SC，SIL OFL 1.1 开源许可）子集化成小体积的可再分发字体。
# 模板 2.1.4 写死了 Windows 的 simhei.ttf，网页版没有这个文件，兼容垫片会把它重定向到这里的字体。
#
#   python3 scripts/web-assets-font.py                    # 下载原字体并生成 web/public/assets/fonts/atp-sans-sc.otf
#   python3 scripts/web-assets-font.py --src 原字体.otf    # 已有原字体时不再下载
#   python3 scripts/web-assets-font.py --check             # 只检查产物是否还在、是否完整
# 依赖 fonttools（pip install fonttools）。产物已入库，平时不需要重跑。
import argparse
import hashlib
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "web/public/assets/fonts"
OUT = OUT_DIR / "atp-sans-sc.otf"
NOTICE = OUT_DIR / "LICENSE.txt"
SOURCES = [
    "https://testingcf.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf",
    "https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf",
    "https://gcore.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf",
]
# 原字体完整读入后的字形数（下载可能被掐断：文件头读得出不代表文件完整，必须整份加载核对）
FULL_GLYPHS = 31036


def charset():
    """ASCII、拉丁补充、常用标点与符号、全角字符、中文标点，外加 GB2312 全部汉字（6763 个常用字）。"""
    codepoints = set()
    for a, b in [(0x20, 0x7E), (0xA0, 0xFF), (0x2000, 0x206F), (0x2190, 0x21FF), (0x2200, 0x22FF), (0x2500, 0x257F), (0x25A0, 0x25FF), (0x2600, 0x26FF), (0x3000, 0x303F), (0xFF01, 0xFF5E), (0xFFE0, 0xFFE6)]:
        codepoints.update(range(a, b + 1))
    for cp in range(0x4E00, 0xA000):
        try:
            chr(cp).encode("gb2312")
        except UnicodeEncodeError:
            continue
        codepoints.add(cp)
    for ch in "√∞≤≥≠≈①②③④⑤⑥⑦⑧⑨⑩ⅠⅡⅢⅣΩ℃‰§¶":
        codepoints.add(ord(ch))
    return "".join(map(chr, sorted(codepoints)))


def download(dest):
    for url in SOURCES:
        print(f"下载 {url}")
        r = subprocess.run(["curl", "-sS", "-L", "-m", "900", "-o", str(dest), url])
        if r.returncode != 0 or not dest.exists():
            continue
        try:
            import fontTools.ttLib

            if fontTools.ttLib.TTFont(dest)["maxp"].numGlyphs == FULL_GLYPHS:
                return
        except Exception as e:  # noqa: BLE001
            print(f"  文件不完整（{e}），换下一个来源")
    sys.exit("原字体下载失败或都不完整，请稍后重试")


def rename(font):
    """子集化属于 OFL 里的「修改版」：改成自己的字体名，避免继续使用原字体的名称；版权与许可信息原样保留。"""
    from fontTools.ttLib import TTFont

    f = TTFont(font)
    names = {1: "ATP Sans SC", 3: "ATPSansSC-Regular", 4: "ATP Sans SC", 6: "ATPSansSC-Regular", 16: "ATP Sans SC"}
    keep = [r for r in f["name"].names if r.nameID not in names]
    for name_id, text in names.items():
        for platform, encoding, lang in [(3, 1, 0x409), (1, 0, 0)]:
            f["name"].setName(text, name_id, platform, encoding, lang)
    f["name"].names = [r for r in f["name"].names if r.nameID not in names or r.toUnicode() == names[r.nameID]] + keep
    f.save(font)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, help="已下载好的 NotoSansSC-Regular.otf")
    ap.add_argument("--check", action="store_true", help="只检查产物")
    args = ap.parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if args.check:
        if not OUT.exists() or not NOTICE.exists():
            sys.exit(f"缺少 {OUT.name} 或 {NOTICE.name}，请去掉 --check 重新生成")
        import fontTools.ttLib

        font = fontTools.ttLib.TTFont(OUT)
        cmap = font.getBestCmap()
        missing = [c for c in "年龄和疾病严重程度的关系" if ord(c) not in cmap]
        if missing or font["maxp"].numGlyphs < 7000:
            sys.exit(f"字体不完整：缺字 {missing}，字形数 {font['maxp'].numGlyphs}")
        print(f"✓ {OUT.relative_to(ROOT)}（{OUT.stat().st_size / 1e6:.2f}MB，{font['maxp'].numGlyphs} 个字形）")
        return

    try:
        import fontTools.ttLib  # noqa: F401
    except ImportError:
        sys.exit("需要 fonttools：pip install fonttools")

    src = args.src
    if not src or not src.exists():
        src = Path(tempfile.gettempdir()) / "NotoSansSC-Regular.otf"
        download(src)
    with tempfile.TemporaryDirectory() as tmp:
        chars = Path(tmp) / "chars.txt"
        chars.write_text(charset(), encoding="utf-8")
        subprocess.run(
            [
                sys.executable, "-m", "fontTools.subset", str(src),
                f"--text-file={chars}", f"--output-file={OUT}",
                "--layout-features=*", "--no-hinting", "--glyph-names", "--symbol-cmap", "--legacy-cmap",
                "--notdef-glyph", "--notdef-outline", "--recommended-glyphs", "--name-IDs=*", "--name-languages=*",
            ],
            check=True,
        )
    rename(OUT)
    license_src = subprocess.run(["curl", "-sS", "-L", "-m", "60", "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosanssc/OFL.txt"], capture_output=True, text=True)
    ofl = license_src.stdout if "SIL OPEN FONT LICENSE" in license_src.stdout else None
    if not ofl:
        sys.exit("许可原文没取到；为了不丢许可信息，已中止（字体文件已生成，可重试）")
    NOTICE.write_text(
        "atp-sans-sc.otf\n"
        "本文件由 Noto Sans SC（思源黑体）Regular 子集化而来：只保留 ASCII、拉丁补充、常用标点与符号、全角字符、\n"
        "中文标点和 GB2312 全部 6763 个常用汉字，并按 SIL Open Font License 的要求改了字体名（ATP Sans SC）。\n"
        "生成脚本：scripts/web-assets-font.py。原项目：https://github.com/notofonts/noto-cjk\n"
        "以下为原字体的版权与许可原文。\n\n" + ofl,
        encoding="utf-8",
    )
    import fontTools.ttLib

    font = fontTools.ttLib.TTFont(OUT)
    print(f"✓ {OUT.relative_to(ROOT)}（{OUT.stat().st_size / 1e6:.2f}MB，{font['maxp'].numGlyphs} 个字形，sha256 {hashlib.sha256(OUT.read_bytes()).hexdigest()[:16]}…）")
    print(f"✓ {NOTICE.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
