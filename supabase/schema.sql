-- Aster: run this once in Supabase > SQL Editor > New query > Run
-- everything is private to the signed-in user (row level security)

begin;

create table if not exists public.docs (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  col        text not null,
  id         text not null,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, col, id),
  constraint docs_col_valid check (col <> '' and length(col) <= 64),
  constraint docs_id_valid check (id <> '' and length(id) <= 128),
  constraint docs_data_is_object check (jsonb_typeof(data) = 'object')
);

alter table public.docs enable row level security;

revoke all on public.docs from anon;
grant select, insert, update, delete on public.docs to authenticated;

drop policy if exists "docs select own" on public.docs;
drop policy if exists "docs insert own" on public.docs;
drop policy if exists "docs update own" on public.docs;
drop policy if exists "docs delete own" on public.docs;

create policy "docs select own" on public.docs for select to authenticated using ((select auth.uid()) = user_id);
create policy "docs insert own" on public.docs for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "docs update own" on public.docs for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "docs delete own" on public.docs for delete to authenticated using ((select auth.uid()) = user_id);

-- keep updated_at current on every change, regardless of what the client sends
create extension if not exists moddatetime schema extensions;
create or replace trigger docs_set_updated_at
  before update on public.docs
  for each row execute function extensions.moddatetime(updated_at);

-- private file storage for attachments (50 MB per file)
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "files select own" on storage.objects;
drop policy if exists "files insert own" on storage.objects;
drop policy if exists "files update own" on storage.objects;
drop policy if exists "files delete own" on storage.objects;

create policy "files select own" on storage.objects for select to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files update own" on storage.objects for update to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
