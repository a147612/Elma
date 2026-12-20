#!/usr/bin/env python3
"""Make photographed pages read like a clean 300-dpi scan before Audiveris.

Phone photos of a score go wrong in Audiveris for three reasons:

* The staff lines are too close together. エルマ keeps pages at most 2600 px
  on the long side, which leaves 13-15 px between two staff lines; Audiveris
  is tuned for about 20 (a 300-dpi scan). Below that it misses note heads and
  beams, and often fails to join the two staves of a piano system, so a
  system breaks into two single-staff "parts" and the page into pieces.
* Shadows (the hand, the phone) and uneven light: a shadow turns into a
  black blob, and bright areas lose their thin lines.
* The page is tilted, curved, or shot at a slant, so the staves far from
  the camera are smaller than the near ones; Audiveris expects one staff
  size per page and loses the staves that differ. Near the spine of a book
  the lines run steeply, and there Audiveris loses whole staves.
* Around the page: the music stand, a table. Flattened, these turn into a
  field of black noise that Audiveris reads as music, and can crash on.

prepare() fixes these in order: grey; what is not the page whitened; light
flattened (each pixel divided by the local paper brightness); the staves
found (at the slope they run at) and followed across the page, and the page
bent so each staff runs straight and level; then each row scaled so staff
lines are TARGET px apart everywhere, which also undoes the slant. Clean
scans and vector PDFs are left alone (see needs_help()).

  photo.py <in.pdf|image...> <out-dir>   writes page-NN.png, prints a summary
"""
import json
import os
import subprocess
import sys

import numpy as np

try:
    import cv2
except ImportError:  # pragma: no cover - the workflow installs it
    cv2 = None

TARGET = 22.0  # staff line spacing Audiveris reads best (px)
MAX_SCALE = 3.0
MAX_SIDE = 7000  # Audiveris handles big pages, but keep memory in check


# ---- staff line spacing -------------------------------------------------------------

def _runs(col):
    """Lengths of alternating runs in a 0/1 column, starting with its first value."""
    edges = np.flatnonzero(np.diff(col)) + 1
    bounds = np.concatenate(([0], edges, [len(col)]))
    return col[bounds[:-1]], np.diff(bounds)


def spacing(ink, columns=160):
    """(interline, line thickness) in px from vertical runs, as Audiveris
    measures it: the most common black run is a staff line, the most common
    black+white pair is one line and the gap to the next."""
    h, w = ink.shape
    combo = np.zeros(400, np.int64)
    black = np.zeros(400, np.int64)
    for x in np.linspace(w * 0.1, w * 0.9, columns).astype(int):
        vals, lens = _runs(ink[:, x])
        for i in range(len(vals) - 1):
            if vals[i] and lens[i] < 400:
                black[lens[i]] += 1
                if lens[i] + lens[i + 1] < 400:
                    combo[lens[i] + lens[i + 1]] += 1
    black[0] = combo[:5] = 0
    if combo.sum() < 200:
        return None, None
    # Smooth a little: photos spread the peak over 2-3 values.
    sm = np.convolve(combo, [1, 2, 1], mode='same')
    return float(np.argmax(sm)), float(np.argmax(black))


def binarize(grey):
    """Ink mask (1 = ink) of a flattened page."""
    return (grey < 150).astype(np.uint8)


# ---- off-page areas --------------------------------------------------------------------

