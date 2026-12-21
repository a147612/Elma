// What エルマ is in the middle of right now. A new version is only swapped in
// (a page reload) when nothing here is going on, so each feature says when it
// starts and stops: playback, 跟彈, the metronome, an open sheet, an upload…

import { useEffect } from 'react';

export type BusyReason =
  | 'play' // the piano is playing
  | 'follow' // 跟彈 is listening
  | 'metronome' // the metronome is ticking
  | 'annotate' // drawing marks on a score
  | 'edit' // editing notes
  | 'sheet' // a sheet or dialog is open
  | 'import' // reading or saving imported files
  | 'omr' // uploading a score for recognition
  | 'backup' // asking for a Google Drive backup
  | 'restore' // restoring a backup
  | 'sync' // cloud sync running
  | 'download'; // downloading every score to this device

const counts = new Map<BusyReason, number>();
const subs = new Set<() => void>();

function changed() {
  subs.forEach((fn) => fn());
}

/** Mark `reason` as going on until the returned function is called (once is enough). */
export function hold(reason: BusyReason): () => void {
  counts.set(reason, (counts.get(reason) ?? 0) + 1);
  changed();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (counts.get(reason) ?? 1) - 1;
    if (n > 0) counts.set(reason, n);
    else counts.delete(reason);
    changed();
  };
}

/** Wraps an async job in hold/release. */
export async function holding<T>(reason: BusyReason, job: () => Promise<T>): Promise<T> {
  const release = hold(reason);
  try {
    return await job();
  } finally {
    release();
  }
}

/** Everything going on right now. */
export function busyReasons(): BusyReason[] {
  return [...counts.keys()];
}

/** Is any of `reasons` (or anything at all) going on? */
export function isBusy(reasons?: readonly BusyReason[]): boolean {
  if (!reasons) return counts.size > 0;
  return reasons.some((r) => counts.has(r));
}

export function onBusyChange(fn: () => void): () => void {
  subs.add(fn);
  return () => void subs.delete(fn);
}

/** Holds `reason` while `on` is true. */
export function useBusy(reason: BusyReason, on: boolean) {
  useEffect(() => (on ? hold(reason) : undefined), [reason, on]);
}

const NOT_TYPING = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file']);

/** Is the person typing into a field right now? (A slider or switch with focus does not count.) */
export function typing(el: Element | null = typeof document === 'undefined' ? null : document.activeElement): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return !NOT_TYPING.has(el.type);
  return el instanceof HTMLElement && (el.isContentEditable || !!el.closest('[contenteditable=""],[contenteditable="true"]'));
}

/** Tests only. */
export function resetBusy() {
  counts.clear();
  changed();
}
