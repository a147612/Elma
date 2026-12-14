import type { NoteNames } from '../settings';
import type { AnnotItem } from '../types';
import { centerLine, highlighterAlpha, noteName, penOutline, textLines, type Palette } from './model';
import { BOX_LABEL_SIZE } from './tools';

// Draws annotations onto a canvas, for export. Mirrors AnnotItems (SVG) so
// exported pages look like the screen.

export const FONT_GARAMOND = "'EB Garamond', 'Noto Serif TC', serif";
export const FONT_SANS = "-apple-system, 'PingFang TC', 'Hiragino Sans', 'Noto Sans TC', sans-serif";
export const FONT_HAND = "'EB Garamond', 'Noto Serif TC', 'Hiragino Mincho ProN', 'Songti TC', serif";

/** Paint order: correction tape, then highlights, then ink, then labels. */
export function paintOrder(items: AnnotItem[]): AnnotItem[] {
  const rank = (i: AnnotItem) => {
    if (i.t === 'cover') return 0;
    if (i.t === 'box' || (i.t === 'stroke' && i.layer === 'highlight')) return 1;
    if (i.t === 'stroke') return 2;
    if (i.t === 'text') return 3;
    return 4;
  };
  return items
    .map((it, n) => ({ it, n }))
    .sort((a, b) => rank(a.it) - rank(b.it) || a.n - b.n)
    .map((x) => x.it);
}

type DrawOpts = {
  /** Canvas pixels per page unit. */
  scale: number;
  palette: Palette;
  noteNames: NoteNames;
  /** Colour under correction tape (the paper). */
  paper: string;
};

export function drawItems(ctx: CanvasRenderingContext2D, items: AnnotItem[], o: DrawOpts) {
  ctx.save();
  ctx.scale(o.scale, o.scale);
  for (const it of paintOrder(items)) {
    if (it.del) continue;
    ctx.save();
    switch (it.t) {
      case 'cover':
        ctx.fillStyle = o.paper;
        ctx.fillRect(it.x, it.y, it.w, it.h);
        break;
      case 'box':
        ctx.fillStyle = o.palette.hl;
        roundRect(ctx, it.x, it.y, it.w, it.h, 6);
        ctx.fill();
        if (it.label) {
          ctx.fillStyle = o.palette.hlLabel;
          ctx.font = `500 ${BOX_LABEL_SIZE}px ${FONT_SANS}`;
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(it.label, it.x + 4, it.y - 6);
        }
        break;
      case 'stroke':
        if (it.layer === 'pen') {
          ctx.fillStyle = o.palette[it.color];
          ctx.fill(new Path2D(penOutline(it)));
        } else {
          ctx.globalAlpha = highlighterAlpha(it.color);
          ctx.strokeStyle = o.palette[it.color];
          ctx.lineWidth = it.width;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke(new Path2D(centerLine(it)));
        }
        break;
      case 'text': {
        ctx.fillStyle = o.palette[it.color];
        ctx.font = `italic 400 ${it.size}px ${FONT_HAND}`;
        ctx.textBaseline = 'alphabetic';
        textLines(it.text).forEach((line, i) => ctx.fillText(line, it.x, it.y + it.size * (0.95 + i * 1.3)));
        break;
      }
      case 'finger':
        ctx.fillStyle = o.palette.fing;
        ctx.font = `600 ${it.size}px ${FONT_GARAMOND}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(it.text, it.x, it.y);
        break;
      case 'name':
        ctx.fillStyle = o.palette.name;
        ctx.font = `500 ${it.size}px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(noteName(it.step, it.alt, o.noteNames), it.x, it.y);
        break;
    }
    ctx.restore();
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
