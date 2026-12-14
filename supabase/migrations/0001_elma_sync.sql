-- エルマ cloud sync schema.
-- Run once: Supabase dashboard › SQL Editor › New query › paste this file › Run.
-- Safe to run again; it only creates what is missing.
--
-- One table holds every synced record (scores, categories, reading progress,
-- practice sessions, and later annotations or simplified versions). Each row
-- belongs to one signed-in user; Row Level Security keeps it private to them.
-- Score PDFs, page images, thumbnails and covers live in the private
-- Storage bucket "elma", under a folder named after the user's id.

-- ---------------------------------------------------------------- records ----

create table if not exists public.records (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind ~ '^[a-z_]{1,32}$'),
  id text not null check (char_length(id) between 1 and 100),
  data jsonb not null default '{}'::jsonb,
  -- Client clock in ms. The newest edit wins across devices.
  updated_at bigint not null,
  deleted boolean not null default false,
  -- Server clock, set by the trigger below. Devices pull rows newer than the
  -- last value they saw.
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, kind, id)
);

create index if not exists records_pull_idx on public.records (user_id, server_updated_at);

create or replace function public.records_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- A device that was offline may push an older copy: keep the newer one.
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists records_before_write on public.records;
create trigger records_before_write
  before insert or update on public.records
  for each row execute function public.records_before_write();

alter table public.records enable row level security;

drop policy if exists "records: read own" on public.records;
create policy "records: read own" on public.records
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "records: insert own" on public.records;
create policy "records: insert own" on public.records
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "records: update own" on public.records;
create policy "records: update own" on public.records
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "records: delete own" on public.records;
create policy "records: delete own" on public.records
  for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.records to authenticated;

-- ---------------------------------------------------------------- storage ----

insert into storage.buckets (id, name, public, file_size_limit)
values ('elma', 'elma', false, 52428800) -- 50 MB per file, the free plan's limit
on conflict (id) do nothing;

drop policy if exists "elma files: read own" on storage.objects;
create policy "elma files: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'elma' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "elma files: upload own" on storage.objects;
create policy "elma files: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'elma' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "elma files: replace own" on storage.objects;
create policy "elma files: replace own" on storage.objects
  for update to authenticated
  using (bucket_id = 'elma' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'elma' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "elma files: delete own" on storage.objects;
create policy "elma files: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'elma' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- --------------------------------------------------------------- keep-alive ----

-- The free plan pauses a project after 7 days without traffic. A scheduled
-- GitHub Action calls this every few days (it returns nothing private).
create or replace function public.keepalive()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select now(); $$;

grant execute on function public.keepalive() to anon, authenticated;
