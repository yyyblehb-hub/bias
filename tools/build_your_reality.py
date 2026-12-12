import subprocess, numpy as np, imageio_ffmpeg, json

SR = 22050
FF = imageio_ffmpeg.get_ffmpeg_exe()
raw = subprocess.run([FF, '-v', 'quiet', '-i', 'assets/your-reality.mp3',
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
k = np.hanning(5); k /= k.sum()
env = np.convolve(flux, k, mode='same')
env = (env - env.min()) / (np.ptp(env) + 1e-9)
ft = np.arange(len(env)) * hop / SR

peaks = []
for i in range(1, len(env) - 1):
    if env[i] > 0.10 and env[i] >= env[i - 1] and env[i] > env[i + 1]:
        peaks.append((float(ft[i]), float(env[i])))


def build(min_gap, target):
    lo, hi = 0.08, 0.9
    keep, thr = [], 0
    for _ in range(32):
        thr = (lo + hi) / 2
        keep, last = [], -9
        for t, s in peaks:
            if t < 1.2 or t > dur - 2.0: continue
            if s < thr: continue
            if t - last < min_gap: continue
            keep.append((t, s)); last = t
        if len(keep) > target: lo = thr
        else: hi = thr
    return keep, thr


PATTERNS = [[0, 1, 2, 3], [3, 2, 1, 0], [0, 2, 1, 3], [1, 3, 2, 0], [2, 0, 3, 1], [3, 1, 0, 2]]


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

    # A few holds: one every ~20 s, on a note whose lane stays free long enough.
    nxt, seen = {}, {}
    for i, n in enumerate(notes):
        if n[1] in seen: nxt[seen[n[1]]] = i
        seen[n[1]] = i
    last_hold = -100000
    for i, n in enumerate(notes):
        j = nxt.get(i)
        if j is None: continue
        free = (notes[j][0] - n[0]) / 1000.0
        if free < 0.90: continue
        if n[0] - last_hold < 30000: continue
        if n[0] > notes[-1][0] - 3000: continue
        hold = min(free - 0.30, 0.95)
        if hold < 0.30: continue
        n[2] = int(round(hold * 1000))
        last_hold = n[0]
    return notes


keep, thr = build(0.24, 400)
notes = chartify(keep)
holds = [n for n in notes if n[2]]
gaps = [notes[i + 1][0] - notes[i][0] for i in range(len(notes) - 1)]
gaps.sort()
print('dur', round(dur, 2), 'notes', len(notes), 'holds', len(holds), 'thr', round(thr, 3),
      'first', notes[0][0], 'last', notes[-1][0],
      'nps', round(len(notes) / (notes[-1][0] / 1000), 2), 'medGap', gaps[len(gaps) // 2],
      'hold ms', [n[2] for n in holds])
json.dump(notes, open('/tmp/your-reality.json', 'w'))
