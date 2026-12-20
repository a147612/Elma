// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, getMeta } from './db';
import { createCategory, deleteCategory, updateCategory } from './repo';

const pic = (s: string) => new Blob([s], { type: 'image/jpeg' });
const crop = { x: 0.1, y: 0.2, w: 0.5 };
const files = async () => (await db.files.toArray()).map((f) => f.id).sort();
const pendingDeletes = async () => ((await getMeta<string[]>('pendingFileDeletes')) ?? []).sort();

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('category covers', () => {
  it('keeps the original, the crop and the banner band', async () => {
    const c = await createCategory('ヨルシカ', { src: pic('orig'), cover: pic('cover'), crop, bannerY: 0.3 });
    expect(c.coverId).toBeTruthy();
    expect(c.coverSrcId).toBeTruthy();
    expect(c.coverCrop).toEqual(crop);
    expect(c.bannerY).toBe(0.3);
    expect(await files()).toEqual([c.coverId, c.coverSrcId].sort());
    expect((await db.files.get(c.coverSrcId!))?.ownerId).toBe(c.id);
  });

  it('only moving the banner band keeps both pictures', async () => {
    const c = await createCategory('A', { src: pic('orig'), cover: pic('cover'), crop, bannerY: 0.5 });
    await updateCategory(c.id, { cover: { crop, bannerY: 0.1 } });
    const after = await db.categories.get(c.id);
    expect(after).toMatchObject({ coverId: c.coverId, coverSrcId: c.coverSrcId, bannerY: 0.1, dirty: 1 });
    expect(await pendingDeletes()).toEqual([]);
  });

  it('a new crop of the same original replaces only the cover', async () => {
    const c = await createCategory('A', { src: pic('orig'), cover: pic('cover'), crop, bannerY: 0.5 });
    await updateCategory(c.id, { cover: { cover: pic('cover2'), crop: { x: 0, y: 0, w: 1 }, bannerY: 0.5 } });
    const after = (await db.categories.get(c.id))!;
    expect(after.coverSrcId).toBe(c.coverSrcId);
    expect(after.coverId).not.toBe(c.coverId);
    expect(await files()).toEqual([after.coverId, after.coverSrcId].sort());
    expect(await pendingDeletes()).toEqual([c.coverId]);
  });

  it('a new picture replaces both', async () => {
    const c = await createCategory('A', { src: pic('orig'), cover: pic('cover'), crop, bannerY: 0.5 });
    await updateCategory(c.id, { cover: { src: pic('orig2'), cover: pic('cover2'), crop, bannerY: 0.5 } });
    const after = (await db.categories.get(c.id))!;
    expect(await files()).toEqual([after.coverId, after.coverSrcId].sort());
    expect(await pendingDeletes()).toEqual([c.coverId, c.coverSrcId].sort());
  });

  it('a cover from before originals were kept becomes the original when cut again', async () => {
    const c = await createCategory('A', null);
    const oldCover = 'old-cover';
    await db.files.put({ id: oldCover, role: 'cover', mime: 'image/jpeg', size: 3, blob: pic('old'), uploaded: 1, ownerId: c.id });
    await db.categories.update(c.id, { coverId: oldCover });
    await updateCategory(c.id, { cover: { cover: pic('zoomed'), crop: { x: 0.25, y: 0.25, w: 0.5 }, bannerY: 0.5 } });
    const after = (await db.categories.get(c.id))!;
    expect(after.coverSrcId).toBe(oldCover);
    expect(after.coverId).not.toBe(oldCover);
    expect(await pendingDeletes()).toEqual([]);
  });

  it('the drawn cover and deleting the category remove both pictures', async () => {
    const a = await createCategory('A', { src: pic('o'), cover: pic('c'), crop, bannerY: 0.5 });
    await updateCategory(a.id, { cover: null });
    expect(await db.categories.get(a.id)).toMatchObject({ coverId: null, coverSrcId: null, coverCrop: null, bannerY: null });
    expect(await files()).toEqual([]);
    const b = await createCategory('B', { src: pic('o'), cover: pic('c'), crop, bannerY: 0.5 });
    await deleteCategory(b.id);
    expect(await files()).toEqual([]);
    expect(await pendingDeletes()).toEqual([a.coverId, a.coverSrcId, b.coverId, b.coverSrcId].sort());
  });
});
