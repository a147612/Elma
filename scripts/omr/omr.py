#!/usr/bin/env python3
"""Recognise a score with Audiveris and hand the MusicXML back to エルマ.

Runs inside the "OMR" GitHub Actions workflow.

  omr.py job       read the dispatch inputs, fetch the PDF from its signed
                   link, recognise it, and upload the result (JSON) to the
                   signed upload link. The links never appear in the log.
  omr.py selftest  recognise scripts/omr/selftest.pdf and print a summary.

The result is always JSON, so the app can tell success from failure:
  {"v": 1, "ok": true,  "mxl": [<base64 .mxl>, ...], "sheets": n, ...}
  {"v": 1, "ok": false, "error": "...", "log": "..."}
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
    # Workflow command: the runner replaces this value with *** in every log line.
    if value:
        print(f'::add-mask::{value}', flush=True)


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


def build_result(files, log, code, secs, textless=False):
    base = {'v': 1, 'secs': secs, 'audiveris': version(), 'log': log[-4000:]}
    if textless:
        base['textless'] = True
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
            fetch(inputs['src'], pdf)
            result = build_result(*recognise_best(pdf, lang))
        except Exception as e:  # noqa: BLE001
            result = {'v': 1, 'ok': False, 'error': f'{type(e).__name__}: {e}'[:500]}
        put_result(dst, result)
        print('ok' if result.get('ok') else f"failed: {result.get('error')}")
        return
    files, log, code, secs, textless = recognise_best(os.path.join(HERE, 'selftest.pdf'), 'eng+jpn')
    result = build_result(files, log, code, secs, textless)
    summary = {k: v for k, v in result.items() if k not in ('mxl', 'log')}
    for path in files:
        notes, measures, lyrics = note_count(path)
        summary.setdefault('files', []).append({'name': os.path.basename(path), 'notes': notes, 'measures': measures, 'lyrics': lyrics})
    print('SELFTEST', json.dumps(summary, ensure_ascii=False))
    if not result.get('ok'):
        sys.exit(1)


if __name__ == '__main__':
    main()
