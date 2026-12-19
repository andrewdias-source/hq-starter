"""Reel frame checks for HQ's pre-flight (server/preflight.js), from the exported video itself.

stdin: JSON {"file": path, "colours": {"<name>": "#RRGGBB", ...}}
stdout: one JSON object:
  fps          frames read per second (4)
  luma         mean brightness of every frame read, 0-255 (for too-dark shots)
  colours      per colour name: {"start": share of the text band in that colour during the first second,
               "on": [0/1 per frame: the colour sits where it sat in the first second], "end": seconds}
               "end" = where that opening text stops (the first run of "on" from 0 s, one-frame dips allowed),
               null when the colour isn't on screen in the first second.

Why the first second: on-screen text is a still overlay, so its pixels sit in the same place frame after frame.
Footage that happens to share the colour (a yellow chair, a warm wood floor) moves and doesn't line up with the
opening mask, so it isn't counted as text.
"""
import json
import subprocess
import sys

import numpy as np

W, H, FPS = 180, 320, 4
BAND = (0.15, 0.85)      # where on-screen text sits, as a share of the height: low text (y ~0.7) and high text (y ~0.25)
TOL = 48                 # RGB distance that still counts as the colour (fill, anti-aliasing, compression)


def frames(path, maxs=90):
    p = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-t', str(maxs), '-i', path,
                        '-vf', f'fps={FPS},scale={W}:{H}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                       capture_output=True, timeout=240)
    a = np.frombuffer(p.stdout, dtype=np.uint8)
    n = a.size // (W * H * 3)
    return a[: n * W * H * 3].reshape(n, H, W, 3).astype(np.int32)


def main():
    req = json.loads(sys.stdin.read())
    f = frames(req['file'])
    out = {'fps': FPS, 'n': int(len(f)), 'luma': [], 'colours': {}}
    if not len(f):
        print(json.dumps({'error': 'no frames'}))
        return
    y = (0.299 * f[..., 0] + 0.587 * f[..., 1] + 0.114 * f[..., 2])
    out['luma'] = [round(float(v), 1) for v in y.mean(axis=(1, 2))]
    y0, y1 = int(H * BAND[0]), int(H * BAND[1])
    band = f[:, y0:y1, int(W * 0.06):int(W * 0.94), :]
    for name, hexc in (req.get('colours') or {}).items():
        c = np.array([int(hexc[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.int32)
        mask = np.sqrt(((band - c) ** 2).sum(axis=-1)) < TOL           # n × h × w
        first = mask[: FPS]                                             # the first second
        ref = first.sum(axis=0) >= max(2, len(first) - 1)                # where it sits in (nearly) every opening frame
        # Footage of the colour in a short first shot can fill much of the mask, so the text alone reads under half after
        # the cut and looks gone: keep only what is also there in 6 of the first 8 frames (2 s). A first shot of 2 s or
        # more changes nothing.
        steady = ref & (mask[: 2 * FPS].sum(axis=0) >= min(len(mask), 2 * FPS) - 2)
        if steady.sum() >= 40:
            ref = steady
        share = float(ref.mean())
        if ref.sum() < 40:                                              # no text-sized patch of this colour at the start
            out['colours'][name] = {'start': round(share, 4), 'on': [], 'end': None}
            continue
        hit = (mask & ref).sum(axis=(1, 2)) / ref.sum()                 # how much of the opening mask is still there
        on = [1 if h >= 0.5 else 0 for h in hit]
        k = 0
        while k < len(on) and (on[k] or (k + 1 < len(on) and on[k + 1])):
            k += 1
        out['colours'][name] = {'start': round(share, 4), 'on': on, 'end': round(k / FPS, 2),
                                'later': round(sum(on[k:]) / FPS, 2)}
        if 0 < k < len(on):
            out['colours'][name].update(refine(req['file'], c, k / FPS, ref))
    print(json.dumps(out))


def refine(path, c, end, ref):
    """At full frame rate around the coarse end: the frame where the text goes (endExact) and whether the picture cuts
    there (onCut). The text = the opening mask (ref) still covered; a cut = the biggest frame-to-frame change outside the
    text band, 3× the window's median change. Scene detection at a fixed threshold can miss the cut where text ends."""
    t0 = max(0.0, end - 0.7)
    p = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-ss', f'{t0:.3f}', '-t', '1.2', '-i', path,
                        '-vf', f'scale={W}:{H}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, timeout=60)
    a = np.frombuffer(p.stdout, dtype=np.uint8)
    n = a.size // (W * H * 3)
    if n < 6:
        return {}
    f = a[: n * W * H * 3].reshape(n, H, W, 3).astype(np.int32)
    fps = n / 1.2
    y0, y1 = int(H * BAND[0]), int(H * BAND[1])
    band = f[:, y0:y1, int(W * 0.06):int(W * 0.94), :]
    hit = ((np.sqrt(((band - c) ** 2).sum(axis=-1)) < TOL) & ref).sum(axis=(1, 2)) / max(1, ref.sum())
    gone = next((i for i in range(n) if hit[i] < 0.5 and (i + 1 >= n or hit[i + 1] < 0.5)), None)
    small = f[:, ::2, ::2]
    out = np.concatenate([small[:, : y0 // 2], small[:, y1 // 2:]], axis=1)
    d = np.abs(np.diff(out, axis=0)).mean(axis=(1, 2, 3))
    peak = int(d.argmax())
    ratio = float(d[peak] / max(1e-3, np.median(d)))
    res = {'cutAt': round(t0 + (peak + 1) / fps, 3), 'cutRatio': round(ratio, 1)}
    if gone is not None:
        res['endExact'] = round(t0 + gone / fps, 3)
        res['onCut'] = bool(ratio >= 3 and abs(gone - (peak + 1)) <= 2)
    return res


if __name__ == '__main__':
    main()