def clear_background(grey):
    """Whiten what is not the page: the music stand, a table, the dark gap
    at a book's spine. These are far darker than the paper and reach the
    edge of the photo; flattened, they become a field of black noise that
    Audiveris reads as music (and that once made it crash on a page).
    Returns (page, share of the photo cleared)."""
    h, w = grey.shape
    k = 8
    s = cv2.resize(grey, (max(1, w // k), max(1, h // k)), interpolation=cv2.INTER_AREA)
    paper = cv2.dilate(s, np.ones((5, 5), np.uint8))  # the ink gone, the paper left
    ref = float(np.percentile(paper, 75))
    dark = (paper < ref * 0.5).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(dark, connectivity=8)
    sh, sw = s.shape
    keep = np.zeros(n, bool)
    for i in range(1, n):
        x, y, bw, bh, area = stats[i]
        at_edge = x == 0 or y == 0 or x + bw >= sw or y + bh >= sh
        keep[i] = at_edge and area >= 0.005 * sh * sw
    mask = keep[lab].astype(np.uint8)
    if not mask.any():
        return grey, 0.0
    mask = cv2.dilate(mask, np.ones((5, 5), np.uint8))  # and the soft edge around it
    off = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST).astype(bool)
    out = grey.copy()
    out[off] = 255
    return out, round(float(off.mean()), 3)


# ---- light ------------------------------------------------------------------------------

def flatten(grey, interline):
    """Divide by the paper's own brightness around each pixel: shadows and
    uneven light go, ink stays. The paper is found with a grey closing wide
    enough to fill the darkest music (chords, beams), then blurred.
    Returns (page, sharpened?)."""
    k = int(max(9, interline * 2.6)) | 1
    small = 4 if min(grey.shape) > 1600 else 2
    g = cv2.resize(grey, (grey.shape[1] // small, grey.shape[0] // small), interpolation=cv2.INTER_AREA)
    kk = max(5, k // small) | 1
    paper = cv2.dilate(g, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kk, kk)))
    paper = cv2.GaussianBlur(paper, (0, 0), kk / 2)
    paper = cv2.resize(paper, (grey.shape[1], grey.shape[0]), interpolation=cv2.INTER_LINEAR)
    ratio = grey.astype(np.float32) / np.maximum(paper.astype(np.float32), 1) * 255
    out = _tones(ratio)
    # Thin staff lines (a page shot from further away, or a soft photo)
    # come out light grey, and Audiveris breaks them up, losing staves:
    # sharpen those. Thick ones are left as they are.
    _, thick = spacing(binarize(out))
    if thick and thick / interline < 0.17:
        return _tones(ratio + (ratio - cv2.GaussianBlur(ratio, (0, 0), 1.5))), True
    return out, False


def _tones(ratio):
    """Paper to white, print to black: print sits well below the paper,
    light pencil marks in between."""
    lo, hi = 70.0, 215.0
    return (np.clip((ratio - lo) / (hi - lo), 0, 1) * 255).astype(np.uint8)


# ---- straightening --------------------------------------------------------------------

def line_mask(ink, interline):
    """Only the long horizontal strokes: staff lines (and some beams)."""
    k = int(interline * 2.5)
    return cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, 1)))


def _comb(profile, il):
    """How much a five-line staff with spacing il looks centred at each row:
    the five lines strong, the four spaces between them empty."""
    n = len(profile)
    p = np.minimum(profile, 1.0)
    near = np.maximum(np.maximum(p, np.roll(p, 1)), np.roll(p, -1))  # rounding slack
    score = np.zeros(n, np.float32)
    for k in range(-2, 3):
        o = int(round(k * il))
        score[max(0, -o):min(n, n - o)] += near[max(0, o):min(n, n + o)]
    for k in range(-2, 2):
        o = int(round((k + 0.5) * il))
        score[max(0, -o):min(n, n - o)] -= p[max(0, o):min(n, n + o)]
    return score


# Slopes (rows per column) a staff is looked for at, inside one strip: a
# tilted photo, and most of all the curl of a book page near its spine,
# make staff lines run steeply there. Read flat, such a staff smears into
# a blur and is missed, and the page is then left bent exactly where it
# bends most.
SLOPES = np.round(np.arange(-0.35, 0.351, 0.05), 2)


def find_staves(score, best_il, best_s):
    """Five-line staves from the best comb score of each row (and the
    spacing and slope it was best at), as (middle line y, spacing, slope).
    The spacing is searched around the page's: in a photo the staves far
    from the camera are smaller."""
    n = len(score)
    staves = []
    order = np.argsort(-score)
    taken = np.zeros(n, bool)
    best = float(score[order[0]]) if n else 0
    for y in order:
        if score[y] < max(2.0, best * 0.4):
            break
        r = int(best_il[y] * 4.5)
        if taken[max(0, y - r):y + r].any():
            continue
        staves.append((int(y), float(best_il[y]), float(best_s[y])))
        taken[y] = True
    return sorted(staves)


