import { strFromU8, unzipSync } from 'fflate';

// MusicXML as it arrives (a .musicxml / .xml file or a compressed .mxl) →
// text Verovio reads correctly.

function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return strFromU8(bytes);
}

/** The score inside an .mxl: the root file its container names, else the first XML file. */
function fromMxl(bytes: Uint8Array): string {
  const files = unzipSync(bytes);
  const container = files['META-INF/container.xml'];
  const root = container && /full-path="([^"]+)"/.exec(strFromU8(container))?.[1];
  const name = (root && files[root] ? root : null) ?? Object.keys(files).find((n) => /\.(xml|musicxml)$/i.test(n) && !n.startsWith('META-INF'));
  if (!name) throw new Error('壓縮檔裡找不到 MusicXML');
  return decode(files[name]);
}

export function musicXmlText(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const text = bytes[0] === 0x50 && bytes[1] === 0x4b ? fromMxl(bytes) : decode(bytes);
  return tidyMusicXml(text);
}

/**
 * Beams repeated on the other notes of a chord (Audiveris writes them) make
 * Verovio's import fold the next beamed chord into this one, losing notes.
 * The first note of a chord carries the beam; the rest do not need it.
 */
export function tidyMusicXml(xml: string): string {
  return xml.replace(/<note\b[^>]*>[\s\S]*?<\/note>/g, (note) => (/<chord\s*\/>/.test(note) ? note.replace(/\s*<beam\b[^>]*>[^<]*<\/beam>/g, '') : note));
}

/** Several .mxl movements (Audiveris splits some books): keep the longest. */
export function pickMovement(mxls: Uint8Array[]): Uint8Array {
  let best = mxls[0];
  let bestNotes = -1;
  for (const m of mxls) {
    try {
      const files = unzipSync(m);
      const xml = Object.entries(files).find(([n]) => /\.(xml|musicxml)$/i.test(n) && !n.startsWith('META-INF'));
      const notes = xml ? (strFromU8(xml[1]).match(/<note[\s>]/g)?.length ?? 0) : 0;
      if (notes > bestNotes) {
        best = m;
        bestNotes = notes;
      }
    } catch {
      /* not a zip */
    }
  }
  return best;
}
