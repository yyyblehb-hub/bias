"""Regenerates the mouse-section data and swaps it into index.html.

    python3 tools/set_osu_block.py                # the real 1:40-2:20 stretch
    python3 tools/set_osu_block.py --shift -99000 --from 1400 --to 41000
"""

import subprocess
import sys

args = sys.argv[1:]
out = subprocess.run(
    [sys.executable, "tools/make_osu_section.py"] + args,
    capture_output=True, text=True, check=True,
)
block = out.stdout.split("// gaps")[0].rstrip() + "\n"

src = open("index.html", encoding="utf-8").read()
start = src.index("      var OSU_SECTION = {")
end = src.index("      var CHART = {")
src = src[:start] + block + "\n" + src[end:]
open("index.html", "w", encoding="utf-8").write(src)
print(block.splitlines()[0], "->", block.splitlines()[1].strip())
print(out.stdout.split("// gaps")[-1].strip())
