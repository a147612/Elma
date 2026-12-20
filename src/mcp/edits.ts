import {
  addChordTone,
  addControl,
  deleteNote,
  fillLyrics,
  firstSingableIn,
  removeControl,
  removeLayer,
  restToNote,
  setAccidental,
  setControlText,
  setDuration,
  setLyric,
  setPitch,
  splitLyrics,
  tieFrom,
  toggleHidden,
  toggleJump,
  toggleRepeat,
  toggleTie,
  isHidden,
  type ControlKind,
  type Dur,
} from '../lib/music/edit';
import { idOf, MeiDoc } from '../lib/music/mei';
import { insertMeasure, rewriteStaff, setArtic, setBarline, setClef, setEnding, setFingering, setKey, setMeter, setSlur, settleMetcon } from '../lib/music/structure';
import { jumpOf, type Jump } from '../lib/music/unfold';
import { findMeasure, parsePitch, pitchName } from './musicText';

// The edits Claude can make to a playable score. They are the same functions
// the app's 編輯音符 panel uses (src/lib/music/edit.ts), so a fix made here
// looks and plays exactly like one made by hand.

export type EditOp = {
  op: string;
  id?: string;
  measure?: string | number;
  pitch?: string;
  accidental?: string;
  dur?: string;
  dots?: number;
  verse?: number;
  text?: string;
  on?: boolean;
  side?: string;
  kind?: string;
  form?: string;
  bpm?: number;
  dir?: string;
  staff?: number;
  voice?: number;
  to?: string;
};

export const EDIT_OPS_DOC = `Each edit is {op, …}. Ids come from read_music (notes, chords, rests, marks, measures).
- pitch {id, pitch}: set a note to a sounding pitch like "Eb5", "F#4", "C4" (accidental written only if the key/bar does not already give it)
- accidental {id, accidental: "sharp"|"flat"|"natural"|"none"}: written accidental on a note
- duration {id, dur: "1"|"2"|"4"|"8"|"16"|"32", dots?: 0-2}: length of a note, chord or rest
- delete {id}: a note (in a chord: just that note; alone: becomes a rest), a rest (becomes invisible space), or a mark (chord name, slur, dynamic, …)
- add_note {id, pitch}: add a pitch to this note's chord (makes a chord if needed)
- rest_to_note {id, pitch}: turn a rest into a note of the same length
- tie {id, on: true|false}: tie a note to the same pitch in the next event of its voice, or remove its tie
- lyric {id, verse, text}: one syllable under a note/chord ("" removes it)
- lyrics_from {id, verse, text}: paste a phrase from this note on, one syllable per note (kana split per mora, Latin words kept whole, "-" splits words). Instead of id, {measure, staff?: 1|2} starts at the first sung note of that measure (RH by default). Text with "/" is split only at "/": one piece per note, so a note can carry two kana ("あ/な/どう/し") and an empty piece leaves a note without words ("/ /あ")
- hide / show {id}: hide a note (kept in the file, not shown or played) or show it again
- mark {id, kind: "dynam"|"hairpin"|"dir"|"tempo"|"fermata"|"pedal"|"reh", text?, form?: "cres"|"dim", bpm?, dir?: "down"|"up"}: add a mark at a note (reh = boxed rehearsal letter like "A", put it on the first note or rest of the measure)
- text {id, text}: change the words of a chord name, dynamic, direction or tempo mark
- repeat {measure, side: "start"|"end", on}: repeat barline
- jump {measure, kind: "segno"|"coda"|"tocoda"|"ds"|"dc"|"fine", on}: D.S./Coda marks (segno, coda at the start of the measure; To Coda, D.S., D.C., Fine at its end)
- remove_voice {measure, staff: 1|2, voice: 2…}: delete a whole extra voice in one staff of one measure
- rewrite {measure, staff: 1|2, text}: write one staff of a measure out again when it is too garbled to fix note by note. All its voices are replaced by exactly these events, which must fill the bar: "D5/8 E5/16 F5/16 G5/8. A5/16 [Bb3 F4]/2 r/4 A5/8~ C6/4" (sounding pitch/duration, dots after the duration, [..] a chord, ~ tie to the same pitch in the next event, r rest, s invisible space, R alone = whole-bar rest). Two voices in one staff (stems up and down): separate them with "|", upper voice first, each filling the bar: "r/4 r/8 C4/8~ C4/4. C4/8~ | G3/1~"; a ~ ties to the same voice in the next measure, so write that measure first. Beams by beat and accidentals are added automatically; marks on the old notes go, ties from the previous measure stay
- meter {measure, text: "2/4"}: time signature from this measure on (set it back on the measure after a one-bar change)
- clef {measure, staff, kind: "G"|"F"}: clef of a staff from this measure on (removes a wrong clef change there)
- key {measure, text: "1b"|"2#"|"0"}: key signature of both staves from this measure on (removes a wrong key change there, e.g. one staff read without its flat); the notes after it sound in that key
- fingering {measure, staff: 1|2, text: "4 3 _ 1 2"}: printed fingering for one staff of a measure, one token per note or chord in read_music order (rests left out, tied-over notes counted), "_" for none; replaces the fingering already on that staff there
- slur {id, to}: a slur (phrase arc) from this note or chord to a later one on the same staff, also across barlines (a tie between two notes of the same pitch is "tie", not a slur). {id, on: false} takes away the slur that starts there; delete {id of the slur} works too
- artic {id, kind: "stacc"|"ten"|"acc"|"marc"|"stacciss", on?}: staccato dot, tenuto line, accent, marcato on a note or chord (on: false takes it off)
- barline {measure, kind: "double"|"end"|"single"|"dashed"}: the barline at the end of the measure (double bar before a new section, end = final bar); repeat barlines go with repeat
- ending {measure: 8 or "8-20", text: "1"|"2"|"1,2"|""}: make these measures one 1./2. ending (bracket) with that number, replacing endings on them; text "" takes the endings off those measures. Play order follows (a repeat end goes in the last measure of the 1. ending)
- add_measure {measure, side: "after"|"before"}: add an empty measure (whole-bar rests) next to this one, for a measure the recogniser left out; later measures are renumbered. Fill it with rewrite`;

