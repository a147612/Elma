import { useMemo } from 'react';
import { blockViews, nudges, usesOf, type BlockView, type Use } from '../lib/theory';
import type { Analysis, Concept, Mastery, Score, Session } from '../lib/types';
import { useAnalyses, useAnalysis, useConcepts, useMastery, useScores, useSessions } from './useLibrary';

const DAY = 24 * 60 * 60 * 1000;

export type SongTheory = {
  analysis: Analysis;
  blocks: BlockView[];
  concepts: Map<string, Concept>;
  mastery: Map<string, Mastery>;
  uses: Map<string, Use[]>;
  /** 積木 played right two days running: ask whether to mark them 熟了. */
  nudges: string[];
};

/** Everything 看懂這首 shows for one score: undefined while loading, null when not analysed. */
export function useSongTheory(score: Pick<Score, 'id' | 'versionOf'> | null | undefined): SongTheory | null | undefined {
  const analysis = useAnalysis(score?.id);
  const concepts = useConcepts();
  const mastery = useMastery();
  const analyses = useAnalyses();
  const scores = useScores();
  const since = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime() - 3 * DAY;
  }, []);
  const sessions = useSessions(since);
  return useMemo(() => {
    if (analysis === null) return null;
    if (!score || !analysis || !concepts || !mastery || !analyses || !scores) return undefined;
    const uses = usesOf(analyses, scores);
    return {
      analysis,
      blocks: blockViews(analysis, concepts, mastery, uses, score),
      concepts,
      mastery,
      uses,
      nudges: nudges(analysis, (sessions ?? []) as Session[], mastery),
    };
  }, [analysis, concepts, mastery, analyses, scores, sessions, score]);
}
