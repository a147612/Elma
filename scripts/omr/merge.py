#!/usr/bin/env python3
"""Put Audiveris' pieces of one piano score back together.

On photographed pages Audiveris sometimes misses the brace of a system: that
system's two staves then come out as two one-staff parts, and the score has
three parts (the piano, plus an "upper" and a "lower" part that only play
where the brace was missed). It may also cut a page into separate movements
(.mvt1.mxl, .mvt2.mxl, ...) at an indented system, and エルマ would keep only
one of them.

This pass, on the MusicXML Audiveris exported:

* folds one-staff parts into the two-staff piano part, measure by measure,
  where the piano part is silent and they play (so a real voice part over a
  piano, which plays at the same time, is left alone);
* joins the movements in order into one score, numbering measures on;
* with --renumber (photographed pages), numbers the measures 1, 2, 3 … in
  order, since Audiveris' own numbers drift where it misjudged a rhythm.

  merge.py [--renumber] <out.mxl> <a.mxl> [<b.mxl> ...]   prints MERGE {...} on success
"""
import copy
import json
import math
import sys
import zipfile
import xml.etree.ElementTree as ET

# ---- reading / writing .mxl ----------------------------------------------------------


def read_mxl(path):
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        root = None
        if 'META-INF/container.xml' in names:
            c = ET.fromstring(z.read('META-INF/container.xml'))
            for rf in c.iter():
                if rf.tag.endswith('rootfile') and rf.get('full-path') in names:
                    root = rf.get('full-path')
                    break
        if root is None:
            root = next(n for n in names if n.endswith(('.xml', '.musicxml')) and not n.startswith('META-INF'))
        return ET.fromstring(z.read(root))


