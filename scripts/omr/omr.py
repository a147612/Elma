#!/usr/bin/env python3
"""Recognise a score with Audiveris and hand the MusicXML back to エルマ.

Runs inside the "OMR" GitHub Actions workflow.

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

    pages = []
    for path in parts:
        im = Image.open(path)
        im.load()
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


def recognise(pdf, lang, text=True):
    """One Audiveris run. text=False hides the OCR data, so Audiveris skips
    lyrics, titles and tempo words (its text step can crash on odd marks)."""
    out = os.path.join(WORK, 'out' if text else 'out-notext')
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


def recognise_best(pdf, lang):
    """Try with text first; if that yields nothing, try again without it."""
    files, log, code, secs, sheets = recognise(pdf, lang)
    if files:
        return files, log, code, secs, False
    print('no result with text recognition; trying again without it', flush=True)
    files2, log2, code2, secs2, _ = recognise(pdf, lang, text=False)
    if files2:
        return files2, log2, code2, secs + secs2, True
    return files, log, code, secs + secs2, False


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
    return text.count('<note'), text.count('<measure'), text.count('<lyric')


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
            files, log, code, secs, textless = recognise_best(pdf, lang)
            started = time.time()
            fixed = post_fix(files)
            result = build_result(files, log, code, secs + round(time.time() - started), textless, fixed)
            if (inputs.get('extra') or '') == 'mei':
                add_mei(result, files, pdf)
        except Exception as e:  # noqa: BLE001
            result = {'v': 1, 'ok': False, 'error': f'{type(e).__name__}: {e}'[:500]}
        put_result(dst, result)
        print('ok' if result.get('ok') else f"failed: {result.get('error')}")
        return
    selftest = os.path.join(HERE, 'selftest.pdf')
    files, log, code, secs, textless = recognise_best(selftest, 'eng+jpn')
    result = build_result(files, log, code, secs, textless, post_fix(files))
    if os.environ.get('MEI_CONVERTER'):
        add_mei(result, files, selftest)
        if 'meiError' in result:
            print('MEI conversion failed:', result['meiError'])
            sys.exit(1)
    summary = {k: v for k, v in result.items() if k not in ('mxl', 'log', 'mei')}
    for path in files:
        notes, measures, lyrics = note_count(path)
        summary.setdefault('files', []).append({'name': os.path.basename(path), 'notes': notes, 'measures': measures, 'lyrics': lyrics})
    print('SELFTEST', json.dumps(summary, ensure_ascii=False))
    if not result.get('ok'):
        sys.exit(1)


if __name__ == '__main__':
    main()
