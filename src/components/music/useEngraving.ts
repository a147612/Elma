import { useCallback, useEffect, useRef, useState } from 'react';
import type { VerovioOptions } from 'verovio';
import { MeiDoc } from '../../lib/music/mei';
import { player } from '../../lib/music/player';
import { buildSchedule, factsOf, type Facts, type Schedule } from '../../lib/music/schedule';
import { verovio } from '../../lib/music/verovio';
import { capBreaks, capLines, LINE_SLACK, withForcedBreaks, withLineBreaks } from '../../lib/music/lines';
import { addNoteNames, transposeArg, viewCopy, widenCjk } from '../../lib/music/view';
import type { TheoryMarks } from '../../lib/music/theoryView';
import type { FingerMarks } from '../../lib/music/fingerView';
import type { NoteNames } from '../../lib/settings';
import type { Hands } from '../../lib/types';

// Lays out a playable score with Verovio for the current screen and view
// settings, renders pages on demand, and keeps the player's schedule in step.

export type MusicLayout =
  | { kind: 'pages'; w: number; h: number }
  /**
   * One line at a time (phone landscape): as many measures a line as fit, at
   * most `perLine`. `big` is 放大一行.
   */
  | { kind: 'lines'; w: number; perLine: number; big: boolean };

export type EngraveParams = {
  scoreId: string;
  doc: MeiDoc | null;
  /** Bumped on every edit of `doc`. */
  rev: number;
  transpose: number;
  names: NoteNames;
  lyrics: boolean;
  showHidden: boolean;
  hands: Hands;
  layout: MusicLayout | null;
  /** Staff space on screen, CSS px. */
  staffPx: number;
  /** The 樂理 layer is on: room for its marks. */
  theory?: TheoryMarks | null;
  /** Fingering on notes: room for it (fingerView.ts). */
  fingers?: FingerMarks | null;
};

export type Engraving = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  pages: number;
  svg: (n: number) => string | undefined;
  /** The page shown is laid out with the current settings. */
  fresh: (n: number) => boolean;
  ensure: (ns: number[]) => void;
  pageOfMeasure: (id: string) => Promise<number>;
  facts: Facts | null;
  schedule: Schedule | null;
  /** Both hands, whatever playback plays: what score following listens for. */
  fullSchedule: Schedule | null;
  /** Changes whenever pages must be redrawn. */
  layoutKey: string;
};

/** Verovio draws a staff space of 18 px at 100 %. */
const SP_AT_100 = 18;

export function layoutOptions(layout: MusicLayout, staffPx: number): VerovioOptions {
  const scale = Math.max(15, Math.min(200, Math.round((staffPx / SP_AT_100) * 100)));
  const k = 100 / scale;
  if (layout.kind === 'lines') {
    return {
      scale,
      pageWidth: Math.max(300, Math.floor(layout.w * k)),
      pageHeight: 6000,
      adjustPageHeight: true,
      breaks: 'encoded',
      // 放大一行 enlarges the notes 1.5 times but the words only about 1.2
      // times (lyric size 3.6 instead of 4.5), so a dense line still holds
      // two measures. Note names follow in CSS (.music-stage--big).
      ...(layout.big ? { lyricSize: 3.6, lyricWordSpace: 0.6 } : {}),
      pageMarginTop: 30,
      pageMarginBottom: 20,
      pageMarginLeft: 30,
      pageMarginRight: 30,
    };
  }
  // A very tall page (phone editing) is one long scroll: cap it at Verovio's
  // limit and let the page end where the music ends.
  const tall = layout.h * k > 20000;
  return {
    scale,
    pageWidth: Math.max(300, Math.floor(layout.w * k)),
    pageHeight: Math.min(60000, Math.max(300, Math.floor(layout.h * k))),
    adjustPageHeight: tall,
    // Encoded system breaks come from a printed page; a phone needs its own.
    breaks: 'auto',
    pageMarginTop: 40,
    // Room for the page number under the last line (26 px on screen).
    pageMarginBottom: Math.max(30, Math.round(26 * k)),
    pageMarginLeft: 40,
    pageMarginRight: 40,
    // Lines spread out to fill the page, so it does not end in a blank strip
    // (Verovio only stretches a page that is already mostly full). Only the
    // gaps between lines grow: the two hands of a line stay together.
    justifyVertically: !tall,
    justificationSystem: 1,
    justificationStaff: 0,
    justificationBraceGroup: 0,
    justificationBracketGroup: 0,
  };
}