def write_mxl(score, path, name='score.xml'):
    body = ET.tostring(score, encoding='unicode')
    xml = ('<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'
           '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" '
           '"http://www.musicxml.org/dtds/partwise.dtd">\n' + body)
    container = ('<?xml version="1.0" encoding="UTF-8"?>\n<container><rootfiles>'
                 f'<rootfile full-path="{name}" media-type="application/vnd.recordare.musicxml+xml"/>'
                 '</rootfiles></container>')
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('mimetype', 'application/vnd.recordare.musicxml', compress_type=zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml', container)
        z.writestr(name, xml)


# ---- helpers ---------------------------------------------------------------------------


def plays(measure):
    """Does the measure hold any sounding note?"""
    return any(n.find('rest') is None for n in measure.findall('note'))


def staves_of(part):
    """Staves of a part: its <staves>, or the highest staff number it uses
    (Audiveris sometimes leaves <staves> out of a later movement)."""
    most = 1
    for m in part.findall('measure'):
        a = m.find('attributes')
        if a is not None and a.find('staves') is not None:
            most = max(most, int(a.findtext('staves')))
        for c in m.iter('clef'):
            most = max(most, int(c.get('number', '1')))
        for st in m.iter('staff'):
            if (st.text or '').strip().isdigit():
                most = max(most, int(st.text))
    return most


def clefs_by_measure(part):
    """Sign of the (first) clef in force at each measure."""
    out, sign = [], None
    for m in part.findall('measure'):
        for c in m.iter('clef'):
            if c.get('number', '1') == '1':
                sign = c.findtext('sign')
                break
        out.append(sign or 'G')
    return out


def clef_sign(part):
    for m in part.findall('measure'):
        for c in m.iter('clef'):
            return c.findtext('sign') or 'G'
    return 'G'


def divisions_per_measure(part):
    """Divisions in force at each measure of the part."""
    out, d = [], 1
    for m in part.findall('measure'):
        a = m.find('attributes')
        if a is not None and a.find('divisions') is not None:
            d = int(a.findtext('divisions'))
        out.append(d)
    return out


def scale_durations(measure, factor):
    if factor == 1:
        return
    for el in measure.iter('duration'):
        el.text = str(int(round(int(el.text) * factor)))
    a = measure.find('attributes')
    if a is not None and a.find('divisions') is not None:
        a.find('divisions').text = str(int(round(int(a.findtext('divisions')) * factor)))


def length(measure):
    """Furthest point reached in the measure, in divisions."""
    pos = end = 0
    for el in measure:
        if el.tag == 'note':
            if el.find('chord') is not None:
                continue
            pos += int(el.findtext('duration') or 0)
        elif el.tag == 'backup':
            pos -= int(el.findtext('duration') or 0)
        elif el.tag == 'forward':
            pos += int(el.findtext('duration') or 0)
        end = max(end, pos)
    return end


def set_staff(el, staff):
    s = el.find('staff')
    if s is None:
        s = ET.SubElement(el, 'staff')
    s.text = str(staff)


def to_staff(measure, staff, voice_offset):
    """The measure's content as staff `staff` of a two-staff part."""
    out = []
    for el in measure:
        el = copy.deepcopy(el)
        if el.tag == 'note':
            v = el.find('voice')
            if v is not None and voice_offset:
                v.text = str(int(v.text or 1) + voice_offset)
            # <staff> goes after <type>, <dot>, <accidental>, <time-modification>, <stem>, <notehead>…
            old = el.find('staff')
            if old is not None:
                old.text = str(staff)
            else:
                order = ['grace', 'chord', 'pitch', 'unpitched', 'rest', 'cue', 'duration', 'tie', 'instrument',
                         'footnote', 'level', 'voice', 'type', 'dot', 'accidental', 'time-modification', 'stem',
                         'notehead', 'notehead-text']
                idx = 0
                for i, ch in enumerate(list(el)):
                    if ch.tag in order:
                        idx = i + 1
                st = ET.Element('staff')
                st.text = str(staff)
                el.insert(idx, st)
        elif el.tag in ('direction', 'harmony', 'figured-bass'):
            if el.tag == 'direction':
                old = el.find('staff')
                if old is not None:
                    old.text = str(staff)
                else:
                    st = ET.Element('staff')
                    st.text = str(staff)
                    # after direction-type(s) and offset, before sound
                    idx = len([c for c in el if c.tag in ('direction-type', 'offset', 'footnote', 'level', 'voice')])
                    el.insert(idx, st)
            else:
                old = el.find('staff')
                if old is not None:
                    old.text = str(staff)
        elif el.tag == 'attributes':
            for c in el.findall('clef'):
                c.set('number', str(staff))
            for k in el.findall('key'):
                k.attrib.pop('number', None)
            for t in el.findall('time'):
                t.attrib.pop('number', None)
            st = el.find('staves')
            if st is not None:
                el.remove(st)
        out.append(el)
    return out


def rest_measure(dur, staff, voice):
    n = ET.Element('note')
    r = ET.SubElement(n, 'rest')
    r.set('measure', 'yes')
    ET.SubElement(n, 'duration').text = str(dur)
    ET.SubElement(n, 'voice').text = str(voice)
    ET.SubElement(n, 'staff').text = str(staff)
    return n


def build_measure(main_m, upper, lower, dur):
    """A two-staff measure from the one-staff measures `upper`/`lower`
    (either may be None), keeping main_m's number, layout and barlines."""
    m = ET.Element('measure', dict(main_m.attrib))
    for el in main_m:
        if el.tag == 'print':
            m.append(copy.deepcopy(el))
    head = [el for el in main_m if el.tag == 'attributes']
    attrs = copy.deepcopy(head[0]) if head else None
    # The main part's attributes (divisions, key, time, staves, its clefs) first;
    # the one-staff parts' clefs replace its clefs for this measure.
    up = to_staff(upper, 1, 0) if upper is not None else []
    lo = to_staff(lower, 2, 4) if lower is not None else []
    new_clefs = [c for el in up + lo if el.tag == 'attributes' for c in el.findall('clef')]
    if attrs is not None or new_clefs:
        if attrs is None:
            attrs = ET.Element('attributes')
        if new_clefs:
            for c in attrs.findall('clef'):
                attrs.remove(c)
            # Clefs go after key/time/staves/part-symbol/instruments.
            idx = len([c for c in attrs if c.tag in ('footnote', 'level', 'divisions', 'key', 'time', 'staves',
                                                        'part-symbol', 'instruments')])
            for i, c in enumerate(sorted(new_clefs, key=lambda c: c.get('number'))):
                attrs.insert(idx + i, copy.deepcopy(c))
        m.append(attrs)
    up = [el for el in up if el.tag not in ('attributes', 'print')]
    lo = [el for el in lo if el.tag not in ('attributes', 'print')]
    barlines = [el for el in up + lo if el.tag == 'barline'] or [copy.deepcopy(el) for el in main_m if el.tag == 'barline']
    up = [el for el in up if el.tag != 'barline']
    lo = [el for el in lo if el.tag != 'barline']
    if not any(el.tag == 'note' for el in up):
        up.append(rest_measure(dur, 1, 1))
    m.extend(up)
    # Back to the start of the measure, from wherever the upper staff ended.
    pos = 0
    for el in up:
        if el.tag == 'note' and el.find('chord') is None:
            pos += int(el.findtext('duration') or 0)
        elif el.tag == 'backup':
            pos -= int(el.findtext('duration') or 0)
        elif el.tag == 'forward':
            pos += int(el.findtext('duration') or 0)
    if pos > 0:
        back = ET.SubElement(m, 'backup')
        ET.SubElement(back, 'duration').text = str(pos)
    if not any(el.tag == 'note' for el in lo):
        lo.append(rest_measure(dur, 2, 5))
    m.extend(lo)
    seen = set()
    for b in barlines:
        loc = b.get('location', 'right')
        if loc not in seen:
            seen.add(loc)
            m.append(b)
    return m


# ---- folding parts --------------------------------------------------------------------


def keyed(part):
    """The part's measures by (number, how many times that number came
    before): Audiveris can leave measures out of a part, so parts are lined
    up by number, not by position."""
    out, seen = {}, {}
    for m in part.findall('measure'):
        num = m.get('number', '')
        k = (num, seen.get(num, 0))
        seen[num] = k[1] + 1
        out[k] = m
    return out


def _num(k):
    try:
        return (int(k[0]), k[1])
    except ValueError:
        return (10 ** 9, k[1])


def fold_parts(score):
    """Fold one-staff parts into the piano part. Returns how many measures
    were rebuilt (0 when the score is left as it was)."""
    parts = score.findall('part')
    if len(parts) < 2:
        return 0
    grand = [p for p in parts if staves_of(p) == 2]
    singles = [p for p in parts if staves_of(p) == 1]
    if len(grand) > 1 or not singles or len(grand) + len(singles) != len(parts):
        return 0
    main = grand[0] if grand else None
    tables = [keyed(p) for p in parts]
    keys = sorted({k for t in tables for k in t}, key=_num)
    mt = keyed(main) if main is not None else {}
    st = [keyed(p) for p in singles]
    clefs = []
    for p, t in zip(singles, st):
        cl, sign = {}, None
        for k in sorted(t, key=_num):
            for c in t[k].iter('clef'):
                if c.get('number', '1') == '1':
                    sign = c.findtext('sign')
                    break
            cl[k] = sign or 'G'
        clefs.append(cl)

    def on(t, k):
        return k in t and plays(t[k])

    if main is not None:
        # Only where the piano is silent and one-staff parts play: a real
        # voice part plays along with the piano and is left alone.
        clash = sum(1 for k in keys if on(mt, k) and any(on(t, k) for t in st))
        alone = sum(1 for k in keys if not on(mt, k) and any(on(t, k) for t in st))
        if alone == 0 or clash > max(1, alone * 0.1):
            return 0
    else:
        # No piano part at all: two one-staff parts, treble and bass, that
        # play together are its two staves.
        if len(singles) != 2 or {next(iter(clefs[0].values()), 'G'), next(iter(clefs[1].values()), 'G')} != {'G', 'F'}:
            return 0
    # Common divisions.
    divs = [divisions_per_measure(p) for p in parts]
    target = 1
    for d in divs:
        for v in d:
            target = target * v // math.gcd(target, v)
    for p, d in zip(parts, divs):
        for m, v in zip(p.findall('measure'), d):
            scale_durations(m, target // v)
    rebuilt = 0
    new_measures = []
    for k in keys:
        main_m = mt.get(k)
        if main_m is not None and plays(main_m):
            new_measures.append(main_m)
            continue
        playing = [j for j in range(len(singles)) if on(st[j], k)]
        if not playing:
            if main_m is not None:
                new_measures.append(main_m)
                continue
            playing = [j for j in range(len(singles)) if k in st[j]][:1]
        if len(playing) > 2:
            playing = sorted(playing, key=lambda j: -len(st[j][k].findall('note')))[:2]
        playing.sort()  # part-list order: upper staff first
        if len(playing) == 2:
            a, b = playing
            if clefs[a][k] == 'F' and clefs[b][k] == 'G':
                a, b = b, a
            upper, lower = st[a][k], st[b][k]
        elif clefs[playing[0]][k] == 'F':
            upper, lower = None, st[playing[0]][k]
        else:
            upper, lower = st[playing[0]][k], None
        base = main_m if main_m is not None else (upper if upper is not None else lower)
        dur = max([length(x) for x in (upper, lower, base) if x is not None])
        new_measures.append(build_measure(base, upper, lower, dur))
        rebuilt += 1
    keep = main if main is not None else singles[0]
    for m in list(keep):
        keep.remove(m)
    keep.extend(new_measures)
    # The first measure states the common divisions and the two staves.
    first = new_measures[0]
    fa = first.find('attributes')
    if fa is None:
        fa = ET.Element('attributes')
        first.insert(1 if first.find('print') is not None else 0, fa)
    d = fa.find('divisions')
    if d is None:
        d = ET.Element('divisions')
        fa.insert(0, d)
    d.text = str(target)
    if fa.find('staves') is None:
        idx = len([c for c in fa if c.tag in ('footnote', 'level', 'divisions', 'key', 'time')])
        sv = ET.Element('staves')
        sv.text = '2'
        fa.insert(idx, sv)
    for m in new_measures[1:]:
        a_ = m.find('attributes')
        if a_ is not None and a_.find('divisions') is not None:
            a_.find('divisions').text = str(target)
    # Drop the folded parts.
    pl = score.find('part-list')
    gone = {p.get('id') for p in parts if p is not keep}
    for sp in list(pl):
        if sp.tag == 'score-part' and sp.get('id') in gone:
            pl.remove(sp)
    for p in parts:
        if p is not keep:
            score.remove(p)
    for sp in pl.findall('score-part'):
        if sp.get('id') == keep.get('id'):
            name = sp.find('part-name')
            if name is not None:
                name.text = 'Piano'
    return rebuilt


# ---- joining movements -----------------------------------------------------------------


def state_after(part):
    """(divisions, key fifths, time, clefs by number) in force at the end."""
    div, key, time, clefs = 1, None, None, {}
    for m in part.findall('measure'):
        a = m.find('attributes')
        if a is None:
            continue
        if a.find('divisions') is not None:
            div = int(a.findtext('divisions'))
        k = a.find('key')
        if k is not None:
            key = k.findtext('fifths')
        t = a.find('time')
        if t is not None:
            time = (t.findtext('beats'), t.findtext('beat-type'))
        for c in a.findall('clef'):
            clefs[c.get('number', '1')] = (c.findtext('sign'), c.findtext('line'), c.findtext('clef-octave-change'))
    return div, key, time, clefs


def join(scores):
    """Append the measures of scores[1:] to scores[0] (all one part)."""
    first = scores[0]
    part = first.find('part')
    for other in scores[1:]:
        op = other.find('part')
        div, key, time, clefs = state_after(part)
        nums = [m.get('number') for m in part.findall('measure')]
        last = max([int(x) for x in nums if x and x.lstrip('-').isdigit()] or [0])
        measures = op.findall('measure')
        odiv = 1
        prev_num = None
        for j, m in enumerate(measures):
            m = copy.deepcopy(m)
            a = m.find('attributes')
            if a is not None and a.find('divisions') is not None:
                odiv = int(a.findtext('divisions'))
            # Durations in the first score's divisions.
            if odiv != div:
                f = div / odiv
                for el in m.iter('duration'):
                    el.text = str(int(round(int(el.text) * f)))
                if a is not None and a.find('divisions') is not None:
                    a.remove(a.find('divisions'))
            elif a is not None and a.find('divisions') is not None:
                a.remove(a.find('divisions'))
            if j == 0 and a is not None:
                # Do not restate what has not changed.
                k = a.find('key')
                if k is not None and k.findtext('fifths') == key:
                    a.remove(k)
                t = a.find('time')
                if t is not None and (t.findtext('beats'), t.findtext('beat-type')) == time:
                    a.remove(t)
                for c in a.findall('clef'):
                    if clefs.get(c.get('number', '1')) == (c.findtext('sign'), c.findtext('line'), c.findtext('clef-octave-change')):
                        a.remove(c)
                st = a.find('staves')
                if st is not None:
                    a.remove(st)
                if len(a) == 0:
                    m.remove(a)
            if j == 0:
                # A new movement begins on a new system.
                pr = m.find('print')
                if pr is None:
                    pr = ET.Element('print')
                    m.insert(0, pr)
                pr.set('new-system', 'yes')
            # Number on from the previous movement; a number Audiveris gave
            # twice in a row (a measure split across lines) stays shared.
            num = m.get('number')
            if j == 0 or num != prev_num:
                last += 1
            prev_num = num
            m.set('number', str(last))
            m.attrib.pop('implicit', None)
            part.append(m)
    return first


# ---- measure numbers -------------------------------------------------------------------


def bar_length(measure, div):
    """Length of a full bar in divisions, from the measure's time signature."""
    t = measure.find('attributes/time')
    if t is None:
        return None
    try:
        beats = sum(int(b) for b in t.findtext('beats').split('+'))
        return beats * 4 * div // int(t.findtext('beat-type'))
    except (TypeError, ValueError, ZeroDivisionError):
        return None


def renumber(score):
    """Number the measures 1, 2, 3 … in the order they stand. On photographed
    pages Audiveris misjudges rhythms, then marks full bars as pickups or as
    halves of one bar sharing a number, and every later number drifts. Only a
    first bar that is short in every part stays a pickup (number 0).
    Returns how many measures changed."""
    parts = score.findall('part')
    if not parts:
        return 0
    firsts = [p.find('measure') for p in parts]
    pickup = firsts[0] is not None and firsts[0].get('implicit') == 'yes'
    for first, part in zip(firsts, parts):
        if first is None:
            continue
        full = bar_length(first, divisions_per_measure(part)[0])
        if not full or length(first) > 0.75 * full:
            pickup = False
    changed = 0
    for part in parts:
        for i, m in enumerate(part.findall('measure')):
            keep = pickup and i == 0
            n = str(i if pickup else i + 1)
            if m.get('number') != n or (m.get('implicit') and not keep):
                changed += 1
            m.set('number', n)
            if not keep:
                m.attrib.pop('implicit', None)
    return changed


def main():
    args = sys.argv[1:]
    numbered = '--renumber' in args
    out, *files = [a for a in args if a != '--renumber']
    scores = [read_mxl(f) for f in files]
    folded = [fold_parts(s) for s in scores]
    if len(scores) > 1 and any(len(s.findall('part')) != 1 for s in scores):
        print('MERGE', json.dumps({'folded': sum(folded), 'movements': len(scores), 'parts': 'several'}))
        sys.exit(3)  # several real parts: leave the movements as they are
    score = join(scores) if len(scores) > 1 else scores[0]
    renumbered = renumber(score) if numbered else 0
    if len(scores) == 1 and not folded[0] and not renumbered:
        print('MERGE', json.dumps({'folded': 0, 'movements': 1}))
        sys.exit(2)  # nothing to do
    write_mxl(score, out)
    info = {'folded': sum(folded), 'movements': len(scores),
            'measures': len(score.find('part').findall('measure'))}
    if numbered:
        info['renumbered'] = renumbered
    print('MERGE', json.dumps(info))


if __name__ == '__main__':
    main()
