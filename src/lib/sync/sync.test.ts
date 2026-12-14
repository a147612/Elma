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
