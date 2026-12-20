#!/usr/bin/env python3
"""Recognise a score with Audiveris and hand the MusicXML back to エルマ.

Runs inside the "OMR" GitHub Actions workflow. Photographed pages are
prepared first (photo.py); after Audiveris, fixup.py reads lyrics and chord
names again and merge.py puts a score Audiveris cut into pieces back into
one piano part.

  omr.py job       read the dispatch inputs, fetch the PDF from its signed
                   link (or page photos: one link per line), recognise it,
                   and upload the result (JSON) to the signed upload link.
                   The links never appear in the log.
  omr.py selftest  recognise scripts/omr/selftest.pdf and print a summary.

The result is always JSON, so the app can tell success from failure:
  {"v": 1, "ok": true,  "mxl": [<base64 .mxl>, ...], "sheets": n, ...}
  {"v": 1, "ok": false, "error": "...", "log": "..."}

With the input `extra: mei` (jobs Claude starts through the エルマ MCP server)
the result also carries the MEI the app would make from it, made by the
app's own code (scripts/omr/to-mei.ts, path in $MEI_CONVERTER):
  "pick": <index into mxl>, "mei": <gzip MEI, base64>, "pages": n
or "meiError" when that step failed (the app then converts it itself).
"""
import base64
import glob
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
import zipfile

AUDIVERIS = os.environ.get('AUDIVERIS') or '/opt/audiveris/bin/Audiveris'
WORK = os.path.abspath('omr-work')
HERE = os.path.dirname(os.path.abspath(__file__))


def mask(value):
    # Workflow command: the runner replaces this value with *** in every log
    # line. One line per command: a multi-line value only masks its first.
    for line in (value or '').splitlines():
        if line.strip():
            print(f'::add-mask::{line.strip()}', flush=True)


def read_inputs():
    with open(os.environ['GITHUB_EVENT_PATH'], encoding='utf-8') as f:
        inputs = json.load(f).get('inputs') or {}
    for key in ('src', 'dst'):
        mask(inputs.get(key))
    return inputs


def supabase_key():
    """The publishable key from the app's .env (public by design)."""
    try:
        with open(os.path.join(HERE, '..', '..', '.env'), encoding='utf-8') as f:
            for line in f:
                if line.startswith('VITE_SUPABASE_PUBLISHABLE_KEY='):
                    return line.split('=', 1)[1].strip()
    except OSError:
        pass
    return ''


def fetch(url, path):
    req = urllib.request.Request(url, headers={'User-Agent': 'elma-omr'})
    with urllib.request.urlopen(req, timeout=120) as r, open(path, 'wb') as out:
        out.write(r.read())


def fetch_score(src, pdf):
    """The score as one PDF. Page photos (one link per line, or a single
    image) become a PDF at 300 dpi, as the app does before it uploads."""
    urls = [u.strip() for u in src.splitlines() if u.strip()]
    if not urls:
        raise ValueError('no score link')
    parts = []
    for i, url in enumerate(urls[:60]):
        path = os.path.join(WORK, f'page-{i:02d}')
        fetch(url, path)
        parts.append(path)
    with open(parts[0], 'rb') as f:
        head = f.read(5)
    if len(parts) == 1 and head == b'%PDF-':
        os.replace(parts[0], pdf)
        return
    from PIL import Image  # python3-pil, installed by the workflow

    from PIL import ImageOps

    pages = []
    for path in parts:
        im = Image.open(path)
        im.load()
        im = ImageOps.exif_transpose(im)  # phone photos: turn upright
        if im.mode != 'L':
            im = im.convert('RGB')
        pages.append(im)
    pages[0].save(pdf, 'PDF', resolution=300.0, save_all=True, append_images=pages[1:])


def page_count(pdf):
    try:
        p = subprocess.run(['pdfinfo', pdf], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60)
        m = re.search(rb'^Pages:\s+(\d+)', p.stdout, re.M)
        if m:
            return int(m.group(1))
    except Exception:  # noqa: BLE001
        pass
    with open(pdf, 'rb') as f:
        counts = [int(n) for n in re.findall(rb'/Type\s*/Pages\b[^>]*?/Count\s+(\d+)', f.read())]
    return max(counts) if counts else None


