"""Build the Fearful Critter chart from its mp3 (spectral-flux onsets).

Run with the venv that has numpy + soundfile:
    /tmp/venv/bin/python tools/build_critter.py
"""
import json
import numpy as np
import soundfile as sf

SRC = '/tmp/critter.mp3'
SR = 22050
BPM = 153

data, rate = sf.read(SRC, dtype='float32', always_2d=True)
y = data.mean(axis=1)
if rate != SR:
    step = rate / SR
    idx = np.round(np.arange(0, len(y) - 1, step)).astype(int)
    y = y[idx]
y = y / (np.abs(y).max() + 1e-9)
dur = len(y) / SR
print('samples', len(y), 'dur', round(dur, 2))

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
    if env[i] > 0.12 and env[i] >= env[i - 1] and env[i] > env[i + 1]:
        peaks.append((float(ft[i]), float(env[i])))
print('peaks', len(peaks))


def build(min_gap, target):
    lo, hi = 0.10, 0.9
    keep, thr = [], 0
    for _ in range(32):
        thr = (lo + hi) / 2
        keep, last = [], -9
        for t, s in peaks:
            if t < 0.9 or t > dur - 1.2:
                continue
            if s < thr:
                continue
            if t - last < min_gap:
                continue
            keep.append((t, s))
            last = t
        if len(keep) > target:
            lo = thr
        else:
            hi = thr
    return keep, thr


PATTERNS = [[0, 1, 2, 3], [3, 2, 1, 0], [0, 2, 1, 3], [1, 3, 2, 0],
            [2, 0, 3, 1], [3, 1, 0, 2]]


def chartify(keep):
    notes, last_lane, run = [], -1, 0
    for i, (t, s) in enumerate(keep):
        pat = PATTERNS[(i // 4) % len(PATTERNS)]
        lane = pat[i % 4]
        if lane == last_lane and run >= 1:
            lane = (lane + 2) % 4
        run = run + 1 if lane == last_lane else 0
        last_lane = lane
        notes.append([int(round(t * 1000)) + 20, lane, 0])

    # Short holds only, about one every 12 s, where the lane stays free.
    nxt, seen = {}, {}
    for i, n in enumerate(notes):
        if n[1] in seen:
            nxt[seen[n[1]]] = i
        seen[n[1]] = i
    last_hold = -100000
    for i, n in enumerate(notes):
        j = nxt.get(i)
        if j is None:
            continue
        free = (notes[j][0] - n[0]) / 1000.0
        if free < 0.75:
            continue
        if n[0] - last_hold < 12000:
            continue
        if n[0] > notes[-1][0] - 3000:
            continue
        hold = min(free - 0.25, 0.60)
        if hold < 0.30:
            continue
        n[2] = int(round(hold * 1000))
        last_hold = n[0]
    return notes


keep, thr = build(0.19, 520)
notes = chartify(keep)
print('notes', len(notes), 'thr', round(thr, 3),
      'first', notes[0][0], 'last', notes[-1][0],
      'holds', sum(1 for n in notes if n[2]))

# Checks: sorted, lane range, no two notes closer than 30 ms in one lane,
# holds never overlap a later note in the same lane, busiest second.
times = [n[0] for n in notes]
assert times == sorted(times), 'notes not sorted'
assert all(0 <= n[1] <= 3 for n in notes), 'bad lane'
for a, b in zip(notes, notes[1:]):
    if a[1] == b[1]:
        assert b[0] - a[0] >= 30, ('lane clash', a, b)
for n in notes:
    if not n[2]:
        continue
    end = n[0] + n[2]
    for m in notes:
        if m is n or m[1] != n[1] or m[0] <= n[0]:
            continue
        assert m[0] >= end, ('hold overlap', n, m)
busy = max(sum(1 for t in times if s <= t < s + 1000) for s in range(0, int(dur * 1000), 500))
print('busiest second', busy, 'per-beat', round(len(notes) / (dur / (60 / BPM)), 2))

body = ','.join('[%d,%d,%d]' % (n[0], n[1], n[2]) for n in notes)
open('/tmp/critter-chart.json', 'w').write(json.dumps(notes))
open('/tmp/critter-chart.txt', 'w').write(body)
print('written /tmp/critter-chart.txt', len(body), 'chars')
