import type { VerovioOptions } from 'verovio';
import type { Timing, WorkerReq, WorkerRes } from './verovioTypes';

// Page-side handle to the Verovio worker. Calls are queued in order, because
// the worker holds one loaded document at a time.

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
let chain: Promise<unknown> = Promise.resolve();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./verovio.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerRes>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      const err = new Error(e.message || '樂譜引擎載入失敗');
      pending.forEach((p) => p.reject(err));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

function call<T>(op: string, args: unknown, transfer: Transferable[] = []): Promise<T> {
  const run = () =>
    new Promise<T>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      getWorker().postMessage({ id, op, args } satisfies WorkerReq, transfer);
    });
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

/** Start loading the engine early (e.g. when a playable score opens). */
export function warmUp() {
  getWorker();
}

export const verovio = {
  convertMusicXml: (src: { text?: string; zip?: ArrayBuffer }) =>
    call<string>('convert', src, src.zip ? [src.zip] : []),
  load: (mei: string, options: VerovioOptions, transpose = '', opts: { withPitches?: boolean; returnMei?: boolean } = {}) =>
    call<{ pages: number; mei: string | null; pitches: Record<string, number> | null }>('load', {
      mei,
      options,
      transpose,
      withPitches: !!opts.withPitches,
      returnMei: !!opts.returnMei,
    }),
  relayout: (options: VerovioOptions) => call<{ pages: number }>('relayout', { options }),
  page: (n: number) => call<string>('page', { n }),
  timing: () => call<Timing>('timing', {}),
  pageOf: (id: string) => call<number>('pageOf', { id }),
};
