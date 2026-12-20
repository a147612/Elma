import { useCallback, useEffect, useRef, useState } from 'react';
import { buildEvents } from '../../lib/follow/events';
import { Follower, type FollowUpdate } from '../../lib/follow/follower';
import { startMic, type Mic } from '../../lib/follow/mic';
import { listenKeys, midiAccess, midiInput } from '../../lib/follow/midi';
import { registerCollector, Tally } from '../../lib/practice/log';
import type { Schedule } from '../../lib/music/schedule';
import { getSettings, useSettings } from '../../lib/settings';
import type { Hands } from '../../lib/types';
import { keepAwake, letSleep } from '../../lib/wakeLock';

// 跟彈: listens to the piano (MIDI keys or the microphone) and keeps a
// Follower in step with the score. The viewer turns pages and highlights
// from what it reports; 練習 reads rounds and mistakes from it.

export type FollowStatus = 'off' | 'starting' | 'on' | 'error';

export type FollowInfo = {
  status: FollowStatus;
  input: 'mic' | 'midi' | null;
  /** Name of the MIDI piano listened to. */
  device: string | null;
  error: string | null;
  /** Event index, −1 before the first note. */
  pos: number;
  /** Measure number the player is in, or where the next note is expected. */
  measure: number | null;
  round: number;
  /** Right notes in this round so far, 0–1. */
  accuracy: number | null;
  /** Bumps on every update, for things that read the follower directly. */
  tick: number;
};

const OFF: FollowInfo = { status: 'off', input: null, device: null, error: null, pos: -1, measure: null, round: 1, accuracy: null, tick: 0 };

type Params = {
  scoreId: string;
  /** Both hands, in play order. */
  schedule: Schedule | null;
  staves: number;
  numberOf: (measureId: string) => number;
  loop: { from: number; to: number } | null;
  listen: Hands;
  pct?: number | null;
  onUpdate?: (u: FollowUpdate, f: Follower) => void;
};

