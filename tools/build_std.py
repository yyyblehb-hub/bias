"""Build the Song That Might Play When You Fight Sans chart on the beat grid, for 4 stars.

The song runs at 120 BPM in 4/4, so the chart sits on its 8th notes. The chart sits
on 8th notes only, so every note lands on the beat or the half beat, and the
same 8-step lane motif comes back with every bar, which makes it memorable.

    /tmp/venv/bin/python tools/build_critter4.py
"""
import json
import numpy as np
import soundfile as sf

SRC = '/tmp/std.mp3'
SR = 22050
BPM = 120
BEAT = 60.0 / BPM
EIGHTH = BEAT / 2

data, rate = sf.read(SRC, dtype='float32', always_2d=True)
y = data.mean(axis=1)
if rate != SR:
    step = rate / SR
    y = y[np.round(np.arange(0, len(y) - 1, step)).astype(int)]
y = y / (np.abs(y).max() + 1e-9)
dur = len(y) / SR
print('dur', round(dur, 2), 'beat', round(BEAT * 1000, 1), 'ms')

# Spectral flux, 10 ms frames.
hop, nfft = 220, 1024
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


def energy_at(t, half=0.045):
    lo = np.searchsorted(ft, t - half)
    hi = np.searchsorted(ft, t + half)
    if hi <= lo:
        return 0.0
    return float(env[lo:hi].max())


# Beat phase: the offset that puts the most energy on the beat.
best_phase, best_score = 0.0, -1.0
for phase in np.arange(0, BEAT, 0.005):
    times = np.arange(phase, dur - 1.0, BEAT)
    score = sum(energy_at(t) for t in times)
    if score > best_score:
        best_score, best_phase = score, float(phase)
print('beat phase', round(best_phase * 1000, 1), 'ms')

# Every 8th note of the song, with the energy that sits on it.
grid = []
t = best_phase
while t < dur - 1.2:
    grid.append((t, energy_at(t)))
    t += EIGHTH
energies = np.array([e for _, e in grid])
print('8th slots', len(grid), 'energy p50', round(float(np.percentile(energies, 50)), 3),
      'p70', round(float(np.percentile(energies, 70)), 3))

# A note on an 8th when something is heard there. The floor keeps quiet bars
# from filling up, and the cap keeps the chart at a 4 star pace.
THRESH = max(0.24, float(np.percentile(energies, 38)))
picked = []
for i, (t, e) in enumerate(grid):
    if e < THRESH:
        continue
    if picked and t - picked[-1][0] < 0.15:
        continue
    picked.append((t, e, i))
print('slots picked', len(picked), 'thr', round(THRESH, 3))

# At most 4 notes in any second, so a burst never becomes impossible.
capped = []
for t, e, i in picked:
    recent = [p for p in capped if t - p[0] < 1.0]
    if len(recent) >= 4:
        continue
    capped.append((t, e, i))
print('after cap', len(capped))

# No long quiet spots: any gap over 0.9 s gets notes on the 8th grid, so the
# song keeps moving instead of stopping.
filled = []
for k, item in enumerate(capped):
    filled.append(item)
    if k + 1 < len(capped):
        gap = capped[k + 1][0] - item[0]
        step = EIGHTH
        t = item[0] + step
        while t < capped[k + 1][0] - 0.02 and gap > 1.0:
            if not any(abs(t - f[0]) < 0.14 for f in filled):
                near = [f for f in filled if abs(f[0] - t) < 1.0]
                if len(near) < 4:
                    filled.append((t, energy_at(t), int(round((t - best_phase) / EIGHTH))))
            t += step
capped = sorted(filled, key=lambda x: x[0])
print('after fill', len(capped))

# Lane motif: one 8-step figure, played again every bar. The second half
# mirrors the first, so the hands trade and the pattern stays in the head.
MOTIF = [0, 1, 2, 3, 3, 2, 1, 0]
notes = []
last_lane = -1
for n, (t, e, i) in enumerate(capped):
    lane = MOTIF[i % 8]
    if lane == last_lane:
        lane = (lane + 2) % 4
    ms = int(round(t * 1000))
    notes.append([ms, lane, 0])
    last_lane = lane
    # A strong hit on the first beat of a bar gets a second lane, the mirror
    # of the first: two keys on the same beat, never more.
    if i % 8 == 0 and e > 0.55:
        other = (lane + 2) % 4
        notes.append([ms, other, 0])

notes.sort(key=lambda n: (n[0], n[1]))
print('notes', len(notes))

# A few short holds, where the lane stays free: one every ~20 s at most.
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
    if free < 0.75 or n[0] - last_hold < 20000 or n[0] > notes[-1][0] - 4000:
        continue
    hold = min(free - 0.25, 0.55)
    if hold < 0.30:
        continue
    n[2] = int(round(hold * 1000))
    last_hold = n[0]

# ---- checks
times = [n[0] for n in notes]
assert times == sorted(times), 'not sorted'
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

# Every note sits on the 8th grid (within 5 ms of a slot).
offsets = []
for n in notes:
    rel = (n[0] / 1000.0 - best_phase) % EIGHTH
    offsets.append(min(rel, EIGHTH - rel) * 1000)
print('grid offset ms: max', round(max(offsets), 2), 'mean', round(sum(offsets) / len(offsets), 2))

busy = max(sum(1 for t in times if s <= t < s + 1000) for s in range(0, int(dur * 1000), 500))
print('busiest second', busy, 'notes/s', round(len(notes) / dur, 2),
      'holds', sum(1 for n in notes if n[2]),
      'first', notes[0][0], 'last', notes[-1][0])

body = ','.join('[%d,%d,%d]' % (n[0], n[1], n[2]) for n in notes)
open('/tmp/std-chart.json', 'w').write(json.dumps(notes))
open('/tmp/std-chart.txt', 'w').write(body)
print('written', len(body), 'chars')
