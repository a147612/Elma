import { cloudUserId } from './sync/sync';
import { supabase } from './sync/supabase';

// Claude 連線: personal links that let Claude use エルマ through its MCP
// server (supabase/functions/elma-mcp). A link is the server's address plus a
// long random token. Only the token's SHA-256 is stored (table mcp_tokens),
// so the link is shown once; deleting it here cuts Claude off at once.

export type ClaudeLink = { id: string; name: string; hint: string | null; created_at: string; last_used_at: string | null };

const BASE = `${(import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''}/functions/v1/elma-mcp`;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function serverUrl(): string {
  return BASE;
}

/** 40 random characters (≈238 bits). */
export function newToken(): string {
  const out: string[] = [];
  while (out.length < 40) {
    for (const b of crypto.getRandomValues(new Uint8Array(64))) {
      // 62 × 4 = 248: drop the rest so every character is equally likely.
      if (b < 248 && out.length < 40) out.push(ALPHABET[b % 62]);
    }
  }
  return `elma_${out.join('')}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

function need() {
  if (!supabase || !cloudUserId()) throw new Error('要先在「設定 › 雲端同步」登入。');
  return supabase;
}

function explain(message: string): string {
  if (/mcp_tokens/.test(message) && /does not exist|schema cache/i.test(message)) return '雲端還沒準備好 Claude 連線（資料表 mcp_tokens 不存在）。請先完成部署步驟。';
  return message;
}

export async function listLinks(): Promise<ClaudeLink[]> {
  const sb = need();
  const { data, error } = await sb.from('mcp_tokens').select('id,name,hint,created_at,last_used_at').order('created_at', { ascending: false });
  if (error) throw new Error(explain(error.message));
  return (data ?? []) as ClaudeLink[];
}

/** Make a link. The returned URL is the only time the token is visible. */
export async function createLink(name: string): Promise<string> {
  const sb = need();
  const token = newToken();
  const { error } = await sb.from('mcp_tokens').insert({ name: name.trim() || 'Claude', token_hash: await sha256Hex(token), hint: token.slice(-4) });
  if (error) throw new Error(explain(error.message));
  return `${BASE}/${token}`;
}

export async function deleteLink(id: string): Promise<void> {
  const sb = need();
  const { error } = await sb.from('mcp_tokens').delete().eq('id', id);
  if (error) throw new Error(explain(error.message));
}

/** Is the server deployed? (Its address without a token answers a GET.) */
export async function serverReady(): Promise<boolean> {
  try {
    const r = await fetch(BASE, { method: 'GET' });
    return r.ok && (await r.text()).includes('エルマ MCP');
  } catch {
    return false;
  }
}
