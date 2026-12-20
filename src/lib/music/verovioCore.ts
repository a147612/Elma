// The Verovio calls behind the worker, kept apart from the worker plumbing so
// tests can run them in Node with the same options.

import type { VerovioToolkit } from 'verovio/esm';
import type { VerovioOptions } from 'verovio';
import type { TimeEntry } from './verovioTypes';
import { measureIds } from './lines';

export const BASE_OPTIONS: VerovioOptions = {
  header: 'none',
  footer: 'none',
  svgViewBox: true,
  svgRemoveXlink: true,
  breaks: 'auto',
  adjustPageHeight: false,
  justifyVertically: false,
  lyricVerseCollapse: true,
  mnumInterval: 0,
  xmlIdChecksum: true,
};

/** Every note id in a loaded document (regex is enough: Verovio writes one form). */
function noteIds(mei: string): string[] {
  const out: string[] = [];
  const re = /<note\b[^>]*?\sxml:id="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(mei))) out.push(m[1]);
  return out;
}

export function makeHandlers(toolkit: () => VerovioToolkit) {
  return {
    /** MusicXML (text or .mxl zip) → MEI, keeping everything Verovio understands. */
    convert(a: { text?: string; zip?: ArrayBuffer }) {
      const t = toolkit();
      t.resetOptions();
      t.setOptions({ ...BASE_OPTIONS, breaks: 'none' });
      const ok = a.zip ? t.loadZipDataBuffer(a.zip) : t.loadData(a.text ?? '');
      if (!ok) throw new Error('讀不懂這份 MusicXML');
      return t.getMEI({ removeIds: false });
    },

    /**
     * Load a document for viewing. With `transpose`, Verovio rewrites pitches and
     * key signatures; `withPitches` also returns the sounding MIDI pitch of every
     * note so note names can be added.
     */
    load(a: { mei: string; options: VerovioOptions; transpose: string; withPitches: boolean; returnMei: boolean }) {
      const t = toolkit();
      t.resetOptions();
      t.setOptions({ ...BASE_OPTIONS, ...a.options, transpose: a.transpose });
      if (!t.loadData(a.mei)) throw new Error('樂譜引擎讀不了這份樂譜');
      let mei: string | null = null;
      let pitches: Record<string, number> | null = null;
      if (a.returnMei || a.withPitches) mei = t.getMEI({ removeIds: false });
      if (a.withPitches && mei) {
        t.renderToTimemap();
        pitches = {};
        for (const id of noteIds(mei)) {
          const v = t.getMIDIValuesForElement(id);
          if (v && typeof v.pitch === 'number' && v.pitch > 0) pitches[id] = v.pitch;
        }
      }
      return { pages: t.getPageCount(), mei: a.returnMei ? mei : null, pitches };
    },

    /**
     * How many measures Verovio puts on each line of `options.pageWidth`, in
     * order: filled freely (breaks 'auto'), or with `forced` also around the
     * line breaks written in (breaks 'line'). Replaces the loaded document.
     */
    lineRuns(a: { mei: string; options: VerovioOptions; transpose: string; forced?: boolean }) {
      const t = toolkit();
      t.resetOptions();
      // One line a page: a measure's page number is its line.
      t.setOptions({ ...BASE_OPTIONS, ...a.options, breaks: a.forced ? 'line' : 'auto', systemMaxPerPage: 1, adjustPageHeight: true, transpose: a.transpose });
      if (!t.loadData(a.mei)) throw new Error('樂譜引擎讀不了這份樂譜');
      const runs: number[] = [];
      let line = 0;
      for (const id of measureIds(a.mei)) {
        const n = t.getPageWithElement(id);
        if (!runs.length || (n > 0 && n !== line)) {
          runs.push(0);
          if (n > 0) line = n;
        }
        runs[runs.length - 1]++;
      }
      return runs;
    },

    /** New page size or spacing without reloading the document. */
    relayout(a: { options: VerovioOptions }) {
      const t = toolkit();
      t.setOptions(a.options);
      t.redoLayout();
      return { pages: t.getPageCount() };
    },

    page(a: { n: number }) {
      return toolkit().renderToSVG(a.n, false);
    },

    /** Unfolded timing (repeats played out) plus each note's pitch and length. */
    timing() {
      const t = toolkit();
      const map = t.renderToTimemap({ includeMeasures: true, includeRests: false }) as TimeEntry[];
      const notes: Record<string, { pitch: number; time: number; duration: number }> = {};
      for (const e of map) {
        for (const id of e.on ?? []) {
          if (notes[id]) continue;
          const v = t.getMIDIValuesForElement(id);
          if (v && v.pitch > 0) notes[id] = { pitch: v.pitch, time: v.time, duration: v.duration };
        }
      }
      return { map, notes };
    },

    pageOf(a: { id: string }) {
      return toolkit().getPageWithElement(a.id);
    },
  };
}

export type Handlers = ReturnType<typeof makeHandlers>;