const ACCID: Record<string, 's' | 'f' | 'n' | null> = { sharp: 's', '#': 's', flat: 'f', b: 'f', natural: 'n', none: null };
const DURS = ['1', '2', '4', '8', '16', '32'];
const JUMPS: Jump[] = ['segno', 'coda', 'tocoda', 'ds', 'dc', 'fine'];

function needId(o: EditOp): string {
  if (!o.id) throw new Error(`${o.op}: needs id`);
  return String(o.id).replace(/^#/, '');
}

function measureId(doc: MeiDoc, o: EditOp): string {
  if (o.measure === undefined || o.measure === null || o.measure === '') throw new Error(`${o.op}: needs measure`);
  return idOf(findMeasure(doc, o.measure));
}

/** Apply one edit. Returns a short description of what changed. */
export function applyEdit(doc: MeiDoc, o: EditOp): string {
  switch (o.op) {
    case 'pitch': {
      const id = needId(o);
      const p = parsePitch(o.pitch ?? '');
      setPitch(doc, id, p.pname, p.oct, p.alter);
      return `${id} → ${pitchName(doc, doc.el(id)!)}`;
    }
    case 'accidental': {
      const id = needId(o);
      const key = (o.accidental ?? '').toLowerCase();
      if (!(key in ACCID)) throw new Error('accidental: sharp, flat, natural or none');
      setAccidental(doc, id, ACCID[key]);
      return `${id} → ${pitchName(doc, doc.el(id)!)}`;
    }
    case 'duration': {
      const id = needId(o);
      const dur = String(o.dur ?? '');
      if (!DURS.includes(dur)) throw new Error('duration: dur must be 1, 2, 4, 8, 16 or 32');
      const dots = Math.max(0, Math.min(2, Number(o.dots ?? 0)));
      setDuration(doc, id, dur as Dur, dots);
      return `${id} → ${dur}${'.'.repeat(dots)}`;
    }
    case 'delete': {
      const id = needId(o);
      const el = doc.el(id);
      if (!el) throw new Error(`No element ${id}`);
      if (['note', 'rest', 'mRest'].includes(el.localName)) {
        const r = deleteNote(doc, id);
        return `deleted ${id}${r.select ? ` (now ${r.select})` : ''}`;
      }
      if (el.localName === 'chord') {
        // The whole chord becomes a rest: delete its notes one by one.
        const notes = doc.chordNotes(el).map(idOf);
        let last = '';
        for (const n of notes) last = deleteNote(doc, n).select ?? last;
        return `deleted chord ${id}${last ? ` (now ${last})` : ''}`;
      }
      if (el.parentElement?.localName === 'measure' && !['staff'].includes(el.localName)) {
        removeControl(doc, id);
        return `deleted ${el.localName} ${id}`;
      }
      throw new Error(`Cannot delete a ${el.localName}`);
    }
    case 'add_note': {
      const id = needId(o);
      const p = parsePitch(o.pitch ?? '');
      const r = addChordTone(doc, id, 2);
      const added = r.select!;
      setPitch(doc, added, p.pname, p.oct, p.alter);
      return `added ${pitchName(doc, doc.el(added)!)} (${added}) to the chord`;
    }
    case 'rest_to_note': {
      const id = needId(o);
      const p = parsePitch(o.pitch ?? '');
      const r = restToNote(doc, id);
      const note = r.select!;
      setPitch(doc, note, p.pname, p.oct, p.alter);
      return `rest ${id} → ${pitchName(doc, doc.el(note)!)} (${note})`;
    }
    case 'tie': {
      const id = needId(o);
      const has = !!tieFrom(doc, id) || ['i', 'm'].includes(doc.el(id)?.getAttribute('tie') ?? '');
      const want = o.on !== false;
      if (has === want) return `${id}: tie already ${want ? 'on' : 'off'}`;
      if (!want && !tieFrom(doc, id)) {
        // A tie written as @tie on the note.
        const el = doc.el(id)!;
        el.removeAttribute('tie');
        return `${id}: tie removed`;
      }
      toggleTie(doc, id);
      return `${id}: tie ${want ? 'added' : 'removed'}`;
    }
    case 'lyric': {
      const id = needId(o);
      setLyric(doc, id, Number(o.verse ?? 1), o.text ?? '');
      return `${id} verse ${o.verse ?? 1}: "${o.text ?? ''}"`;
    }
    case 'lyrics_from': {
      let id: string;
      if (o.id) id = needId(o);
      else {
        const m = doc.el(measureId(doc, o))!;
        const staff = Number(o.staff ?? 1);
        const first = firstSingableIn(doc, m, staff);
        if (!first) throw new Error(`lyrics_from: m${m.getAttribute('n')} has no note to sing in staff ${staff}`);
        id = first;
      }
      const text = o.text ?? '';
      const syl = text.includes('/') ? text.split('/').map((x) => x.trim()) : splitLyrics(text);
      if (!syl.some(Boolean)) throw new Error('lyrics_from: no syllables in text');
      const r = fillLyrics(doc, id, Number(o.verse ?? 1), syl);
      return `verse ${o.verse ?? 1}: ${syl.length} syllables from ${id} (last on ${r.select})`;
    }
    case 'hide':
    case 'show': {
      const id = needId(o);
      const el = doc.el(id);
      if (!el || el.localName !== 'note') throw new Error(`${o.op}: id must be a note`);
      if (isHidden(el) !== (o.op === 'hide')) toggleHidden(doc, id);
      return `${id} ${o.op === 'hide' ? 'hidden' : 'shown'}`;
    }
    case 'mark': {
      const id = needId(o);
      let c: ControlKind;
      switch (o.kind) {
        case 'dynam':
          if (!o.text) throw new Error('mark dynam: text like p, mf, ff');
          c = { kind: 'dynam', text: o.text };
          break;
        case 'hairpin':
          c = { kind: 'hairpin', form: o.form === 'dim' ? 'dim' : 'cres' };
          break;
        case 'dir':
          if (!o.text) throw new Error('mark dir: text');
          c = { kind: 'dir', text: o.text };
          break;
        case 'tempo':
          c = { kind: 'tempo', text: o.text ?? '', bpm: o.bpm ?? null };
          break;
        case 'fermata':
          c = { kind: 'fermata' };
          break;
        case 'pedal':
          c = { kind: 'pedal', dir: o.dir === 'up' ? 'up' : 'down' };
          break;
        case 'reh':
          if (!o.text) throw new Error('mark reh: text like A, B, 1');
          c = { kind: 'reh', text: o.text };
          break;
        default:
          throw new Error('mark: kind must be dynam, hairpin, dir, tempo, fermata, pedal or reh');
      }
      const r = addControl(doc, id, c);
      return `added ${o.kind} (${r.select})`;
    }
    case 'text': {
      const id = needId(o);
      setControlText(doc, id, o.text ?? '');
      return `${id}: "${o.text ?? ''}"`;
    }
    case 'repeat': {
      const mid = measureId(doc, o);
      const side = o.side === 'start' ? 'start' : o.side === 'end' ? 'end' : null;
      if (!side) throw new Error('repeat: side start or end');
      const m = doc.el(mid)!;
      const attr = side === 'start' ? 'left' : 'right';
      const has = [side === 'start' ? 'rptstart' : 'rptend', 'rptboth'].includes(m.getAttribute(attr) ?? '');
      const want = o.on !== false;
      if (has !== want) toggleRepeat(doc, mid, side);
      return `m${m.getAttribute('n')}: repeat ${side} ${want ? 'on' : 'off'}`;
    }
    case 'jump': {
      const mid = measureId(doc, o);
      const kind = o.kind as Jump;
      if (!JUMPS.includes(kind)) throw new Error('jump: kind segno, coda, tocoda, ds, dc or fine');
      const m = doc.el(mid)!;
      const has = Array.from(m.children).some((c) => jumpOf(c) === kind);
      const want = o.on !== false;
      if (has !== want) toggleJump(doc, mid, kind);
      return `m${m.getAttribute('n')}: ${kind} ${want ? 'on' : 'off'}`;
    }
    case 'rewrite': {
      const mid = measureId(doc, o);
      const staff = Number(o.staff ?? 0);
      if (!staff) throw new Error('rewrite: needs staff (1 = RH, 2 = LH)');
      const m = doc.el(mid)!;
      const ids = rewriteStaff(doc, m, staff, o.text ?? '');
      return `m${m.getAttribute('n')} staff ${staff}: rewritten, ${ids.length} events (${ids.join(' ')})`;
    }
    case 'meter': {
      const mid = measureId(doc, o);
      const t = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(o.text ?? '');
      if (!t) throw new Error('meter: text like "4/4", "2/4", "6/8"');
      const m = doc.el(mid)!;
      return `m${m.getAttribute('n')}: meter ${setMeter(doc, m, Number(t[1]), Number(t[2]))}`;
    }
    case 'clef': {
      const mid = measureId(doc, o);
      const staff = Number(o.staff ?? 0);
      if (!staff) throw new Error('clef: needs staff');
      const m = doc.el(mid)!;
      return `m${m.getAttribute('n')} staff ${staff}: clef ${setClef(doc, m, staff, String(o.kind ?? ''))}`;
    }
    case 'key': {
      const mid = measureId(doc, o);
      const t = /^\s*(\d)\s*([b#♭♯])?\s*$/.exec(o.text ?? '');
      if (!t || (Number(t[1]) > 0 && !t[2])) throw new Error('key: text like "1b", "2#" or "0"');
      const fifths = Number(t[1]) * (t[2] === 'b' || t[2] === '♭' ? -1 : 1);
      const m = doc.el(mid)!;
      return `m${m.getAttribute('n')}: key ${setKey(doc, m, fifths)}`;
    }
    case 'fingering': {
      const mid = measureId(doc, o);
      const staff = Number(o.staff ?? 0);
      if (!staff) throw new Error('fingering: needs staff (1 = RH, 2 = LH)');
      const m = doc.el(mid)!;
      return `m${m.getAttribute('n')} staff ${staff}: ${setFingering(doc, m, staff, o.text ?? '')} fingers`;
    }
    case 'slur': {
      const id = needId(o);
      const r = setSlur(doc, id, o.to ? String(o.to).replace(/^#/, '') : undefined, o.on !== false);
      return o.on === false ? `${id}: ${r}` : `slur ${id}→${String(o.to).replace(/^#/, '')} (${r})`;
    }
    case 'artic': {
      const id = needId(o);
      const a = setArtic(doc, id, String(o.kind ?? ''), o.on !== false);
      return `${id}: ${a} ${o.on === false ? 'off' : 'on'}`;
    }
    case 'barline': {
      const mid = measureId(doc, o);
      const m = doc.el(mid)!;
      return `m${m.getAttribute('n')}: ${setBarline(m, String(o.kind ?? ''))} barline`;
    }
    case 'ending': {
      const ref = String(o.measure ?? '').trim();
      const r = /^([^\s–-]+)\s*(?:[-–]\s*([^\s–-]+))?$/.exec(ref);
      if (!r) throw new Error('ending: measure like 8 or "8-20"');
      const first = findMeasure(doc, r[1]);
      const last = r[2] ? findMeasure(doc, r[2]) : first;
      const what = setEnding(doc, first, last, o.on === false ? '' : String(o.text ?? ''));
      const span = first === last ? `m${first.getAttribute('n')}` : `m${first.getAttribute('n')}–${last.getAttribute('n')}`;
      return `${span}: ending ${what}`;
    }
    case 'add_measure': {
      const mid = measureId(doc, o);
      const side = o.side === 'before' ? 'before' : 'after';
      const m = insertMeasure(doc, doc.el(mid)!, side);
      return `new measure m${m.getAttribute('n')} (${idOf(m)}) ${side} ${doc.el(mid)!.getAttribute('n')}`;
    }
    case 'remove_voice': {
      const mid = measureId(doc, o);
      removeLayer(doc, mid, Number(o.staff ?? 1), Number(o.voice ?? 2));
      return `m${doc.el(mid)?.getAttribute('n')}: removed voice ${o.voice ?? 2} of staff ${o.staff ?? 1}`;
    }
    default:
      throw new Error(`Unknown op "${o.op}"`);
  }
}

/** Apply edits in order; all or nothing. */
export function applyEdits(doc: MeiDoc, ops: EditOp[]): string[] {
  const out: string[] = [];
  ops.forEach((o, i) => {
    try {
      out.push(applyEdit(doc, o));
    } catch (e) {
      throw new Error(`Edit ${i + 1} (${o.op}) failed: ${(e as Error).message}. Nothing was saved.`);
    }
  });
  settleMetcon(doc);
  doc.reindex();
  return out;
}
