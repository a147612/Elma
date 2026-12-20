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

export type FileRole = 'page' | 'pdf' | 'thumb' | 'cover' | 'musicxml' | 'mei';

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

  /** Playable version (phase 3): recognised or imported notation. */
  music?: ScoreMusic | null;
  /** A recognition (OMR) job in progress, or the last failure. */
  omr?: OmrJob | null;
  // Reserved for later phases; kept optional so older records stay valid.
  musicXmlId?: string | null;
  /** Id of the score this one is a simplified copy (簡單版) or a cut (剪輯版) of. */
  versionOf?: string | null;
  /** What kind of version it is, shown as its tag ("TV 版", "剪輯版"); none = 簡單版. */
  versionLabel?: string | null;
};

/**
 * The playable score. `file` is MEI (gzip), the format the engraver and the
 * note editor work on; `original` is the MusicXML as it was recognised or
 * imported (for a cut, the cut's MEI), kept so every fix can be undone and for export.
 */
export type ScoreMusic = {
  file: FileRef;
  original: FileRef;
  /** cut: made from some of another score's measures (剪輯版); original is that cut, as MEI. */
  from: 'omr' | 'import' | 'cut';
  /** Manual fixes so far (已修 N 處). */
  fixes: number;
  /** When it was recognised / imported. */
  at: number;
  measures?: number;
};

export type OmrJob = {
  job: string;
  status: 'running' | 'failed';
  startedAt: number;
  runId?: number | null;
  error?: string | null;
  /** Started by Claude through the エルマ MCP server, which attaches the result itself. */
  by?: 'mcp' | null;
};

export type Hands = 'both' | 'right' | 'left';

/** Per-score reading state (when it was opened, view choices), its own record so it never clobbers metadata edits. */
export type Progress = SyncFields & {
  /** Same id as the score. */
  lastOpenedAt: number;
  openCount: number;
  /**
   * No longer used: a score always opens at its first page / measure. Records saved
   * before v0.8.2 still carry the page and measure they were left on.
   */
  lastPage?: number | null;
  lastMeasure?: number | null;
  /** Annotation layers switched off for this score. */
  hiddenLayers?: AnnotLayer[];
  /** In-score metronome choices for this score. */
  metro?: ScoreMetro | null;
  /** Playable scores: show the engraved notation or the original pages. */
  view?: 'music' | 'original' | null;
  /** Semitones, −6 … +6. */
  transpose?: number | null;
  /** Playback speed in percent. */
  speed?: number | null;
  hands?: Hands | null;
  lyrics?: boolean | null;
  /** 練習: the A–B stretch, auto slow-down and which hand score following listens to. */
  practice?: PracticePrefs | null;
};

export type PracticePrefs = {
  /** A–B loop, measure numbers (1 = first measure). */
  a?: number | null;
  b?: number | null;
  /** 循環時自動降速: start slower and speed up after each round played right. */
  slow?: boolean;
  /** Current practice tempo, percent of the score's (auto slow-down). */
  pct?: number | null;
  /** Hand(s) score following listens to. */
  listen?: Hands | null;
};

/** Per-score metronome: tempo and meter come from the score, these adjust it. */
export type ScoreMetro = {
  /** Percent of the score's tempo, 40–150. */
  pct: number;
  sound?: string;
  sub?: number;
  countIn?: number;
  accents?: number[] | null;
};

// ---- annotations -----------------------------------------------------------------
//
// Drawn on top of PDF / image pages. Coordinates are in page units: the page
// is 1000 wide and 1000 / aspect tall, so strokes keep their shape on any
// screen. One record per page; inside it every item carries its own clock so
// two devices that edited the same page offline can be merged item by item.

export type AnnotLayer = 'fingering' | 'names' | 'highlight' | 'pen' | 'cover' | 'suggest';

/** Semantic colours; the real colour depends on light / dark paper. */
export type InkColor = 'warm' | 'blue' | 'yellow' | 'ink' | 'green';

