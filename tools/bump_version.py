"""水道经纬 · 全站版本号一步到位（承方舆经纬教训 13：禁止手列清单）
用法: python tools/bump_version.py OLD NEW   如 python tools/bump_version.py 1 2
覆盖: index.html · 3d.html · sw.js · tests/*.html · js/*.js 内全部 ?v=OLD 与 sw VERSION 常量。
lint.py 会校验一致性——改版本必须走本脚本。
（tests/*.html 是五轮补上的：此前断言页里两条数据脚本的 ?v= 自建站起停在 v2，站到 v25 都没人管——
  bump 不扫它、lint 也不查它；其余七站的脚本与 lint 本来就带着 tests。）
"""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def bump(old: str, new: str):
    targets = ["index.html", "3d.html", "sw.js"] + sorted(
        os.path.relpath(p, ROOT) for p in glob.glob(os.path.join(ROOT, "tests", "*.html"))
    ) + [
        os.path.join("js", f) for f in os.listdir(os.path.join(ROOT, "js"))
        if f.endswith(".js")
    ]
    n_files, n_hits = 0, 0
    for rel in targets:
        p = os.path.join(ROOT, rel)
        if not os.path.exists(p):
            continue
        with open(p, encoding="utf-8") as f:
            t = f.read()
        t2, k = re.subn(rf"\?v={old}\b", f"?v={new}", t)
        t2, k2 = re.subn(rf'VERSION = "v{old}"', f'VERSION = "v{new}"', t2)
        k += k2
        if k:
            with open(p, "w", encoding="utf-8", newline="\n") as f:
                f.write(t2)
            n_files += 1
            n_hits += k
            print(f"  {rel}: {k} 处")
    print(f"合计 {n_files} 文件 {n_hits} 处：v{old} → v{new}")

if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("用法: python tools/bump_version.py OLD NEW")
    bump(sys.argv[1], sys.argv[2])
