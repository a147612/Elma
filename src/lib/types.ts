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
  /** The 樂理 layer (chords, 積木 brackets) is on for this score. */
  theory?: boolean | null;
  /** 看懂這首: which practice steps Luke finished (練好了), for the analysis made at `at`. */
  steps?: { at: number; done: number[] } | null;
  /** The analysis (its `at`) Luke has opened, so the home card stops calling it new. */
  analysisSeen?: number | null;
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
  /** 看懂這首 steps or 積木 marked 練好了 in this sitting, e.g. 「第 1 步 左手兩小節」. */
  done?: string[] | null;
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

// ---- 看懂這首 and 樂理本 ------------------------------------------------------------
//
// Claude analyses a song through the エルマ MCP server (the app has no AI):
// one `analysis` record per score, and the 積木 (building blocks: chord
// moves, left-hand patterns, motifs, rhythms) it is made of. Each 積木 is a
// `concept` in the 樂理本, with a fixed id so the same idea never gets two
// names across songs. How far Luke is with a concept (`mastery`) is a record
// of its own that only he sets: importing, analysing or practising never
// change it.

/** Material of a section in the song map; the same kind is drawn in the same colour. */
export type SectionKind = 'intro' | 'verse' | 'link' | 'chorus' | 'bridge' | 'interlude' | 'outro';

export type SongSection = {
  /** As printed (A, B, …) or a name. */
  label: string;
  kind: SectionKind;
  /** First and last measure (1 = the first measure), for 去這一段. */
  from: number;
  to: number;
  /** Measures played (its width in the map); default to − from + 1. */
  len?: number;
  /** Where, in words, when not simply 第 from–to 小節 (a repeat: 反覆第 1–7 小節…). */
  where?: string;
  /** What it is and how it relates to the others. */
  text: string;
  /** Why the section is laid out this way (エルマ's reading; optional). */
  why?: string;
};

/** Which hand a 積木 is for; rhythm is for both. */
export type BlockHand = 'left' | 'right' | 'both' | 'rhythm';

/** 聽聽看: a MIDI note (0 = rest) and its length in beats, optionally with a chord above it (bass + chord). */
export type PlayItem = [number, number] | [number, number, number[]];

/** A place in the song where a 積木 does something worth seeing (a first time, a change, the last time). */
export type BlockSpot = { from: number; to?: number; text: string };

/** One of the two ways in 比一比. */
export type AltWay = { label: string; /** Where it happens and its chords: 平常 · Dm C B♭ Am. */ note?: string; play: PlayItem[] };

/** One 積木 as it appears in a song. */
export type SongBlock = {
  /** Its concept in the 樂理本. */
  concept: string;
  hand: BlockHand;
  /** Measures where it is (1 = the first measure). */
  bars: number[];
  /** Shown instead of 「N 小節」, e.g. 幾乎每小節. */
  count?: string;
  /** The chords along the way, e.g. F → G → C. */
  chords?: string;
  /** Keyboard picture: lowest and highest key (MIDI) and the marked keys with their label (a degree, or ''). */
  keys?: { lo: number; hi: number; marks: [number, string][] } | null;
  /** 聽聽看: MIDI note (0 = rest) and its length in beats, or a bass note with a chord. */
  play?: PlayItem[] | null;
  /** Listening tempo (♩ per minute); default the score's. */
  bpm?: number | null;
  /** Rhythm 積木: 16 sixteenths, x = struck, - = held, . = rest, as in measure `rhythmBar`. */
  rhythm?: string | null;
  rhythmBar?: number | null;
  /** This song's own words, when they say more than the concept's. */
  what?: string;
  how?: string;
  /** Where else, in words: Butter-Fly 第 45–47 小節：シ♭ → ド → ファ。 */
  also?: string;
  // 為什麼用在這裡 (エルマ's reading; all optional, older analyses have none):
  /** This song's own one-line effect, when it uses the 積木 unlike the usual (すずめ: 在這首反而是回家). */
  effect?: string;
  /** Why this song uses it here: the kind of place, the mood or the lyric it goes with. */
  why?: string;
  /** Up to 3 places worth seeing: the first time, a change, the last time. */
  spots?: BlockSpot[];
  /** 比一比: two ways to hear side by side (a: as in this song; b: another place, or a made-up one). */
  alt?: { a: AltWay; b: AltWay; text: string; /** b is not in this song (如果換成). */ hypothetical?: boolean; bpm?: number | null } | null;
};

