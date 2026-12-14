import { titleFromFile } from './format';
import { imageThumbnail, preparePageImage } from './images';
import { closePdf, openPdf, pdfThumbnail } from './pdf';
import { createScore, newId, type ScoreInput } from './repo';
import type { Score } from './types';

export type ImportDraft = {
  key: string;
  source: 'pdf' | 'images';
  /** PDF: one file. Images: one blob per page, in page order. */
  blobs: Blob[];
  names: string[];
  title: string;
  pageCount: number;
  /** PDF thumbnail, made while drafting so the sheet can show it. */
  thumb: Blob | null;
  /** Images only: clean up phone photos to look like scans. */
  scan: boolean;
};

export const ACCEPT = 'application/pdf,image/*,.pdf,.musicxml,.mxl,.xml,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml';

export function isPdf(f: File | Blob & { name?: string }) {
  return f.type === 'application/pdf' || ('name' in f && /\.pdf$/i.test(f.name ?? ''));
}

export function isImage(f: File) {
  return f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name);
}

export async function draftFromPdf(file: File): Promise<ImportDraft> {
  const doc = await openPdf(file);
  try {
    const thumb = await pdfThumbnail(doc);
    return {
      key: newId(),
      source: 'pdf',
      blobs: [file],
      names: [file.name],
      title: titleFromFile(file.name),
      pageCount: doc.numPages,
      thumb,
      scan: false,
    };
  } finally {
    closePdf(doc);
  }
}

export function draftFromImages(files: File[], scan = false): ImportDraft {
  const sorted = [...files].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  );
  return {
    key: newId(),
    source: 'images',
    blobs: sorted,
    names: sorted.map((f) => f.name),
    title: sorted.length ? titleFromFile(sorted[0].name).replace(/[\s_-]*\d+$/, '') || '新的琴譜' : '新的琴譜',
    pageCount: sorted.length,
    thumb: null,
    scan,
  };
}

/** PDFs become one score each; all images together become one score. */
export async function draftsFromFiles(files: File[]): Promise<{ drafts: ImportDraft[]; skipped: string[] }> {
  const drafts: ImportDraft[] = [];
  const skipped: string[] = [];
  const images: File[] = [];
  for (const f of files) {
    if (isPdf(f)) {
      try {
        drafts.push(await draftFromPdf(f));
      } catch (e) {
        console.error(e);
        skipped.push(f.name);
      }
    } else if (isImage(f)) images.push(f);
    else skipped.push(f.name);
  }
  if (images.length) drafts.push(draftFromImages(images));
  return { drafts, skipped };
}

export async function commitDraft(d: ImportDraft, input: ScoreInput): Promise<Score> {
  if (d.source === 'pdf') {
    return createScore(input, 'pdf', [{ blob: d.blobs[0], name: d.names[0] }], d.pageCount, d.thumb);
  }
  const pages: { blob: Blob; name?: string }[] = [];
  for (let i = 0; i < d.blobs.length; i++) {
    pages.push({ blob: await preparePageImage(d.blobs[i], d.scan), name: d.names[i] });
  }
  const thumb = pages.length ? await imageThumbnail(pages[0].blob) : null;
  return createScore(input, 'images', pages, pages.length, thumb);
}