def add_mei(result, files, pdf):
    """For `extra: mei`: convert with the app's code (see to-mei.ts)."""
    if not result.get('ok'):
        return
    pages = page_count(pdf) if pdf and os.path.exists(pdf) else None
    if pages:
        result['pages'] = pages
    tool = os.environ.get('MEI_CONVERTER')
    if not tool or not os.path.exists(tool):
        result['meiError'] = 'converter not installed'
        return
    try:
        p = subprocess.run(['node', tool, *files], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300)
        if p.returncode != 0:
            result['meiError'] = p.stderr.decode('utf-8', 'replace')[-500:] or f'exit {p.returncode}'
            return
        out = json.loads(p.stdout.decode('utf-8'))
        result['pick'] = out['pick']
        result['mei'] = out['mei']
        print(f"MEI: movement {out['pick']}, {out['measures']} measures, {out['notes']} notes", flush=True)
    except Exception as e:  # noqa: BLE001
        result['meiError'] = f'{type(e).__name__}: {e}'[:500]


def put_result(url, result):
    body = json.dumps(result).encode('utf-8')
    headers = {'Content-Type': 'application/json', 'x-upsert': 'true', 'cache-control': 'max-age=60'}
    key = supabase_key()
    if key:
        headers['apikey'] = key
    req = urllib.request.Request(url, data=body, method='PUT', headers=headers)
    with urllib.request.urlopen(req, timeout=120) as r:
        print(f'result uploaded ({len(body)} bytes, HTTP {r.status})', flush=True)


def recognise(pdf, lang, text=True, photo=False):
    """One Audiveris run. text=False hides the OCR data, so Audiveris skips
    lyrics, titles and tempo words (its text step can crash on odd marks).
    photo=True for pages photo.py prepared: there the left edges of the
    systems never line up exactly, and Audiveris takes a system that starts
    a little further right for the start of a new piece ("indentation"),
    splits the page there and can lose the systems after the split."""
    stem = os.path.splitext(os.path.basename(pdf))[0]
    out = os.path.join(WORK, ('out-' if text else 'out-notext-') + stem)
    os.makedirs(out, exist_ok=True)
    env = dict(os.environ)
    if not text:
        empty = os.path.join(WORK, 'no-tessdata')
        os.makedirs(empty, exist_ok=True)
        env['TESSDATA_PREFIX'] = empty
    cmd = [
        AUDIVERIS, '-batch', '-transcribe', '-export',
        '-output', out,
        '-constant', f'org.audiveris.omr.text.Language.defaultSpecification={lang}',
        # 5.11.0 reads past the end of its guesses for a metronome mark's note
        # (MetronomeInter.recognizeNote) when fewer than 5 come back; asking
        # for only the best guess avoids the crash and loses nothing.
        '-constant', 'org.audiveris.omr.sig.inter.MetronomeInter.maxEvaluationRank=1',
        # In interlines; the default is a few, a photo's own wobble.
        *(['-constant', 'org.audiveris.omr.sheet.SystemManager.minIndentation=20'] if photo else []),
        '--', pdf,
    ]
    print('running:', ' '.join(cmd[:-1]), '<score.pdf>', flush=True)
    started = time.time()
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=14 * 60, env=env)
    log = proc.stdout.decode('utf-8', 'replace')
    print(log[-20000:], flush=True)
    files = sorted(glob.glob(os.path.join(out, '**', '*.mxl'), recursive=True))
    sheets = len(re.findall(r'(?i)\bsheet\s*#?\d+', log)) or None
    return files, log, proc.returncode, round(time.time() - started), sheets


def prepare_photos(pdf):
    """Photographed pages → pages Audiveris reads well (photo.py: light
    flattened, staves straightened, slant undone, staff lines ~22 px apart),
    as one multi-page TIFF. Returns (file to recognise, summary); a vector
    PDF, a clean scan or any failure gives back the PDF unchanged."""
    try:
        import photo  # scripts/omr/photo.py; needs OpenCV (installed by the workflow)
        if photo.cv2 is None:
            return pdf, {'skipped': 'no OpenCV'}
        started = time.time()
        pages, info = photo.run([pdf], os.path.join(WORK, 'photo'))
        if not pages:
            print('photos: left as they are', json.dumps(info), flush=True)
            return pdf, info
        from PIL import Image

        tif = os.path.join(WORK, 'score.tif')
        images = [Image.open(p) for p in pages]
        images[0].save(tif, save_all=True, append_images=images[1:], compression='tiff_lzw', dpi=(300, 300))
        info['secs'] = round(time.time() - started)
        print('photos: prepared', json.dumps(info), flush=True)
        return tif, info
    except Exception as e:  # noqa: BLE001
        print(f'photo preparation failed, using the pages as they are: {type(e).__name__}: {e}', flush=True)
        return pdf, {'error': f'{type(e).__name__}: {e}'[:200]}


