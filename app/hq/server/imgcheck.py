"""Carousel slide checks for HQ's pre-flight (server/preflight.js).

Reads image paths (JSON list on stdin), prints one JSON object per path:
  w, h        size in pixels
  empty       share of the content area with no detail (0..1)
  band        the tallest empty gap, as a share of the content area (0..1)
  band_at     where it starts (0..1 from the top)
  hash        a 64-bit average hash (16 hex chars) to spot repeated photos
  unloaded    rows of the page's plain #111 along the bottom, as a share of the height: a photo hadn't loaded when the
              slide was drawn
  tiny        the image at 8 x 8 in colour (192 hex bytes): the hash alone can call two different photos with the same
              layout of tones the same (0 bits apart but 26+ apart in colour; the same photo is 0-5)
Pillow only (installed for the user; run as `python3 imgcheck.py`).
"""
import json
import sys

from PIL import Image, ImageFilter, ImageOps


def ahash(im):
    g = ImageOps.grayscale(im).resize((8, 8), Image.BILINEAR)
    px = list(g.getdata())
    avg = sum(px) / 64
    bits = ''.join('1' if p >= avg else '0' for p in px)
    return '%016x' % int(bits, 2)


def tiny(im):
    return im.resize((8, 8), Image.BOX).tobytes().hex()


def empty_space(im):
    """How much of the slide's content area has no detail (dead, empty space).
    Edge energy per row on a small copy, so flat colour and smooth gradients both count as empty.
    The top 6% (progress dots) and bottom 14% (footer) are left out.
    Returns (share of empty rows, tallest empty run as a share, where that run starts).
    Well-filled slides read about 6-26% empty; slides with dead space 31% and up (preflight flags 33%)."""
    g = ImageOps.grayscale(im).resize((216, 270), Image.BILINEAR).filter(ImageFilter.FIND_EDGES)
    w, h = g.size
    px = g.load()
    top, bot = int(h * 0.06), int(h * 0.86)
    empty = [sum(px[x, y] for x in range(2, w - 2)) / (w - 4) < 2.0 for y in range(top, bot)]
    best = run = 0
    best_at = start = 0
    for i, e in enumerate(empty):
        if e:
            if run == 0:
                start = i
            run += 1
            if run > best:
                best, best_at = run, start
        else:
            run = 0
    n = len(empty)
    return sum(empty) / n, best / n, (top + best_at) / h


def unloaded(im):
    """Share of the slide's height, from the bottom up, that is the renderer page's plain #111 (17,17,17)."""
    g = ImageOps.grayscale(im)
    w, h = g.size
    px = g.load()
    n = 0
    for y in range(h - 1, max(h // 2, 0), -1):
        row = [px[x, y] for x in range(0, w, 8)]
        if sum(1 for v in row if abs(v - 17) <= 2) / len(row) >= 0.98:
            n += 1
        else:
            break
    return n / h


def main():
    out = []
    for p in json.load(sys.stdin):
        try:
            with Image.open(p) as im:
                im = im.convert('RGB')
                share, band, at = empty_space(im)
                out.append({'path': p, 'w': im.width, 'h': im.height, 'empty': round(share, 3), 'band': round(band, 3), 'band_at': round(at, 3), 'hash': ahash(im), 'tiny': tiny(im), 'unloaded': round(unloaded(im), 4)})
        except Exception as e:  # unreadable file: report, don't crash the batch
            out.append({'path': p, 'error': str(e)[:200]})
    json.dump(out, sys.stdout)


if __name__ == '__main__':
    main()
