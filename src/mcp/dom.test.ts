// @vitest-environment node
// The server edits MEI with linkedom instead of a browser DOM. Same edits,
// same file: run a batch of edits under both DOMs and compare the results.
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { JSDOM } from 'jsdom';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeHandlers } from '../lib/music/verovioCore';
import { MeiDoc, idOf } from '../lib/music/mei';
import { applyEdits, type EditOp } from './edits';
import { installDom } from './dom';
import { measuresText } from './musicText';
import xml from '../lib/music/__fixtures__/test.musicxml?raw';

let mei = '';
beforeAll(async () => {
  const tk = new VerovioToolkit(await createVerovioModule());
  mei = makeHandlers(() => tk).convert({ text: xml });
}, 60_000);

const g = globalThis as unknown as { DOMParser: unknown; XMLSerializer: unknown };

function withJsdom<T>(fn: () => T): T {
  const w = new JSDOM('').window;
  g.DOMParser = w.DOMParser;
  g.XMLSerializer = w.XMLSerializer;
  return fn();
}

function withLinkedom<T>(fn: () => T): T {
  installDom(true);
  return fn();
}

/** Canonical form: parse with jsdom, attributes sorted (linkedom adds new ones first). */
function canon(text: string): string {
  const w = new JSDOM('').window;
  const d = new w.DOMParser().parseFromString(text, 'application/xml');
  expect(d.getElementsByTagName('parsererror').length).toBe(0);
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const t = (n.textContent ?? '').trim();
      if (t) out.push(t);
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    const attrs = Array.from(el.attributes)
      .filter((a) => !a.name.startsWith('xmlns'))
      .map((a) => `${a.name}="${a.value}"`)
      .sort();
    out.push(`<${el.localName} ${attrs.join(' ')}>`);
    el.childNodes.forEach(walk);
    out.push(`</${el.localName}>`);
  };
  walk(d.documentElement);
  return out.join('\n');
}

function opsFor(doc: MeiDoc): EditOp[] {
  const notes = doc.all('note').filter((n) => doc.eventOf(n) === n);
  const chordNote = doc.all('chord').map((c) => doc.chordNotes(c)[0])[0];
  const rest = doc.all('rest')[0];
  const m = doc.measures();
  return [
    { op: 'pitch', id: idOf(notes[0]), pitch: 'F#5' },
    { op: 'duration', id: idOf(notes[1]), dur: '8', dots: 1 },
    { op: 'lyric', id: idOf(notes[2]), verse: 1, text: 'か' },
    { op: 'lyrics_from', id: idOf(notes[3]), verse: 2, text: 'きょうは いい てんき' },
    { op: 'add_note', id: idOf(notes[4]), pitch: 'C6' },
    { op: 'accidental', id: idOf(notes[5]), accidental: 'natural' },
    ...(chordNote ? [{ op: 'hide', id: idOf(chordNote) } as EditOp] : []),
    ...(rest ? [{ op: 'rest_to_note', id: idOf(rest), pitch: 'G4' } as EditOp] : []),
    { op: 'mark', id: idOf(notes[6]), kind: 'dynam', text: 'mf' },
    { op: 'jump', measure: m[2].getAttribute('n')!, kind: 'segno', on: true },
    { op: 'jump', measure: m[5].getAttribute('n')!, kind: 'ds', on: true },
    { op: 'repeat', measure: m[1].getAttribute('n')!, side: 'start', on: false },
    { op: 'delete', id: idOf(notes[8]) },
  ];
}

describe('linkedom on the server', () => {
  it('makes the same file as the browser DOM', () => {
    vi.useFakeTimers({ now: new Date('2026-12-14T00:00:00Z') });
    try {
      const run = () => {
        const doc = new MeiDoc(mei);
        const out = applyEdits(doc, opsFor(doc));
        return { text: doc.toString(), out, read: measuresText(doc, 0, 3) };
      };
      const a = withJsdom(run);
      const b = withLinkedom(run);
      expect(b.out).toEqual(a.out);
      expect(b.read).toEqual(a.read);
      expect(canon(b.text)).toEqual(canon(a.text));
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the score the same way', () => {
    const a = withJsdom(() => measuresText(new MeiDoc(mei), 0, 7));
    const b = withLinkedom(() => measuresText(new MeiDoc(mei), 0, 7));
    expect(b).toEqual(a);
    expect(a).toContain('RH v1');
    console.log(a);
  });
});
