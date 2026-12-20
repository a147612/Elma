#!/usr/bin/env python3
"""Second pass over Audiveris' result: lyrics and chord names.

Audiveris reads notes well, but two kinds of text in piano scores come out
wrong:

* Lyrics printed between the two staves of a piano part are not taken as
  lyrics (Audiveris only looks for lyrics below a part), so they end up as
  loose words, often with Japanese kana misread (カ → 力, ー → 一).
* Chord names with a flat (B♭/F) are read as a kanji ("駒F") or dropped.

This pass reads the page images and the geometry Audiveris saved in its
project file (.omr: staves, measures, and the x position of every beat
"slot"), OCRs the band between the staves and the band above the top staff
with Tesseract, and puts each syllable / chord on the note at the slot
under it. The MusicXML is then rewritten: our lyrics and chord names in,
Audiveris' leftover words out.

  fixup.py <score.mxl> <score.omr> <out.mxl> [--debug dir]
"""
import io
import json
import os
import re
import subprocess
import sys
import zipfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction

try:
    from PIL import Image
    import numpy as np
except ImportError:  # pragma: no cover - checked by the caller
    Image = None
    np = None

KANA = re.compile(r'[぀-ヿ㐀-鿿ｦ-ﾟ]')
# OCR look-alikes inside Japanese lyrics.
LOOKALIKE = str.maketrans({'力': 'カ', '夕': 'タ', '一': 'ー', '—': 'ー', '–': 'ー', '-': 'ー', '卜': 'ト', '口': 'ロ',
                           '工': 'エ', '〈': 'く', '二': 'ニ', '八': 'ハ', '｜': 'ー'})
# Japanese alone reads kana better than jpn+eng (って, not "T") and still
# reads the English words in Japanese lyrics.
LYRIC_LANG = 'jpn'
JP_JUNK = re.compile(r'[^぀-ヿ㐀-鿿ｦ-ﾟ]')
SMALL = {'や': 'ゃ', 'ゆ': 'ゅ', 'よ': 'ょ', 'あ': 'ぁ', 'い': 'ぃ', 'う': 'ぅ', 'え': 'ぇ', 'お': 'ぉ', 'つ': 'っ',
         'ヤ': 'ャ', 'ユ': 'ュ', 'ヨ': 'ョ', 'ア': 'ァ', 'イ': 'ィ', 'ウ': 'ゥ', 'エ': 'ェ', 'オ': 'ォ', 'ツ': 'ッ'}
BIG = {v: k for k, v in SMALL.items()}
MUSIC_WORDS = re.compile(r'^(cresc|dim|decresc|rit|ritard|rall|accel|poco|molto|a|tempo|legato|dolce|espress|sempre|'
                         r'simile|ped|fine|coda|al|d\.?s|d\.?c|mp|mf|pp|ff|p|f|sfz|fp|loco|8va|tr)\.?$', re.I)

# ---- chord names -------------------------------------------------------------------

FLAT = r'(?:b|♭|>|\||l|I|;|!|\}|\))'
CHORD = re.compile(
    r'^([A-G])(' + FLAT + r'|#|♯)?'
    r'(maj7|maj9|M7|M9|m7-5|m7b5|m7\(b5\)|mM7|m6|m7|m9|m11|m|min|dim7|dim|aug|\+|sus4|sus2|7sus4|add9|add2|6|7|9|11|13)?'
    r'(?:\(?(b5|#5|b9|#9|#11|b13|9|11|13)\)?)?'
    r'(?:/([A-G])(' + FLAT + r'|#|♯|H|E)?)?$')  # a small ♯ after the bass reads as H or E
KIND = {
    None: 'major', '': 'major', 'm': 'minor', 'min': 'minor', '7': 'dominant', 'maj7': 'major-seventh', 'M7': 'major-seventh',
    'm7': 'minor-seventh', '6': 'major-sixth', 'm6': 'minor-sixth', '9': 'dominant-ninth', 'maj9': 'major-ninth',
    'M9': 'major-ninth', 'm9': 'minor-ninth', '11': 'dominant-11th', 'm11': 'minor-11th', '13': 'dominant-13th',
    'dim': 'diminished', 'dim7': 'diminished-seventh', 'aug': 'augmented', '+': 'augmented', 'sus4': 'suspended-fourth',
    'sus2': 'suspended-second', '7sus4': 'suspended-fourth', 'add9': 'major', 'add2': 'major', 'm7-5': 'half-diminished',
    'm7b5': 'half-diminished', 'm7(b5)': 'half-diminished', 'mM7': 'major-minor',
}


def alter_of(acc):
    if not acc:
        return 0
    return 1 if acc in ('#', '♯', 'H', 'E') else -1


def parse_chord(text):
    t = text.strip().lstrip('[]|(){}!.,:;\'"‘’`').replace('°', 'dim')
    m = CHORD.match(t)
    if not m:
        return None
    root, racc, kind, ext, bass, bacc = m.groups()
    # A lone "b"/"l" after the root is a flat; "Bb" is B♭, never B + b.
    suffix = (kind or '') + (f'({ext})' if ext else '')
    return {'root': root, 'alter': alter_of(racc), 'kind': KIND.get(kind, 'major'), 'text': suffix,
            'bass': bass, 'bass_alter': alter_of(bacc)}


def chord_label(c):
    acc = {1: '♯', -1: '♭', 0: ''}
    s = c['root'] + acc[c['alter']] + c['text']
    if c['bass']:
        s += '/' + c['bass'] + acc[c['bass_alter']]
    return s


# ---- the Audiveris project file --------------------------------------------------------

def frac(s):
    return Fraction(s) if s else Fraction(0)


def num(v):
    """A coordinate from the .omr: whole pixels, or decimals (staff lines
    Audiveris fitted on a photo)."""
    return int(round(float(v)))


class Sheet:
    def __init__(self, n, root, image):
        self.n = n
        self.image = image
        scale = root.find('scale')
        self.il = num(scale.find('interline').get('main')) if scale is not None else 20
        self.systems = []
        for sy in root.find('page').findall('system'):
            stacks = []
            for st in sy.findall('stack'):
                left, right = num(st.get('left')), num(st.get('right'))
                slots = [(left + num(sl.get('x-offset')), frac(sl.get('time-offset'))) for sl in st.findall('slot')]
                stacks.append({'left': left, 'right': right, 'slots': slots})
            parts = []
            staff_no = {}  # Audiveris staff id → 1-based staff in the part
            for p in sy.findall('part'):
                staves = []
                for s in p.findall('staff'):
                    ys = [num(l.find('point').get('y')) for l in s.find('lines').findall('line')]
                    staves.append({'top': min(ys), 'bottom': max(ys), 'left': num(s.get('left')), 'right': num(s.get('right'))})
                    staff_no[s.get('id')] = len(staves)
                parts.append(staves)
            # Big symbols to blank out before OCR. Not small ones: Audiveris
            # also takes dakuten and kana strokes for dots and accents.
            blank = []
            words = []  # (text, x, y, w, h): every word Audiveris read
            markers = []  # (shape, x, y, w, h): segno, coda… (often not exported)
            heads = []  # (staff in part, x, y, w, h)
            marks = []  # (kind, shape, x, y, w, h): what may be misread text
            sig = sy.find('sig')
            if sig is not None and sig.find('inters') is not None:
                for it in sig.find('inters'):
                    b = it.find('bounds')
                    if b is None:
                        continue
                    box = tuple(num(b.get(k)) for k in ('x', 'y', 'w', 'h'))
                    if it.tag in ('pedal', 'clef') or (it.tag == 'dynamics' and float(it.get('grade') or 0) >= 0.7):
                        # Sure dynamics only: the doubtful ones ("p") are
                        # often a kana or part of a chord name.
                        blank.append(box)
                    elif it.tag == 'head' and it.get('staff') in staff_no:
                        heads.append((staff_no[it.get('staff')],) + box)
                    elif it.tag in ('articulation', 'dynamics', 'caesura', 'breath-mark', 'ornament', 'fermata'):
                        marks.append((it.tag, it.get('shape') or '') + box)
                    elif it.tag == 'word' and it.get('value'):
                        words.append((it.get('value'),) + box)
                    elif it.tag == 'marker':
                        markers.append((it.get('shape') or '',) + box)
            self.systems.append({'stacks': stacks, 'parts': parts, 'blank': blank, 'heads': heads, 'marks': marks,
                                 'words': words, 'markers': markers})


