-- Aster: run this once in Supabase > SQL Editor > New query > Run.
-- Everything is private to the signed-in user (row level security).

create table if not exists public.docs (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  col        text not null,
  id         text not null,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, col, id)
);

alter table public.docs enable row level security;

drop policy if exists "docs select own" on public.docs;
drop policy if exists "docs insert own" on public.docs;
drop policy if exists "docs update own" on public.docs;
drop policy if exists "docs delete own" on public.docs;

create policy "docs select own" on public.docs for select to authenticated using (auth.uid() = user_id);
create policy "docs insert own" on public.docs for insert to authenticated with check (auth.uid() = user_id);
create policy "docs update own" on public.docs for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "docs delete own" on public.docs for delete to authenticated using (auth.uid() = user_id);

-- Private file storage for attachments and moodboard images (50 MB per file).
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "files select own" on storage.objects;
drop policy if exists "files insert own" on storage.objects;
drop policy if exists "files update own" on storage.objects;
drop policy if exists "files delete own" on storage.objects;

create policy "files select own" on storage.objects for select to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "files insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "files update own" on storage.objects for update to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "files delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);
