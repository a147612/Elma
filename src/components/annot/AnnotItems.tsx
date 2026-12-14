import { memo } from 'react';
import { FONT_GARAMOND, FONT_HAND, FONT_SANS, paintOrder } from '../../lib/annot/draw';
import { centerLine, highlighterAlpha, noteName, penOutline, textLines, type Palette } from '../../lib/annot/model';
import { BOX_LABEL_SIZE } from '../../lib/annot/tools';
import type { NoteNames } from '../../lib/settings';
import type { AnnotItem } from '../../lib/types';

type Props = {
  items: AnnotItem[];
  palette: Palette;
  noteNames: NoteNames;
  /** Show outlines of correction tape while editing. */
  editing?: boolean;
  /** Items being erased are drawn faint. */
  fading?: Set<string>;
};

/** SVG for a page's annotations, in page units. */
export const AnnotItems = memo(function AnnotItems({ items, palette, noteNames, editing, fading }: Props) {
  return (
    <>
      {paintOrder(items).map((it) => (
        <g key={it.id} opacity={fading?.has(it.id) ? 0.25 : undefined}>
          <Item it={it} palette={palette} noteNames={noteNames} editing={editing} />
        </g>
      ))}
    </>
  );
});

export function Item({ it, palette, noteNames, editing }: { it: AnnotItem; palette: Palette; noteNames: NoteNames; editing?: boolean }) {
  switch (it.t) {
    case 'cover':
      return (
        <rect
          x={it.x}
          y={it.y}
          width={it.w}
          height={it.h}
          fill="var(--sheet-paper, #fffdf8)"
          stroke={editing ? palette.select : undefined}
          strokeWidth={editing ? 1.5 : undefined}
          strokeDasharray={editing ? '6 5' : undefined}
          strokeOpacity={0.6}
        />
      );
    case 'box':
      return (
        <>
          <rect x={it.x} y={it.y} width={it.w} height={it.h} rx={6} fill={palette.hl} />
          {it.label && (
            <text x={it.x + 4} y={it.y - 6} fontSize={BOX_LABEL_SIZE} fontWeight={500} fill={palette.hlLabel} fontFamily={FONT_SANS}>
              {it.label}
            </text>
          )}
        </>
      );
    case 'stroke':
      return it.layer === 'pen' ? (
        <path d={penOutline(it)} fill={palette[it.color]} />
      ) : (
        <path
          d={centerLine(it)}
          fill="none"
          stroke={palette[it.color]}
          strokeOpacity={highlighterAlpha(it.color)}
          strokeWidth={it.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case 'text':
      return (
        <text fontSize={it.size} fill={palette[it.color]} fontFamily={FONT_HAND} fontStyle="italic">
          {textLines(it.text).map((line, i) => (
            <tspan key={i} x={it.x} y={it.y + it.size * (0.95 + i * 1.3)}>
              {line || ' '}
            </tspan>
          ))}
        </text>
      );
    case 'finger':
      return (
        <text x={it.x} y={it.y} fontSize={it.size} fontWeight={600} fill={palette.fing} fontFamily={FONT_GARAMOND} textAnchor="middle" dominantBaseline="central">
          {it.text}
        </text>
      );
    case 'name':
      return (
        <text x={it.x} y={it.y} fontSize={it.size} fontWeight={500} fill={palette.name} fontFamily={FONT_SANS} textAnchor="middle" dominantBaseline="central">
          {noteName(it.step, it.alt, noteNames)}
        </text>
      );
  }
}
