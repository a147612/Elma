import type { FileRef, KeySig, Score } from '../lib/types';
import { newId, toRow } from './backend';
import type { Library } from './library';

// New scores from Claude: files uploaded to a short-lived inbox folder (or
// fetched from a link) become a score in the library, the same shape the
// app's importer makes. The app draws the thumbnail the first time it shows it.

const MAX_BYTES = 50 * 1024 * 1024;

export type Meta = {
  title?: string;
  reading?: string;
  composer?: string;
  arranger?: string;
  origin?: string;
  difficulty?: number | null;
  key?: string | KeySig | null;
  time_sig?: string | null;
  tempo?: number | null;
  status?: string | null;
  favorite?: boolean;
  tags?: string[];
  categories?: string[];
  notes?: string;
};

const MAJOR: Record<string, number> = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
const MINOR: Record<string, number> = { A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6, Ab: -7 };

/** "Eb major", "E♭", "Cm", "F# minor", "Db" → key signature. */
export function parseKey(k: string | KeySig | null | undefined): KeySig | null | undefined {
  if (k === undefined) return undefined;
  if (k === null || k === '') return null;
  if (typeof k === 'object') {
    if (!Number.isInteger(k.fifths) || Math.abs(k.fifths) > 7) throw new Error('key.fifths must be -7…7');
    return { fifths: k.fifths, mode: k.mode === 'minor' ? 'minor' : 'major' };
  }
  const t = k.trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  const m = /^([A-Ga-g])([#b]?)\s*(m(?:in(?:or)?)?|maj(?:or)?|major|minor|短調|長調)?$/i.exec(t);
  if (!m) throw new Error(`Key "${k}" is not like "Eb major", "C minor", "F#m"`);
  const tonic = m[1].toUpperCase() + (m[2] ?? '');
  const minor = !!m[3] && /^(m(in(or)?)?|minor|短調)$/i.test(m[3]) && m[3] !== 'M';
  const table = minor ? MINOR : MAJOR;
  if (!(tonic in table)) throw new Error(`Unusual key "${k}"; give {fifths, mode}`);
  return { fifths: table[tonic], mode: minor ? 'minor' : 'major' };
}

/** Score fields from tool arguments (only the ones given). */
export async function metaPatch(lib: Library, m: Meta): Promise<{ patch: Partial<Score>; created: string[] }> {
  const patch: Partial<Score> = {};
  let created: string[] = [];
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);
  if (m.title !== undefined) {
    const t = str(m.title);
    if (!t) throw new Error('title cannot be empty');
    patch.title = t;
  }
  for (const f of ['reading', 'composer', 'arranger', 'origin', 'notes'] as const) if (m[f] !== undefined) patch[f] = str(m[f]) ?? '';
  if (m.difficulty !== undefined) {
    if (m.difficulty !== null && (!Number.isInteger(m.difficulty) || m.difficulty < 1 || m.difficulty > 5)) throw new Error('difficulty is 1–5');
    patch.difficulty = m.difficulty;
  }
  const key = parseKey(m.key);
  if (key !== undefined) patch.key = key;
  if (m.time_sig !== undefined) {
    if (m.time_sig !== null && !/^\d{1,2}\/\d{1,2}$/.test(m.time_sig)) throw new Error('time_sig like 4/4 or 6/8');
    patch.timeSig = m.time_sig;
  }
  if (m.tempo !== undefined) {
    if (m.tempo !== null && !(m.tempo >= 20 && m.tempo <= 320)) throw new Error('tempo is beats per minute, 20–320');
    patch.tempo = m.tempo === null ? null : Math.round(m.tempo);
  }
  if (m.status !== undefined) {
    if (m.status !== null && !['want', 'learning', 'learned'].includes(m.status)) throw new Error('status: want, learning or learned');
    patch.status = m.status as Score['status'];
  }
  if (m.favorite !== undefined) patch.favorite = !!m.favorite;
  if (m.tags !== undefined) patch.tags = [...new Set(m.tags.map((t) => t.trim()).filter(Boolean))];
  if (m.categories !== undefined) {
    const r = await lib.categoryIds(m.categories);
    patch.categoryIds = r.ids;
    created = r.created;
  }
  return { patch, created };
}

function sniff(bytes: Uint8Array): { kind: 'pdf' | 'image'; mime: string } | null {
  const h = (i: number) => bytes[i];
  if (h(0) === 0x25 && h(1) === 0x50 && h(2) === 0x44 && h(3) === 0x46) return { kind: 'pdf', mime: 'application/pdf' };
  if (h(0) === 0xff && h(1) === 0xd8) return { kind: 'image', mime: 'image/jpeg' };
  if (h(0) === 0x89 && h(1) === 0x50 && h(2) === 0x4e && h(3) === 0x47) return { kind: 'image', mime: 'image/png' };
  if (h(0) === 0x52 && h(1) === 0x49 && h(2) === 0x46 && h(3) === 0x46 && h(8) === 0x57 && h(9) === 0x45) return { kind: 'image', mime: 'image/webp' };
  return null;
}

/** Pages in a PDF, counted from its page objects (good enough; recognition reports the real count). */
export function pdfPageCount(bytes: Uint8Array): number {
  const text = new TextDecoder('latin1').decode(bytes);
  const counts = [...text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
  const alt = [...text.matchAll(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)].map((m) => Number(m[1]));
  const max = Math.max(0, ...counts, ...alt);
  if (max > 0) return max;
  return text.match(/\/Type\s*\/Page(?!s)\b/g)?.length || 1;
}

export async function prepareUpload(lib: Library, files: { name: string }[]): Promise<{ upload: string; urls: { name: string; url: string }[] }> {
  if (!files.length || files.length > 40) throw new Error('Give 1–40 files');
  const upload = newId();
  const urls: { name: string; url: string }[] = [];
  let i = 0;
  for (const f of files) {
    const safe = (f.name || 'file').replace(/[^\w.-]+/g, '_').slice(-60);
    const path = `inbox/${upload}/${String(i++).padStart(2, '0')}-${safe}`;
    urls.push({ name: f.name, url: await lib.b.signedUploadUrl(path) });
  }
  return { upload, urls };
}

type Incoming = { bytes: Uint8Array; name: string; path?: string };

async function fromInbox(lib: Library, upload: string): Promise<Incoming[]> {
  if (!/^[\w-]{8,64}$/.test(upload)) throw new Error('Bad upload id');
  const list = (await lib.b.listFiles(`inbox/${upload}`)).sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) throw new Error('Nothing was uploaded for this upload id (or it expired).');
  const out: Incoming[] = [];
  for (const f of list) {
    const path = `inbox/${upload}/${f.name}`;
    const bytes = await lib.b.readFile(path);
    if (bytes?.length) out.push({ bytes, name: f.name.replace(/^\d+-/, ''), path });
  }
  return out;
}

async function fromUrl(lib: Library, url: string): Promise<Incoming[]> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error('Not a valid URL');
  }
  if (u.protocol !== 'https:') throw new Error('Only https links');
  const r = await lib.b.fetch(u.toString(), { redirect: 'follow' });
  if (!r.ok) throw new Error(`Download failed (HTTP ${r.status})`);
  const len = Number(r.headers.get('content-length') ?? 0);
  if (len > MAX_BYTES) throw new Error('File is over 50 MB');
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error('File is over 50 MB');
  const name = decodeURIComponent(u.pathname.split('/').pop() || 'score');
  return [{ bytes, name }];
}

