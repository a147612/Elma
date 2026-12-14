import { describe, expect, it } from 'vitest';
import { ALL_KEYS, difficultyDots, keyLabel, keyMatches, parseKeyId, keyId } from './music';

describe('keys', () => {
  it('names keys from their signature', () => {
    expect(keyLabel({ fifths: -3, mode: 'major' })).toBe('E♭ 大調');
    expect(keyLabel({ fifths: -5, mode: 'major' })).toBe('D♭ 大調');
    expect(keyLabel({ fifths: 0, mode: 'minor' })).toBe('A 小調');
    expect(keyLabel({ fifths: 3, mode: 'minor' })).toBe('F♯ 小調');
  });
  it('round-trips ids', () => {
    for (const k of ALL_KEYS) expect(parseKeyId(keyId(k))).toEqual(k);
    expect(ALL_KEYS).toHaveLength(30);
  });
  it('buckets accidentals', () => {
    expect(keyMatches({ fifths: 2, mode: 'major' }, 'sharp12')).toBe(true);
    expect(keyMatches({ fifths: -4, mode: 'major' }, 'flat3')).toBe(true);
    expect(keyMatches({ fifths: 0, mode: 'major' }, 'none')).toBe(true);
    expect(keyMatches(null, 'major')).toBe(false);
  });
  it('draws difficulty dots', () => {
    expect(difficultyDots(3)).toBe('●●●○○');
  });
});
