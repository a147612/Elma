import type { Backend } from './backend';
import { callTool, toolList } from './tools';

// A small stateless MCP server over Streamable HTTP: every request is one
// JSON-RPC POST, answered with JSON (no event stream, no sessions), which is
// all the tools need and fits a serverless function.
//
// Auth: the connection URL ends in a personal token that Luke creates in
// エルマ (設定 › Claude 連線); `Authorization: Bearer <token>` works too.
// Only its SHA-256 is stored; deleting it in the app cuts the connection.

export const SERVER_VERSION = '1.0.0';
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export const INSTRUCTIONS = `エルマ is Luke's personal sheet-music app (piano; Japanese songs, often ヨルシカ). These tools read and change his library.
- Find scores with list_scores; get_score shows info and, for playable scores, the structure.
- Playable scores come from recognition (OMR) and often have mistakes. To fix them: read_music a few measures at a time, compare with the original sheet (attached by Luke or via get_score_file), then edit_music. Pitches in read_music are sounding pitches.
- Lyrics are Japanese, one syllable (mora) per note; use lyrics_from to re-enter a whole phrase.
- To import: prepare_upload + HTTP PUT the files, or a link, then import_score with the info you can read on the sheet, then check_recognition.
- suggest adds fingering and key points to a separate エルマ 建議 layer that Luke reviews; it never changes his own marks.
- 看懂這首: every playable song gets an analysis (its few sections and reusable 積木, and how to practise it). After importing and fixing a score, or when Luke says 分析新歌 (list_scores shows "not analysed"), read get_theory_book, then read_music every measure, then save_analysis. Each 積木 also says why this song uses it there (為什麼): tie every reason to measures (and, with lyrics, one short quoted phrase plus its Chinese meaning), and say how it sounds, never what the composer meant. Luke alone marks which 積木 he has practised (練過 / 熟了); never assume it.
- Luke reads Traditional Chinese (繁體中文); write labels and explanations for him in it. Note names in the app are Japanese (ドレミ).`;

type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS, DELETE',
  'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, accept, apikey, x-client-info',
  'Access-Control-Expose-Headers': 'mcp-session-id',
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...extra } });
}

function rpcError(id: Rpc['id'], code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

/** The connection token from the URL path (…/elma-mcp/<token>) or the Authorization header. */
export function tokenOf(req: Request): string | null {
  const path = new URL(req.url).pathname;
  const m = /\/(elma_[A-Za-z0-9]{20,100})(?:\/|$)/.exec(path);
  if (m) return m[1];
  const auth = req.headers.get('authorization') ?? '';
  const b = /^Bearer\s+(elma_[A-Za-z0-9]{20,100})$/i.exec(auth.trim());
  return b ? b[1] : null;
}

export type Env = {
  /** The user a token belongs to, or null. */
  userFor(token: string): Promise<string | null>;
  backendFor(uid: string): Backend;
};

async function handleRpc(msg: Rpc, backend: Backend): Promise<unknown | null> {
  const id = msg.id;
  const isNotification = id === undefined || id === null;
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'elma', title: 'エルマ', version: SERVER_VERSION },
          instructions: INSTRUCTIONS,
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: toolList() } };
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      const r = await callTool(backend, name, args);
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: r.text }], isError: !!r.isError } };
    }
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    default:
      if (isNotification || msg.method.startsWith('notifications/')) return null;
      return rpcError(id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handle(req: Request, env: Env): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'GET') {
    // No server-initiated stream; a browser visit gets a short note.
    if ((req.headers.get('accept') ?? '').includes('text/event-stream')) return new Response(null, { status: 405, headers: { Allow: 'POST', ...CORS } });
    return new Response('エルマ MCP server. Add this URL in Claude as a custom connector.\n', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS } });
  }
  if (req.method === 'DELETE') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST', ...CORS } });

  const token = tokenOf(req);
  const uid = token ? await env.userFor(token) : null;
  if (!uid) return json(rpcError(null, -32001, 'This エルマ connection link is not valid (deleted, or copied wrong). Make a new one in エルマ: 設定 › Claude 連線.'), 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400);
  }
  const backend = env.backendFor(uid);
  const msgs = Array.isArray(body) ? (body as Rpc[]) : [body as Rpc];
  const out: unknown[] = [];
  for (const m of msgs) {
    if (!m || typeof m !== 'object' || typeof m.method !== 'string') {
      // A response from the client (we never send requests): ignore.
      continue;
    }
    const r = await handleRpc(m, backend);
    if (r) out.push(r);
  }
  if (!out.length) return new Response(null, { status: 202, headers: CORS });
  return json(Array.isArray(body) ? out : out[0]);
}

/** Hex SHA-256 of a token: what the database stores. */
export async function tokenHash(token: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}