def merge_pieces(files, renumber=False):
    """One score from Audiveris' pieces (merge.py): one-staff parts folded
    back into the piano part, movements joined, and for photographed pages
    the measures numbered in order. Keeps the files on failure."""
    if not files:
        return files, None
    out = os.path.join(os.path.dirname(files[0]), 'score.merged.mxl')
    try:
        p = subprocess.run([sys.executable, os.path.join(HERE, 'merge.py'),
                            *(['--renumber'] if renumber else []), out, *files],
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120)
        text = p.stdout.decode('utf-8', 'replace')
        print(text[-2000:], flush=True)
        m = re.search(r'^MERGE (\{.*\})$', text, re.M)
        if p.returncode == 0 and os.path.exists(out):
            return [out], json.loads(m.group(1)) if m else {}
    except Exception as e:  # noqa: BLE001
        print(f'merge failed: {type(e).__name__}: {e}', flush=True)
    return files, None


def recognise_best(pdf, lang, photo=False):
    """Try with text first; if that yields nothing, try again without it."""
    files, log, code, secs, sheets = recognise(pdf, lang, photo=photo)
    if files:
        return files, log, code, secs, False
    print('no result with text recognition; trying again without it', flush=True)
    files2, log2, code2, secs2, _ = recognise(pdf, lang, text=False, photo=photo)
    if files2:
        return files2, log2, code2, secs + secs2, True
    return files, log, code, secs + secs2, False


def recognise_all(pdf, lang):
    """The whole recognition: photos prepared, Audiveris, the second pass
    (fixup.py), then the pieces put together (merge.py)."""
    started = time.time()
    src, photo = prepare_photos(pdf)
    files, log, code, _, textless = recognise_best(src, lang, photo=src != pdf)
    if not files and src != pdf:
        print('nothing recognised from the prepared photos; trying the pages as they are', flush=True)
        files, log, code, _, textless = recognise_best(pdf, lang)
        photo = dict(photo or {}, fallback=True)
    fixed = post_fix(files)
    files, merged = merge_pieces(files, renumber=bool((photo or {}).get('pages')))
    return files, log, code, round(time.time() - started), textless, fixed, photo, merged


def post_fix(files):
    """Second pass (fixup.py): lyrics between the staves and chord names,
    read again with Tesseract. Any failure keeps Audiveris' own result."""
    stats = []
    for path in files:
        omr = sorted(glob.glob(os.path.join(os.path.dirname(path), '*.omr')))
        if not omr:
            continue
        out = path[:-4] + '.fixed.mxl'
        try:
            p = subprocess.run([sys.executable, os.path.join(HERE, 'fixup.py'), path, omr[0], out],
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=6 * 60)
            text = p.stdout.decode('utf-8', 'replace')
            print(text[-4000:], flush=True)
            m = re.search(r'^FIXUP (\{.*\})$', text, re.M)
            if p.returncode == 0 and m and os.path.exists(out):
                os.replace(out, path)
                stats.append(json.loads(m.group(1)))
        except Exception as e:  # noqa: BLE001
            print(f'fixup failed: {type(e).__name__}: {e}', flush=True)
    if not stats:
        return None
    if len(stats) == 1:
        return stats[0]
    return {k: sum(s.get(k, 0) for s in stats) for k in ('lyrics', 'verses', 'chords', 'marks')}


def note_count(mxl_path):
    with zipfile.ZipFile(mxl_path) as z:
        xml = [n for n in z.namelist() if n.endswith('.xml') and not n.startswith('META-INF')]
        text = z.read(xml[0]).decode('utf-8', 'replace') if xml else ''
    parts = len(re.findall(r'<part\s+id=', text)) or 1
    measures = len(re.findall(r'<measure[\s>]', text))
    return len(re.findall(r'<note[\s>]', text)), measures // parts, text.count('<lyric'), parts


