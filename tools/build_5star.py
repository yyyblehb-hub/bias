#!/usr/bin/env python3
"""Build a new 5 star chart from the song, and put only that chart in index.html.

The 2 star chart is the player's own and is never touched: this script splices
the 'bad-apple-hard' array alone and proves the 'bad-apple-normal' array is
byte for byte the same afterwards.

Rules used for the 5 star:
  - notes sit on spectral-flux onsets of assets/bad-apple.mp3
  - at most 8 notes a second, and never two notes in one lane inside 160 ms
  - all four lanes, rotated patterns, no notes at the same time
  - the apple part (112 s to 140 s) is lighter and lands on D and F only, so
    the player still has a hand for the apple
  - a few holds on long empty stretches outside the apple part
"""
import json
import subprocess
import sys

import numpy as np
import imageio_ffmpeg

SR = 22050
FF = imageio_ffmpeg.get_ffmpeg_exe()
APPLE_FROM, APPLE_TO = 112000, 140000

raw = subprocess.run([FF, '-v', 'quiet', '-i', 'assets/bad-apple.mp3',
                      '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                     capture_output=True).stdout
y = np.frombuffer(raw, dtype='<f4').astype(np.float32)
dur = len(y) / SR

hop, nfft = 256, 1024
frames = 1 + (len(y) - nfft) // hop
idx = np.arange(nfft)[None, :] + hop * np.arange(frames)[:, None]
win = np.hanning(nfft).astype(np.float32)
S = np.abs(np.fft.rfft(y[idx] * win, axis=1)).astype(np.float32)
S = np.log1p(S * 10)
flux = np.maximum(0, np.diff(S, axis=0)).sum(axis=1)
flux = np.concatenate([[0], flux]).astype(np.float32)
k = np.hanning(5)
k /= k.sum()
env = np.convolve(flux, k, mode='same')
env = (env - env.min()) / (np.ptp(env) + 1e-9)
ft = np.arange(len(env)) * hop / SR

peaks = []
for i in range(1, len(env) - 1):
    if env[i] > 0.10 and env[i] >= env[i - 1] and env[i] > env[i + 1]:
        peaks.append((float(ft[i]), float(env[i])))
print('onsets found:', len(peaks), 'audio seconds:', round(dur, 1))

GAP = 0.125          # 8 notes a second at most
LANE_GAP = 0.160     # one lane cannot repeat faster than this
APPLE_GAP = 0.290
TARGET = 1150


def pick(threshold):
    keep, last = [], -9.0
    for t, s in peaks:
        if t < 1.1 or t > dur - 1.0:
            continue
        apple = APPLE_FROM / 1000.0 <= t <= APPLE_TO / 1000.0
        if s < threshold * (0.72 if apple else 1.0):
            continue
        if t - last < (APPLE_GAP if apple else GAP):
            continue
        keep.append((t, s))
        last = t
    return keep


lo, hi, keep = 0.05, 1.0, []
for _ in range(40):
    thr = (lo + hi) / 2
    keep = pick(thr)
    if len(keep) > TARGET:
        lo = thr
    else:
        hi = thr
print('chosen notes:', len(keep), 'threshold:', round(thr, 3))

PATTERNS = [[0, 1, 2, 3], [3, 2, 1, 0], [0, 2, 1, 3], [1, 3, 2, 0],
            [2, 0, 3, 1], [3, 1, 0, 2], [0, 3, 1, 2], [2, 1, 3, 0]]
last_time = [None, None, None, None]
notes, skipped, last_lane = [], 0, -1
for i, (t, s) in enumerate(keep):
    apple = APPLE_FROM / 1000.0 <= t <= APPLE_TO / 1000.0
    order = PATTERNS[(i // 4) % len(PATTERNS)]
    order = [order[(i + j) % 4] for j in range(4)]
    if apple:
        order = [0, 1] + [l for l in order if l > 1]
    lane = None
    for cand in order:
        if cand == last_lane and lane is None and not apple:
            continue
        if last_time[cand] is None or t - last_time[cand] >= LANE_GAP:
            lane = cand
            break
    if lane is None:
        skipped += 1
        continue
    last_time[lane] = t
    last_lane = lane
    notes.append([int(round(t * 1000)) + 20, lane, 0])

notes.sort()
print('notes placed:', len(notes), 'skipped for lane spacing:', skipped)

# holds: a few, on a long empty stretch of the same lane
nxt, seen = {}, {}
for i, n in enumerate(notes):
    if n[1] in seen:
        nxt[seen[n[1]]] = i
    seen[n[1]] = i
last_hold = -100000
holds = 0
for i, n in enumerate(notes):
    j = nxt.get(i)
    if j is None or APPLE_FROM <= n[0] <= APPLE_TO:
        continue
    free = (notes[j][0] - n[0]) / 1000.0
    if free < 1.0 or n[0] - last_hold < 42000 or n[0] > notes[-1][0] - 4000:
        continue
    hold = min(free - 0.35, 0.92)
    n[2] = int(round(hold * 1000))
    last_hold = n[0]
    holds += 1
print('holds:', holds)

# quick sanity on the result
lanes = sorted({n[1] for n in notes})
peak = 0
j = 0
for i, n in enumerate(notes):
    while notes[j][0] < n[0] - 1000:
        j += 1
    peak = max(peak, i - j + 1)
worst = min((b[0] - a[0] for a, b in zip(notes, notes[1:]) if a[1] == b[1]), default=0)
print('lanes:', lanes, 'peak per second:', peak, 'closest same lane:', worst, 'ms')
print('in apple window:', sum(1 for n in notes if APPLE_FROM <= n[0] <= APPLE_TO))

json.dump(notes, open('charts/five-star.json', 'w'))

# ---- splice only the hard chart, and prove the normal one did not move
src = open('index.html', encoding='utf-8').read()


def grab(text, key):
    i = text.index("'%s': [" % key) + len("'%s': [" % key) - 1
    depth, j = 0, i
    while True:
        ch = text[j]
        if ch == '[':
            depth += 1
        elif ch == ']':
            depth -= 1
            if depth == 0:
                break
        j += 1
    return i, j + 1


i, j = grab(src, 'bad-apple-normal')
normal_before = src[i:j]
i2, j2 = grab(src, 'bad-apple-hard')
comp = json.dumps(notes, separators=(',', ':'))
src = src[:i2] + comp + src[j2:]
open('index.html', 'w', encoding='utf-8').write(src)

after = open('index.html', encoding='utf-8').read()
i, j = grab(after, 'bad-apple-normal')
same = after[i:j] == normal_before
print('2 star chart unchanged:', same)
if not same:
    sys.exit('the 2 star chart moved, stop')
print('5 star notes in file:', len(json.loads(comp)))
