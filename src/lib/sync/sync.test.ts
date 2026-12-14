import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: null, cloudConfigured: false, BUCKET: 'elma' }));

const { fromRow, remoteWins, toRow } = await import('./sync');

describe('sync rows', () => {
  it('round-trips a record through a row', () => {
    const rec = { id: 's1', updatedAt: 1700, deleted: 0 as const, dirty: 1 as const, title: 'Summer', tags: ['久石讓'] };
    const row = toRow('u1', 'score', rec);
    expect(row).toEqual({ user_id: 'u1', kind: 'score', id: 's1', data: { title: 'Summer', tags: ['久石讓'] }, updated_at: 1700, deleted: false });
    expect(fromRow(row)).toEqual({ ...rec, dirty: 0 });
  });
  it('applies only strictly newer remote versions', () => {
    expect(remoteWins(undefined, 1)).toBe(true);
    expect(remoteWins({ updatedAt: 5 }, 6)).toBe(true);
    expect(remoteWins({ updatedAt: 5 }, 5)).toBe(false);
    expect(remoteWins({ updatedAt: 9 }, 6)).toBe(false);
  });
});

describe('annotation merge', async () => {
  const { mergeAnnotations } = await import('./sync');
  const page = (items: import('../types').AnnotItem[], updatedAt: number, dirty: 0 | 1 = 0) => ({
    id: 's:1',
    scoreId: 's',
    page: 1,
    items,
    updatedAt,
    deleted: 0 as const,
    dirty,
  });
  const f = (id: string, u: number) => ({ id, u, t: 'finger' as const, x: 1, y: 1, text: '1', size: 30 });

  it('takes the server copy when it already has everything', () => {
    const out = mergeAnnotations(page([f('a', 1)], 10, 1), page([f('a', 1), f('b', 12)], 12), () => 99);
    expect(out).toMatchObject({ dirty: 0, updatedAt: 12 });
    expect(out!.items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('keeps offline edits from both devices and pushes the union', () => {
    // Device B drew "b" offline (clock 11); device A pushed "c" (clock 10).
    const out = mergeAnnotations(page([f('a', 1), f('b', 11)], 11, 1), page([f('a', 1), f('c', 10)], 10), () => 50);
    expect(out!.items.map((i) => i.id).sort()).toEqual(['a', 'b', 'c']);
    expect(out!.dirty).toBe(1);
    expect(out!.updatedAt).toBe(50);
  });

  it('does nothing when the local copy is already up to date', () => {
    expect(mergeAnnotations(page([f('a', 1)], 10), page([f('a', 1)], 9), () => 50)).toBeNull();
  });
});
