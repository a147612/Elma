// Bundles the Supabase Edge Functions into single files the Edge Runtime
// (Deno) loads; none of the bundles is committed, CI builds them:
//   src/mcp/edge.ts    → supabase/functions/elma-mcp/bundle.js     (エルマ MCP, shares the app's MEI code)
//   src/backup/edge.ts → supabase/functions/elma-backup/bundle.js  (Google 雲端硬碟備份)
// Run: npm run mcp:build
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const functions = [
  ['elma-mcp', 'src/mcp/edge.ts', 'src/mcp'],
  ['elma-backup', 'src/backup/edge.ts', 'src/backup'],
];

for (const [name, entry, from] of functions) {
  const result = await build({
    entryPoints: [join(root, entry)],
    outfile: join(root, `supabase/functions/${name}/bundle.js`),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    // linkedom can draw on a canvas when the `canvas` package exists; not here.
    external: ['canvas'],
    legalComments: 'eof',
    metafile: true,
    logLevel: 'warning',
    banner: { js: `// Built by scripts/build-mcp.mjs from ${from}. Do not edit.` },
  });
  const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
  console.log(`${name} bundle: ${(bytes / 1024).toFixed(0)} KB`);
}