def strip_staves(grey, interline, xs):
    """The staves in each strip xs[i]..xs[i+1], read at every slope in
    SLOPES: the page is sheared so lines of that slope lie level, the long
    level strokes kept (line_mask), and each strip's row profile combed.
    Rows are given at the strip's middle column."""
    h, w = grey.shape
    il = interline
    ink = (grey < 200).astype(np.uint8)  # staff lines can be faint: a lighter cut than for ink
    pad = int(np.ceil(np.abs(SLOPES).max() * w / 2)) + 2
    cands = np.arange(il * 0.8, il * 1.25 + 0.01, 0.5)
    n = len(xs) - 1
    score = np.full((n, h), -np.inf, np.float32)
    best_il = np.zeros((n, h), np.float32)
    best_s = np.zeros((n, h), np.float32)
    for sl in SLOPES:
        # sheared[y + pad, x] = ink[y + sl * (x - w/2), x]
        m = np.float32([[1, 0, 0], [sl, 1, -pad - sl * w / 2]])
        sheared = cv2.warpAffine(ink, m, (w, h + 2 * pad), flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP,
                                 borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        lines = line_mask(sheared, il).astype(np.float32)
        for i in range(n):
            profile = lines[:, xs[i]:xs[i + 1]].mean(axis=1)
            # Row y of the page at the strip's middle is row y + off here.
            off = pad - int(round(sl * ((xs[i] + xs[i + 1]) / 2 - w / 2)))
            combs = np.stack([_comb(profile, c)[off:off + h] for c in cands])
            k = np.argmax(combs, axis=0)
            top = combs[k, np.arange(h)]
            better = top > score[i]
            score[i][better] = top[better]
            best_il[i][better] = cands[k][better]
            best_s[i][better] = sl
    return [find_staves(score[i], best_il[i], best_s[i]) for i in range(n)]


def _end_slope(c, w, end):
    """Slope (in t units) of a staff past the end of its chain: from the
    slopes measured at its last few strips."""
    part = c[-3:] if end else c[:3]
    return float(np.median([s for _, _, _, s in part])) * w / 2


def straighten(grey, interline):
    """Bend the page so every staff is straight and level.

    The page is cut into narrow vertical strips and the five-line staves are
    found in each, at the slope they run at there. Staves are followed from
    strip to strip, and each staff's path across the page becomes a curve:
    tilt, perspective and the curl of a book page all show up in these
    curves. Each staff is then moved to its height in the middle of the page
    (in between staves the move is interpolated) and the page is resampled.
    Returns (page, info); the page is unchanged when too few staves can be
    followed."""
    h, w = grey.shape
    il = interline
    n = 24
    xs = np.linspace(w * 0.02, w * 0.98, n + 1).astype(int)
    centres = np.array([(xs[i] + xs[i + 1]) / 2 for i in range(n)], np.float32)
    found = strip_staves(grey, il, xs)
    # Follow staves across strips: a staff goes on along its slope from one
    # strip to the next; allow a few strips without it (text, chords, the
    # brace).
    chains = []
    for i in range(n):
        for y, sil, sl in found[i]:
            best, miss = None, None
            for c in chains:
                last_i, last_y, _, last_s = c[-1]
                if last_i < i and i - last_i <= 4:
                    d = abs(last_y + (last_s + sl) / 2 * (centres[i] - centres[last_i]) - y)
                    if d < sil * 0.6 * (i - last_i) and (miss is None or d < miss):
                        best, miss = c, d
            if best is not None:
                best.append((i, y, sil, sl))
            else:
                chains.append([(i, y, sil, sl)])
    chains = [c for c in chains if len(c) >= n * 0.4]
    if len(chains) < 2:
        return grey, None
    t = (centres - w / 2) / (w / 2)
    curves, spacings = [], []
    for c in sorted(chains, key=len, reverse=True):
        ii = np.array([i for i, _, _, _ in c])
        ti = t[ii]
        yi = np.array([y for _, y, _, _ in c], np.float32)
        if len(yi) >= 3:  # one stray strip (a beam taken for a line) must not bend the staff
            yi = np.array([np.median(yi[max(0, k - 1):k + 2]) for k in range(len(yi))], np.float32)
        # A gentle curve where one fits; a page that curls hard near its
        # spine bends more sharply than a cubic can follow: then the staff's
        # own path, strip by strip.
        deg = 3 if len(c) >= 10 else 1
        coef = np.polyfit(ti, yi, deg)
        if np.max(np.abs(np.polyval(coef, ti) - yi)) < il * 0.3:
            curve = np.polyval(coef, t).astype(np.float32)
        else:
            curve = np.interp(t, ti, yi).astype(np.float32)
        # Beyond the strips where it was seen, straight on at the slope it
        # had at that end.
        lo, hi = ii.min(), ii.max()
        curve[:lo] = curve[lo] + _end_slope(c, w, False) * (t[:lo] - t[lo])
        curve[hi + 1:] = curve[hi] + _end_slope(c, w, True) * (t[hi + 1:] - t[hi])
        # The same staff followed twice (a long gap): keep the longer one.
        if any(np.median(np.abs(curve - o)) < il * 2.5 for o in curves):
            continue
        curves.append(curve)
        spacings.append(float(np.median([sil for _, _, sil, _ in c])))
    if len(curves) < 2:
        return grey, None
    order = np.argsort([float(np.median(c)) for c in curves])
    curves = np.stack([curves[k] for k in order], axis=1)  # n strips x staves
    spacings = [spacings[k] for k in order]
    mid = np.interp(0.0, t, np.arange(n))
    level = np.array([np.interp(mid, np.arange(n), curves[:, k]) for k in range(curves.shape[1])], np.float32)
    sh = curves - level[None, :]
    worst = float(np.max(np.abs(sh)))
    info = {'staves': int(curves.shape[1]), 'bend': round(worst, 1),
            'spacing': [[round(float(y), 1), round(v, 2)] for y, v in zip(level, spacings)]}
    if worst < 0.75:
        return grey, info
    # Output row y at column x reads input row y + dy(x, y): the move of the
    # staff above/below, interpolated in between, carried on past the
    # first/last staff.
    ys = np.arange(h, dtype=np.float32)
    cols = np.stack([np.interp(ys, level, sh[i]) for i in range(n)], axis=1)
    xi = np.arange(w, dtype=np.float32)
    j = np.clip(np.searchsorted(centres, xi) - 1, 0, n - 2)
    f = np.clip((xi - centres[j]) / (centres[j + 1] - centres[j]), -0.5, 1.5)
    dy = cols[:, j] * (1 - f) + cols[:, j + 1] * f
    map_x, map_y = np.meshgrid(xi, ys)
    out = cv2.remap(grey, map_x, map_y + dy.astype(np.float32), cv2.INTER_CUBIC,
                    borderMode=cv2.BORDER_CONSTANT, borderValue=255)
    return out, info


# ---- size ------------------------------------------------------------------------------

def rescale(grey, spacing):
    """Scale the page so staff lines are TARGET px apart everywhere.

    `spacing` is [[y, interline], ...] per staff. In a photo taken at a
    slant the far end of the page is smaller: the interline grows down (or
    up) the page. Then each row is scaled by its own factor, vertically and
    horizontally about the middle, which undoes most of the perspective.
    Otherwise (or with too few staves) the page is scaled evenly."""
    h, w = grey.shape
    info = {}
    if spacing and len(spacing) >= 3:
        ys = np.array([a for a, _ in spacing], np.float32)
        ils = np.array([b for _, b in spacing], np.float32)
        b, a = np.polyfit(ys, ils, 1)
        fit = a + b * ys
        good = np.median(np.abs(fit - ils)) < 0.6
        lo_il, hi_il = float(ils.min()), float(ils.max())
        rows = np.clip(a + b * np.arange(h, dtype=np.float32), lo_il * 0.9, hi_il * 1.1)
        spread = (hi_il - lo_il) / float(np.median(ils))
    else:
        good, spread = False, 0.0
        il = float(np.median([b for _, b in spacing])) if spacing else None
        rows = None
    if not good or spread < 0.06:
        il = float(np.median([v for _, v in spacing])) if spacing else None
        if il is None:
            return grey, info
        scale = min(MAX_SCALE, max(1.0, TARGET / il), MAX_SIDE / max(h, w))
        if scale > 1.05:
            grey = cv2.resize(grey, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_CUBIC)
            info['scale'] = round(scale, 2)
        return grey, info
    # Per-row scale; never shrink, never past MAX_SCALE.
    f = np.clip(TARGET / rows, 1.0, MAX_SCALE)
    cum = np.concatenate(([0.0], np.cumsum(f)))  # output y of each input row edge
    H = int(cum[-1])
    W = int(np.ceil(w * f.max()))
    if max(H, W) > MAX_SIDE:
        k = MAX_SIDE / max(H, W)
        f *= k
        cum *= k
        H, W = int(cum[-1]), int(np.ceil(w * f.max()))
    Y = np.arange(H, dtype=np.float32) + 0.5
    src_y = np.interp(Y, cum, np.arange(h + 1, dtype=np.float32)) - 0.5
    fy = np.interp(src_y, np.arange(h, dtype=np.float32), f).astype(np.float32)
    X = np.arange(W, dtype=np.float32) + 0.5
    map_x = (w / 2 + (X[None, :] - W / 2) / fy[:, None] - 0.5).astype(np.float32)
    map_y = np.repeat(src_y[:, None].astype(np.float32), W, axis=1)
    out = cv2.remap(grey, map_x, map_y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=255)
    info['scale'] = [round(float(f.min()), 2), round(float(f.max()), 2)]
    return out, info


# ---- whole page ------------------------------------------------------------------------

def to_grey(img):
    if img.ndim == 2:
        return img
    if img.shape[2] == 4:
        a = img[:, :, 3:4].astype(np.float32) / 255
        img = (img[:, :, :3].astype(np.float32) * a + 255 * (1 - a)).astype(np.uint8)
    return cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)


