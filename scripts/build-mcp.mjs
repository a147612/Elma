// Bundles the エルマ MCP server (src/mcp, plus the app's MEI code it shares)
// into one file the Supabase Edge Runtime (Deno) loads:
//   supabase/functions/elma-mcp/bundle.js   (not committed; CI builds it)
// Run: npm run mcp:build
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const result = await build({
  entryPoints: [join(root, 'src/mcp/edge.ts')],
  outfile: join(root, 'supabase/functions/elma-mcp/bundle.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  // linkedom can draw on a canvas when the `canvas` package exists; not here.
  external: ['canvas'],
  legalComments: 'eof',
  metafile: true,
  logLevel: 'warning',
  banner: { js: '// Built by scripts/build-mcp.mjs from src/mcp. Do not edit.' },
});

const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
console.log(`elma-mcp bundle: ${(bytes / 1024).toFixed(0)} KB`);