export function useFollow(p: Params) {
  const settings = useSettings();
  const [info, setInfo] = useState<FollowInfo>(OFF);
  const follower = useRef<Follower | null>(null);
  const stopInput = useRef<(() => void) | null>(null);
  const mic = useRef<Mic | null>(null);
  const tally = useRef<Tally | null>(null);
  const kind = useRef<'mic' | 'midi'>('mic');
  const latest = useRef(p);
  latest.current = p;

  const report = useCallback((f: Follower, extra: Partial<FollowInfo> = {}) => {
    const e = f.pos >= 0 ? f.events[f.pos] : f.events[f.expected];
    setInfo((s) => ({ ...s, ...extra, pos: f.pos, measure: e?.num ?? null, round: f.current.n, accuracy: f.current.accuracy, tick: s.tick + 1 }));
  }, []);

  /** The A–B stretch each follower was made for. */
  const loops = useRef(new WeakMap<Follower, [number, number] | null>());

  const absorb = useCallback(() => {
    const f = follower.current;
    if (!f || !tally.current) return;
    tally.current.absorb(f, { input: kind.current, loop: loops.current.get(f) ?? null, pct: latest.current.pct ?? null });
  }, []);

  /** A new follower for the current music, stretch and hand, starting at measure `num`. */
  const build = useCallback((startNum: number | null) => {
    const q = latest.current;
    if (!q.schedule) return null;
    const seg = buildEvents(q.schedule, { staves: q.staves, numberOf: q.numberOf, listen: q.listen, range: q.loop });
    if (!seg.events.length) return null;
    const f = new Follower(seg, kind.current === 'midi' ? 'keys' : 'sound');
    loops.current.set(f, q.loop ? [q.loop.from, q.loop.to] : null);
    if (startNum !== null) {
      const i = f.eventOfMeasure(startNum);
      if (i >= 0) f.moveTo(i);
    }
    return f;
  }, []);

  const observe = useCallback(
    (o: Parameters<Follower['observe']>[0]) => {
      const f = follower.current;
      if (!f) return;
      const u = f.observe(o);
      if (u.round) absorb();
      latest.current.onUpdate?.(u, f);
      report(f);
    },
    [absorb, report],
  );

  const stop = useCallback(() => {
    absorb();
    stopInput.current?.();
    stopInput.current = null;
    mic.current = null;
    setInfo((s) => ({ ...OFF, tick: s.tick + 1, round: s.round }));
  }, [absorb]);

  /** Start listening, expecting the first note at measure `startNum` (or the start of the A–B stretch). Call from a tap. */
  const start = useCallback(
    async (startNum: number | null) => {
      if (stopInput.current) return;
      // The screen stays on while it listens. Asked for here, inside the tap:
      // iOS refuses the first lock after an await (the microphone prompt).
      keepAwake('follow');
      const q = latest.current;
      const want = getSettings().followInput;
      setInfo({ ...OFF, status: 'starting' });
      let useMidi = false;
      if (want !== 'mic') {
        const a = await midiAccess();
        useMidi = !!a && !!midiInput();
        if (want === 'midi' && !useMidi) {
          setInfo({ ...OFF, status: 'error', error: a ? '沒有接上 MIDI 電鋼琴：用 USB 線或藍牙連上 FP-40 再試一次' : '這個瀏覽器不支援 MIDI：Mac 上請用 Chrome 開 エルマ，iPhone 請改用麥克風' });
          return;
        }
      }
      kind.current = useMidi ? 'midi' : 'mic';
      if (!tally.current) tally.current = new Tally(kind.current);
      const f = build(q.loop ? null : startNum);
      if (!f) {
        setInfo({ ...OFF, status: 'error', error: '這份樂譜還沒排好版，等一下再試' });
        return;
      }
      follower.current = f;
      try {
        if (useMidi) {
          stopInput.current = listenKeys((k) => observe({ kind: 'keys', pitches: k.pitches, t: k.t }));
          report(f, { status: 'on', input: 'midi', device: midiInput()?.name ?? null, error: null });
        } else {
          const m = await startMic((o) => observe({ kind: 'sound', v: o.v, t: o.t }), { sensitivity: getSettings().micSensitivity });
          mic.current = m;
          stopInput.current = () => m.stop();
          report(f, { status: 'on', input: 'mic', device: null, error: null });
        }
      } catch (e) {
        follower.current = null;
        setInfo({ ...OFF, status: 'error', error: (e as Error).message });
      }
    },
    [build, observe, report],
  );

  // A new A–B stretch, hand, or edited music: a new follower, at the same place.
  const on = info.status === 'on';
  const loopKey = p.loop ? `${p.loop.from}-${p.loop.to}` : '';
  useEffect(() => {
    if (!on || !follower.current) return;
    const old = follower.current;
    const at = old.pos >= 0 ? old.events[old.pos].num : null;
    absorb();
    const f = build(p.loop ? null : at);
    if (f) {
      follower.current = f;
      report(f);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loopKey, p.listen, p.schedule]);

  // Let the screen sleep again once it stops listening (stopped, failed, or left the page).
  const listening = info.status === 'starting' || info.status === 'on';
  useEffect(() => {
    if (!listening) letSleep('follow');
  }, [listening]);
  useEffect(() => () => letSleep('follow'), []);

  useEffect(() => {
    mic.current?.setSensitivity(settings.micSensitivity);
  }, [settings.micSensitivity]);

  // The 日記 collects what was practised when it writes the sitting.
  useEffect(
    () =>
      registerCollector(p.scoreId, () => {
        absorb();
        return tally.current?.take() ?? null;
      }),
    [p.scoreId, absorb],
  );

  // Stop with the page; pause when the app goes to the background (iOS stops the microphone anyway).
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden' && stopInput.current) stop();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      stopInput.current?.();
      stopInput.current = null;
    };
  }, [stop]);

  const moveToMeasure = useCallback(
    (num: number) => {
      const f = follower.current;
      if (!f) return;
      const i = f.eventOfMeasure(num);
      if (i < 0) return;
      f.moveTo(i);
      report(f);
    },
    [report],
  );

  return {
    info,
    start,
    stop,
    moveToMeasure,
    follower: () => follower.current,
    level: () => mic.current?.level() ?? (info.input === 'midi' ? 1 : 0),
    /** Practice counts not yet written to the 日記 (for the heat map). */
    pending: () => {
      absorb();
      return tally.current?.peek() ?? null;
    },
  };
}

export type FollowControl = ReturnType<typeof useFollow>;
