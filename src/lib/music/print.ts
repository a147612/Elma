import type { VerovioOptions } from 'verovio';
import type { NoteNames } from '../settings';
import type { Score } from '../types';
import { MeiDoc } from './mei';
import type { Engine } from './verovio';
import type { FingerMarks } from './fingerView';
import { addNoteNames, transposeArg, viewCopy, widenCjk, type PrintHead } from './view';

// A playable score laid out on A4 paper, for export and library thumbnails.
// Pages are drawn by the browser from Verovio's SVG (which carries its own
// music font) onto a canvas.

/** Staff space on paper, mm (a printed piano score is about 1.6–1.8). */
const STAFF_MM = 1.7;
/** Verovio units per staff space at scale 100. */
const UNITS_PER_SPACE = 18;
const mm = (v: number) => Math.round((v / STAFF_MM) * UNITS_PER_SPACE);

export const A4 = { w: 210, h: 297 };

export const PRINT_OPTIONS: VerovioOptions = {
  scale: 100,
  pageWidth: mm(A4.w),
  pageHeight: mm(A4.h),
  pageMarginTop: mm(11),
  pageMarginBottom: mm(9),
  pageMarginLeft: mm(13),
  pageMarginRight: mm(13),
  breaks: 'auto',
  header: 'encoded',
  footer: 'encoded',
  adjustPageHeight: false,
  justifyVertically: true,
};

export type PrintSettings = {
  lyrics: boolean;
  names: NoteNames;
  transpose: number;
  /** Fingering on notes that goes on the paper: room for it, as on screen. */
  fingers?: FingerMarks | null;
};

/** Title, and composer / arranger, for the first page. */
export function printHead(score: Score, transpose: number, keyName?: string): PrintHead {
  const credits = [score.composer && `作曲 ${score.composer}`, score.arranger && `編曲 ${score.arranger}`].filter(Boolean).join('　');
  const left = transpose ? `移調 ${transpose > 0 ? '+' : ''}${transpose}${keyName ? `（${keyName}）` : ''}` : '';
  return { title: score.title, right: credits || undefined, left: left || undefined };
}

/** Lay the score out on A4 pages in `eng`; returns the number of pages. */
export async function layOutForPrint(eng: Engine, mei: string, score: Score, s: PrintSettings, keyName?: string): Promise<number> {
  const view = viewCopy(new MeiDoc(mei), { showHidden: false, lyrics: s.lyrics, head: printHead(score, s.transpose, keyName), fingers: s.fingers });
  const tr = transposeArg(s.transpose);
  if (s.names !== 'off') {
    const r = await eng.load(view, PRINT_OPTIONS, tr, { withPitches: true, returnMei: true });
    const named = addNoteNames(r.mei!, r.pitches ?? {}, s.names);
    return (await eng.load(widenCjk(named), PRINT_OPTIONS, '')).pages;
  }
  return (await eng.load(widenCjk(view), PRINT_OPTIONS, tr)).pages;
}

/** Same look as on screen, in print colours: names blue sans-serif, lyrics brown serif. */
const PRINT_CSS = `
g.staff > path { color: #3a3833; }
g.verse.elma-name { color: #3d5f92; fill: #3d5f92; font-family: -apple-system, 'Hiragino Sans', 'PingFang TC', 'Noto Sans JP', 'Noto Sans TC', sans-serif; }
g.verse.elma-name tspan[font-size] { font-size: 320px; font-weight: 500; }
g.verse:not(.elma-name) { color: #7f3c20; fill: #7f3c20; font-family: 'Hiragino Mincho ProN', 'Songti TC', 'Noto Serif JP', 'Noto Serif TC', serif; }
g.elma-fing { opacity: 0; }
g.pgHead { font-family: 'Hiragino Mincho ProN', 'Songti TC', 'Noto Serif JP', 'Noto Serif TC', serif; }
`;

/** Width / height of an engraved page. */
export function svgAspect(svg: string): number {
  const vb = /<svg\b[^>]*?\bviewBox="([^"]+)"/.exec(svg)?.[1].split(/\s+/).map(Number);
  return vb && vb[2] > 0 && vb[3] > 0 ? vb[2] / vb[3] : A4.w / A4.h;
}

function loadSvg(svg: string): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('畫不出這一頁'));
    img.src = url;
  }).finally(() => setTimeout(() => URL.revokeObjectURL(url), 1000));
}

/** One engraved page on white paper, `widthPx` wide. */
export async function svgCanvas(svg: string, widthPx: number): Promise<HTMLCanvasElement> {
  const w = Math.round(widthPx);
  const h = Math.round(w / svgAspect(svg));
  const sized = svg.replace(/<svg\b([^>]*)>/, (_, attrs: string) => `<svg width="${w}" height="${h}"${attrs}><style>${PRINT_CSS}</style>`);
  const img = await loadSvg(sized);
  try {
    await img.decode();
  } catch {
    /* drawn below anyway */
  }
  // Safari loads the SVG's own font (tempo notes, Coda signs) just after the
  // image itself; give it a moment.
  await new Promise((r) => setTimeout(r, 120));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return c;
}

/** An element holding the page's SVG, for reading measure positions. */
export function svgRoot(svg: string): HTMLElement {
  const div = document.createElement('div');
  div.innerHTML = svg;
  return div;
}
