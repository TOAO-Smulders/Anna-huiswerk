-- Huiswerk-app: tabellen en rechten.
-- Eenmalig plakken in Supabase → SQL Editor → Run.
-- Vul onderaan je eigen e-mailadres in voordat je op Run drukt.

-- Profielen: wie is ouder, wie is kind
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  role text not null default 'kind' check (role in ('kind','ouder')),
  created_at timestamptz not null default now()
);

-- Lessen (leerstof, alleen zichtbaar na inloggen)
create table if not exists public.lessons (
  id text primary key,
  vak text not null,
  titel text not null,
  sort int not null default 0,
  content jsonb not null,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Antwoordmodellen: alleen voor ouders
create table if not exists public.lesson_keys (
  lesson_id text primary key references public.lessons(id) on delete cascade,
  key jsonb not null
);

-- Afgeronde oefenrondes
create table if not exists public.attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id text not null,
  part_id text not null,
  total int not null,
  first_ok int not null,
  helped int not null default 0,
  used_help boolean not null default false,
  wrong jsonb not null default '[]',
  started_at timestamptz,
  finished_at timestamptz not null default now()
);
create index if not exists attempts_user_time on public.attempts(user_id, finished_at desc);

-- Tussenstand (verdergaan op elk apparaat)
create table if not exists public.progress (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null,
  state jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Ingeleverd werk (bijvoorbeeld leestoets Engels)
create table if not exists public.submissions (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id text not null,
  part_id text not null,
  answers jsonb not null default '{}',
  status text not null default 'concept' check (status in ('concept','ingeleverd')),
  submitted_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id, part_id)
);

-- Hulpfunctie: is de ingelogde gebruiker een ouder?
create or replace function public.is_ouder() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'ouder');
$$;

-- Nieuwe gebruikers krijgen automatisch een profiel
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name) values (new.id, split_part(new.email, '@', 1))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Profielen voor gebruikers die al bestaan
insert into public.profiles (id, name)
select id, split_part(email, '@', 1) from auth.users
on conflict (id) do nothing;

-- Rechten
alter table public.profiles    enable row level security;
alter table public.lessons     enable row level security;
alter table public.lesson_keys enable row level security;
alter table public.attempts    enable row level security;
alter table public.progress    enable row level security;
alter table public.submissions enable row level security;

revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;

drop policy if exists p_profiles_read on public.profiles;
create policy p_profiles_read on public.profiles for select to authenticated using (id = auth.uid() or public.is_ouder());
drop policy if exists p_profiles_write on public.profiles;
create policy p_profiles_write on public.profiles for update to authenticated using (public.is_ouder()) with check (public.is_ouder());

drop policy if exists p_lessons_read on public.lessons;
create policy p_lessons_read on public.lessons for select to authenticated using (active or public.is_ouder());
drop policy if exists p_lessons_write on public.lessons;
create policy p_lessons_write on public.lessons for all to authenticated using (public.is_ouder()) with check (public.is_ouder());

drop policy if exists p_keys on public.lesson_keys;
create policy p_keys on public.lesson_keys for all to authenticated using (public.is_ouder()) with check (public.is_ouder());

drop policy if exists p_attempts_read on public.attempts;
create policy p_attempts_read on public.attempts for select to authenticated using (user_id = auth.uid() or public.is_ouder());
drop policy if exists p_attempts_insert on public.attempts;
create policy p_attempts_insert on public.attempts for insert to authenticated with check (user_id = auth.uid());
drop policy if exists p_attempts_delete on public.attempts;
create policy p_attempts_delete on public.attempts for delete to authenticated using (public.is_ouder());

drop policy if exists p_progress on public.progress;
create policy p_progress on public.progress for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists p_progress_ouder on public.progress;
create policy p_progress_ouder on public.progress for select to authenticated using (public.is_ouder());

drop policy if exists p_sub_read on public.submissions;
create policy p_sub_read on public.submissions for select to authenticated using (user_id = auth.uid() or public.is_ouder());
drop policy if exists p_sub_insert on public.submissions;
create policy p_sub_insert on public.submissions for insert to authenticated with check (user_id = auth.uid());
drop policy if exists p_sub_update on public.submissions;
create policy p_sub_update on public.submissions for update to authenticated using (user_id = auth.uid() or public.is_ouder()) with check (user_id = auth.uid() or public.is_ouder());

-- ▼▼▼ VUL HIER JE EIGEN E-MAILADRES IN ▼▼▼
update public.profiles set role = 'ouder', name = 'Papa'
where id = (select id from auth.users where email = 'JOUW-EMAIL@HIER.NL');
