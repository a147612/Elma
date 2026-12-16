// Test helpers: real piano sound for the microphone path, without a browser.
// Notes are rendered from the app's own piano samples (decoded with ffmpeg)
// and cut into frames the way Web Audio's AnalyserNode does.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { nearestSample, sampleName } from '../music/piano';

export const SR = 48000;

export function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const cache = new Map<number, Float32Array>();
function sample(midi: number): Float32Array {
  const s = nearestSample(midi);
  let buf = cache.get(s);
  if (!buf) {
    const file = join(__dirname, '../../../public/samples/piano', `${sampleName(s)}.mp3`);
    if (!existsSync(file)) throw new Error(`missing ${file}`);
    const raw = execFileSync('ffmpeg', ['-v', 'quiet', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(SR), '-'], { maxBuffer: 64 << 20 });
    buf = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4).slice();
    cache.set(s, buf);
  }
  return buf;
}

export type RenderNote = { pitch: number; on: number; off: number; vel: number };

/** Mix notes (seconds) into mono audio at `gain`, with a little room noise. */
export function render(notes: RenderNote[], length: number, opts: { gain?: number; noise?: number; seed?: number } = {}): Float32Array {
  const out = new Float32Array(Math.ceil((length + 1) * SR));
  const gain = opts.gain ?? 0.3;
  // A key struck again is let up just before: its damper stops the old sound.
  const byPitch = new Map<number, RenderNote[]>();
  for (const n of notes) byPitch.set(n.pitch, [...(byPitch.get(n.pitch) ?? []), n]);
  const cut = new Map<RenderNote, number>();
  for (const list of byPitch.values()) {
    list.sort((a, b) => a.on - b.on);
    for (let i = 0; i + 1 < list.length; i++) if (list[i].off > list[i + 1].on - 0.06) cut.set(list[i], Math.max(list[i].on + 0.05, list[i + 1].on - 0.06));
  }
  for (const n of notes) {
    const src = sample(n.pitch);
    const rate = 2 ** ((n.pitch - nearestSample(n.pitch)) / 12);
    const start = Math.round(n.on * SR);
    const damped = cut.get(n);
    const offAt = Math.round(((damped ?? n.off) - n.on) * SR);
    const release = (damped ? 0.04 : 0.25) * SR;
    const len = Math.min(out.length - start, Math.floor(src.length / rate), offAt + release);
    for (let i = 0; i < len; i++) {
      const pos = i * rate;
      const k = Math.floor(pos);
      const frac = pos - k;
      let v = src[k] * (1 - frac) + (src[k + 1] ?? 0) * frac;
      if (i > offAt) v *= 1 - (i - offAt) / release;
      out[start + i] += v * n.vel * gain;
    }
  }
  let s = (opts.seed ?? 1) >>> 0;
  const noise = opts.noise ?? 0.002;
  for (let i = 0; i < out.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] += (s / 2 ** 32 - 0.5) * 2 * noise;
  }
  return out;
}

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/** dB spectra every `hop` seconds, like AnalyserNode.getFloatFrequencyData (Blackman window, no smoothing). */
export function* frames(audio: Float32Array, fftSize = 4096, hop = 0.02): Generator<{ t: number; db: Float32Array }> {
  const win = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) win[i] = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / fftSize) + 0.08 * Math.cos((4 * Math.PI * i) / fftSize);
  const step = Math.round(hop * SR);
  for (let end = fftSize; end <= audio.length; end += step) {
    const re = new Float64Array(fftSize);
    const im = new Float64Array(fftSize);
    for (let i = 0; i < fftSize; i++) re[i] = audio[end - fftSize + i] * win[i];
    fft(re, im);
    const db = new Float32Array(fftSize / 2);
    for (let k = 0; k < fftSize / 2; k++) db[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / fftSize + 1e-12);
    yield { t: end / SR, db };
  }
}