def version():
    try:
        p = subprocess.run([AUDIVERIS, '-batch', '-version'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120)
        m = re.search(r'\d+\.\d+(\.\d+)?', p.stdout.decode('utf-8', 'replace'))
        return m.group(0) if m else None
    except Exception:  # noqa: BLE001
        return None


def build_result(files, log, code, secs, textless=False, fixed=None):
    base = {'v': 1, 'secs': secs, 'audiveris': version(), 'log': log[-4000:]}
    if textless:
        base['textless'] = True
    if fixed:
        base['fixup'] = fixed
    if not files:
        reason = '沒有辨識出樂譜（可能不是五線譜，或解析度太低）。'
        if code != 0:
            reason = f'辨識程式結束碼 {code}。'
        return {**base, 'ok': False, 'error': reason}
    mxl = []
    for path in files:
        with open(path, 'rb') as f:
            mxl.append(base64.b64encode(f.read()).decode('ascii'))
    return {**base, 'ok': True, 'mxl': mxl, 'names': [os.path.basename(p) for p in files]}


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'selftest'
    os.makedirs(WORK, exist_ok=True)
    if mode == 'fail':
        # An earlier step broke (install, network): still answer the app.
        inputs = read_inputs()
        put_result(inputs['dst'], {'v': 1, 'ok': False, 'error': '辨識服務準備失敗，請稍後再試。'})
        return
    if mode == 'job':
        inputs = read_inputs()
        dst = inputs.get('dst')
        lang = inputs.get('lang') or 'eng'
        if not re.fullmatch(r'[a-z_]{3,10}(\+[a-z_]{3,10})*', lang):
            lang = 'eng'
        try:
            pdf = os.path.join(WORK, 'score.pdf')
            fetch_score(inputs['src'], pdf)
            files, log, code, secs, textless, fixed, photo, merged = recognise_all(pdf, lang)
            result = build_result(files, log, code, secs, textless, fixed)
            if photo:
                result['photo'] = photo
            if merged:
                result['merged'] = merged
            if (inputs.get('extra') or '') == 'mei':
                add_mei(result, files, pdf)
        except Exception as e:  # noqa: BLE001
            result = {'v': 1, 'ok': False, 'error': f'{type(e).__name__}: {e}'[:500]}
        put_result(dst, result)
        print('ok' if result.get('ok') else f"failed: {result.get('error')}")
        return
    selftest = os.path.join(HERE, 'selftest.pdf')
    clean = run_selftest(selftest)
    # The same page as a phone photo: it must come out as one piano part
    # with the same measures (photo.py, merge.py).
    snap = run_selftest(make_test_photo(selftest, os.path.join(WORK, 'selftest-photo.pdf')), mei=False)
    if not snap.get('photo', {}).get('pages'):
        print('SELFTEST photo: the photo was not prepared')
        sys.exit(1)
    want = clean['files'][0]['measures']
    got = snap['files'][0]
    if len(snap['files']) != 1 or got['parts'] != 1 or abs(got['measures'] - want) > 1:
        print(f'SELFTEST photo: expected one part with ~{want} measures')
        sys.exit(1)


def run_selftest(pdf, mei=True):
    files, log, code, secs, textless, fixed, photo, merged = recognise_all(pdf, 'eng+jpn')
    result = build_result(files, log, code, secs, textless, fixed)
    if photo:
        result['photo'] = photo
    if merged:
        result['merged'] = merged
    if mei and os.environ.get('MEI_CONVERTER'):
        add_mei(result, files, pdf)
        if 'meiError' in result:
            print('MEI conversion failed:', result['meiError'])
            sys.exit(1)
    summary = {k: v for k, v in result.items() if k not in ('mxl', 'log', 'mei')}
    for path in files:
        notes, measures, lyrics, parts = note_count(path)
        summary.setdefault('files', []).append({'name': os.path.basename(path), 'notes': notes, 'measures': measures,
                                                'lyrics': lyrics, 'parts': parts})
    print('SELFTEST', os.path.basename(pdf), json.dumps(summary, ensure_ascii=False), flush=True)
    if not result.get('ok'):
        sys.exit(1)
    return summary


def make_test_photo(pdf, out):
    """The self-test page as a phone would see it: shot at a slant (the top
    smaller), a little turned, a shadow across it, slightly blurred, kept at
    the resolution エルマ stores photos at (long side 2600 px), as JPEG in a
    PDF the way the app sends photos."""
    import cv2
    import numpy as np
    from PIL import Image

    base = os.path.join(WORK, 'selftest-300')
    subprocess.run(['pdftoppm', '-r', '300', '-gray', '-png', '-singlefile', pdf, base], check=True, timeout=120)
    g = cv2.imread(base + '.png', cv2.IMREAD_GRAYSCALE).astype(np.float32)
    h, w = g.shape
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32([[w * 0.06, h * 0.02], [w * 0.93, h * 0.035], [w * 0.99, h * 0.99], [w * 0.01, h * 0.975]])
    g = cv2.warpPerspective(g, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=255)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    light = 0.95 - 0.25 * xs / w - 0.3 * np.exp(-(((xs - w * 0.6) / (w * 0.25)) ** 2 + ((ys - h * 0.15) / (h * 0.08)) ** 2))
    g = cv2.GaussianBlur(g * light, (0, 0), 1.2)
    s = 2600 / max(h, w)
    g = cv2.resize(np.clip(g, 0, 255).astype(np.uint8), (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    jpg = os.path.join(WORK, 'selftest-photo.jpg')
    cv2.imwrite(jpg, g, [cv2.IMWRITE_JPEG_QUALITY, 86])
    Image.open(jpg).convert('RGB').save(out, 'PDF', resolution=300.0)
    return out


if __name__ == '__main__':
    main()