def needs_help(grey):
    """A photo (or a poor scan) rather than a clean page: staff lines closer
    than Audiveris likes, or paper that is not evenly white."""
    il, _ = spacing((grey < 128).astype(np.uint8))
    if il is None:
        return True, None
    small = cv2.resize(grey, (64, 64), interpolation=cv2.INTER_AREA)
    paper = cv2.dilate(small, np.ones((5, 5), np.uint8))
    uneven = float(np.percentile(paper, 95) - np.percentile(paper, 5))
    return il < TARGET - 3 or uneven > 40, il


def prepare(img):
    """One page → (clean grey page, info dict)."""
    grey = to_grey(img)
    info = {'size': [int(grey.shape[1]), int(grey.shape[0])]}
    grey, cleared = clear_background(grey)
    if cleared:
        info['cleared'] = cleared
    il, _ = spacing((grey < 128).astype(np.uint8))
    il = il or 15.0
    flat, sharp = flatten(grey, il)
    if sharp:
        info['sharpened'] = True
    il2, _ = spacing(binarize(flat))
    if il2:
        il = il2
    info['interline'] = il
    staves = None
    flat, bent = straighten(flat, il)
    if bent:
        staves = bent.pop('spacing', None)
        info.update(bent)
    flat, sized = rescale(flat, staves or [[0, il]])
    info.update(sized)
    return flat, info


