import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useMemo } from 'react';
import { db } from '../../lib/db';
import { metronome, useMetronome, type MetroConfig } from '../../lib/metronome/engine';
import { clampBpm, fitAccents, parseMeter } from '../../lib/metronome/meter';
import { clampPct, DEFAULT_SCORE_METRO, scoreConfig, SCORE_DEFAULT_BPM, setFreeConfig, useFreeConfig } from '../../lib/metronome/prefs';
import { setScoreMetro, updateScore } from '../../lib/repo';
import type { Progress, Score, ScoreMetro } from '../../lib/types';

export type MetroMode = 'free' | 'score';

/**
 * The metronome as one screen sees it: the config for its mode (standalone,
 * or a score's), whether the shared engine is currently playing that, and
 * how to change it.
 */
export function useMetro(mode: MetroMode, score: Score | null | undefined) {
  const eng = useMetronome();
  const free = useFreeConfig();
  const progress = useLiveQuery(async () => (score ? ((await db.progress.get(score.id)) ?? null) : null), [score?.id]);
  const metro: ScoreMetro = progress?.metro ?? DEFAULT_SCORE_METRO;

  const cfg: MetroConfig = useMemo(
    () => (mode === 'score' && score ? scoreConfig(score, metro, free) : free),
    [mode, score, metro, free],
  );

  const active =
    eng.playing &&
    (mode === 'free' ? eng.source.kind === 'free' : eng.source.kind === 'score' && !!score && eng.source.scoreId === score.id);

  const tempo = score?.tempo || SCORE_DEFAULT_BPM;
  const pct = clampPct(metro.pct ?? 100);

  const saveMetro = useCallback(
    (patch: Partial<ScoreMetro>) => {
      if (!score) return;
      void setScoreMetro(score.id, { ...(progress as Progress | null)?.metro, pct, ...patch } as ScoreMetro);
    },
    [score, progress, pct],
  );

  /** Change the metronome; in score mode tempo becomes a percentage of the score's. */
  const apply = useCallback(
    (patch: Partial<MetroConfig>) => {
      let enginePatch: Partial<MetroConfig> = patch;
      if (mode === 'free' || !score) {
        setFreeConfig(patch);
      } else {
        const m: Partial<ScoreMetro> = {};
        if (patch.bpm !== undefined) {
          m.pct = clampPct((patch.bpm / tempo) * 100);
          enginePatch = { ...patch, bpm: clampBpm((tempo * m.pct) / 100) };
        }
        if (patch.sub !== undefined) m.sub = patch.sub;
        if (patch.sound !== undefined) m.sound = patch.sound;
        if (patch.accents !== undefined) m.accents = patch.accents;
        if (patch.countIn !== undefined) m.countIn = patch.countIn;
        if (patch.volume !== undefined) setFreeConfig({ volume: patch.volume });
        if (Object.keys(m).length) saveMetro(m);
      }
      if (active) metronome.update(enginePatch);
    },
    [mode, score, tempo, saveMetro, active],
  );

  /** Score mode: change the percentage directly. */
  const setPct = useCallback(
    (next: number) => {
      const p = clampPct(next);
      saveMetro({ pct: p });
      if (active) metronome.update({ bpm: clampBpm((tempo * p) / 100) });
    },
    [saveMetro, active, tempo],
  );

  /** Score mode: the score's own tempo or meter (saved to the score). */
  const setScoreTempo = useCallback(
    (bpm: number) => {
      if (!score) return;
      const t = clampBpm(bpm);
      void updateScore(score.id, { tempo: t });
      if (active) metronome.update({ bpm: clampBpm((t * pct) / 100) });
    },
    [score, active, pct],
  );

  const setScoreMeter = useCallback(
    (sig: string) => {
      if (!score) return;
      void updateScore(score.id, { timeSig: sig });
      const m = parseMeter(sig);
      saveMetro({ accents: null, sub: m.sub });
      if (active) metronome.update({ beats: m.beats, note: m.note, sub: m.sub, accents: fitAccents(null, m) });
    },
    [score, saveMetro, active],
  );

  /** Free mode: change meter. */
  const setFreeMeter = useCallback(
    (sig: string) => {
      const m = parseMeter(sig);
      const patch = { beats: m.beats, note: m.note, sub: m.subs.includes(free.sub) ? free.sub : m.sub, accents: m.accents.slice() };
      setFreeConfig(patch);
      if (active) metronome.update(patch);
    },
    [free.sub, active],
  );

  const toggle = useCallback(() => {
    if (active) metronome.stop();
    else if (mode === 'score' && score) metronome.start(cfg, { kind: 'score', scoreId: score.id, title: score.title });
    else metronome.start(free, { kind: 'free' });
  }, [active, mode, score, cfg, free]);

  return {
    cfg,
    active,
    bpm: active ? eng.bpm : cfg.bpm,
    playing: eng.playing,
    engineSource: eng.source,
    pct,
    tempo,
    hasTempo: !!score?.tempo,
    apply,
    setPct,
    setScoreTempo,
    setScoreMeter,
    setFreeMeter,
    toggle,
  };
}
