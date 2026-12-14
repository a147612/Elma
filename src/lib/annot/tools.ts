import { useSyncExternalStore } from 'react';
import type { AnnotLayer, InkColor } from '../types';

// Which annotation tool is in hand, and its options. Kept per device.

export type Tool = 'pen' | 'highlighter' | 'box' | 'finger' | 'name' | 'text' | 'cover' | 'eraser' | 'lasso';

export const TOOLS: { id: Tool; label: string }[] = [
  { id: 'pen', label: '手寫筆' },
  { id: 'highlighter', label: '螢光筆' },
  { id: 'box', label: '重點框' },
  { id: 'finger', label: '指法' },
  { id: 'name', label: '音名' },
  { id: 'text', label: '文字' },
  { id: 'cover', label: '修正帶' },
  { id: 'eraser', label: '橡皮擦' },
  { id: 'lasso', label: '圈選' },
];

/** The layer a tool draws on, so drawing on a hidden layer can switch it back on. */
export const TOOL_LAYER: Partial<Record<Tool, AnnotLayer>> = {
  pen: 'pen',
  highlighter: 'highlight',
  box: 'highlight',
  finger: 'fingering',
  name: 'names',
  text: 'pen',
  cover: 'cover',
};

export type Size = 's' | 'm' | 'l';

export type ToolState = {
  tool: Tool;
  penColor: InkColor;
  penSize: Size;
  hlColor: InkColor;
  textColor: InkColor;
  finger: string;
  nameStep: number;
  nameAlt: number;
  /** Size of fingering, note names and text. */
  labelSize: Size;
  /**
   * With a pencil, draw only with the pencil and let fingers turn pages.
   * null = decide automatically once a pencil is seen.
   */
  penOnly: boolean | null;
  /** A pencil has been used on this device. */
  penSeen: boolean;
};

const KEY = 'elma.annotTools';
const DEFAULTS: ToolState = {
  tool: 'pen',
  penColor: 'warm',
  penSize: 'm',
  hlColor: 'yellow',
  textColor: 'warm',
  finger: '1',
  nameStep: 0,
  nameAlt: 0,
  labelSize: 'm',
  penOnly: null,
  penSeen: false,
};

function load(): ToolState {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

let current = typeof localStorage !== 'undefined' ? load() : { ...DEFAULTS };
const subs = new Set<() => void>();

export function getTools(): ToolState {
  return current;
}

export function setTools(patch: Partial<ToolState>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* private mode */
  }
  subs.forEach((fn) => fn());
}

export function useTools(): ToolState {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    getTools,
    getTools,
  );
}

let lastPen = 0;
/** Called while a pencil draws, so palm touches nearby are not taken as page swipes. */
export function markPenActivity() {
  lastPen = Date.now();
}
export function penRecentlyActive(): boolean {
  return Date.now() - lastPen < 1200;
}

/** Pencil-only drawing is on when chosen, or automatically once a pencil was used. */
export function penOnlyActive(s: ToolState): boolean {
  return s.penOnly ?? s.penSeen;
}

export const PEN_WIDTH: Record<Size, number> = { s: 3, m: 5, l: 8 };
export const HIGHLIGHTER_WIDTH = 22;
export const LABEL_SCALE: Record<Size, number> = { s: 0.8, m: 1, l: 1.3 };
// Sizes in page units (the page is 1000 wide): on a phone, fingering is about
// 12 px; on paper or a tablet it grows with the page, like real pencil marks.
export const FINGER_SIZE = 34;
export const NAME_SIZE = 28;
export const TEXT_SIZE = 38;
export const BOX_LABEL_SIZE = 30;
