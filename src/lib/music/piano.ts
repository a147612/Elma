// 平台鋼琴: a sampled grand piano for playback.
//
// Samples: Salamander Grand Piano V3 by Alexander Holm (Yamaha C5),
// CC BY 3.0, as packaged in the Tone.js audio collection. One recording every
// minor third; notes in between are the nearest sample, re-pitched.

const NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'];

/** MIDI numbers of the recorded notes: A0, C1, D♯1, F♯1, A1 … C8. */
export const SAMPLE_MIDI: number[] = (() => {
  const out = [21];
  for (let m = 24; m <= 108; m += 3) out.push(m);
  return out;
})();

export function sampleName(midi: number): string {
  return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

export function nearestSample(midi: number): number {
  let best = SAMPLE_MIDI[0];
  for (const s of SAMPLE_MIDI) if (Math.abs(s - midi) < Math.abs(best - midi)) best = s;
  return best;
}

export type Voice = { stop: (at: number, release?: number) => void; end: number };

export class Piano {
  private buffers = new Map<number, AudioBuffer>();
  private loading: Promise<void> | null = null;
  readonly out: GainNode;

  constructor(readonly ctx: AudioContext) {
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;
    // A gentle limiter so thick chords don't clip.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 8;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    this.out.connect(comp);
    comp.connect(ctx.destination);
  }

  get ready(): boolean {
    return this.buffers.size === SAMPLE_MIDI.length;
  }

  load(onProgress?: (done: number, total: number) => void): Promise<void> {
    if (this.loading) return this.loading;
    let done = 0;
    const base = `${import.meta.env.BASE_URL}samples/piano/`;
    this.loading = Promise.all(
      SAMPLE_MIDI.map(async (m) => {
        const res = await fetch(`${base}${sampleName(m)}.mp3`);
        if (!res.ok) throw new Error(`鋼琴音色載入失敗（${res.status}）`);
        const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
        this.buffers.set(m, buf);
        onProgress?.(++done, SAMPLE_MIDI.length);
      }),
    ).then(
      () => undefined,
      (e) => {
        this.loading = null;
        throw e;
      },
    );
    return this.loading;
  }

  /** Start a note at `time` (AudioContext seconds). Velocity 0–1. */
  play(midi: number, time: number, vel: number, offTime: number): Voice | null {
    const s = nearestSample(midi);
    const buf = this.buffers.get(s);
    if (!buf) return null;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.pow(2, (midi - s) / 12);
    // Softer notes are darker as well as quieter.
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1400 + vel * vel * 9000;
    filter.Q.value = 0.4;
    const g = ctx.createGain();
    const peak = Math.pow(vel, 1.5) * 0.9;
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(peak, time + 0.004);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.out);
    src.start(time);
    // Normal end: the key comes up at offTime.
    const relAt = Math.max(offTime, time + 0.01);
    g.gain.setValueAtTime(peak, relAt);
    g.gain.setTargetAtTime(0, relAt, 0.07);
    src.stop(relAt + 0.6);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      g.disconnect();
    };
    let cut = false;
    const voice: Voice = {
      end: offTime,
      // Early stop (pause, seek): a quick fade from wherever it is.
      stop: (at: number, release = 0.05) => {
        if (cut || at >= relAt) return;
        cut = true;
        const t = Math.max(at, ctx.currentTime);
        const gain = g.gain as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
        if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(t);
        else {
          gain.cancelScheduledValues(t);
          gain.setValueAtTime(t < time ? 0 : peak, t);
        }
        gain.setTargetAtTime(0, t, release / 3);
        try {
          src.stop(t + release * 2);
        } catch {
          /* already stopped */
        }
      },
    };
    return voice;
  }
}
