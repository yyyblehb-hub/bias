"""Builds the mouse-only stretch of Bad Apple!!.

The section reuses the onsets the four-lane charts were built from, so every
circle lands on a sound. Positions walk a ring around the middle of the screen,
which reads as a deliberate pattern instead of random dots.

Run from the project root:  python3 tools/make_osu_section.py
It prints the JS block to paste into index.html.
"""

import json
import math
import re

import sys

FROM = 100000   # 1:40
TO = 140000     # 2:20
SHIFT = 0       # test builds move the whole stretch earlier

args = sys.argv[1:]
for i, arg in enumerate(args):
    key, sep, value = arg.partition('=')
    if not sep:
        value = args[i + 1] if i + 1 < len(args) else ''
    if key == '--shift':
        SHIFT = int(value)
    elif key == '--from':
        FROM = int(value)
    elif key == '--to':
        TO = int(value)

SRC = "index.html"

def balanced_array(text, start):
    """Text[start] is '['; return the slice up to its matching ']'."""
    depth = 0
    for i in range(start, len(text)):
        c = text[i]
        if c == '[':
            depth += 1
        elif c == ']':
            depth -= 1
            if depth == 0:
                return text[start:i + 1]
    raise SystemExit("unbalanced array")

def chart_times(name):
    text = open(SRC, encoding="utf-8").read()
    key = re.search(r"'%s':" % re.escape(name), text)
    if not key:
        raise SystemExit("chart %s not found" % name)
    start = text.index("[", key.end())
    rows = json.loads(balanced_array(text, start))
    return [(r[0], r[2] if len(r) > 2 else 0) for r in rows]

def thin(times, gap):
    out = []
    for t in times:
        if out and t - out[-1] < gap:
            continue
        out.append(t)
    return out

def place(times, rx, ry, step_deg):
    """Walks a ring: 60 degrees a note, direction flipping every eight."""
    cx, cy = 0.5, 0.49
    out = []
    for i, t in enumerate(times):
        block = i // 8
        direction = 1 if block % 2 == 0 else -1
        idx = i % 8
        ang = math.radians(210 + direction * idx * step_deg + block * 25)
        # alternating ring sizes keep the path from retracing itself
        k = 1.0 if (i % 4) < 2 else 0.72
        x = cx + math.cos(ang) * rx * k
        y = cy + math.sin(ang) * ry * k
        out.append([t, round(x, 3), round(y, 3)])
    return out

def js(rows, indent="        "):
    """Joins whole elements, wrapping only between them."""
    items = ["[%d,%.3f,%.3f]" % tuple(r) for r in rows]
    lines, cur = [], ""
    for it in items:
        piece = ("," if cur else "") + it
        if cur and len(cur) + len(piece) > 150:
            lines.append(cur + ",")
            cur = it
        else:
            cur += piece
    lines.append(cur)
    return ("\n" + indent).join(lines)

normal = [t for t, _ in chart_times("bad-apple-normal") if t >= 100000 and t < 140000]
normal = thin(normal, 400)
hard = [t for t, _ in chart_times("bad-apple-hard") if t >= 100000 and t < 140000]
hard = thin(hard, 300)
normal = [t + SHIFT for t in normal]
hard = [t + SHIFT for t in hard]

normal_rows = place(normal, 0.24, 0.19, 60)
hard_rows = place(hard, 0.33, 0.27, 60)

print("// %d circles at 2 stars, %d at 3 stars" % (len(normal_rows), len(hard_rows)))
print("      var OSU_SECTION = { from: %d, to: %d };" % (FROM, TO))
print("      var OSU_CHARTS = {")
print("        'bad-apple-normal': [" + js(normal_rows) + "],")
print("        'bad-apple-hard': [" + js(hard_rows) + "]")
print("      };")

print("\n// gaps (ms): 2 stars min %d, 3 stars min %d" % (
    min(b[0] - a[0] for a, b in zip(normal_rows, normal_rows[1:])),
    min(b[0] - a[0] for a, b in zip(hard_rows, hard_rows[1:]))))
