// Hearing note attacks in microphone sound.
//
// Each frame is the spectrum of the last ~85 ms (what Web Audio's
// AnalyserNode gives, in dB). Its peaks (each partial of each note shows as
// one) are placed at their exact frequency and folded into one value per
// MIDI pitch — taking plain bins instead would smear every partial over the
// pitches next to it, as the analyser's window is several bins wide. That is
// squashed on a log scale
// relative to the recent loudest sound, and compared with a frame a moment
// earlier: a new note shows up as a rise at its pitch and its overtones.
// When the total rise peaks above the recent average, that rise per pitch is
// reported as an attack, for the follower to compare with the score.

export type Onset = { t: number; v: Float32Array; strength: number };

export type OnsetOptions = {
  sampleRate: number;
  fftSize: number;
  /** 0 (only clear, loud notes) … 1 (every little sound). Default 0.5. */
  sensitivity?: number;
};

const LOW = 21;
const HIGH = 120;
const LAG = 2;
const COMPRESS = 100;
/** Quietest level that counts as sound at all (linear magnitude, about −85 dB). */
const FLOOR = 10 ** (-85 / 20);

function median(a: ArrayLike<number>, from: number, to: number): number {
  const xs: number[] = [];
  for (let i = from; i < to; i++) xs.push(a[i]);
  xs.sort((x, y) => x - y);
  return xs[xs.length >> 1] ?? 0;
}

type Frame = { t: number; flux: number; d: Float32Array };

export class OnsetDetector {
  private binHz: number;
  private hist: Float32Array[] = [];
  private frames: Frame[] = [];
  private fluxHist: number[] = [];
  private peak = FLOOR * 10;
  private lastOnset = -Infinity;
  private sens: number;
  /** Loudness of the last frame, 0–1, for a level meter. */
  level = 0;

  constructor(opts: OnsetOptions) {
    this.binHz = opts.sampleRate / opts.fftSize;
    this.sens = opts.sensitivity ?? 0.5;
  }

  setSensitivity(s: number) {
    this.sens = Math.max(0, Math.min(1, s));
  }

  /** One analyser frame (dB per bin, fftSize / 2 values) taken at time `t` (seconds). */
  push(db: Float32Array, t: number): Onset | null {
    // Per pitch: the strongest spectral peak that falls on it, linear.
    const s = new Float32Array(128);
    let frameMax = 0;
    const floorDb = 20 * Math.log10(FLOOR);
    const top = Math.min(db.length - 1, Math.ceil((440 * 2 ** ((HIGH + 0.5 - 69) / 12)) / this.binHz));
    for (let k = 2; k < top; k++) {
      const b = db[k];
      if (!(b > floorDb) || b < db[k - 1] || b < db[k + 1]) continue;
      const a = db[k - 1];
      const c = db[k + 1];
      const den = a - 2 * b + c;
      const shift = den < 0 ? (0.5 * (a - c)) / den : 0;
      const f = (k + shift) * this.binHz;
      const p = Math.round(69 + 12 * Math.log2(f / 440));
      if (p < LOW || p > HIGH) continue;
      const lin = 10 ** ((b - 0.25 * (a - c) * shift) / 20);
      if (lin > s[p]) s[p] = lin;
      if (lin > frameMax) frameMax = lin;
    }
    // The loudest recent sound sets the scale; it fades over a few seconds.
    this.peak = Math.max(frameMax, this.peak * 0.993, FLOOR * 10);
    this.level = Math.max(0, Math.min(1, 1 + Math.log10(Math.max(frameMax, 1e-9)) / 4.5));
    const x = new Float32Array(128);
    for (let p = LOW; p <= HIGH; p++) x[p] = s[p] > FLOOR ? Math.log1p((COMPRESS * s[p]) / this.peak) : 0;

    const prev = this.hist.length >= LAG ? this.hist[this.hist.length - LAG] : null;
    this.hist.push(x);
    if (this.hist.length > LAG + 1) this.hist.shift();
    if (!prev) return null;

    const d = new Float32Array(128);
    for (let p = LOW; p <= HIGH; p++) d[p] = Math.max(0, x[p] - prev[p]);
    // A knock or a breath lifts everything a little: keep only what stands out.
    const floor = median(d, LOW, HIGH + 1);
    let flux = 0;
    for (let p = LOW; p <= HIGH; p++) {
      d[p] = Math.max(0, d[p] - floor);
      flux += d[p];
    }

    this.frames.push({ t, flux, d });
    if (this.frames.length > 5) this.frames.shift();
    this.fluxHist.push(flux);
    if (this.fluxHist.length > 60) this.fluxHist.shift();
    if (this.frames.length < 5) return null;

    // Peak in the middle of the last five frames.
    const mid = this.frames[2];
    for (let i = 0; i < 5; i++) if (i !== 2 && this.frames[i].flux > mid.flux) return null;
    const avg = this.fluxHist.reduce((a, b) => a + b, 0) / this.fluxHist.length;
    const base = 1.2 + 4.8 * (1 - this.sens);
    if (mid.flux < avg * 1.3 + base) return null;
    if (mid.t - this.lastOnset < 0.06) return null;
    this.lastOnset = mid.t;
    // The rise over the attack: this frame and its neighbours.
    const v = new Float32Array(128);
    for (let i = 1; i <= 3; i++) for (let p = LOW; p <= HIGH; p++) v[p] += this.frames[i].d[p];
    return { t: mid.t, v, strength: mid.flux };
  }
}