function measureIdsIn(svg: string): string[] {
  const out: string[] = [];
  const re = /<g\s+id="([^"]+)"\s+class="measure\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) out.push(m[1]);
  return out;
}

export function useEngraving(p: EngraveParams): Engraving {
  const [state, setState] = useState<{ status: Engraving['status']; error: string | null; pages: number; layoutKey: string; facts: Facts | null; schedule: Schedule | null; fullSchedule: Schedule | null }>({
    status: 'idle',
    error: null,
    pages: 0,
    layoutKey: '',
    facts: null,
    schedule: null,
    fullSchedule: null,
  });
  const [svgs, setSvgs] = useState<Map<number, { key: string; svg: string }>>(new Map());
  const gen = useRef(0);
  const loadedDocKey = useRef('');
  /** The music as drawn (names added, transposed), before any line breaks. */
  const prepared = useRef<{ key: string; view: string; text: string; transpose: string } | null>(null);
  const inflight = useRef(new Set<number>());
  const measurePage = useRef(new Map<string, number>());
  const timingRef = useRef<{ key: string; facts: Facts; timing: Awaited<ReturnType<typeof verovio.timing>> } | null>(null);

  const layoutOpts = p.layout ? layoutOptions(p.layout, p.staffPx) : null;
  const lines = p.layout?.kind === 'lines' ? p.layout : null;
  const musicKey = p.doc ? `${p.scoreId}|${p.rev}|${p.transpose}|${p.names}|${p.lyrics}|${p.showHidden}` : '';
  // The 樂理 layer and the room for fingering only change what is drawn, not what is played.
  const drawKey = musicKey ? `${musicKey}${p.theory ? `|th:${p.theory.key}` : ''}${p.fingers ? `|fg:${p.fingers.key}` : ''}` : '';
  // Line by line, where the lines break depends on the layout too: a new
  // layout is a new document. Pages are only laid out again.
  const docKey = drawKey && lines ? `${drawKey}|${lines.perLine}|${JSON.stringify(layoutOpts)}` : drawKey;
  const layoutKey = layoutOpts ? `${docKey}|${JSON.stringify(layoutOpts)}` : '';

  useEffect(() => {
    if (!p.doc || !layoutOpts) return;
    const my = ++gen.current;
    const stale = () => gen.current !== my;
    const run = async () => {
      setState((s) => ({ ...s, status: s.pages ? s.status : 'loading', error: null }));
      try {
        let pages: number;
        if (loadedDocKey.current === docKey) {
          pages = (await verovio.relayout(layoutOpts)).pages;
        } else {
          let prep = prepared.current?.key === drawKey ? prepared.current : null;
          if (!prep) {
            const view = viewCopy(p.doc!, { showHidden: p.showHidden, lyrics: p.lyrics, theory: p.theory, fingers: p.fingers });
            const tr = transposeArg(p.transpose);
            if (p.names !== 'off') {
              // Only for the sounding pitches (after transposing): no lines needed.
              const r1 = await verovio.load(view, { ...layoutOpts, breaks: 'none' }, tr, { withPitches: true, returnMei: true });
              if (stale()) return;
              prep = { key: drawKey, view, text: widenCjk(addNoteNames(r1.mei!, r1.pitches ?? {}, p.names)), transpose: '' };
            } else prep = { key: drawKey, view, text: widenCjk(view), transpose: tr };
            prepared.current = prep;
          }
          let text = prep.text;
          if (lines) {
            // How many measures each line holds (lines.ts).
            const slack = lines.big ? LINE_SLACK.big : LINE_SLACK.normal;
            const fill = { ...layoutOpts, pageWidth: Math.floor((layoutOpts.pageWidth as number) * slack) };
            let runs = await verovio.lineRuns(text, fill, prep.transpose);
            if (stale()) return;
            const cuts = capBreaks(runs, lines.perLine);
            if (cuts.length) {
              runs = await verovio.lineRuns(withForcedBreaks(text, cuts), fill, prep.transpose, true);
              if (stale()) return;
            }
            text = withLineBreaks(text, capLines(runs, lines.perLine));
          }
          pages = (await verovio.load(text, layoutOpts, prep.transpose)).pages;
          if (stale()) return;
          loadedDocKey.current = docKey;
          // Timing follows the music, not the lines.
          if (timingRef.current?.key !== musicKey) {
            const timing = await verovio.timing();
            if (stale()) return;
            timingRef.current = { key: musicKey, facts: factsOf(new MeiDoc(prep.view)), timing };
          }
        }
        if (stale()) return;
        measurePage.current = new Map();
        inflight.current = new Set();
        // Old pages stay on screen until their new versions are drawn.
        setSvgs((m) => {
          const next = new Map<number, { key: string; svg: string }>();
          for (const [n, v] of m) if (n <= pages) next.set(n, v);
          return next;
        });
        const t = timingRef.current!;
        const schedule = buildSchedule(t.timing, t.facts, p.hands);
        const fullSchedule = p.hands === 'both' ? schedule : buildSchedule(t.timing, t.facts, 'both');
        player.setSchedule(p.scoreId, schedule);
        setState((s) => ({
          status: 'ready',
          error: null,
          pages,
          layoutKey,
          facts: t.facts,
          schedule,
          // Same music laid out again: keep the same object so following carries on undisturbed.
          fullSchedule: s.fullSchedule && s.facts === t.facts ? s.fullSchedule : fullSchedule,
        }));
      } catch (e) {
        if (stale()) return;
        loadedDocKey.current = '';
        setState((s) => ({ ...s, status: 'error', error: (e as Error).message }));
      }
    };
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);

  // Hands only change what is played.
  useEffect(() => {
    const t = timingRef.current;
    if (!t || state.status !== 'ready') return;
    const schedule = buildSchedule(t.timing, t.facts, p.hands);
    player.setSchedule(p.scoreId, schedule);
    setState((s) => ({ ...s, schedule }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.hands]);

  const ensure = useCallback(
    (ns: number[]) => {
      const my = gen.current;
      for (const n of ns) {
        if (n < 1 || n > state.pages || svgs.get(n)?.key === state.layoutKey || inflight.current.has(n)) continue;
        inflight.current.add(n);
        const key = state.layoutKey;
        void verovio.page(n).then(
          (svg) => {
            if (gen.current !== my) return;
            inflight.current.delete(n);
            for (const id of measureIdsIn(svg)) measurePage.current.set(id, n);
            setSvgs((m) => new Map(m).set(n, { key, svg }));
          },
          () => inflight.current.delete(n),
        );
      }
    },
    [state.pages, state.layoutKey, svgs],
  );

  const pageOfMeasure = useCallback(async (id: string) => {
    const known = measurePage.current.get(id);
    if (known) return known;
    const n = await verovio.pageOf(id);
    if (n > 0) measurePage.current.set(id, n);
    return n;
  }, []);

  return {
    status: state.status,
    error: state.error,
    pages: state.pages,
    svg: (n) => svgs.get(n)?.svg,
    fresh: (n) => svgs.get(n)?.key === state.layoutKey,
    ensure,
    pageOfMeasure,
    facts: state.facts,
    schedule: state.schedule,
    fullSchedule: state.fullSchedule,
    layoutKey: state.layoutKey,
  };
}
