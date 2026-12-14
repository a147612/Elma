// Data model for エルマ.
//
// Every synced record carries the same bookkeeping fields (SyncFields) and is
// stored in Supabase as one row of `records` (kind + id + jsonb data), so new
// kinds in later phases (annotations, simplified versions, MusicXML, practice
// takes, エルマ suggestions) need no new tables.

export type SyncFields = {
  id: string;
  /** Client clock, ms. Last write wins across devices. */
  updatedAt: number;
  /** Tombstone: 1 when deleted, kept so the deletion syncs. */
  deleted: 0 | 1;
  /** 1 while the change has not been pushed to the cloud yet. */
  dirty: 0 | 1;
};

export type PracticeStatus = 'want' | 'learning' | 'learned';

export type Mode = 'major' | 'minor';

/** Key signature: -7 (7 flats) .. +7 (7 sharps), plus mode. */
export type KeySig = { fifths: number; mode: Mode };

export type FileRole = 'page' | 'pdf' | 'thumb' | 'cover' | 'musicxml';

export type FileRef = {
  id: string;
  role: FileRole;
  mime: string;
  size: number;
  name?: string;
};

export type ScoreSource = 'pdf' | 'images' | 'musicxml';

export type Score = SyncFields & {
  title: string;
  /** Reading or romaji, e.g. はるどろぼう / harudorobou. */
  reading?: string;
  composer?: string;
  arranger?: string;
  /** Where it is from: anime, album, game… */
  origin?: string;
  difficulty?: number | null;
  key?: KeySig | null;
  timeSig?: string | null;
  tempo?: number | null;
  status?: PracticeStatus | null;
  favorite?: boolean;
  tags: string[];
  categoryIds: string[];
  notes?: string;

  source: ScoreSource;
  /** PDF: one file with role 'pdf'. Images: role 'page' files in page order. */
  files: FileRef[];
  thumbId?: string | null;
  pageCount: number;
  createdAt: number;

  // Reserved for later phases; kept optional so older records stay valid.
  musicXmlId?: string | null;
  /** Id of the score this one is a simplified copy of. */
  versionOf?: string | null;
};

/** Per-score reading position, its own record so it never clobbers metadata edits. */
export type Progress = SyncFields & {
  /** Same id as the score. */
  lastPage: number;
  lastOpenedAt: number;
  openCount: number;
  /** Later phases: measure-level position for score following. */
  lastMeasure?: number | null;
};

export type Category = SyncFields & {
  name: string;
  coverId?: string | null;
  /** Reserved for nested categories. */
  parentId?: string | null;
  sortOrder: number;
  createdAt: number;
};

/** One sitting with a score, for the 日記. */
export type Session = SyncFields & {
  scoreId: string;
  startedAt: number;
  durationSec: number;
  pages: number[];
};

/** Local blob store. Not a synced record: blobs live in Supabase Storage. */
export type StoredFile = {
  id: string;
  role: FileRole;
  mime: string;
  size: number;
  blob: Blob;
  /** 1 once uploaded to Storage. */
  uploaded: 0 | 1;
  /** Owner record, for cleanup. */
  ownerId: string;
};

export type RecordKind = 'score' | 'progress' | 'category' | 'session';