/** Make a score from uploaded files or a link. */
export async function importScore(lib: Library, a: { upload?: string; url?: string } & Meta): Promise<Score> {
  const b = lib.b;
  const incoming = a.upload ? await fromInbox(lib, a.upload) : a.url ? await fromUrl(lib, a.url) : null;
  if (!incoming) throw new Error('Give upload (from prepare_upload) or url');
  const typed = incoming.map((f) => ({ ...f, type: sniff(f.bytes) }));
  const bad = typed.find((f) => !f.type);
  if (bad) throw new Error(`${bad.name}: not a PDF, JPEG, PNG or WebP file. (MusicXML: import it in the app.)`);
  const pdfs = typed.filter((f) => f.type!.kind === 'pdf');
  if (pdfs.length && typed.length > 1) throw new Error('Import one PDF at a time (or only page images).');
  const source: Score['source'] = pdfs.length ? 'pdf' : 'images';
  const id = newId();
  const files: FileRef[] = [];
  for (const f of typed) {
    const ref: FileRef = { id: newId(), role: source === 'pdf' ? 'pdf' : 'page', mime: f.type!.mime, size: f.bytes.length, name: f.name };
    if (f.path) await b.moveFile(f.path, ref.id);
    else await b.writeFile(ref.id, f.bytes, ref.mime);
    files.push(ref);
  }
  const { patch } = await metaPatch(lib, a);
  const now = b.now();
  const title = patch.title || (incoming[0].name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim() || '新的琴譜');
  const score: Score = {
    reading: '',
    composer: '',
    arranger: '',
    origin: '',
    difficulty: null,
    key: null,
    timeSig: null,
    tempo: null,
    status: null,
    favorite: false,
    tags: [],
    categoryIds: [],
    notes: '',
    ...patch,
    title,
    id,
    source,
    files,
    thumbId: null,
    pageCount: source === 'pdf' ? pdfPageCount(typed[0].bytes) : files.length,
    createdAt: now,
    updatedAt: now,
    deleted: 0,
    dirty: 0,
  };
  await b.putRecord(toRow('score', score as unknown as Record<string, unknown>, now));
  if (a.upload) await b.removeFiles(typed.filter((f) => f.path).map((f) => f.path!)).catch(() => {});
  return score;
}
