// Supabase Edge Function entry (bundled by scripts/build-mcp.mjs into
// supabase/functions/elma-mcp/bundle.js). Deno runs it; everything else in
// src/mcp is plain TypeScript that the tests run in Node.
import './dom';
import { handle } from './server';
import { supabaseEnv } from './supabaseBackend';

declare const Deno: {
  env: { get(k: string): string | undefined };
  serve(h: (req: Request) => Response | Promise<Response>): unknown;
};

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  // Projects on the new API keys get them as JSON: {"default": "sb_secret_…"}.
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
    return keys.default ?? Object.values(keys)[0] ?? '';
  } catch {
    return '';
  }
}

const env = supabaseEnv(Deno.env.get('SUPABASE_URL') ?? '', serviceKey());

Deno.serve(async (req) => {
  try {
    return await handle(req, env);
  } catch (e) {
    console.error('[elma-mcp]', e);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: (e as Error).message } }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    });
  }
});
