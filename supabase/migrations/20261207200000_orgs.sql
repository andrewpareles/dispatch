-- Organizations: people who share everything they do in Dispatch, live. Personal stays on each Mac, so it isn't here.
-- The app reaches these rows as the signed-in user, so row-level security is what keeps each org's rows its own.

-- Each person's name, as the people in their orgs see it.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default ''
);

create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  -- Its invite link's token. Its owner can reset it, which stops the old link working.
  invite text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);

create table public.members (
  org_id uuid not null references public.orgs (id) on delete cascade,
  -- Its person, by their profile, so a list of members comes with their names.
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index members_user_id on public.members (user_id);

-- Whether the signed-in user is in an org, or owns it. Security definer, so the policies on members can ask.
create function public.is_member(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where org_id = org and user_id = auth.uid());
$$;

create function public.is_owner(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where org_id = org and user_id = auth.uid() and role = 'owner');
$$;

-- Whether the signed-in user is in an org with someone.
create function public.shares_org(person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members mine join public.members theirs on theirs.org_id = mine.org_id
    where mine.user_id = auth.uid() and theirs.user_id = person
  );
$$;

alter table public.profiles enable row level security;
alter table public.orgs enable row level security;
alter table public.members enable row level security;

create policy "Your profile, and those of people in your orgs" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or public.shares_org(id));
create policy "Your own name" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "Your orgs" on public.orgs for select to authenticated using (public.is_member(id));
create policy "Owners rename their orgs" on public.orgs
  for update to authenticated using (public.is_owner(id)) with check (public.is_owner(id));
-- Only an org's name is changed directly; its invite token changes through reset_invite.
revoke update on public.orgs from authenticated, anon;
grant update (name) on public.orgs to authenticated;

create policy "Your orgs' members" on public.members for select to authenticated using (public.is_member(org_id));

-- Each new user's profile, named as their sign-in names them (GitHub, Google), else after their email.
create function public.new_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name) values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(new.raw_user_meta_data ->> 'user_name', ''),
      split_part(coalesce(new.email, ''), '@', 1)
    )
  );
  return new;
end;
$$;
create trigger new_profile after insert on auth.users for each row execute function public.new_profile();

-- A new org, its maker its owner.
create function public.create_org(name text) returns public.orgs
language plpgsql security definer set search_path = '' as $$
declare
  made public.orgs;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  insert into public.orgs (name) values (btrim(create_org.name)) returning * into made;
  insert into public.members (org_id, user_id, role) values (made.id, auth.uid(), 'owner');
  return made;
end;
$$;

-- Joins the org an invite token is for (if already in it, nothing changes): its id.
create function public.join_org(invite text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  found uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  select id into found from public.orgs where orgs.invite = join_org.invite;
  if found is null then
    raise exception 'This invite link doesn''t work anymore. Ask for a new one.';
  end if;
  insert into public.members (org_id, user_id) values (found, auth.uid()) on conflict do nothing;
  return found;
end;
$$;

-- A new invite token for an org, so its old link stops working. Its owner's to do.
create function public.reset_invite(org uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  made text := replace(gen_random_uuid()::text, '-', '');
begin
  if not public.is_owner(org) then
    raise exception 'Only its owner can reset its invite link.';
  end if;
  update public.orgs set invite = made where id = org;
  return made;
end;
$$;

revoke execute on function public.create_org(text), public.join_org(text), public.reset_invite(uuid) from public, anon;
grant execute on function public.create_org(text), public.join_org(text), public.reset_invite(uuid) to authenticated;

-- Who joins or leaves, and a rename, show at once in everyone's app.
alter publication supabase_realtime add table public.orgs, public.members;
