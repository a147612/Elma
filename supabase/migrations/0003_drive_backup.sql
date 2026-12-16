-- エルマ: Google 雲端硬碟備份 (the function in supabase/functions/elma-backup).
-- Applied by .github/workflows/deploy-mcp.yml; you can also run it by hand in
-- Supabase dashboard › SQL Editor. Safe to run again.
--
-- One row per user: the Google connection (refresh token, encrypted by the
-- function with a key only it has), the Drive folders and the list of
-- backups. No policies: only the function (service role) reads or writes it,
-- so the app never sees the token.

create table if not exists public.drive_backup (
  user_id uuid primary key references auth.users (id) on delete cascade,
  refresh_token text,
  email text,
  folder_id text,
  files_folder_id text,
  backups jsonb not null default '[]'::jsonb,
  progress jsonb,
  quota jsonb,
  last_run_at timestamptz,
  last_ok_at timestamptz,
  last_result text,
  last_error text,
  reconnect boolean not null default false,
  running_until timestamptz,
  oauth_state text unique,
  oauth_expires timestamptz,
  oauth_back text,
  updated_at timestamptz not null default now()
);

alter table public.drive_backup enable row level security;
revoke all on public.drive_backup from anon, authenticated;
grant select, insert, update, delete on public.drive_backup to service_role;

-- The function also reads every record and file of the user it backs up, and
-- writes them back on a restore.
grant select, insert, update, delete on public.records to service_role;

-- ------------------------------------------------------------- schedule ----
-- Every 10 minutes pg_cron asks the function to back up whoever is due
-- (about once a day when something changed, sooner to finish a large first
-- backup). The call carries nothing secret; the function decides who is due.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'elma-drive-backup',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := 'https://fbevojexwmqkoxurnlpw.supabase.co/functions/v1/elma-backup/cron',
    body := '{}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);
