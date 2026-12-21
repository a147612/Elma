import { analysedAt, analysisJson, saveAnalysis, theoryBook } from './analysis';
import { scoreSummary } from './describe';
import { applyEdits, EDIT_OPS_DOC, type EditOp } from './edits';
import { importScore, metaPatch, prepareUpload, type Meta } from './importer';
import { Library } from './library';
import { measureList, measuresText, musicSummary } from './musicText';
import { checkRecognition, startRecognition } from './omr';
import { addSuggestions, listSuggestions, removeSuggestions, type SuggestionIn } from './suggest';
import { makeVersion, type CutArgs } from './versions';
import { KIND_ORDER } from '../lib/music/theory';
import type { Backend } from './backend';

// The tools Claude sees. Descriptions are written for Claude; results are
// short plain text with ids Claude can use in the next call.

type Json = Record<string, unknown>;
export type ToolResult = { text: string; isError?: boolean };
export type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  annotations?: Json;
  run: (lib: Library, args: Json) => Promise<string>;
};

const scoreId = { type: 'string', description: 'Score id (from list_scores).' };

const META_PROPS: Json = {
  title: { type: 'string', description: 'Song title as printed (Japanese titles in Japanese).' },
  reading: { type: 'string', description: 'Reading for search: hiragana or romaji of the title, e.g. "はるどろぼう".' },
  composer: { type: 'string' },
  arranger: { type: 'string' },
  origin: { type: 'string', description: 'Where it is from: anime, album, game…' },
  difficulty: { type: ['integer', 'null'], minimum: 1, maximum: 5, description: '1 (easiest) – 5 (hardest) for a hobby pianist.' },
  key: { type: ['string', 'null'], description: 'Key, e.g. "Eb major", "C minor", "F#m".' },
  time_sig: { type: ['string', 'null'], description: 'e.g. "4/4", "6/8".' },
  tempo: { type: ['number', 'null'], description: 'Quarter-note BPM.' },
  status: { type: ['string', 'null'], enum: ['want', 'learning', 'learned', null], description: '想練 / 練習中 / 已會.' },
  favorite: { type: 'boolean' },
  tags: { type: 'array', items: { type: 'string' } },
  categories: { type: 'array', items: { type: 'string' }, description: 'Category names (分類). Existing names are matched; new names are created. Replaces the score’s categories.' },
  notes: { type: 'string', description: 'Free notes shown in 琴譜資訊.' },
};

