import { describe, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { CHANGELOG, notesFor, shownReleases } from './changelog';

const parts = (v: string) => v.split('.').map(Number);
const newer = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

describe('更新紀錄', () => {
  it('starts with the version in package.json (every release adds an entry)', () => {
    expect(CHANGELOG[0].version, `Add an entry for v${pkg.version} at the top of src/changelog.ts (notes: [] when Luke can't notice the change in the app).`).toBe(pkg.version);
  });

  it('goes from new to old, each version once, with a real date', () => {
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(newer(CHANGELOG[i - 1].version, CHANGELOG[i].version), `${CHANGELOG[i - 1].version} before ${CHANGELOG[i].version}`).toBe(true);
      expect(Date.parse(CHANGELOG[i - 1].date)).toBeGreaterThanOrEqual(Date.parse(CHANGELOG[i].date));
    }
    for (const r of CHANGELOG) {
      expect(r.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(Number.isNaN(Date.parse(r.date)), r.date).toBe(false);
    }
  });

  it('one or two short lines per release', () => {
    for (const r of CHANGELOG) {
      expect(r.notes.length).toBeLessThanOrEqual(2);
      for (const n of r.notes) {
        expect(n.trim()).toBe(n);
        expect(n.length).toBeGreaterThan(0);
        expect(n.length).toBeLessThanOrEqual(60);
      }
    }
  });

  it('lists only releases with notes', () => {
    expect(shownReleases().every((r) => r.notes.length)).toBe(true);
    expect(notesFor('0.8.9')).toEqual([]);
    expect(notesFor('9.9.9')).toEqual([]);
  });
});