type ItemBase = {
  id: string;
  /** Item clock, ms. */
  u: number;
  /** Tombstone, kept so a deletion merges. */
  del?: 1;
  /** On an engraved (playable) score: the measure the item is anchored to. */
  m?: string;
  /** Anchored to a note (fingering placed by エルマ 建議): its xml:id. Wins over x / y. */
  n?: string;
  /** A box over these measures (in order); drawn per line, from the measures' places. */
  ms?: string[];
  /** Box over one staff only (1 = right hand, 2 = left hand). */
  st?: 1 | 2;
  /** エルマ 建議 waiting for review: shown in its own layer until accepted (then dropped). */
  s?: 1;
  /** Who made it: 'elma' for suggestions from Claude (kept after accepting). */
  by?: 'elma';
  /** One-sentence reason shown with a suggestion. */
  why?: string;
};

export type FingerItem = ItemBase & { t: 'finger'; x: number; y: number; text: string; size: number };
/** step 0–6 = C D E F G A B; alt −1 flat, 0 natural / none, 1 sharp. */
export type NameItem = ItemBase & { t: 'name'; x: number; y: number; step: number; alt: number; size: number };
export type BoxItem = ItemBase & { t: 'box'; x: number; y: number; w: number; h: number; label?: string };
/** pts: x, y, pressure triples, flattened. */
export type StrokeItem = ItemBase & { t: 'stroke'; layer: 'pen' | 'highlight'; color: InkColor; width: number; pts: number[] };
export type TextItem = ItemBase & { t: 'text'; x: number; y: number; text: string; color: InkColor; size: number };
/** Correction tape: paints the page's paper colour over a rectangle. */
export type CoverItem = ItemBase & { t: 'cover'; x: number; y: number; w: number; h: number };

export type AnnotItem = FingerItem | NameItem | BoxItem | StrokeItem | TextItem | CoverItem;

export type PageAnnotations = SyncFields & {
  /** `${scoreId}:${page}` */
  scoreId: string;
  page: number;
  /** Page height in page units (1000 / aspect), for export and hit tests. */
  h?: number;
  items: AnnotItem[];
};

/** Which 16:9 part of a picture a cover shows: left, top and width as fractions of the picture's width / height. */
export type CoverCrop = { x: number; y: number; w: number };

export type Category = SyncFields & {
  name: string;
  /** The cover shown everywhere: 960 × 540 JPEG. */
  coverId?: string | null;
  /**
   * The picture the cover was cut from (long side at most 2000 px), kept so
   * 調整範圍 can start from it again. Covers made before v0.8.7 have none:
   * their 960 × 540 cover is the original then.
   */
  coverSrcId?: string | null;
  /** The part of the original the cover shows (none = centred, just filling). */
  coverCrop?: CoverCrop | null;
  /** Which band of the cover the wide category banner shows: 0 top … 1 bottom (none = 0.5, the middle). */
  bannerY?: number | null;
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
  /** What score following heard in this sitting, if it was on. */
  practice?: PracticeLog | null;
};

export type PracticeLog = {
  /** Rounds played through (the A–B stretch, or the whole piece). */
  rounds: number;
  /** Of those, played right (at least 90 % of the notes). */
  clean: number;
  /** Notes (from the microphone: chords and notes) played right, missed, and wrong keys (MIDI only). */
  correct: number;
  missed: number;
  wrong: number;
  /** Mistakes per measure number: [right hand, left hand]. */
  err: Record<string, [number, number]>;
  /** The A–B stretch practised, if any. */
  loop?: [number, number] | null;
  input: 'mic' | 'midi';
  /** Auto slow-down: practice tempo (percent) at the end. */
  pct?: number | null;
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

/** Small synced settings, e.g. the GitHub token that starts recognition. */
export type Config = SyncFields & { value: Record<string, unknown> };

export type RecordKind = 'score' | 'progress' | 'category' | 'session' | 'annotation' | 'config';
