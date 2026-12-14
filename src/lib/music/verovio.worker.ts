/// <reference lib="webworker" />
// Verovio (LGPL-3.0, https://www.verovio.org) engraves MEI / MusicXML into
// SVG and computes timing for playback. It is a 7 MB WebAssembly module, so
// it lives in this worker: the page stays responsive while a long score is
// laid out, and the module only loads once a playable score is opened.

import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { BASE_OPTIONS, makeHandlers, type Handlers } from './verovioCore';
import type { WorkerReq, WorkerRes } from './verovioTypes';

let tk: VerovioToolkit | null = null;
const ready = createVerovioModule().then((m) => {
  tk = new VerovioToolkit(m);
  tk.setOptions(BASE_OPTIONS);
});

const handlers = makeHandlers(() => {
  if (!tk) throw new Error('樂譜引擎還沒載入');
  return tk;
});

self.onmessage = async (e: MessageEvent<WorkerReq>) => {
  const { id, op, args } = e.data;
  try {
    await ready;
    const fn = handlers[op as keyof Handlers] as (a: unknown) => unknown;
    if (!fn) throw new Error(`unknown op ${op}`);
    const result = fn(args);
    (self as unknown as Worker).postMessage({ id, ok: true, result } satisfies WorkerRes);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    (self as unknown as Worker).postMessage({ id, ok: false, error: message } satisfies WorkerRes);
  }
};