/** One step of 建議練法: what 練這一步 sets up. */
export type PracticeStep = {
  title: string;
  text: string;
  /** Stretches to loop (A–B); the first one first. None: no loop (蓋譜回想). */
  parts?: { from: number; to: number }[];
  hand?: Hands;
  /** Practice tempo, percent of the score's. */
  pct?: number | null;
  /** Speed up 5 % after each round played right. */
  ramp?: boolean;
  /** The 積木 it practises: once Luke marked them all 熟了 the step can be skipped. */
  blocks?: string[];
  /** Extra tags shown with it, e.g. 不看譜, 隔天再一次. */
  tags?: string[];
  /** One line for the coach strip on the score, e.g. 邊彈邊唸「6、3、4、5、1」. */
  cue?: string;
};

/** A chord shown by the 樂理 layer: its number (degree) in the key, and its name. */
export type ChordMark = {
  bar: number;
  /** The note it sits over (usually the bass note). */
  note?: string | null;
  /** Beat in the bar (1 = first) when there is no note. */
  beat?: number | null;
  name: string;
  /** 1–7, with ♯ / ♭ where borrowed: 6, ♯5, ♭7. */
  deg: string;
  /** Printed on the sheet (else エルマ worked it out from the bass and melody); its harm id when printed. */
  printed?: boolean;
  harm?: string | null;
  /** The 積木 (concept id) it belongs to. */
  block?: string | null;
};

export type Analysis = SyncFields & {
  /** When Claude wrote it. */
  at: number;
  /** When its practice steps were written: a later save that leaves them as they were keeps this, so 練好了 marks carry over. Default `at`. */
  stepsAt?: number;
  /** The playable score it was read from, to tell when the music changed a lot since. */
  basis: { file: string; original: string; fixes: number; measures: number };
  /** Key as words, e.g. C 大調. */
  key?: string;
  /** The score had lyrics when it was analysed (the why-texts may quote them). */
  lyrics?: boolean;
  /** The sentence that makes the song small: 67 小節，其實只有 5 種段落. */
  headline: string;
  /** Two facts under it (the third, how many 積木 Luke has practised, the app counts). */
  stats: { value: string; unit?: string; label: string }[];
  /** One line under the facts: key, where the chords come from. */
  note?: string;
  /** In play order. */
  sections: SongSection[];
  blocks: SongBlock[];
  steps: PracticeStep[];
  chords: ChordMark[];
};

export type ConceptGroup = 'harmony' | 'left' | 'melody' | 'rhythm';

/** A 積木 in the 樂理本, the same in every song. Its id never changes. */
export type Concept = SyncFields & {
  name: string;
  /** Short sign: 4→5→1. */
  sig?: string;
  /** The textbook name: IV–V–I（下屬→屬→主…）. */
  formal?: string;
  group: ConceptGroup;
  what: string;
  how: string;
  /** What it sounds like it does, in one line (慢慢往下沉，可以一直繞). Written once. */
  effect?: string;
  /** Why the ear hears it that way, in 1–7 numbers. Written once. */
  principle?: string;
  /** Something to try next, e.g. 下一步可以試試 G 大調. */
  tryKey?: string;
  createdAt: number;
};

/** 還沒練 / 練過 / 熟了: set only by Luke. */
export type MasteryStatus = 'new' | 'practised' | 'known';

/** Luke's own status for one concept (same id). */
export type Mastery = SyncFields & {
  status: MasteryStatus;
  at: number;
  /** When he said 先不要 to 「要標成熟了嗎？」, so エルマ does not ask again for the same days. */
  nudgeOff?: number | null;
};

export type RecordKind = 'score' | 'progress' | 'category' | 'session' | 'annotation' | 'config' | 'analysis' | 'concept' | 'mastery';
