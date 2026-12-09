-- An org's shared work, as each member's app keeps it: its projects, their boards (tasks and settings), their Markdown
-- files (specs, reviewers, skills, merge rules) and their tasks' chats. Each row says when it last changed, by the
-- server's clock, so an app catches up on what changed since it last looked; a deleted row stays, marked deleted, so
-- the others delete theirs too. A task, its chats and its own files are written by its person's app alone; a project,
-- its settings and its files for every task, by anyone in the org, the last change winning.

create function public.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create table public.projects (
  id text primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null,
  -- Where its repository's clones come from (its origin), to find it on each member's Mac.
  remote text,
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.settings (
  project_id text primary key references public.projects (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.tasks (
  id text primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  project_id text not null references public.projects (id) on delete cascade,
  data jsonb not null,
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

-- A chat without its messages, which are rows of their own: a reply changes its own row, not the whole chat's.
create table public.chats (
  id text primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  task_id text not null,
  data jsonb not null,
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.messages (
  id text primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  chat_id text not null references public.chats (id) on delete cascade,
  -- Its place in its chat.
  seq integer not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.docs (
  project_id text not null references public.projects (id) on delete cascade,
  -- Where it is in the project's folder: "skills/tests.md", "tasks/<id>/spec.md".
  path text not null,
  org_id uuid not null references public.orgs (id) on delete cascade,
  text text not null default '',
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (project_id, path)
);

do $$
declare
  shared text;
begin
  foreach shared in array array['projects', 'settings', 'tasks', 'chats', 'messages', 'docs'] loop
    execute format('create index %1$s_org_changed on public.%1$I (org_id, updated_at)', shared);
    execute format('create trigger touch before insert or update on public.%I for each row execute function public.touch()', shared);
    execute format('alter table public.%I enable row level security', shared);
    execute format('create policy "Your orgs'' %1$s" on public.%1$I for all to authenticated using (public.is_member(org_id)) with check (public.is_member(org_id))', shared);
    execute format('alter publication supabase_realtime add table public.%I', shared);
  end loop;
end;
$$;
