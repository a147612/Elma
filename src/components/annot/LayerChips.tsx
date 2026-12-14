import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useMemo, useRef, useState } from 'react';
import { LAYER_LABEL, layerOf, NIGHT_PALETTE, PAPER_PALETTE, type Palette } from '../../lib/annot/model';
import { getTools, TOOL_LAYER } from '../../lib/annot/tools';
import { db } from '../../lib/db';
import { savePageItems, setHiddenLayers } from '../../lib/repo';
import { NOTE_NAMES_LABEL, setSettings, useDark, useSettings, type NoteNames } from '../../lib/settings';
import type { AnnotItem, AnnotLayer } from '../../lib/types';
import { toast } from '../Toast';

/** Live annotations of every page of a score: page → live items. */
export function useScoreAnnotations(scoreId: string): Map<number, AnnotItem[]> | undefined {
  return useLiveQuery(async () => {
    const list = await db.annotations.where('scoreId').equals(scoreId).toArray();
    const m = new Map<number, AnnotItem[]>();
    for (const a of list) if (!a.deleted) m.set(a.page, a.items.filter((i) => !i.del));
    return m;
  }, [scoreId]);
}

/** Annotation colours for the paper on screen: night paper in dark mode, else light paper. */
export function usePalette(): Palette {
  const dark = useDark();
  const { nightPaper } = useSettings();
  return dark && nightPaper ? NIGHT_PALETTE : PAPER_PALETTE;
}

/** Is an item shown, given the hidden layers and the note-name style. */
export function useVisible(hidden: AnnotLayer[], noteNames: NoteNames) {
  return useCallback(
    (it: AnnotItem) => {
      const l = layerOf(it);
      return l === 'names' ? noteNames !== 'off' : !hidden.includes(l);
    },
    [hidden, noteNames],
  );
}

type Step = { page: number; before: AnnotItem[]; after: AnnotItem[]; h: number };

/** Saving with undo / redo for one score. */
export function useAnnotEditing(scoreId: string, pages: Map<number, AnnotItem[]> | undefined, hidden: AnnotLayer[]) {
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const [stacks, setStacks] = useState<{ undo: Step[]; redo: Step[] }>({ undo: [], redo: [] });
  const settings = useSettings();

  const commit = useCallback(
    (page: number, next: AnnotItem[], h: number) => {
      const before = pagesRef.current?.get(page) ?? [];
      setStacks((s) => ({ undo: [...s.undo.slice(-99), { page, before, after: next, h }], redo: [] }));
      void savePageItems(scoreId, page, next, h);
      // Drawing on a hidden layer switches it back on.
      const layer = TOOL_LAYER[getTools().tool];
      if (layer === 'names' && settings.noteNames === 'off') {
        setSettings({ noteNames: 'ja' });
        toast('音名已打開（ドレミ）');
      } else if (layer && hiddenRef.current.includes(layer)) {
        void setHiddenLayers(
          scoreId,
          hiddenRef.current.filter((l) => l !== layer),
        );
      }
    },
    [scoreId, settings.noteNames],
  );

  const undo = useCallback(() => {
    setStacks((s) => {
      const step = s.undo[s.undo.length - 1];
      if (!step) return s;
      void savePageItems(scoreId, step.page, step.before, step.h);
      return { undo: s.undo.slice(0, -1), redo: [...s.redo, step] };
    });
  }, [scoreId]);

  const redo = useCallback(() => {
    setStacks((s) => {
      const step = s.redo[s.redo.length - 1];
      if (!step) return s;
      void savePageItems(scoreId, step.page, step.after, step.h);
      return { undo: [...s.undo, step], redo: s.redo.slice(0, -1) };
    });
  }, [scoreId]);

  return { commit, undo, redo, canUndo: stacks.undo.length > 0, canRedo: stacks.redo.length > 0, undoPage: stacks.undo[stacks.undo.length - 1]?.page };
}

const NAME_ORDER: NoteNames[] = ['ja', 'solfege', 'letter', 'off'];
const CHIP_LAYERS: AnnotLayer[] = ['fingering', 'highlight', 'pen', 'cover'];
const DOT: Record<AnnotLayer, keyof Palette> = { fingering: 'fing', highlight: 'yellow', pen: 'warm', cover: 'ink', names: 'name', suggest: 'green' };

/** Toggle chips for annotation layers, plus the note-name style chip. */
export function LayerChips({
  scoreId,
  hidden,
  pages,
  palette,
  editing,
  before,
  after,
  always,
}: {
  scoreId: string;
  hidden: AnnotLayer[];
  pages: Map<number, AnnotItem[]>;
  palette: Palette;
  editing: boolean;
  /** Extra chips (e.g. 可播放, 歌詞) around the layer chips. */
  before?: React.ReactNode;
  after?: React.ReactNode;
  /** Playable scores label notes themselves: always show the note-name chip. */
  always?: boolean;
}) {
  const settings = useSettings();
  const present = useMemo(() => {
    const s = new Set<AnnotLayer>();
    for (const items of pages.values()) for (const i of items) s.add(layerOf(i));
    return s;
  }, [pages]);
  // Correction tape and エルマ 建議 only show a chip once there is some.
  const layers = [...CHIP_LAYERS.filter((l) => l !== 'cover' || present.has('cover')), ...(present.has('suggest') ? (['suggest'] as AnnotLayer[]) : [])];
  const toggle = (l: AnnotLayer) => {
    void setHiddenLayers(scoreId, hidden.includes(l) ? hidden.filter((x) => x !== l) : [...hidden, l]);
  };
  const cycleNames = () => setSettings({ noteNames: NAME_ORDER[(NAME_ORDER.indexOf(settings.noteNames) + 1) % NAME_ORDER.length] });
  if (!present.size && !editing && !always) return before || after ? <div className="layer-chips">{before}{after}</div> : null;
  return (
    <div className="layer-chips" aria-label="標註圖層">
      {before}
      {(present.size > 0 || editing) && layers.map((l) => {
        const on = !hidden.includes(l);
        return (
          <button key={l} className="layer-chip" aria-pressed={on} onClick={() => toggle(l)} title={on ? `隱藏${LAYER_LABEL[l]}` : `顯示${LAYER_LABEL[l]}`}>
            <span className="layer-chip__dot" style={{ background: l === 'cover' ? 'var(--sub)' : palette[DOT[l]] }} />
            {LAYER_LABEL[l]}
          </button>
        );
      })}
      <button className="layer-chip layer-chip--names" onClick={cycleNames} aria-label={`切換音名顯示方式，目前 ${NOTE_NAMES_LABEL[settings.noteNames]}`}>
        音名 {settings.noteNames === 'solfege' ? 'Do Re' : NOTE_NAMES_LABEL[settings.noteNames]}
      </button>
      {after}
    </div>
  );
}
