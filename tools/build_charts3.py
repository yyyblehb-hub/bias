import subprocess, numpy as np, imageio_ffmpeg, json

SR = 22050
FF = imageio_ffmpeg.get_ffmpeg_exe()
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
k = np.hanning(5); k /= k.sum()
env = np.convolve(flux, k, mode='same')
env = (env - env.min()) / (np.ptp(env) + 1e-9)
ft = np.arange(len(env)) * hop / SR

peaks = []
for i in range(1, len(env) - 1):
    if env[i] > 0.12 and env[i] >= env[i - 1] and env[i] > env[i + 1]:
        peaks.append((float(ft[i]), float(env[i])))


def build(min_gap, target):
    lo, hi = 0.10, 0.9
    keep, thr = [], 0
    for _ in range(32):
        thr = (lo + hi) / 2
        keep, last = [], -9
        for t, s in peaks:
            if t < 0.9 or t > dur - 1.2: continue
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
        # +20 ms: spectral flux reports the frame the transient lands in, which
        # starts a little before the audible hit.
        notes.append([int(round(t * 1000)) + 20, lane, 0])

    # A few holds only: one every ~18 s, dropped on a note whose own lane stays
    # empty long enough to actually hold, and never near the end of the chart.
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


out = {}
for key, gap, target in (('bad-apple-normal', 0.215, 521),
                         ('bad-apple-hard', 0.165, 760)):
    keep, thr = build(gap, target)
    notes = chartify(keep)
    out[key] = notes
    holds = [n for n in notes if n[2]]
    print(key, len(notes), 'notes,', len(holds), 'holds, thr', round(thr, 3),
          'first', notes[0][0], 'last', notes[-1][0],
          'hold ms', [n[2] for n in holds])

lines = ['      // Charts baked from assets/bad-apple.mp3: [ms from audio start, lane 0-3,',
         '      // hold length in ms]. They were built from the spectral-flux onsets of',
         '      // the song, so every note sits on a sound you can hear.',
         '      var CHART_DATA = {']
for i, (key, notes) in enumerate(out.items()):
    body = ','.join('[%d,%d,%d]' % (n[0], n[1], n[2]) for n in notes)
    lines.append("        '%s': [%s]%s" % (key, body, ',' if i == 0 else ''))
lines.append('      };')
block = '\n'.join(lines) + '\n'

src = open('index.html').read()
start = src.index('      // Charts baked from')
end = src.index('\n      };', start) + len('\n      };')
src = src[:start] + block.rstrip('\n') + src[end:]
open('index.html', 'w').write(src)
print('spliced charts into index.html', len(block), 'bytes')