# ---- files -----------------------------------------------------------------------------

def pdf_pages(pdf, out_dir):
    """Render a PDF whose pages are photos/scans at their own resolution.
    Returns [] for a PDF with text or vector music (leave those alone)."""
    try:
        lst = subprocess.run(['pdfimages', '-list', pdf], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60).stdout.decode()
        fonts = subprocess.run(['pdffonts', pdf], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60).stdout.decode()
    except Exception:  # noqa: BLE001
        return []
    if len(fonts.strip().splitlines()) > 2:
        return []  # has text: made by notation software, not a photo
    ppi = {}
    for line in lst.splitlines()[2:]:
        f = line.split()
        if len(f) > 13 and f[0].isdigit():
            try:
                ppi.setdefault(int(f[0]), []).append(float(f[12]))
            except ValueError:
                pass
    try:
        info = subprocess.run(['pdfinfo', pdf], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60).stdout.decode()
        pages = int(next(l.split()[1] for l in info.splitlines() if l.startswith('Pages:')))
    except Exception:  # noqa: BLE001
        return []
    if not ppi or sorted(ppi) != list(range(1, pages + 1)):
        return []  # some page is not a picture
    files = []
    for page, values in sorted(ppi.items()):
        res = int(round(max(values)))
        base = os.path.join(out_dir, f'src-{page:02d}')
        subprocess.run(['pdftoppm', '-f', str(page), '-l', str(page), '-r', str(res), '-gray', '-png', '-singlefile', pdf, base],
                       check=True, timeout=120)
        files.append(base + '.png')
    return files


def run(inputs, out_dir):
    """Prepare every page. Returns (list of page PNGs, info) or ([], info)
    when the pages look clean already (then Audiveris gets the original)."""
    os.makedirs(out_dir, exist_ok=True)
    if len(inputs) == 1 and inputs[0].lower().endswith('.pdf'):
        pages = pdf_pages(inputs[0], out_dir)
        if not pages:
            return [], {'skipped': 'vector or text PDF'}
    else:
        pages = inputs
    imgs = [cv2.imread(p, cv2.IMREAD_UNCHANGED) for p in pages]
    if any(i is None for i in imgs):
        return [], {'skipped': 'unreadable image'}
    if imgs and imgs[0].dtype != np.uint8:
        imgs = [(i / 257).astype(np.uint8) for i in imgs]
    verdicts = [needs_help(to_grey(i)) for i in imgs]
    if not any(v for v, _ in verdicts):
        return [], {'skipped': 'clean', 'interline': [il for _, il in verdicts]}
    outs, infos = [], []
    for k, img in enumerate(imgs):
        page, info = prepare(img)
        path = os.path.join(out_dir, f'page-{k + 1:02d}.png')
        cv2.imwrite(path, page)
        outs.append(path)
        infos.append(info)
    return outs, {'pages': infos}


def main():
    if cv2 is None:
        sys.exit('photo.py needs OpenCV (pip install opencv-python-headless)')
    *inputs, out_dir = sys.argv[1:]
    outs, info = run(inputs, out_dir)
    print('PHOTO', json.dumps(info))
    for p in outs:
        print(p)


if __name__ == '__main__':
    main()
