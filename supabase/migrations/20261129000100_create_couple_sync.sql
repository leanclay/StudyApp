create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  created_at timestamptz not null default now()
);

create table public.couples (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)),
  created_at timestamptz not null default now()
);

create table public.couple_members (
  couple_id uuid not null references public.couples (id) on delete cascade,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (couple_id, user_id)
);

create table public.reflections (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  scripture_references text[] not null default '{}',
  week_id text not null,
  shared_day date not null default current_date,
  created_at timestamptz not null default now()
);

create table public.weekly_progress (
  couple_id uuid not null references public.couples (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  week_id text not null,
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (couple_id, user_id, week_id)
);

create index reflections_couple_created_at_idx on public.reflections (couple_id, created_at desc);
create index weekly_progress_couple_week_idx on public.weekly_progress (couple_id, week_id);

create function public.get_my_couple_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select cm.couple_id
  from public.couple_members cm
  where cm.user_id = (select auth.uid())
  limit 1
$$;

create function public.can_read_reflection(
  target_couple_id uuid,
  target_author_id uuid,
  target_week_id text,
  target_shared_day date
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_couple_id = (select public.get_my_couple_id())
    and (
      target_author_id = (select auth.uid())
      or exists (
        select 1
        from public.reflections own_reflection
        where own_reflection.couple_id = target_couple_id
          and own_reflection.user_id = (select auth.uid())
          and own_reflection.shared_day = target_shared_day
      )
      or exists (
        select 1
        from public.weekly_progress own_progress
        join public.weekly_progress author_progress
          on author_progress.couple_id = own_progress.couple_id
          and author_progress.week_id = own_progress.week_id
        where own_progress.couple_id = target_couple_id
          and own_progress.user_id = (select auth.uid())
          and own_progress.week_id = target_week_id
          and own_progress.completed
          and author_progress.user_id = target_author_id
          and author_progress.completed
      )
    )
$$;

create function public.create_couple()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_couple_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in before creating a shared space';
  end if;
  if exists (select 1 from public.couple_members where user_id = auth.uid()) then
    raise exception 'Your account already belongs to a shared space';
  end if;

  insert into public.couples default values returning id into new_couple_id;
  insert into public.couple_members (couple_id, user_id) values (new_couple_id, auth.uid());
  return new_couple_id;
end
$$;

create function public.join_couple(invite_code_input text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_couple_id uuid;
  member_count integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in before joining a shared space';
  end if;
  if exists (select 1 from public.couple_members where user_id = auth.uid()) then
    raise exception 'Your account already belongs to a shared space';
  end if;

  select c.id into target_couple_id
  from public.couples c
  where c.invite_code = upper(trim(invite_code_input))
  for update;
  if target_couple_id is null then
    raise exception 'That invite code is not valid';
  end if;

  select count(*) into member_count
  from public.couple_members
  where couple_id = target_couple_id;
  if member_count >= 2 then
    raise exception 'That shared space already has two members';
  end if;

  insert into public.couple_members (couple_id, user_id) values (target_couple_id, auth.uid());
  return target_couple_id;
end
$$;

create function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  candidate_name text;
begin
  candidate_name := nullif(trim(new.raw_user_meta_data ->> 'display_name'), '');
  if candidate_name is null then
    candidate_name := split_part(coalesce(new.email, 'Member'), '@', 1);
  end if;
  insert into public.profiles (id, display_name)
  values (new.id, left(candidate_name, 60));
  return new;
end
$$;

create trigger on_auth_user_created_profile
after insert on auth.users
for each row execute procedure public.create_profile_for_new_user();

alter table public.profiles enable row level security;
alter table public.couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.reflections enable row level security;
alter table public.weekly_progress enable row level security;

revoke all on public.profiles, public.couples, public.couple_members, public.reflections, public.weekly_progress from anon;
grant select on public.profiles, public.couples, public.couple_members to authenticated;
grant select, insert, update, delete on public.reflections, public.weekly_progress to authenticated;

create policy "Profiles are visible to the same couple"
on public.profiles for select to authenticated
using (
  id = (select auth.uid())
  or exists (
    select 1
    from public.couple_members cm
    where cm.user_id = profiles.id
      and cm.couple_id = (select public.get_my_couple_id())
  )
);

create policy "Members can view their couple"
on public.couples for select to authenticated
using (id = (select public.get_my_couple_id()));

create policy "Members can view membership in their couple"
on public.couple_members for select to authenticated
using (couple_id = (select public.get_my_couple_id()));

create policy "Reflections are visible after sharing requirements"
on public.reflections for select to authenticated
using ((select public.can_read_reflection(couple_id, user_id, week_id, shared_day)));

create policy "Members can add their own reflections"
on public.reflections for insert to authenticated
with check (
  user_id = (select auth.uid())
  and couple_id = (select public.get_my_couple_id())
);

create policy "Members can edit their own reflections"
on public.reflections for update to authenticated
using (user_id = (select auth.uid()) and couple_id = (select public.get_my_couple_id()))
with check (user_id = (select auth.uid()) and couple_id = (select public.get_my_couple_id()));

create policy "Members can delete their own reflections"
on public.reflections for delete to authenticated
using (user_id = (select auth.uid()) and couple_id = (select public.get_my_couple_id()));

create policy "Couple members can read weekly progress"
on public.weekly_progress for select to authenticated
using (couple_id = (select public.get_my_couple_id()));

create policy "Members can add their own weekly progress"
on public.weekly_progress for insert to authenticated
with check (user_id = (select auth.uid()) and couple_id = (select public.get_my_couple_id()));

create policy "Members can update their own weekly progress"
on public.weekly_progress for update to authenticated
using (user_id = (select auth.uid()) and couple_id = (select public.get_my_couple_id()))
with check (user_id = (select auth.uid()) and couple_id = (select public.get_my_couple_id()));

create policy "Members can delete their own weekly progress"
on public.weekly_progress for delete to authenticated
using (user_id = (select auth.uid()) and couple_id = (select public.get_my_couple_id()));

revoke all on function public.get_my_couple_id() from public, anon;
revoke all on function public.can_read_reflection(uuid, uuid, text, date) from public, anon;
revoke all on function public.create_couple() from public, anon;
revoke all on function public.join_couple(text) from public, anon;
revoke all on function public.create_profile_for_new_user() from public, anon;
grant execute on function public.get_my_couple_id() to authenticated;
grant execute on function public.can_read_reflection(uuid, uuid, text, date) to authenticated;
grant execute on function public.create_couple() to authenticated;
grant execute on function public.join_couple(text) to authenticated;

alter publication supabase_realtime add table public.reflections;
alter publication supabase_realtime add table public.weekly_progress;
