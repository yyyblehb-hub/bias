#!/usr/bin/env python3
"""Report on a chart before it goes into the game.

Usage:
  python3 tools/check_chart.py chart.json        # [[t, lane, hold], ...]
  python3 tools/check_chart.py --stock normal    # the 2 star chart in index.html
  python3 tools/check_chart.py --stock hard      # the 3 star chart in index.html

Times are milliseconds from the start of the song.
"""
import json
import re
import sys

APPLE_FROM = 112000
APPLE_TO = 140000


def stock(name):
    html = open('index.html', encoding='utf-8').read()
    key = "'bad-apple-%s': [" % name
    i = html.index(key) + len(key)
    depth, j = 1, i
    while depth:
        ch = html[j]
        if ch == '[':
            depth += 1
        elif ch == ']':
            depth -= 1
        j += 1
    return json.loads('[' + html[i:j - 1] + ']')


def load(argv):
    if argv[0] == '--stock':
        return stock(argv[1]), 'stock %s' % argv[1]
    rows = json.load(open(argv[0], encoding='utf-8'))
    return rows, argv[0]


def report(rows, label):
    notes = []
    bad = 0
    for r in rows:
        if not isinstance(r, list) or len(r) < 2:
            bad += 1
            continue
        t = r[0]
        lane = r[1]
        hold = r[2] if len(r) > 2 and r[2] else 0
        if not isinstance(t, (int, float)) or not isinstance(lane, int) or lane < 0 or lane > 3:
            bad += 1
            continue
        notes.append((float(t), lane, float(hold)))

    notes.sort()
    print('chart: %s' % label)
    print('  rows: %d  usable: %d  broken: %d' % (len(rows), len(notes), bad))
    if not notes:
        return
    lanes = sorted({n[1] for n in notes})
    print('  lanes used: %s%s' % (lanes, '  (D F J K names: %s)' %
          ', '.join('DFJK'[l] for l in lanes)))
    print('  first note: %.0f ms   last note: %.0f ms (%.1f s)' %
          (notes[0][0], notes[-1][0], notes[-1][0] / 1000))
    holds = [n for n in notes if n[2] > 0]
    print('  holds: %d' % len(holds))
    if holds:
        print('  longest hold: %.0f ms' % max(h[2] for h in holds))

    # same lane too close together can never be hit twice
    worst = None
    for a, b in zip(notes, notes[1:]):
        if a[1] == b[1] and b[0] - a[0] < 60:
            if worst is None or b[0] - a[0] < worst[2]:
                worst = (a[0], b[0], b[0] - a[0])
    print('  same lane closer than 60 ms: %s' %
          ('none' if worst is None else 'YES at %.0f ms (%.0f ms apart)' % (worst[0], worst[2])))

    # two notes at exactly the same time is allowed only in two lanes
    dup = None
    for a, b in zip(notes, notes[1:]):
        if abs(b[0] - a[0]) < 1 and a[1] == b[1]:
            dup = b[0]
    print('  same lane at the same time: %s' % ('none' if dup is None else 'YES at %.0f' % dup))

    gaps = [b[0] - a[0] for a, b in zip(notes, notes[1:])]
    gaps = [g for g in gaps if g > 0]
    if gaps:
        print('  closest two notes: %.0f ms   average gap: %.0f ms' %
              (min(gaps), sum(gaps) / len(gaps)))

    # notes per second, worst one second window
    peak, j = 0, 0
    for i, n in enumerate(notes):
        while notes[j][0] < n[0] - 1000:
            j += 1
        peak = max(peak, i - j + 1)
    print('  peak notes in one second: %d' % peak)

    inside = [n for n in notes if APPLE_FROM <= n[0] <= APPLE_TO]
    print('  notes during the apple (%.0f-%.0f ms): %d' %
          (APPLE_FROM, APPLE_TO, len(inside)))
    after = [n for n in notes if n[0] > APPLE_TO]
    print('  last note after the apple window: %s' % ('yes' if after else 'no'))


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    rows, label = load(sys.argv[1:])
    report(rows, label)
