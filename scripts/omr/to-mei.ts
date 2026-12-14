// Runs on the OMR runner when Claude started the job (workflow input
// `extra: mei`): turns Audiveris' MusicXML into the MEI エルマ stores, with the
// app's own code and Verovio version, so the エルマ MCP server can attach the
// result without an engraving engine of its own.
//
//   node to-mei.mjs <a.mxl> [<b.mxl> ...]   → JSON on stdout:
//   {"pick": <index of the movement used>, "mei": <gzip MEI, base64>, "notes": n, "measures": n}
//
// Bundled by the workflow with esbuild (verovio stays external).
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { gzipSync, strToU8 } from 'fflate';
import { readFileSync } from 'node:fs';
import { musicXmlText, pickMovement } from '../../src/lib/music/musicxml';
import { makeHandlers } from '../../src/lib/music/verovioCore';

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error('usage: to-mei <file.mxl>...');
  const mxls = files.map((f) => new Uint8Array(readFileSync(f)));
  const chosen = pickMovement(mxls);
  const pick = mxls.indexOf(chosen);
  const tk = new VerovioToolkit(await createVerovioModule());
  const v = makeHandlers(() => tk);
  const text = musicXmlText(chosen.buffer.slice(chosen.byteOffset, chosen.byteOffset + chosen.byteLength) as ArrayBuffer);
  const mei = v.convert({ text });
  const notes = mei.match(/<note\b/g)?.length ?? 0;
  const measures = mei.match(/<measure\b/g)?.length ?? 0;
  if (!notes) throw new Error('no notes after conversion');
  const gz = gzipSync(strToU8(mei), { level: 9 });
  process.stdout.write(JSON.stringify({ pick, mei: Buffer.from(gz).toString('base64'), notes, measures }));
}

main().catch((e) => {
  process.stderr.write(`to-mei: ${(e as Error).message}\n`);
  process.exit(1);
});
