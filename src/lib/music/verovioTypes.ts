// Messages between the page and the Verovio worker.

export type WorkerReq = { id: number; op: string; args: unknown };
export type WorkerRes = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** One row of Verovio's time map: what starts and stops at a moment. */
export type TimeEntry = {
  /** Milliseconds from the start at the written tempo. */
  tstamp: number;
  /** Position in quarter notes from the start (repeats unfolded). */
  qstamp: number;
  on?: string[];
  off?: string[];
  tempo?: number;
  measureOn?: string;
};

export type NoteTiming = { pitch: number; time: number; duration: number };

export type Timing = { map: TimeEntry[]; notes: Record<string, NoteTiming> };