def read_omr(path):
    z = zipfile.ZipFile(path)
    names = [n for n in z.namelist() if re.match(r'sheet#\d+/sheet#\d+\.xml$', n)]
    names.sort(key=lambda n: int(re.search(r'#(\d+)', n).group(1)))
    sheets = []
    for n in names:
        k = int(re.search(r'#(\d+)', n).group(1))
        img_name = f'sheet#{k}/BINARY.png'
        image = Image.open(io.BytesIO(z.read(img_name))).convert('L') if img_name in z.namelist() else None
        sheets.append(Sheet(k, ET.fromstring(z.read(n)), image))
    return sheets


# ---- OCR ------------------------------------------------------------------------------

def clean_band(sheet, system, box, blank=True):
    """Crop a band of the page, without bar lines, stems and note heads."""
    x0, y0, x1, y1 = box
    a = np.array(sheet.image.crop(box)).copy()
    for (bx, by, bw, bh) in (system['blank'] if blank else ()):
        ax0, ay0 = max(0, bx - x0 - 2), max(0, by - y0 - 2)
        ax1, ay1 = min(a.shape[1], bx + bw - x0 + 2), min(a.shape[0], by + bh - y0 + 2)
        if ax1 > ax0 and ay1 > ay0:
            a[ay0:ay1, ax0:ax1] = 255
    dark = a < 128
    tall = dark.sum(axis=0) > a.shape[0] * 0.55
    a[:, tall] = 255
    pad = 30
    out = np.full((a.shape[0] + 2 * pad, a.shape[1] + 2 * pad), 255, dtype=np.uint8)
    out[pad:pad + a.shape[0], pad:pad + a.shape[1]] = a
    return Image.fromarray(out), (x0 - pad, y0 - pad)


def tesseract(img, lang, psm, extra=()):
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    cmd = ['tesseract', 'stdin', 'stdout', '-l', lang, '--psm', str(psm), '-c', 'tessedit_create_tsv=1', *extra]
    # One thread each: we run several at once, and Tesseract's own threads
    # only fight over the cores.
    env = dict(os.environ, OMP_THREAD_LIMIT='1')
    p = subprocess.run(cmd, input=buf.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120, env=env)
    words = []
    for line in p.stdout.decode('utf-8', 'replace').splitlines()[1:]:
        f = line.split('\t')
        if len(f) < 12 or f[0] != '5' or not f[11].strip():
            continue
        words.append({'line': (int(f[2]), int(f[3]), int(f[4])), 'x': int(f[6]), 'y': int(f[7]), 'w': int(f[8]),
                      'h': int(f[9]), 'conf': float(f[10]), 'text': f[11].strip()})
    return words


def runs(mask, gap):
    """[start, end) of the True runs in mask, joining runs closer than gap."""
    out = []
    for x in np.flatnonzero(mask):
        if out and x - out[-1][1] <= gap:
            out[-1][1] = x + 1
        else:
            out.append([x, x + 1])
    return [tuple(r) for r in out]


