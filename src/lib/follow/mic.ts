import { recordingStarted, recordingStopped } from '../audioSession';
import { recentClicks } from '../metronome/engine';
import { OnsetDetector, type Onset } from './dsp';

// The microphone, turned into note attacks for the score follower.

export type Mic = {
  stop(): void;
  /** Loudness now, 0–1 (for a small level meter). */
  level(): number;
  setSensitivity(s: number): void;
};

const FFT = 4096;
const HOP_MS = 20;

export function micSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/** Leave out the pitches of a metronome click heard together with this attack. */
function withoutClicks(o: Onset, perfT: number): Onset {
  const near = recentClicks().filter((c) => perfT - c.at > -40 && perfT - c.at < 260);
  if (!near.length) return o;
  const v = o.v.slice();
  for (const c of near)
    for (const f of c.freqs) {
      const p = Math.round(69 + 12 * Math.log2(f / 440));
      for (const q of [p - 1, p, p + 1]) if (q >= 0 && q < 128) v[q] = 0;
    }
  return { ...o, v };
}

/**
 * Start listening. Call from a tap: the AudioContext is made before the
 * permission prompt so iOS lets it run. Rejects with a message to show when
 * there is no microphone or it was refused.
 */
export async function startMic(onOnset: (o: Onset) => void, opts: { sensitivity: number }): Promise<Mic> {
  if (!micSupported()) throw new Error('這個瀏覽器不能用麥克風');
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC({ latencyHint: 'interactive' });
  void ctx.resume();
  recordingStarted();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
  } catch (e) {
    recordingStopped();
    void ctx.close();
    const name = (e as Error).name;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new Error('沒有麥克風權限：請在瀏覽器或系統設定允許 エルマ 使用麥克風');
    if (name === 'NotFoundError') throw new Error('找不到麥克風');
    throw new Error(`麥克風打不開（${(e as Error).message || name}）`);
  }
  await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = FFT;
  an.smoothingTimeConstant = 0;
  an.minDecibels = -140;
  an.maxDecibels = 0;
  src.connect(an);
  const buf = new Float32Array(an.frequencyBinCount);
  const det = new OnsetDetector({ sampleRate: ctx.sampleRate, fftSize: FFT, sensitivity: opts.sensitivity });
  const timer = setInterval(() => {
    an.getFloatFrequencyData(buf);
    const now = ctx.currentTime;
    const o = det.push(buf, now);
    if (!o) return;
    const perfT = performance.now() - (now - o.t) * 1000;
    onOnset(withoutClicks(o, perfT));
  }, HOP_MS);
  let stopped = false;
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      src.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      recordingStopped();
    },
    level: () => det.level,
    setSensitivity: (s) => det.setSensitivity(s),
  };
}
