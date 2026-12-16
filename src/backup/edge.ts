// Supabase Edge Function entry for the Google 雲端硬碟 backup (bundled by
// scripts/build-mcp.mjs into supabase/functions/elma-backup/bundle.js).
// Secrets (Supabase › Edge Functions › Secrets): GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET from the Google Cloud OAuth client (README ›
// Google 雲端硬碟備份). SUPABASE_URL and the service key are injected.
import { createClient } from '@supabase/supabase-js';
import { handle, type Env } from './server';
import { SupabaseStore } from './supabaseStore';

declare const Deno: {
  env: { get(k: string): string | undefined };
  serve(h: (req: Request) => Response | Promise<Response>): unknown;
};
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

// Workers stop 150 s after they start (free plan), whatever they are doing.
const BOOT = Date.now();
const WALL_MS = Number(Deno.env.get('ELMA_BACKUP_WALL_MS') ?? 150_000);

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
    return keys.default ?? Object.values(keys)[0] ?? '';
  } catch {
    return '';
  }
}

const url = Deno.env.get('SUPABASE_URL') ?? '';
const sb = createClient(url, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const clientId = Deno.env.get('GOOGLE_CLIENT_ID')?.trim() ?? '';
const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')?.trim() ?? '';
// Where Google sends the user back: this function's /oauth, at its public address.
const publicUrl = (Deno.env.get('ELMA_BACKUP_URL') ?? `${url}/functions/v1/elma-backup`).replace(/\/$/, '');
const appUrls = (Deno.env.get('ELMA_APP_URLS') ?? 'https://a147612.github.io/Elma/,https://a147612.github.io/elma/')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const store = new SupabaseStore(sb, clientSecret || 'not-configured');

Deno.serve(async (req) => {
  const env: Env = {
    store,
    google: clientId && clientSecret ? { clientId, clientSecret, redirectUri: `${publicUrl}/oauth` } : null,
    fetch: (input, init) => fetch(input, init),
    async userFor(jwt) {
      const { data, error } = await sb.auth.getUser(jwt);
      return error ? null : (data.user?.id ?? null);
    },
    waitUntil(p) {
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(p);
      else void p;
    },
    now: () => Date.now(),
    hardStop: BOOT + WALL_MS,
    appUrls,
  };
  try {
    return await handle(req, env);
  } catch (e) {
    console.error('[elma-backup]', e);
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    });
  }
});