function str(a: Json, k: string): string {
  const v = a[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${k} is required`);
  return v.trim();
}

export const TOOLS: Tool[] = [
  {
    name: 'list_scores',
    title: 'List scores',
    description: 'List the scores in Luke’s エルマ library (sheet-music app), newest first. Optional query matches title, reading, composer, tags or category. Playable scores say whether they have a 看懂這首 analysis yet ("not analysed").',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 200 } } },
    annotations: { readOnlyHint: true },
    async run(lib, a) {
      const [scores, cats, analysed] = await Promise.all([lib.scores(), lib.categories(), analysedAt(lib)]);
      const catName = new Map(cats.map((c) => [c.id, c.name]));
      const q = typeof a.query === 'string' ? a.query.trim().toLowerCase() : '';
      const list = scores
        .filter((s) => {
          if (!q) return true;
          const hay = [s.title, s.reading, s.composer, s.arranger, s.origin, ...(s.tags ?? []), ...(s.categoryIds ?? []).map((id) => catName.get(id) ?? '')].join(' ').toLowerCase();
          return hay.includes(q);
        })
        .sort((x, y) => (y.createdAt ?? 0) - (x.createdAt ?? 0))
        .slice(0, Number(a.limit ?? 50));
      if (!list.length) return q ? `No score matches "${q}".` : 'The library is empty.';
      const lines = list.map((s) => {
        const an = analysed.get(s.id);
        const look = s.music ? (an ? `, analysed ${new Date(an.at).toISOString().slice(0, 10)}${an.blocks.some((b) => b.why) ? '' : ' (no 為什麼 yet)'}` : ', not analysed') : '';
        const play = s.music ? `playable ${s.music.measures ?? '?'} measures, ${s.music.fixes} fixes${look}` : s.omr?.status === 'running' ? 'recognising…' : s.omr?.status === 'failed' ? 'recognition failed' : 'picture only';
        const cs = (s.categoryIds ?? []).map((id) => catName.get(id)).filter(Boolean).join('/');
        const ver = s.versionOf ? `${s.versionLabel || '簡單版'}, ` : '';
        return `- ${s.title}${s.composer ? ` — ${s.composer}` : ''} [${ver}${s.source}, ${s.pageCount}p, ${play}${s.difficulty ? `, ★${s.difficulty}` : ''}${cs ? `, ${cs}` : ''}] id ${s.id}`;
      });
      return [`${list.length} of ${scores.length} scores. Categories: ${cats.map((c) => c.name).join(', ') || 'none'}`, ...lines].join('\n');
    },
  },
  {
    name: 'get_score',
    title: 'Score details',
    description: 'Everything about one score: its info fields, categories, recognition status, and for playable scores a summary (measures, staves, key, meter, tempo, lyric verses, repeats, D.S./Coda jumps, play order) plus counts of エルマ 建議.',
    inputSchema: { type: 'object', properties: { score_id: scoreId }, required: ['score_id'] },
    annotations: { readOnlyHint: true },
    async run(lib, a) {
      const id = str(a, 'score_id');
      const { score } = await lib.score(id);
      const cats = await lib.categories();
      let music = '';
      if (score.music) {
        try {
          const { doc } = await lib.loadDoc(id);
          music = musicSummary(doc);
        } catch (e) {
          music = `(could not read the playable score: ${(e as Error).message})`;
        }
      }
      const { rec } = await lib.annotations(id, 0);
      const sugg = (rec?.items ?? []).filter((i) => !i.del && i.by === 'elma');
      const an = score.music ? (await analysedAt(lib)).get(id) : undefined;
      const look = !score.music
        ? ''
        : an
          ? `\n看懂這首: analysed ${new Date(an.at).toISOString().slice(0, 10)} (${an.blocks.length} 積木, ${an.steps.length} steps${an.blocks.some((b) => b.why) ? '' : '; no 為什麼 yet'}); get_analysis reads it`
          : '\n看懂這首: not analysed yet (save_analysis)';
      return scoreSummary(score, cats, music, sugg.filter((i) => i.s).length, sugg.filter((i) => !i.s).length) + look;
    },
  },
  {
    name: 'update_score',
    title: 'Update score info',
    description: 'Fill in or change a score’s info (title, reading, composer, arranger, origin, difficulty, key, time signature, tempo, status, favorite, tags, categories, notes). Only the fields given change.',
    inputSchema: { type: 'object', properties: { score_id: scoreId, ...META_PROPS }, required: ['score_id'] },
    annotations: { idempotentHint: true },
    async run(lib, a) {
      const id = str(a, 'score_id');
      await lib.score(id);
      const { patch, created } = await metaPatch(lib, a as Meta);
      if (!Object.keys(patch).length) return 'Nothing to change.';
      const s = await lib.patchScore(id, patch);
      return `Updated “${s.title}”: ${Object.keys(patch).join(', ')}.${created.length ? ` New categories: ${created.join(', ')}.` : ''}`;
    },
  },
  {
    name: 'read_music',
    title: 'Read notation',
    description:
      'Read the recognised notation of a playable score, measure by measure, to check it against the original sheet. Each measure lists, per staff (RH/LH) and voice, its events in order: pitch/duration (sounding pitch; * = accidental printed; ~ = tied to the next note; [..] = chord; ·ten, ·stacc … = articulation), each with its id in (), lyrics as 「verse:syllable」, then marks (chord names, dynamics, slurs, pedal, jumps). ⚠ flags a voice whose beats do not add up to the meter. At most 24 measures per call.',
    inputSchema: {
      type: 'object',
      properties: { score_id: scoreId, from_measure: { type: ['integer', 'string'], description: 'Measure number to start at (default 1).' }, to_measure: { type: ['integer', 'string'], description: 'Last measure (default from + 11).' } },
      required: ['score_id'],
    },
    annotations: { readOnlyHint: true },
    async run(lib, a) {
      const { doc } = await lib.loadDoc(str(a, 'score_id'));
      const list = measureList(doc);
      const idx = (v: unknown, dflt: number) => {
        if (v === undefined || v === null || v === '') return dflt;
        const i = list.findIndex((m) => m.n === String(v).trim());
        if (i < 0) throw new Error(`No measure ${v} (measures run ${list[0]?.n}–${list[list.length - 1]?.n})`);
        return i;
      };
      const from = idx(a.from_measure, 0);
      const to = Math.min(idx(a.to_measure, Math.min(from + 11, list.length - 1)), from + 23);
      const more = to < list.length - 1 ? `\n(next: from_measure ${list[to + 1].n}; last is ${list[list.length - 1].n})` : '';
      return measuresText(doc, from, to) + more;
    },
  },
  {
    name: 'edit_music',
    title: 'Fix notation',
    description: `Fix recognition mistakes in a playable score: the same edits as エルマ's 編輯音符 panel. Edits apply in order and are saved together as one new version (all or nothing); the score's 已修 count goes up by the number of edits. Luke can still undo everything with 還原成辨識時的樣子. Read the measures first; ids change for notes you delete or create.\n${EDIT_OPS_DOC}`,
    inputSchema: {
      type: 'object',
      properties: {
        score_id: scoreId,
        edits: {
          type: 'array',
          minItems: 1,
          maxItems: 200,
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: ['pitch', 'accidental', 'duration', 'delete', 'add_note', 'rest_to_note', 'tie', 'lyric', 'lyrics_from', 'hide', 'show', 'mark', 'text', 'repeat', 'jump', 'remove_voice', 'rewrite', 'meter', 'clef', 'key', 'add_measure', 'ending', 'fingering', 'slur', 'artic', 'barline'] },
              id: { type: 'string' },
              measure: { type: ['integer', 'string'] },
              pitch: { type: 'string' },
              accidental: { type: 'string' },
              dur: { type: 'string' },
              dots: { type: 'integer' },
              verse: { type: 'integer' },
              text: { type: 'string' },
              on: { type: 'boolean' },
              side: { type: 'string' },
              kind: { type: 'string' },
              form: { type: 'string' },
              bpm: { type: 'number' },
              dir: { type: 'string' },
              staff: { type: 'integer' },
              voice: { type: 'integer' },
              to: { type: 'string' },
            },
            required: ['op'],
          },
        },
      },
      required: ['score_id', 'edits'],
    },
    async run(lib, a) {
      const id = str(a, 'score_id');
      const ops = a.edits as EditOp[];
      if (!Array.isArray(ops) || !ops.length) throw new Error('edits is required');
      const { score, row, doc } = await lib.loadDoc(id);
      const done = applyEdits(doc, ops);
      const saved = await lib.saveMei(score, row, doc.toString(), ops.length);
      return `Saved ${ops.length} edit${ops.length > 1 ? 's' : ''} to “${score.title}” (已修 ${saved.music!.fixes}). The app picks it up on its next sync.\n${done.map((d) => `- ${d}`).join('\n')}`;
    },
  },
  {
    name: 'make_version',
    title: 'Save a cut version',
    description:
      'Save part of a playable score as a new score in the library (剪輯版): a TV-size version, the chorus alone, a shorter practice version. It has exactly the measures given, in that order, renumbered from 1, and plays straight through: repeats, 1./2. endings and D.S./Coda marks are left out, so write the play order out in `measures` (for a D.S., list those measures again). Key, meter, clef and tempo are carried over where the cut jumps; ties and slurs into measures that no longer follow are dropped. The original score does not change. Luke\'s own marks on the kept measures come along (pending エルマ 建議 do not). Check the joins with read_music and fix them with edit_music.',
    inputSchema: {
      type: 'object',
      properties: {
        score_id: scoreId,
        measures: { type: 'string', description: 'Measure numbers as read_music shows them, in play order: e.g. "1-53, 108-118".' },
        title: { type: 'string', description: 'Title of the new score (default: the original title + （label）).' },
        label: { type: 'string', description: 'Short tag エルマ shows on it instead of 簡單版, ≤12 chars, e.g. "TV 版" (default 剪輯版).' },
        verses: { type: 'array', items: { type: 'integer' }, description: 'Lyric verses to keep, in order; they become verse 1, 2… (default: all).' },
        notes: { type: 'string', description: 'Notes shown in 琴譜資訊, e.g. which parts were used (繁體中文).' },
      },
      required: ['score_id', 'measures'],
    },
    async run(lib, a) {
      const r = await makeVersion(lib, str(a, 'score_id'), a as unknown as CutArgs);
      const len = r.seconds ? ` About ${Math.floor(r.seconds / 60)}:${String(r.seconds % 60).padStart(2, '0')} at ♩=${r.bpm}.` : '';
      return `Saved “${r.score.title}” (id ${r.score.id}, tag ${r.score.versionLabel}): ${r.measures} measures, numbered 1–${r.measures}.${len}${r.marks ? ` Copied ${r.marks} of Luke's marks.` : ''} The app picks it up on its next sync; read_music on the new id to check where the cut joins.`;
    },
  },
  {
    name: 'recognize_score',
    title: 'Recognise score (OMR)',
    description:
      'Turn a PDF or photographed score into playable notation (樂譜辨識), or recognise it again with the latest recogniser. Runs Audiveris on GitHub Actions (2–4 minutes). Re-recognising replaces the current notation and drops every fix made since. Then call check_recognition.',
    inputSchema: { type: 'object', properties: { score_id: scoreId }, required: ['score_id'] },
    async run(lib, a) {
      const id = str(a, 'score_id');
      const { score } = await lib.score(id);
      await startRecognition(lib, id);
      return `Started recognising “${score.title}”${score.music ? ` (its ${score.music.fixes} fixes will be replaced)` : ''}. It takes about 2–4 minutes; call check_recognition with wait_seconds 45 until it is done.`;
    },
  },
  {
    name: 'check_recognition',
    title: 'Check recognition',
    description: 'Status of a score’s recognition. When the result is ready it is attached to the score (key, meter, tempo and composer are filled in if empty). wait_seconds (0–50) keeps checking that long before answering.',
    inputSchema: { type: 'object', properties: { score_id: scoreId, wait_seconds: { type: 'integer', minimum: 0, maximum: 50 } }, required: ['score_id'] },
    async run(lib, a) {
      const id = str(a, 'score_id');
      const wait = Math.max(0, Math.min(50, Number(a.wait_seconds ?? 0))) * 1000;
      const r = await checkRecognition(lib, id, wait);
      switch (r.state) {
        case 'none':
          return 'No recognition has been run for this score.';
        case 'running':
          return `Still recognising (${r.seconds} s so far; usually 120–240 s). Check again.`;
        case 'failed':
          return `Recognition failed: ${r.error}`;
        case 'done':
          return `Recognised: ${r.measures} measures, now playable.${r.filled.length ? ` Filled in ${r.filled.join(', ')}.` : ''}${r.textless ? ' Lyrics and text were not recognised this time.' : ''} Use get_score and read_music to check it.`;
      }
    },
  },
  {
    name: 'prepare_upload',
    title: 'Prepare file upload',
    description:
      'Step 1 of importing a new score from files you have (PDF, or page photos JPEG/PNG/WebP in page order). Returns one signed upload URL per file, valid for 2 hours. Upload each file with an HTTP PUT of the raw bytes, e.g. curl -X PUT -H "Content-Type: application/pdf" --data-binary @score.pdf "<url>". Then call import_score with the upload id.',
    inputSchema: { type: 'object', properties: { files: { type: 'array', minItems: 1, maxItems: 40, items: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } }, required: ['files'] },
    async run(lib, a) {
      const r = await prepareUpload(lib, (a.files as { name: string }[]) ?? []);
      return [`upload id: ${r.upload}`, ...r.urls.map((u) => `${u.name}: ${u.url}`)].join('\n');
    },
  },
  {
    name: 'import_score',
    title: 'Import score',
    description:
      'Add a new score to the library from files uploaded with prepare_upload (upload) or from an https link to a PDF/image (url), with its info. Recognition (OMR) starts right away unless recognize is false; then use check_recognition. Fill in what you can read on the sheet: title, composer, arranger, origin, difficulty, categories.',
    inputSchema: {
      type: 'object',
      properties: { upload: { type: 'string', description: 'Upload id from prepare_upload.' }, url: { type: 'string', description: 'https link to a PDF or image.' }, recognize: { type: 'boolean' }, ...META_PROPS },
    },
    async run(lib, a) {
      const score = await importScore(lib, a as Meta & { upload?: string; url?: string });
      let omr = '';
      if (a.recognize !== false) {
        try {
          await startRecognition(lib, score.id);
          omr = ' Recognition started (2–4 minutes): call check_recognition with wait_seconds 45.';
        } catch (e) {
          omr = ` Recognition did not start: ${(e as Error).message}`;
        }
      }
      return `Imported “${score.title}” (${score.source}, ${score.pageCount} page${score.pageCount > 1 ? 's' : ''}), id ${score.id}.${omr}`;
    },
  },
  {
    name: 'suggest',
    title: 'Add エルマ 建議',
    description:
      'Suggest fingering and key points on a playable score. They appear in their own layer, エルマ 建議, and Luke accepts or deletes each one in the app; nothing changes his own marks. fingering: {type:"fingering", note_id, finger:"1"-"5" or a substitution like "3-1", why?} on a note id from read_music (RH above the staff, LH below). key_point: {type:"key_point", from_measure, to_measure?, label (short, ≤40 chars, in 繁體中文), why? (one sentence), staff? 1|2} draws a labelled box over up to 16 measures. Suggest only what helps: tricky passages, position shifts, crossings, repeated patterns — not every note.',
    inputSchema: {
      type: 'object',
      properties: {
        score_id: scoreId,
        suggestions: {
          type: 'array',
          minItems: 1,
          maxItems: 300,
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['fingering', 'key_point'] },
              note_id: { type: 'string' },
              finger: { type: 'string' },
              from_measure: { type: ['integer', 'string'] },
              to_measure: { type: ['integer', 'string'] },
              label: { type: 'string' },
              why: { type: 'string' },
              staff: { type: 'integer' },
            },
            required: ['type'],
          },
        },
      },
      required: ['score_id', 'suggestions'],
    },
    async run(lib, a) {
      const id = str(a, 'score_id');
      const lines = await addSuggestions(lib, id, (a.suggestions as SuggestionIn[]) ?? []);
      return `Added ${lines.length} エルマ 建議 (waiting for Luke to accept or delete):\n${lines.map((l) => `- ${l}`).join('\n')}`;
    },
  },
  {
    name: 'list_suggestions',
    title: 'List エルマ 建議',
    description: 'The エルマ 建議 on a score: which are still waiting and which Luke accepted.',
    inputSchema: { type: 'object', properties: { score_id: scoreId }, required: ['score_id'] },
    annotations: { readOnlyHint: true },
    async run(lib, a) {
      return listSuggestions(lib, str(a, 'score_id'));
    },
  },
  {
    name: 'remove_suggestions',
    title: 'Withdraw エルマ 建議',
    description: 'Withdraw suggestions that Luke has not accepted yet: the ids given, or all pending ones when ids is omitted. Accepted ones are his and stay.',
    inputSchema: { type: 'object', properties: { score_id: scoreId, ids: { type: 'array', items: { type: 'string' } } }, required: ['score_id'] },
    annotations: { destructiveHint: true },
    async run(lib, a) {
      const n = await removeSuggestions(lib, str(a, 'score_id'), Array.isArray(a.ids) ? (a.ids as string[]) : null);
      return n ? `Withdrew ${n} pending suggestion${n > 1 ? 's' : ''}.` : 'No pending suggestions matched.';
    },
  },
  {
    name: 'get_theory_book',
    title: 'Read the 樂理本',
    description:
      'Luke’s 樂理本 (theory notebook): every 積木 (building block: a chord move, bass line, left-hand pattern, motif or rhythm) found in his analysed songs, with its fixed id, the songs that use it, and Luke’s own status — new 還沒練, practised 練過, known 熟了. Only Luke sets the status. Read this before save_analysis so the same idea keeps one id and one name across songs.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    async run(lib) {
      return theoryBook(lib);
    },
  },
  {
    name: 'get_analysis',
    title: 'Read a song analysis',
    description: 'The 看懂這首 analysis of a score as JSON in save_analysis’ own shape (measure numbers as read_music shows them), to check it or revise and save it again.',
    inputSchema: { type: 'object', properties: { score_id: scoreId }, required: ['score_id'] },
    annotations: { readOnlyHint: true },
    async run(lib, a) {
      return analysisJson(lib, str(a, 'score_id'));
    },
  },
  {
    name: 'save_analysis',
    title: 'Save a song analysis (看懂這首)',
    description: `Write the 看懂這首 analysis of a playable score, which Luke reads in エルマ beside 樂譜｜原譜, and add the song's 積木 to his 樂理本. It replaces the score's previous analysis. Luke is a hobby pianist who feels he memorises songs note by note: show him that a song is a few repeated parts and a few reusable 積木, and how to practise it.

How to analyse: get_theory_book first; read_music every measure; group identical left-hand measures; name chords from the bass plus the strong-beat melody notes (use printed chord names when the sheet has them, printed:true); check against a published chord chart when you can. Write everything for Luke in 繁體中文, note names in ドレミ, chords as numbers 1–7 (like 簡譜, with the chord name beside); Roman numerals only in a concept's formal name. Every claim names its measures.

為什麼用在這裡 (Luke asked to know WHY a song uses each 積木 where it does). It is partly interpretation, and エルマ labels it so. Rules:
- Tie every reason to measures. Scores WITH lyrics: tie it to the lyric too, quoting at most one short phrase in Japanese as printed with its Chinese meaning beside it, e.g. 「恐れない」（不害怕）. Scores WITHOUT lyrics: only what can be heard or seen — where it is, high or low, how it is played, how it differs from other places.
- Say how it sounds (聽起來), never what the composer wanted or meant.
- 比一比 (alt): prefer two real places in this same song (both ways real; say where in note). Only when the song has no such pair, make b a "what if" and set hypothetical: true.
- No special reason: one short sentence. Do not pad; not every 積木 has a story.
- One 積木, one wording: a concept's effect and principle are written once (the first song that uses it) and reused; they are not overwritten later. Where a song uses it unlike the usual, give the block its own effect.

Fields:
- headline: the one sentence that makes the song small (≤40 chars), e.g. 67 小節，其實只有 5 種段落.
- stats: two facts [{value, unit, label}], e.g. {value:"6", unit:"種", label:"左手的走法"}. エルマ adds a third: how many 積木 Luke has practised.
- key: e.g. "C 大調". note: one line on the key and where the chords come from (printed or worked out).
- sections: in PLAY order (repeats written out), each {label (A, B… as printed), kind (${KIND_ORDER.join(' | ')}; same material = same kind = same colour), from, to (measures to jump to), len (measures played, default to−from+1), where (optional words, e.g. 反覆第 1–7 小節，接第 21 小節), text (what it is and which section it equals), why (optional, ≤70 字: why the section is laid out this way; only where there is something to say)}.
- concepts: 積木 that are new to the 樂理本, or whose words you improve: {id (lowercase-dashes, fixed forever, e.g. cadence-4-5-1), name (plain words, ≤8 chars, e.g. 回家三步), sig (e.g. 4→5→1), formal (e.g. IV–V–I（下屬→屬→主）), group (harmony | left | melody | rhythm), what (是什麼), how (怎麼記), effect (一句話效果: what it sounds like it does, ≤14 字, e.g. 慢慢往下沉，可以一直繞), principle (原理: why the ear hears it so, in 1–7 numbers, ≤100 字), try (optional next thing to try)}. The same move in another key is the SAME 積木: reuse its id. effect and principle are saved only while the 樂理本 has none for that 積木; get_theory_book shows them. A new 積木 needs them; add them to an existing one that has none.
- blocks: this song's 積木 in the order Luke should meet them (their ① ② … numbers follow this order; refer to them that way in texts), each {concept (id), hand (left | right | both | rhythm), bars (every measure where it is), count (optional words instead of "N 小節"), chords (e.g. "F → G → C"), keys {lo, hi (MIDI, 4–36 apart), marks [[midi, "4"], …]} for the keyboard picture, play [[midi, beats], …] for 聽聽看 (0 = rest), bpm, rhythm (16 sixteenths of one bar: x struck, - held, . rest) + rhythm_bar for rhythm 積木, what / how (only if this song needs its own words), also (where else Luke has met it, e.g. "Butter-Fly 第 45–47 小節：シ♭ → ド → ファ。"), why (≤100 字: why THIS song uses it here — the kind of place, the mood or the lyric it goes with), spots (up to 3 places worth seeing — the first time, a change, the last time: [{from, to, text ≤50 字}]; the measures need not be in bars, e.g. the one place it is NOT used), alt (比一比, only when there is a real contrast: {a: {label ≤8, note (where it is and its chords, e.g. 平常 · Dm C B♭ Am), play}, b: {…}, text (one sentence on how they differ), hypothetical (true when b is not in this song)}; give its play items chords so bright and dark can be heard: [[bass, beats, [chord midis]], …]), effect (optional, ≤14 字: only when this song uses it unlike the concept's effect, e.g. 在這首反而是回家)}. play items may also be [bass, beats, [chord midis]]. Explain 積木 Luke marked practised/known in one sentence; new ones fully.
- steps: 建議練法, usually five: left-hand skeleton → right-hand motif → hands together on the most repeated section → the remaining new spots → 蓋譜回想 (play from memory, again the next day). Each {title (≤20), text, parts [{from, to}] (A–B loops, up to 4), hand (both | right | left), pct (practice tempo %, e.g. 70), ramp (true: +5 % per clean round), blocks (concept ids it practises), tags (e.g. 不看譜), cue (one line shown on the score while practising)}.
- chords: for the 樂理 layer on the score, every chord change {measure, note_id (the bass note it sits on, from read_music; or beat), name, degree (1–7, ♯5 / ♭7 when borrowed), printed (true if printed on the sheet), block (concept id it belongs to, if any)}.
Measures are read_music numbers. Luke's own status (練過 / 熟了) is never set here. Re-saving with the same steps keeps his 練好了 marks on them; to add 為什麼 to an existing analysis, start from get_analysis and change only those fields.`,
    inputSchema: {
      type: 'object',
      properties: {
        score_id: scoreId,
        headline: { type: 'string' },
        stats: { type: 'array', maxItems: 2, items: { type: 'object', properties: { value: { type: 'string' }, unit: { type: 'string' }, label: { type: 'string' } }, required: ['value', 'label'] } },
        key: { type: 'string' },
        note: { type: 'string' },
        sections: {
          type: 'array',
          items: {
            type: 'object',
            properties: { label: { type: 'string' }, kind: { type: 'string', enum: KIND_ORDER }, from: { type: ['integer', 'string'] }, to: { type: ['integer', 'string'] }, len: { type: 'integer' }, where: { type: 'string' }, text: { type: 'string' }, why: { type: 'string' } },
            required: ['label', 'kind', 'from', 'text'],
          },
        },
        concepts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              sig: { type: 'string' },
              formal: { type: 'string' },
              group: { type: 'string', enum: ['harmony', 'left', 'melody', 'rhythm'] },
              what: { type: 'string' },
              how: { type: 'string' },
              effect: { type: 'string' },
              principle: { type: 'string' },
              try: { type: 'string' },
            },
            required: ['id'],
          },
        },
        blocks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              concept: { type: 'string' },
              hand: { type: 'string', enum: ['left', 'right', 'both', 'rhythm'] },
              bars: { type: 'array', items: { type: ['integer', 'string'] } },
              count: { type: 'string' },
              chords: { type: 'string' },
              keys: { type: 'object', properties: { lo: { type: 'integer' }, hi: { type: 'integer' }, marks: { type: 'array', items: { type: 'array' } } } },
              play: { type: 'array', items: { type: 'array' } },
              bpm: { type: 'number' },
              rhythm: { type: 'string' },
              rhythm_bar: { type: ['integer', 'string'] },
              what: { type: 'string' },
              how: { type: 'string' },
              also: { type: 'string' },
              effect: { type: 'string' },
              why: { type: 'string' },
              spots: { type: 'array', maxItems: 3, items: { type: 'object', properties: { from: { type: ['integer', 'string'] }, to: { type: ['integer', 'string'] }, text: { type: 'string' } }, required: ['from', 'text'] } },
              alt: {
                type: 'object',
                properties: {
                  a: { type: 'object', properties: { label: { type: 'string' }, note: { type: 'string' }, play: { type: 'array', items: { type: 'array' } } }, required: ['label', 'play'] },
                  b: { type: 'object', properties: { label: { type: 'string' }, note: { type: 'string' }, play: { type: 'array', items: { type: 'array' } } }, required: ['label', 'play'] },
                  text: { type: 'string' },
                  hypothetical: { type: 'boolean' },
                  bpm: { type: 'number' },
                },
                required: ['a', 'b', 'text'],
              },
            },
            required: ['concept', 'hand', 'bars'],
          },
        },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              text: { type: 'string' },
              parts: { type: 'array', items: { type: 'object', properties: { from: { type: ['integer', 'string'] }, to: { type: ['integer', 'string'] } } } },
              hand: { type: 'string', enum: ['both', 'right', 'left'] },
              pct: { type: 'integer' },
              ramp: { type: 'boolean' },
              blocks: { type: 'array', items: { type: 'string' } },
              tags: { type: 'array', items: { type: 'string' } },
              cue: { type: 'string' },
            },
            required: ['title', 'text'],
          },
        },
        chords: {
          type: 'array',
          items: {
            type: 'object',
            properties: { measure: { type: ['integer', 'string'] }, note_id: { type: 'string' }, beat: { type: 'number' }, name: { type: 'string' }, degree: { type: 'string' }, printed: { type: 'boolean' }, block: { type: 'string' } },
            required: ['measure', 'name', 'degree'],
          },
        },
      },
      required: ['score_id', 'headline', 'sections', 'blocks', 'steps'],
    },
    annotations: { idempotentHint: true },
    async run(lib, a) {
      const r = await saveAnalysis(lib, str(a, 'score_id'), a);
      const parts = [
        `Saved the analysis of “${r.title}”: ${r.blocks} 積木, ${r.steps} steps, ${r.chords} chords.`,
        r.created.length ? `New in the 樂理本: ${r.created.join('、')}.` : '',
        r.updated.length ? `Updated: ${r.updated.join('、')}.` : '',
        r.kept.length ? `Kept the 樂理本's existing wording (written once, not overwritten): ${r.kept.join('、')}.` : '',
        r.withWhy < r.blocks ? `${r.blocks - r.withWhy} of ${r.blocks} 積木 have no why yet.` : '',
        r.stepsKept ? 'The practice steps are unchanged, so Luke keeps his 練好了 marks.' : '',
        r.notPrinted ? `${r.notPrinted} chord${r.notPrinted > 1 ? 's' : ''} marked printed had no matching printed chord in that measure: shown as worked out.` : '',
        'Luke sees it under 看懂 and a card on the home page once the app syncs.',
      ];
      return parts.filter(Boolean).join(' ');
    },
  },
  {
    name: 'get_score_file',
    title: 'Original file link',
    description: 'A download link (valid 10 minutes) for a score’s original PDF or page images, to compare the recognised notation with the sheet when you can fetch URLs.',
    inputSchema: { type: 'object', properties: { score_id: scoreId }, required: ['score_id'] },
    annotations: { readOnlyHint: true },
    async run(lib, a) {
      const { score } = await lib.score(str(a, 'score_id'));
      if (!score.files.length) return 'This score has no original pages (it came from MusicXML).';
      const links: string[] = [];
      for (const [i, f] of score.files.entries()) links.push(`${score.source === 'pdf' ? 'PDF' : `page ${i + 1}`} (${f.mime}): ${await lib.b.signedUrl(f.id, 600)}`);
      return links.join('\n');
    },
  },
];

export function toolList() {
  return TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, ...(annotations ? { annotations } : {}) }));
}

export async function callTool(b: Backend, name: string, args: Json): Promise<ToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { text: `Unknown tool ${name}`, isError: true };
  try {
    return { text: await tool.run(new Library(b), args ?? {}) };
  } catch (e) {
    return { text: (e as Error).message || String(e), isError: true };
  }
}