def label(mask):
    """8-connected blobs: (label image, [(x, y, w, h)] per label 1..n)."""
    lab = np.zeros(mask.shape, dtype=np.int32)
    boxes = []
    hgt, wid = mask.shape
    for y0, x0 in zip(*np.nonzero(mask)):
        if lab[y0, x0]:
            continue
        n = len(boxes) + 1
        lab[y0, x0] = n
        stack = [(y0, x0)]
        xa = xb = x0
        ya = yb = y0
        while stack:
            y, x = stack.pop()
            xa, xb, ya, yb = min(xa, x), max(xb, x), min(ya, y), max(yb, y)
            for yy in (y - 1, y, y + 1):
                if yy < 0 or yy >= hgt:
                    continue
                for xx in (x - 1, x, x + 1):
                    if 0 <= xx < wid and mask[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = n
                        stack.append((yy, xx))
        boxes.append((int(xa), int(ya), int(xb - xa + 1), int(yb - ya + 1)))
    return lab, boxes


def text_boxes(dark, il):
    """Groups of blobs that read as one bit of text: [(x, y, w, h, labels)].

    Blobs side by side on the same line belong together (E, ♭, /, F); blobs
    stacked above each other do not (a volta's "2." over the chord "E♭").
    """
    lab, blobs = label(dark)
    keep = []
    for i, (x, y, w, h) in enumerate(blobs):
        if h > il * 2.5 and w < il * 0.4:
            continue  # bar or bracket line
        if w > il * 3 and h < il * 0.4:
            continue  # bracket top, hairpin, slur
        if w * h < 4:
            continue  # speck
        keep.append(i)
    keep.sort(key=lambda i: blobs[i][0])
    parent = {i: i for i in keep}

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a_i, a in enumerate(keep):
        ax, ay, aw, ah = blobs[a]
        for b in keep[a_i + 1:]:
            bx, by, bw, bh = blobs[b]
            if bx - (ax + aw) > il * 0.9:
                break
            overlap = min(ay + ah, by + bh) - max(ay, by)
            small = min(ah, bh)
            # A dot or the flat's tail: small blobs join what they touch.
            if overlap >= small * 0.5 or (small < il * 0.5 and overlap > 0):
                parent[find(b)] = find(a)
    groups = {}
    for i in keep:
        groups.setdefault(find(i), []).append(i)
    out = []
    for members in groups.values():
        x0 = min(blobs[i][0] for i in members)
        y0 = min(blobs[i][1] for i in members)
        x1 = max(blobs[i][0] + blobs[i][2] for i in members)
        y1 = max(blobs[i][1] + blobs[i][3] for i in members)
        labels = {i + 1 for i in members}
        # A boxed rehearsal letter right before the chord: drop the frame
        # and what is inside it.
        frame = max(members, key=lambda i: blobs[i][3])
        fx, fy, fw, fh = blobs[frame]
        if fh > il and fw > il * 0.8 and fx == x0 and len(members) > 1:
            inner = {i for i in members if blobs[i][0] >= fx and blobs[i][0] + blobs[i][2] <= fx + fw}
            rest = [i for i in members if i not in inner]
            if rest and len(inner) > 1:  # a frame has a letter inside
                labels = {i + 1 for i in rest}
                x0 = min(blobs[i][0] for i in rest)
                y0 = min(blobs[i][1] for i in rest)
                x1 = max(blobs[i][0] + blobs[i][2] for i in rest)
                y1 = max(blobs[i][1] + blobs[i][3] for i in rest)
        h = y1 - y0
        if il * 0.8 <= h <= il * 3 and x1 - x0 >= il * 0.5:
            out.append((x0, y0, x1 - x0, h, labels))
    return out, lab


def read_boxes(img, il):
    """OCR each bit of text in a band as one line: (x, y, w, h, text, conf)."""
    a = np.array(img)
    boxes, lab = text_boxes(a < 128, il)

    def one(b):
        x, y, w, h, labels = b
        # Only the blobs of this group, so a neighbour's edge cannot creep in.
        sub = lab[y:y + h, x:x + w]
        ink = np.isin(sub, list(labels))
        crop = np.full((h + 20, w + 20), 255, dtype=np.uint8)
        crop[10:10 + h, 10:10 + w][ink] = 0
        # Twice the size reads thin flats better (B♭, not B); the plain
        # size is the fallback when that does not give a chord name.
        im = Image.fromarray(crop)
        best = None
        for scale in (2, 1):
            words = tesseract(im.resize((im.width * scale, im.height * scale), Image.LANCZOS) if scale > 1 else im, 'eng', 7)
            if not words:
                continue
            text = ''.join(wd['text'] for wd in words)
            got = (x, y, w, h, text, min(wd['conf'] for wd in words))
            if parse_chord(text):
                return got
            best = best or got
        return best

    with ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        return [r for r in pool.map(one, boxes) if r]


# ---- MusicXML -----------------------------------------------------------------------------

class Measure:
    """Onsets of the notes in one MusicXML measure."""

    def __init__(self, el, divisions, time):
        self.el = el
        self.notes = []  # (onset in whole notes, staff, note element, is a chord member)
        self.directions = []  # (onset, direction element)
        self.ends = {}  # (staff, voice) → where its last note ends, in whole notes
        pos = 0
        last_onset = 0
        for c in list(el):
            if c.tag == 'attributes':
                if c.find('divisions') is not None:
                    divisions = int(c.find('divisions').text)
                t = c.find('time')
                if t is not None and t.find('beats') is not None and t.find('beat-type') is not None:
                    try:
                        time = Fraction(int(t.find('beats').text), int(t.find('beat-type').text))
                    except ValueError:
                        pass
            elif c.tag == 'backup':
                pos -= int(c.find('duration').text)
            elif c.tag == 'forward':
                pos += int(c.find('duration').text)
            elif c.tag == 'direction':
                self.directions.append((Fraction(pos, divisions * 4), c))
            elif c.tag == 'note':
                dur = int(c.find('duration').text) if c.find('duration') is not None else 0
                is_chord = c.find('chord') is not None
                onset = last_onset if is_chord else pos
                staff = int(c.find('staff').text) if c.find('staff') is not None else 1
                if c.find('grace') is None:
                    self.notes.append((Fraction(onset, divisions * 4), staff, c, is_chord))
                    key = (staff, c.findtext('voice') or '1')
                    self.ends[key] = max(self.ends.get(key, 0), Fraction(onset + dur, divisions * 4))
                if not is_chord:
                    last_onset = pos
                    pos += dur
        self.divisions = divisions
        self.time = time

    def first_note(self, onset, staff=None, sounding=True):
        best = None
        for (t, st, el, chord) in self.notes:
            if t != onset or (staff is not None and st != staff) or chord:
                continue
            if sounding and el.find('rest') is not None:
                continue
            best = el
            break
        return best

    def onsets(self, staff=None, sounding=True):
        return {t for (t, st, el, chord) in self.notes
                if (staff is None or st == staff) and not chord and (not sounding or el.find('rest') is None)}


def measures_of(root):
    part = root.find('part')
    out = []
    divisions = 1
    time = Fraction(1)
    for m in part.findall('measure'):
        mm = Measure(m, divisions, time)
        divisions, time = mm.divisions, mm.time
        out.append(mm)
    return out


# ---- lyrics -------------------------------------------------------------------------------

def lyric_tokens(words, base, height_hint):
    """OCR words of one text line → syllables with an x position (page px)."""
    chars = []
    for w in words:
        text = w['text']
        if KANA.search(text):
            text = JP_JUNK.sub('', text.translate(LOOKALIKE))
            # The same kana read twice, once as katakana: かゼぜ → かぜ.
            text = re.sub(r'([ァ-ヶ])([ぁ-ゖ])', lambda mm: mm.group(2) if ord(mm.group(1)) - 0x60 == ord(mm.group(2)) else mm.group(0), text)
            text = re.sub(r'([ぁ-ゖ])([ァ-ヶ])', lambda mm: mm.group(1) if ord(mm.group(2)) - 0x60 == ord(mm.group(1)) else mm.group(0), text)
            if not text:
                continue
            n = len(text)
            for i, ch in enumerate(text):
                cx = base[0] + w['x'] + (i + 0.5) * w['w'] / n
                chars.append({'t': ch, 'x': cx, 'x0': cx - w['w'] / n / 2, 'x1': cx + w['w'] / n / 2, 'conf': w['conf'], 'jp': True})
        else:
            word = re.sub(r'[^A-Za-z\'’!?,.]', '', text.replace('0', 'O'))
            if len(word) < 1 or MUSIC_WORDS.match(word) or w['conf'] < 40:
                continue
            extend = bool(re.search(r'_{2,}|[-ー一]{2,}$', text))
            if len(word) == 1 and word not in ('I', 'a', 'A', 'O', 'Oh'):
                continue
            chars.append({'t': word, 'x': base[0] + w['x'] + min(w['w'], height_hint * 2.2) / 2,
                          'x0': base[0] + w['x'], 'x1': base[0] + w['x'] + w['w'], 'conf': w['conf'], 'jp': False,
                          'extend': extend})
    chars.sort(key=lambda c: c['x'])
    # The same kana read twice side by side, once as katakana: ゼぜ → ぜ.
    dedup = []
    for c in chars:
        if dedup and c['jp'] and dedup[-1]['jp'] and len(c['t']) == 1 and len(dedup[-1]['t']) == 1:
            a, b = dedup[-1]['t'], c['t']
            if ord(a) - 0x60 == ord(b) or ord(b) - 0x60 == ord(a):
                keep = a if 'ぁ' <= a <= 'ゖ' else b
                dedup[-1] = dict(dedup[-1] if keep == a else c, x0=min(dedup[-1]['x0'], c['x0']), x1=max(dedup[-1]['x1'], c['x1']))
                dedup[-1]['x'] = (dedup[-1]['x0'] + dedup[-1]['x1']) / 2
                continue
        dedup.append(c)
    chars = dedup
    # Glue a small kana (ょ, っ…) to the syllable right before it: ちょ, ーっ.
    out = []
    for c in chars:
        if out and c['jp'] and out[-1]['jp'] and c['t'] in SMALL.values() and c['x0'] - out[-1]['x1'] < height_hint * 0.6:
            out[-1]['t'] += c['t']
            out[-1]['x1'] = c['x1']
            continue
        c = dict(c)
        if c['jp'] and c['t'][0] in BIG and c['t'][0] not in 'っッ':
            # No syllable starts with a small kana: Tesseract reads a lone
            # よ as ょ when nothing comes before it.
            c['t'] = BIG[c['t'][0]] + c['t'][1:]
        out.append(c)
    out = [c for c in out if c['t'] and (c['conf'] >= 35 or c['jp'] and c['conf'] >= 20)]
    # Slurs, ties and hairpins crossing the band read as runs of "ー": a real
    # "ー" (hold the vowel) stands alone between syllables.
    keep = []
    i = 0
    while i < len(out):
        j = i
        while j < len(out) and out[j]['t'] == 'ー':
            j += 1
        if j - i >= 3:
            i = j
            continue
        keep.extend(out[i:max(j, i + 1)])
        i = max(j, i + 1)
    return keep


def place(stacks, x, allowed):
    """Measure index (in this system) and slot time nearest to x."""
    for k, st in enumerate(stacks):
        if st['left'] - 4 <= x < st['right']:
            cands = [(abs(sx - x), t) for (sx, t) in st['slots'] if t in allowed(k)]
            if not cands:
                return None
            cands.sort()
            return k, cands[0][1], cands[0][0]
    return None


def median(xs, default):
    xs = sorted(xs)
    return xs[len(xs) // 2] if xs else default


def lyric_lines_of(bands, debug=None):
    """Text lines read between the staves → verse lines of placed syllables.

    Returns ([(offset below staff in interlines, [(measure idx, onset, text, extend)])],
    verse number of an offset, number of verses).
    """
    # The size of the lyric text: what most kana read with confidence are.
    gh = median([w['h'] for b in bands for w in b['words']
                 if KANA.search(w['text']) and w['conf'] >= 60 and w['text'].strip('ー一-')], 0)
    if not gh:
        return [], None, 0, {}
    lines = []  # (offset, placed, real tokens, system, word boxes)
    for b in bands:
        il = b['il']
        rows = {}
        for w in b['words']:
            # Note heads, stems and ledger lines read as tall "text". Short
            # is fine for kana (い, っ, ー), not for Latin letters.
            if KANA.search(w['text']):
                if w['h'] > gh * 1.8:  # ょ and っ come with a tall box
                    continue
            elif not (gh * 0.55 <= w['h'] <= gh * 1.4):
                continue
            rows.setdefault(w['line'], []).append(w)
        for ws in rows.values():
            hs = [w['h'] for w in ws if w['text'].translate(LOOKALIKE).strip('ー')]
            h = median(hs, gh)
            if not (gh * 0.75 <= h <= gh * 1.3):
                continue
            yc = b['base'][1] + sum(w['y'] + w['h'] / 2 for w in ws) / len(ws)
            toks = lyric_tokens(ws, b['base'], h)
            placed = []
            for c in toks:
                p = place(b['sy']['stacks'], c['x'], b['allowed'])
                if p and p[2] < il * 3:
                    placed.append((b['first'] + p[0], p[1], c['t'], c.get('extend', False)))
            real = sum(1 for c in toks if (c['jp'] and c['t'].strip('ー')) or (not c['jp'] and len(c['t']) > 1))
            if real and placed:
                off = (yc - b['staff_bottom']) / il
                boxes = [(b['base'][0] + w['x'], b['base'][1] + w['y'], w['w'], w['h']) for w in ws]
                lines.append((off, placed, real, id(b['sy']), boxes))
                if debug:
                    print(f"line p{b['sh'].n} m{b['first'] + 1} off={off:.2f} h={h} "
                          + ''.join(t for (_, _, t, _) in placed), file=sys.stderr)

    # Verses: lines at the same distance below the staff are the same verse.
    # A real verse line comes back system after system; junk read from notes
    # poking into the band makes a few short lines at other distances.
    offsets = sorted(o for (o, _, real, _, _) in lines if real >= 2)
    clusters = []
    for o in offsets:
        if clusters and o - clusters[-1][-1] < 1.2:
            clusters[-1].append(o)
        else:
            clusters.append([o])
    size = [sum(len(pl) for (o, pl, real, _, _) in lines if real >= 2 and cl[0] <= o <= cl[-1]) for cl in clusters]
    if debug:
        print('clusters', [(round(cl[0], 2), round(cl[-1], 2), n) for cl, n in zip(clusters, size)], file=sys.stderr)
    big = max(size) if size else 0
    clusters = [cl for cl, n in zip(clusters, size) if n >= max(8, big * 0.2)]

    def verse_of(o):
        best = None
        for i, cl in enumerate(clusters):
            d = 0 if cl[0] <= o <= cl[-1] else min(abs(o - cl[0]), abs(o - cl[-1]))
            if d <= 0.6 and (best is None or d < best[0]):
                best = (d, i + 1)
        return best and best[1]

    # A lone syllable (a pickup at the end of a line) counts when it sits at
    # a verse's height.
    kept = [(o, pl) for (o, pl, _, _, _) in lines if verse_of(o)]
    boxes = {}
    for (o, _, _, sid, bx) in lines:
        if verse_of(o):
            boxes.setdefault(sid, []).extend(bx)
    return kept, verse_of, len(clusters), boxes


# ---- rhythm: augmentation dots Audiveris did not see ----------------------------------

def components(mask):
    """Bounding boxes and pixel counts of the 8-connected blobs in a small mask."""
    seen = np.zeros_like(mask, dtype=bool)
    out = []
    hgt, wid = mask.shape
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        stack = [(y0, x0)]
        seen[y0, x0] = True
        ys, xs = [], []
        while stack:
            y, x = stack.pop()
            ys.append(y)
            xs.append(x)
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < hgt and 0 <= xx < wid and mask[yy, xx] and not seen[yy, xx]:
                        seen[yy, xx] = True
                        stack.append((yy, xx))
        out.append((min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1, len(xs)))
    return out


def has_dot(image, head, il):
    """Is there an augmentation dot right after this note head?"""
    _, x, y, w, h = head
    cy = y + h / 2
    box = (int(x + w + il * 0.1), int(cy - il * 0.95), int(x + w + il * 1.5), int(cy + il * 0.6))
    a = np.array(image.crop(box)) < 128
    if a.size == 0:
        return False
    # Staff and ledger lines run across the whole window.
    a[a.mean(axis=1) > 0.6, :] = False
    for (bx, by, bw, bh, n) in components(a):
        if il * 0.2 <= bw <= il * 0.75 and il * 0.2 <= bh <= il * 0.75 and n >= bw * bh * 0.5:
            # A dot stands alone: nothing touches it on the window's edge.
            if bx > 0 and by > 0 and bx + bw < a.shape[1] and by + bh < a.shape[0]:
                return True
    return False


def repair_dots(placed_systems, measures):
    """A voice that comes up short by half of one of its notes, with a dot
    printed after that note: give the note its dot. Returns measure numbers."""
    fixed = []
    for (sh, sy, k, mi) in placed_systems:
        m = measures[mi]
        if sh.image is None:
            continue
        stack = sy['stacks'][k]
        for (staff, voice), end in list(m.ends.items()):
            d = m.time - end
            if d <= 0 or end <= 0:
                continue
            cands = []
            for (t, st, el, chord) in m.notes:
                if st != staff or chord or (el.findtext('voice') or '1') != voice:
                    continue
                if el.find('rest') is not None or el.find('dot') is not None or el.find('time-modification') is not None:
                    continue
                dur = Fraction(int(el.findtext('duration') or 0), m.divisions * 4)
                if dur != 2 * d:
                    continue
                xs = [sx for (sx, stt) in stack['slots'] if stt == t]
                if not xs:
                    continue
                heads = [hd for hd in sy['heads'] if hd[0] == staff and abs(hd[1] + hd[3] / 2 - xs[0]) < sh.il * 1.5]
                if heads and any(has_dot(sh.image, hd, sh.il) for hd in heads):
                    cands.append(el)
            if len(cands) == 1 and add_dot(m, cands[0]):
                fixed.append(mi + 1)
                # The slip that hid the dot also shifted the other hand.
                m.__init__(m.el, m.divisions, m.time)
                for other in {st for (st, v) in m.ends} - {staff}:
                    merge_staff(m, other, stack['slots'])
                break
    return fixed


def merge_staff(m, staff, slot_x):
    """A staff split into voices by a timing slip (its notes add up to exactly
    one measure, yet sit in two voices that overlap): play its notes one after
    the other, in the order they are printed. Returns True if it changed."""
    kids = list(m.el)
    onset = {id(el): t for (t, st, el, chord) in m.notes}
    first = next((i for i, c in enumerate(kids) if c.tag == 'note' and int(c.findtext('staff') or 1) == staff), None)
    if first is None:
        return False
    b = max((i for i, c in enumerate(kids[:first]) if c.tag == 'backup'), default=None)
    if b is None:
        return False
    tail = kids[b + 1:]
    groups = []  # [x, order, attached elements, notes]
    pending = []
    ending = []  # the right bar line stays last
    for c in tail:
        if c.tag == 'note':
            if int(c.findtext('staff') or 1) != staff or c.find('grace') is not None:
                return False
            if c.find('chord') is not None and groups:
                groups[-1][3].append(c)
                continue
            t = onset.get(id(c))
            xs = [x for (x, st) in slot_x if st == t]
            if t is None or not xs:
                return False
            groups.append([xs[0], len(groups), pending, [c]])
            pending = []
        elif c.tag in ('backup', 'forward'):
            continue
        elif c.tag in ('direction', 'harmony'):
            pending.append(c)
        elif c.tag == 'barline':
            ending.append(c)
        else:
            return False
    voices = {g[3][0].findtext('voice') for g in groups}
    total = Fraction(sum(int(g[3][0].findtext('duration') or 0) for g in groups), m.divisions * 4)
    if len(voices) < 2 or total != m.time or pending:
        return False
    # The backup before the staff must lead to the start of the measure.
    pos = 0
    for c in kids[:b + 1]:
        if c.tag == 'backup':
            pos -= int(c.findtext('duration'))
        elif c.tag == 'forward':
            pos += int(c.findtext('duration'))
        elif c.tag == 'note' and c.find('chord') is None and c.find('grace') is None:
            pos += int(c.findtext('duration') or 0)
    if pos != 0:
        return False
    groups.sort(key=lambda g: (g[0], g[1]))
    voice = groups[0][3][0].findtext('voice')
    for c in tail:
        m.el.remove(c)
    for (_, _, attached, notes) in groups:
        for c in attached:
            m.el.append(c)
        for n in notes:
            if n.find('voice') is not None:
                n.find('voice').text = voice
            m.el.append(n)
    for c in ending:
        m.el.append(c)
    m.__init__(m.el, m.divisions, m.time)
    return True


def add_dot(m, note):
    """Dot a note (and the rest of its chord); move later voices along."""
    kids = list(m.el)
    i = kids.index(note)
    dur = int(note.findtext('duration'))
    if dur % 2:
        return False  # would need finer divisions; leave it to the player
    extra = dur // 2
    group = [note]
    for c in kids[i + 1:]:
        if c.tag == 'note' and c.find('chord') is not None:
            group.append(c)
        else:
            break
    for n in group:
        n.find('duration').text = str(dur + extra)
        ty = n.find('type')
        dot = ET.Element('dot')
        if ty is not None:
            n.insert(list(n).index(ty) + 1, dot)
        else:
            n.append(dot)
    # The next backup goes back to the start of the measure for the next voice.
    for c in kids[i + len(group):]:
        if c.tag == 'backup':
            c.find('duration').text = str(int(c.find('duration').text) + extra)
            break
    return True


# ---- notation marks that are really text ---------------------------------------------

ARTICULATION = {'TENUTO': 'tenuto', 'STACCATO': 'staccato', 'STACCATISSIMO': 'staccatissimo', 'ACCENT': 'accent',
                'MARCATO': 'strong-accent', 'CAESURA': 'caesura', 'BREATH_MARK': 'breath-mark',
                'TR': 'trill-mark', 'FERMATA': 'fermata', 'FERMATA_BELOW': 'fermata'}


def drop_misread_marks(sy, first, measures, boxes, il):
    """Audiveris reads kana strokes (ー, dakuten) and chord letters as tenuto,
    staccato, accents or dynamics. Drop the marks that sit inside text we read."""
    n = 0
    staves = sy['parts'][0] if sy['parts'] else []
    pad = il * 0.3
    for (kind, shape, x, y, w, h) in sy['marks']:
        cx, cy = x + w / 2, y + h / 2
        if not any(bx - pad <= cx <= bx + bw + pad and by - pad <= cy <= by + bh + pad for (bx, by, bw, bh) in boxes):
            continue
        k = next((k for k, st in enumerate(sy['stacks']) if st['left'] - 4 <= cx < st['right']), None)
        if k is None:
            continue
        m = measures[first + k]
        slots = sy['stacks'][k]['slots']
        t = min(slots, key=lambda sl: abs(sl[0] - cx))[1] if slots else 0
        staff = 2 if len(staves) >= 2 and cy > (staves[0]['bottom'] + staves[1]['top']) / 2 else 1
        if kind == 'dynamics':
            tag = shape.replace('DYNAMICS_', '').lower()
            cands = [(abs(o - t), d) for (o, d) in m.directions
                     if any(c.tag == tag for dy in d.iter('dynamics') for c in dy) and d in list(m.el)]
            if cands:
                m.el.remove(min(cands, key=lambda c: c[0])[1])
                n += 1
            continue
        tag = ARTICULATION.get(shape)
        if not tag:
            continue
        cands = []
        for (o, st, el, chord) in m.notes:
            if st != staff:
                continue
            for arts in list(el.iter('articulations')) + list(el.iter('ornaments')) + list(el.iter('notations')):
                for a in arts:
                    if a.tag == tag:
                        cands.append((abs(o - t), el, arts, a))
        if cands:
            _, el, arts, a = min(cands, key=lambda c: c[0])
            arts.remove(a)
            nots = el.find('notations')
            if arts is not nots and len(arts) == 0 and nots is not None:
                nots.remove(arts)
            if nots is not None and len(nots) == 0:
                el.remove(nots)
            n += 1
    return n


# ---- jumps: segno, coda, D.S., D.C., Fine -----------------------------------------------
#
# Audiveris 5.11 rarely exports them (here: a coda it saw but did not write,
# a "D.S." it read as a loose word, a segno it missed). Without them the
# piece plays straight through, so look for them ourselves: the 𝄋 and 𝄌
# signs by their shape, the words by OCR or Audiveris' own reading.

JUMP_WORDS = [
    (re.compile(r'^\s*to\s*coda', re.I), 'tocoda'),
    (re.compile(r'^\s*to\s*[Φ⊕Ф]?\s*$', re.I), 'to'),
    (re.compile(r'^\s*(D\.\s*S\.?|DS\.|Dal\s*Segno)', re.I), 'ds'),
    (re.compile(r'^\s*(D\.\s*C\.?|DC\.|Da\s*Capo)', re.I), 'dc'),
    (re.compile(r'^\s*Fine\.?\s*$', re.I), 'fine'),
    (re.compile(r'^\s*[Φ⊕Ф]?\s*Coda\s*$', re.I), 'coda-word'),
]


def jump_word(text):
    t = text.strip()
    for rx, kind in JUMP_WORDS:
        if rx.search(t):
            if kind in ('ds', 'dc'):
                al = 'coda' if re.search(r'coda', t, re.I) else 'fine' if re.search(r'fine', t, re.I) else None
                return kind, al
            return kind, None
    return None, None


def holes(comp):
    """Sizes of the background areas a blob encloses (4-connected)."""
    h, w = comp.shape
    bg = np.ones((h + 2, w + 2), bool)
    bg[1:-1, 1:-1] = ~comp
    lab = np.zeros(bg.shape, np.int32)
    out = []
    n = 0
    for y0, x0 in zip(*np.nonzero(bg)):
        if lab[y0, x0]:
            continue
        n += 1
        lab[y0, x0] = n
        stack = [(y0, x0)]
        size = 0
        edge = False
        while stack:
            y, x = stack.pop()
            size += 1
            if y in (0, h + 1) or x in (0, w + 1):
                edge = True
            for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= yy < h + 2 and 0 <= xx < w + 2 and bg[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = n
                    stack.append((yy, xx))
        if not edge:
            out.append(size)
    return out


def jump_signs(sheet, sy):
    """𝄋 and 𝄌 above the top staff: [(kind, x, y, w, h)] in page pixels."""
    il = sheet.il
    staff = sy['parts'][0][0]
    x0, x1 = max(0, staff['left'] - 3 * il), staff['right']
    y0, y1 = max(0, staff['top'] - 9 * il), staff['top'] - il // 3
    if y1 - y0 < il * 2:
        return []
    a = np.array(sheet.image.crop((x0, y0, x1, y1))) < 128
    lab, boxes = label(a)
    heads = [(hx - x0, hy - y0, hw, hh) for (_, hx, hy, hw, hh) in sy['heads']]

    def on_head(x, y, w, h):
        return any(x < hx + hw and hx < x + w and y < hy + hh and hy < y + h for (hx, hy, hw, hh) in heads)

    out = []
    for k, (x, y, w, h) in enumerate(boxes, 1):
        if not (1.5 * il <= h <= 3.6 * il and 0.9 * il <= w <= 3.6 * il) or on_head(x, y, w, h):
            continue
        comp = lab[y:y + h, x:x + w] == k
        hs = [z for z in holes(comp) if z >= 0.02 * il * il]
        if len(hs) >= 4 and 0.7 <= w / h <= 1.35 and max(hs) <= 4 * min(hs):
            # A circle crossed by two lines: four closed quarters.
            out.append(('coda', x0 + x, y0 + y, w, h))
            continue
        if len(hs) <= 2 and 0.5 <= w / h <= 1.0:
            # An S crossed by a slash, a dot on each side.
            cx, cy = x + w / 2, y + h / 2
            dots = [(bx, by, bw, bh) for (bx, by, bw, bh) in boxes
                    if 0.15 * il <= bw <= 0.7 * il and 0.15 * il <= bh <= 0.7 * il and 0.5 <= bw / bh <= 2
                    and y <= by + bh / 2 <= y + h and x - 0.8 * il <= bx + bw and bx <= x + w + 0.8 * il]
            left = [d for d in dots if d[0] + d[2] / 2 < cx - w * 0.15]
            right = [d for d in dots if d[0] + d[2] / 2 > cx + w * 0.15]
            if len(left) == 1 and len(right) == 1 and abs((left[0][1] + left[0][3] / 2) - cy) < h * 0.4 and abs((right[0][1] + right[0][3] / 2) - cy) < h * 0.4:
                out.append(('segno', x0 + x, y0 + y, w, h))
    return out


def measure_at(sy, first, x, il, where):
    """Index of the measure a mark at page x belongs to. A mark that belongs at
    the start of a measure (𝄋, 𝄌) sits over the bar line before it, one that
    belongs at the end (To Coda, D.S.) can reach just past the bar line after."""
    stacks = sy['stacks']
    for k, st in enumerate(stacks):
        if x < st['right']:
            if where == 'start' and k + 1 < len(stacks) and st['right'] - x < il * 1.5:
                return first + k + 1
            if where == 'end' and k > 0 and x - st['left'] < il:
                return first + k - 1
            return first + k
    return first + len(stacks) - 1


def find_jumps(systems, texts):
    """{'segno': mi, 'coda': mi, 'tocoda': mi, 'ds': (mi, al), 'dc': (mi, al), 'fine': mi} from signs and words.

    texts: [(sheet, system, first, text, x, y, w, h)] read by our OCR.
    """
    signs = []  # (order, kind, mi, sheet, x, y, w, h)
    words = []  # (order, kind, al, mi, sheet, x, y, w, h)
    for order, (sh, sy, first) in enumerate(systems):
        il = sh.il
        found = jump_signs(sh, sy)
        for (shape, x, y, w, h) in sy['markers']:
            kind = {'CODA': 'coda', 'SEGNO': 'segno'}.get(shape)
            if kind and not any(abs(x - fx) < il and abs(y - fy) < il for (_, fx, fy, _, _) in found):
                found.append((kind, x, y, w, h))
        for (kind, x, y, w, h) in found:
            signs.append((order, kind, measure_at(sy, first, x + w / 2, il, 'start'), sh, x, y, w, h))
        seen = []
        for (text, x, y, w, h) in sy['words']:
            kind, al = jump_word(text)
            if kind:
                seen.append((x, y))
                words.append((order, kind, al, measure_at(sy, first, x + w / 2, il, 'start' if kind == 'coda-word' else 'end'), sh, x, y, w, h))
    for (sh, sy, first, text, x, y, w, h) in texts:
        kind, al = jump_word(text)
        if kind and not any(o_sh is sh and abs(x - wx) < sh.il * 2 and abs(y - wy) < sh.il for (_, _, _, _, o_sh, wx, wy, _, _) in words):
            words.append((systems.index((sh, sy, first)), kind, al, measure_at(sy, first, x + w / 2, sh.il, 'start' if kind == 'coda-word' else 'end'), sh, x, y, w, h))

    def near(sign, word, side):
        _, _, _, ssh, sx, sy_, sw, sh_ = sign
        _, _, _, _, wsh, wx, wy, ww, wh = word
        if ssh is not wsh or abs((sy_ + sh_ / 2) - (wy + wh / 2)) > ssh.il * 2:
            return False
        gap = (sx - (wx + ww)) if side == 'left' else (wx - (sx + sw))
        return -ssh.il <= gap <= ssh.il * 3

    out = {}
    codas = [s for s in signs if s[1] == 'coda']
    to_codas = []
    targets = []
    for c in codas:
        if any(w[1] in ('to', 'tocoda') and near(c, w, 'left') for w in words):
            to_codas.append(c)
        elif any(w[1] == 'coda-word' and near(c, w, 'right') for w in words):
            targets.append(c)
    rest = [c for c in codas if c not in to_codas and c not in targets]
    rest.sort(key=lambda c: (c[0], c[4]))
    if not to_codas and len(rest) >= 2:
        to_codas.append(rest.pop(0))
    if not targets and rest:
        targets.append(rest.pop())
    for w in words:
        if w[1] == 'tocoda' and not to_codas:
            to_codas.append(w)
        if w[1] == 'coda-word' and not targets:
            targets.append(w)
    segnos = [s for s in signs if s[1] == 'segno']
    ds = [w for w in words if w[1] == 'ds']
    dc = [w for w in words if w[1] == 'dc']
    fine = [w for w in words if w[1] == 'fine']
    if segnos and ds:
        out['segno'] = segnos[0][2]
        out['ds'] = (ds[0][3], ds[0][2])
    elif dc:
        out['dc'] = (dc[0][3], dc[0][2])
    if 'ds' in out or 'dc' in out:
        jump_at = (out.get('ds') or out.get('dc'))[0]
        if to_codas and targets:
            tc = min(to_codas, key=lambda c: (c[0], c[4]))
            tc_mi = tc[2] if len(tc) == 8 else tc[3]
            tg = [t for t in targets if (t[2] if len(t) == 8 else t[3]) > tc_mi]
            if tg:
                out['tocoda'] = tc_mi
                out['coda'] = tg[0][2] if len(tg[0]) == 8 else tg[0][3]
        if fine and 'tocoda' not in out:
            out['fine'] = fine[0][3]
    return out


def write_jumps(measures, jumps):
    """MusicXML directions with <sound> jumps, the way notation programs write them."""
    def direction(kids, sound):
        d = ET.Element('direction', {'placement': 'above'})
        for k in kids:
            dt = ET.SubElement(d, 'direction-type')
            dt.append(k)
        ET.SubElement(d, 'staff').text = '1'
        ET.SubElement(d, 'sound', sound)
        return d

    def words(text):
        w = ET.Element('words')
        w.text = text
        return w

    def at_start(m, d):
        kids = list(m.el)
        i = next((k for k, c in enumerate(kids) if c.tag in ('note', 'harmony', 'direction', 'backup', 'forward')), len(kids))
        m.el.insert(i, d)

    def at_end(m, d):
        kids = list(m.el)
        i = next((k for k, c in enumerate(kids) if c.tag == 'barline' and c.get('location') == 'right'), len(kids))
        m.el.insert(i, d)

    # What Audiveris left as loose words ("D.S.") goes; ours replace it.
    for m in measures:
        for d in list(m.el.findall('direction')):
            text = ''.join(w.text or '' for w in d.iter('words'))
            if text and jump_word(text)[0]:
                m.el.remove(d)
    al = 'coda' if 'tocoda' in jumps else 'fine' if 'fine' in jumps else None
    suffix = {'coda': ' al Coda', 'fine': ' al Fine', None: ''}[al]
    if 'segno' in jumps:
        at_start(measures[jumps['segno']], direction([ET.Element('segno')], {'segno': 'segno'}))
    if 'coda' in jumps:
        at_start(measures[jumps['coda']], direction([ET.Element('coda')], {'coda': 'coda'}))
    if 'tocoda' in jumps:
        at_end(measures[jumps['tocoda']], direction([words('To Coda')], {'tocoda': 'coda'}))
    if 'fine' in jumps:
        at_end(measures[jumps['fine']], direction([words('Fine')], {'fine': 'yes'}))
    if 'ds' in jumps:
        at_end(measures[jumps['ds'][0]], direction([words('D.S.' + suffix)], {'dalsegno': 'segno'}))
    if 'dc' in jumps:
        at_end(measures[jumps['dc'][0]], direction([words('D.C.' + suffix)], {'dacapo': 'yes'}))
    return {k: (v[0] if isinstance(v, tuple) else v) + 1 for k, v in jumps.items()}


def join_endings(measures):
    """A first ending whose bracket breaks across lines comes back as two:
    "1." over its first measure only, then an unnumbered bracket with the
    closing hook over its last one, which Audiveris also calls 1. Between them
    no repeat sign and no other ending: make them one ending again (else the
    second time through would play the measures in between)."""
    def ending(m, side):
        for b in m.el.findall('barline'):
            if b.get('location', 'right') == side:
                e = b.find('ending')
                if e is not None:
                    return b, e
        return None, None

    joined = []
    i = 0
    while i < len(measures):
        _, e = ending(measures[i], 'left')
        if e is None or e.get('type') != 'start':
            i += 1
            continue
        rb, re_ = ending(measures[i], 'right')
        if re_ is not None and re_.get('type') == 'stop':
            i += 1
            continue
        num = e.get('number')
        j = i + 1
        ok = False
        while j < len(measures):
            m = measures[j]
            if any(b.find('repeat') is not None for b in m.el.findall('barline')) and ending(m, 'left')[1] is None:
                break
            le = ending(m, 'left')[1]
            if le is not None:
                ok = le.get('type') == 'start' and le.get('number') == num
                break
            j += 1
        if ok:
            # Drop the break after the first part and the restart of the second.
            if re_ is not None:
                rb.remove(re_)
            lb, le = ending(measures[j], 'left')
            lb.remove(le)
            for b in (rb, lb):
                if b is not None and len(b) == 1 and b.find('bar-style') is not None and b.find('bar-style').text == 'regular':
                    for m in (measures[i], measures[j]):
                        if b in list(m.el):
                            m.el.remove(b)
            joined.append((i + 1, j + 1))
            i = j + 1
        else:
            i += 1
    return joined


def fix(mxl_path, omr_path, out_path, debug=None):
    sheets = read_omr(omr_path)
    zin = zipfile.ZipFile(mxl_path)
    xml_name = next(n for n in zin.namelist() if n.endswith('.xml') and not n.startswith('META-INF'))
    root = ET.fromstring(zin.read(xml_name))
    measures = measures_of(root)

    # Global measure index of each system's first stack.
    systems = []
    idx = 0
    for sh in sheets:
        for sy in sh.systems:
            systems.append((sh, sy, idx))
            idx += len(sy['stacks'])
    if idx != len(measures):
        print(f'fixup: {idx} measures in the project, {len(measures)} in MusicXML; skipping', flush=True)
        return False

    # Rhythm first: dots Audiveris missed. Then put each slot (a beat
    # position on the page) at the time its notes have now.
    before = {id(el): t for m in measures for (t, st, el, chord) in m.notes}
    placed = [(sh, sy, k, first + k) for (sh, sy, first) in systems for k in range(len(sy['stacks']))]
    dots = repair_dots(placed, measures)
    if dots:
        measures = measures_of(root)
        for (sh, sy, k, mi) in placed:
            if mi + 1 not in dots:
                continue
            now = {}
            for (t, st, el, chord) in measures[mi].notes:
                if id(el) in before:
                    now.setdefault((before[id(el)], st), t)
            stack = sy['stacks'][k]
            stack['slots'] = [(x, now.get((t, 1), now.get((t, 2), t))) for (x, t) in stack['slots']]

    bands = []
    tempos = []  # (measure idx, quarter notes per minute)
    chords = []  # (measure idx, onset, chord)
    chord_boxes = {}
    texts = []  # (sheet, system, first, text, x, y, w, h): every bit of text read above the staves
    for (sh, sy, first) in systems:
        if sh.image is None or not sy['parts'] or not sy['stacks']:
            continue
        il = sh.il
        staves = sy['parts'][0]
        left = min(s['left'] for s in staves)
        right = max(s['right'] for s in staves)
        top = staves[0]['top']

        def allowed_for(staff, first=first):
            def f(k):
                return measures[first + k].onsets(staff)
            return f

        # Lyrics: between the two staves of a piano part. Read now, sorted
        # out below once the size of the lyric text is known.
        if len(staves) >= 2:
            y0 = staves[0]['bottom'] + int(il * 0.4)
            y1 = staves[1]['top'] - int(il * 0.3)
            if y1 - y0 > il * 1.2:
                img, base = clean_band(sh, sy, (left, y0, right, y1))
                if debug:
                    img.save(os.path.join(debug, f'lyr-p{sh.n}-y{y0}.png'))
                bands.append({'sh': sh, 'sy': sy, 'first': first, 'staff_bottom': staves[0]['bottom'], 'il': il,
                              'base': base, 'img': img, 'allowed': allowed_for(1)})

        # A metronome mark (♩=165) at the start of a line, which Audiveris
        # often drops: it sits above the chord names.
        tb = (max(0, left - il * 2), max(0, top - il * 10), left + il * 25, top - int(il * 1.6))
        timg, tbase = clean_band(sh, sy, tb, blank=False)
        for (bx, by, bw, bh, text, conf) in read_boxes(timg, il):
            texts.append((sh, sy, first, text, tbase[0] + bx, tbase[1] + by, bw, bh))
            mm = re.search(r'[=＝]\s*(\d{2,3})\b', text)
            if mm and 30 <= int(mm.group(1)) <= 260 and conf >= 10:
                tempos.append((first, int(mm.group(1))))
                break

        # Chord names: above the top staff. Each name is read on its own:
        # Tesseract skips lone letters ("F", "A") when given the whole band.
        y0 = max(0, top - int(il * 6.5))
        y1 = top - int(il * 1.6)
        img, base = clean_band(sh, sy, (left, y0, right, y1), blank=False)
        if debug:
            img.save(os.path.join(debug, f'chd-p{sh.n}-y{y0}.png'))
        for (bx, by, bw, bh, text, conf) in read_boxes(img, il):
            texts.append((sh, sy, first, text, base[0] + bx, base[1] + by, bw, bh))
            c = parse_chord(text)
            if not c and len(text) > 1 and text[0] in 'abcdefg':
                c = parse_chord(text[0].upper() + text[1:])  # "eb" → E♭
            if not c or conf < 20:
                continue
            x = base[0] + bx + min(bw, il * 1.3) / 2
            allowed = lambda k, first=first: measures[first + k].onsets(None, sounding=False)
            st0 = sy['stacks'][0]
            if x < st0['left'] and st0['slots']:
                # Above the clef and key at the start of a line: the chord
                # of the line's first beat.
                p = place(sy['stacks'], st0['slots'][0][0], allowed)
            else:
                p = place(sy['stacks'], x, allowed)
                if p and p[2] > il * 2.5:
                    p = None
            if p:
                chords.append((first + p[0], p[1], c))
                chord_boxes.setdefault(id(sy), []).append((base[0] + bx, base[1] + by, bw, bh))

    with ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        for b, words in zip(bands, pool.map(lambda b: tesseract(b['img'], LYRIC_LANG, 6), bands)):
            b['words'] = words
    lyric_lines, verse_of, n_verses, text_boxes = lyric_lines_of(bands, debug)

    n_lyrics = 0
    if lyric_lines:
        # Ours replace whatever lyrics Audiveris found, and its loose words.
        for m in measures:
            for (_, st, el, _) in m.notes:
                for ly in el.findall('lyric'):
                    el.remove(ly)
        latin = {t.lower() for (_, placed) in lyric_lines for (_, _, t, _) in placed if not KANA.search(t)}
        for m in measures:
            for d in list(m.el.findall('direction')):
                words = [w.text or '' for w in d.iter('words')]
                staff = d.find('staff')
                if words and (staff is None or staff.text == '1') and d.get('placement') == 'below':
                    toks = [re.sub(r'[^A-Za-z]', '', t.replace('0', 'O')).lower() for w in words for t in w.split()]
                    if any(KANA.search(w) for w in words) or (toks and all(t in latin or not t for t in toks)):
                        m.el.remove(d)
        used = set()
        for (off, placed) in lyric_lines:
            v = verse_of(off)
            for (mi, onset, text, extend) in placed:
                note = measures[mi].first_note(onset, staff=1)
                if note is None:
                    continue
                key = (id(note), v)
                if key in used:
                    for ly in note.findall('lyric'):
                        if ly.get('number') == str(v):
                            ly.find('text').text += text
                    continue
                used.add(key)
                ly = ET.SubElement(note, 'lyric', {'number': str(v)})
                ET.SubElement(ly, 'syllabic').text = 'single'
                ET.SubElement(ly, 'text').text = text
                if extend:
                    ET.SubElement(ly, 'extend')
                n_lyrics += 1

    n_chords = 0
    if chords:
        for m in measures:
            for h in m.el.findall('harmony'):
                m.el.remove(h)
            for d in list(m.el.findall('direction')):
                words = ''.join(w.text or '' for w in d.iter('words'))
                if d.get('placement') == 'above' and words and len(words) <= 8 and (
                        re.search(r'[A-G].*/|/[A-G]|駒', words) or (KANA.search(words) and re.search(r'[A-G]', words))):
                    m.el.remove(d)
        seen = set()
        for (mi, onset, c) in chords:
            if (mi, onset) in seen:
                continue
            seen.add((mi, onset))
            m = measures[mi]
            offset = 0
            target = m.first_note(onset, staff=1, sounding=False)
            if target is None:
                # Nothing starts on the top staff right there (a held note):
                # hang the chord on the note before it, a little later.
                before = [(t, el) for (t, st, el, chord) in m.notes if st == 1 and not chord and t < onset]
                if before:
                    t, target = max(before, key=lambda b: b[0])
                    offset = int((onset - t) * m.divisions * 4)
            if target is None:
                target = m.first_note(onset, None, sounding=False)
            if target is None:
                continue
            h = ET.Element('harmony', {'placement': 'above'})
            r = ET.SubElement(h, 'root')
            ET.SubElement(r, 'root-step').text = c['root']
            if c['alter']:
                ET.SubElement(r, 'root-alter').text = str(c['alter'])
            ET.SubElement(h, 'kind', {'text': c['text']}).text = c['kind']
            if c['bass']:
                b = ET.SubElement(h, 'bass')
                ET.SubElement(b, 'bass-step').text = c['bass']
                if c['bass_alter']:
                    ET.SubElement(b, 'bass-alter').text = str(c['bass_alter'])
            if offset:
                ET.SubElement(h, 'offset').text = str(offset)
            ET.SubElement(h, 'staff').text = '1'
            kids = list(m.el)
            m.el.insert(kids.index(target), h)
            n_chords += 1

    # Metronome marks Audiveris did not export.
    n_tempo = 0
    for (mi, bpm) in tempos:
        m = measures[mi]
        if any(snd.get('tempo') for snd in m.el.iter('sound')):
            continue
        d = ET.Element('direction', {'placement': 'above'})
        dt = ET.SubElement(d, 'direction-type')
        met = ET.SubElement(dt, 'metronome')
        ET.SubElement(met, 'beat-unit').text = 'quarter'
        ET.SubElement(met, 'per-minute').text = str(bpm)
        ET.SubElement(d, 'staff').text = '1'
        ET.SubElement(d, 'sound', {'tempo': str(bpm)})
        kids = list(m.el)
        first_note = next((i for i, c in enumerate(kids) if c.tag in ('note', 'harmony', 'direction')), len(kids))
        m.el.insert(first_note, d)
        n_tempo += 1

    # A first ending broken across lines.
    endings = join_endings(measures)
    if endings:
        print(f'fixup: endings joined {endings}', flush=True)

    # Jumps: segno, To Coda, D.S. …
    jumps = {}
    try:
        found = find_jumps(systems, texts)
        if found:
            jumps = write_jumps(measures, found)
    except Exception as e:  # a missed jump only costs the play order
        print(f'fixup: jumps skipped ({e})', flush=True)

    # Leftover metronome text ("‥ー65") next to a real tempo mark.
    for m in measures:
        for d in list(m.el.findall('direction')):
            words = ''.join(w.text or '' for w in d.iter('words'))
            if words and re.fullmatch(r'[\W\dー一‥…=_]*\d{2,3}', words):
                m.el.remove(d)

    # Beams repeated on the other notes of a chord: Verovio's MusicXML import
    # then merges the next beamed chord into this one and drops notes.
    for m in measures:
        for (_, st, el, chord) in m.notes:
            if chord:
                for b in el.findall('beam'):
                    el.remove(b)

    # Marks that were really lyrics or chord names.
    n_marks = 0
    for (sh, sy, first) in systems:
        boxes = text_boxes.get(id(sy), []) + chord_boxes.get(id(sy), [])
        if boxes:
            n_marks += drop_misread_marks(sy, first, measures, boxes, sh.il)

    # Credits: a composer read as one stray character ("作" of 作曲) is worse
    # than none; strip the 作曲： label from a real one.
    for ident in root.findall('identification'):
        for cr in ident.findall('creator'):
            text = re.sub(r'^\s*(作詞|作曲|編曲|作詞・作曲|作詞作曲)\s*[:：]?\s*', '', (cr.text or '').strip())
            if len(re.sub(r'[\W_]', '', text)) < 2:
                ident.remove(cr)
            else:
                cr.text = text

    # Measures that still do not add up: worth a look in the editor.
    suspect = []
    for i, m in enumerate(measures_of(root)):
        if i == 0 or m.el.get('implicit') == 'yes':
            continue  # a pickup is short on purpose
        per_staff = {}
        for (st, v), end in m.ends.items():
            per_staff[st] = max(per_staff.get(st, 0), end)
        if any(end != m.time for end in per_staff.values()):
            suspect.append(i + 1)

    zout = zipfile.ZipFile(out_path, 'w', zipfile.ZIP_DEFLATED)
    for n in zin.namelist():
        if n == xml_name:
            body = ET.tostring(root, encoding='unicode')
            zout.writestr(n, '<?xml version="1.0" encoding="UTF-8"?>\n' + body)
        else:
            zout.writestr(n, zin.read(n))
    zout.close()
    print(f'fixup: {n_lyrics} lyric syllables in {n_verses} verse(s), {n_chords} chord names, '
          f'{n_marks} misread marks dropped, dots added in measures {dots}, jumps {jumps}, still off: {suspect}', flush=True)
    return {'lyrics': n_lyrics, 'verses': n_verses, 'chords': n_chords, 'marks': n_marks, 'dots': dots,
            'tempo': tempos[0][1] if tempos else None, 'jumps': jumps, 'suspect': suspect}


if __name__ == '__main__':
    dbg = None
    if '--debug' in sys.argv:
        i = sys.argv.index('--debug')
        dbg = sys.argv[i + 1]
        os.makedirs(dbg, exist_ok=True)
        del sys.argv[i:i + 2]
    if Image is None:
        sys.exit('fixup: needs Pillow and NumPy')
    stats = fix(sys.argv[1], sys.argv[2], sys.argv[3], dbg)
    if not stats:
        sys.exit(1)
    print('FIXUP ' + json.dumps(stats), flush=True)
