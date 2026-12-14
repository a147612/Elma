-- エルマ: Claude 連線 (the MCP server in supabase/functions/elma-mcp).
-- Applied by .github/workflows/deploy-mcp.yml; you can also run it by hand in
-- Supabase dashboard › SQL Editor. Safe to run again.
--
-- A link is the server address plus a long random token. Only the token's
-- SHA-256 is kept here, so a database dump cannot be used to sign in as
-- Claude. Each user sees and deletes only their own links; the server looks a
-- token up with the project's service key, which never leaves Supabase.

create table if not exists public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null default 'Claude' check (char_length(name) between 1 and 60),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Last four characters, so the user can tell links apart.
  hint text check (char_length(hint) <= 8),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists mcp_tokens_user_idx on public.mcp_tokens (user_id);

alter table public.mcp_tokens enable row level security;

drop policy if exists "mcp_tokens: read own" on public.mcp_tokens;
create policy "mcp_tokens: read own" on public.mcp_tokens
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "mcp_tokens: insert own" on public.mcp_tokens;
create policy "mcp_tokens: insert own" on public.mcp_tokens
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "mcp_tokens: delete own" on public.mcp_tokens;
create policy "mcp_tokens: delete own" on public.mcp_tokens
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- No update policy: a link cannot be edited, only deleted and made again.
revoke all on public.mcp_tokens from anon;
grant select, insert, delete on public.mcp_tokens to authenticated;

-- The server (service role) reads and writes the user's records and checks
-- tokens. Supabase grants this by default; say it anyway in case a newer
-- project does not.
grant select, insert, update, delete on public.mcp_tokens to service_role;
grant select, insert, update, delete on public.records to service_role;
