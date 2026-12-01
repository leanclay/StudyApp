create or replace function public.join_couple(invite_code_input text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  current_couple_id uuid;
  locked_current_couple_id uuid;
  target_couple_id uuid;
  locked_couple_count integer;
  current_member_count integer;
  target_member_count integer;
  normalized_code text := upper(trim(invite_code_input));
begin
  if actor_id is null then
    raise exception 'Sign in before joining a shared space';
  end if;

  select cm.couple_id into current_couple_id
  from public.couple_members cm
  where cm.user_id = actor_id;

  select c.id into target_couple_id
  from public.couples c
  where c.invite_code = normalized_code;
  if target_couple_id is null then
    raise exception 'That invite code is not valid';
  end if;
  if target_couple_id = current_couple_id then
    raise exception 'Your account is already in this shared space';
  end if;

  if current_couple_id is null then
    perform 1
    from public.couples c
    where c.id = target_couple_id
    for update;

    if not exists (
      select 1
      from public.couples c
      where c.id = target_couple_id
        and c.invite_code = normalized_code
    ) then
      raise exception 'That invite code is no longer valid. Ask your partner for the current code';
    end if;

    select count(*) into target_member_count
    from public.couple_members cm
    where cm.couple_id = target_couple_id;
    if target_member_count >= 2 then
      raise exception 'That shared space already has two members';
    end if;

    insert into public.couple_members (couple_id, user_id)
    values (target_couple_id, actor_id);
    return target_couple_id;
  end if;

  perform c.id
  from public.couples c
  where c.id in (current_couple_id, target_couple_id)
  order by c.id
  for update;

  select count(*) into locked_couple_count
  from public.couples c
  where c.id in (current_couple_id, target_couple_id);
  if locked_couple_count <> 2 then
    raise exception 'That shared space is no longer available. Ask your partner for a current code';
  end if;

  if not exists (
    select 1
    from public.couples c
    where c.id = target_couple_id
      and c.invite_code = normalized_code
  ) then
    raise exception 'That invite code is no longer valid. Ask your partner for the current code';
  end if;

  select cm.couple_id into locked_current_couple_id
  from public.couple_members cm
  where cm.user_id = actor_id
  for update;
  if locked_current_couple_id is distinct from current_couple_id then
    raise exception 'Your shared space changed while you were joining. Try again';
  end if;

  select count(*) into current_member_count
  from public.couple_members cm
  where cm.couple_id = current_couple_id;
  if current_member_count <> 1 then
    raise exception 'You already have a partner in your current space. Leave that space before joining another';
  end if;

  select count(*) into target_member_count
  from public.couple_members cm
  where cm.couple_id = target_couple_id;
  if target_member_count >= 2 then
    raise exception 'That shared space already has two members';
  end if;

  update public.reflections r
  set couple_id = target_couple_id
  where r.couple_id = current_couple_id
    and r.user_id = actor_id;

  insert into public.weekly_progress as existing_progress (
    couple_id,
    user_id,
    week_id,
    completed,
    updated_at
  )
  select
    target_couple_id,
    wp.user_id,
    wp.week_id,
    wp.completed,
    wp.updated_at
  from public.weekly_progress wp
  where wp.couple_id = current_couple_id
    and wp.user_id = actor_id
  on conflict (couple_id, user_id, week_id) do update
  set completed = existing_progress.completed or excluded.completed,
      updated_at = greatest(existing_progress.updated_at, excluded.updated_at);

  delete from public.weekly_progress wp
  where wp.couple_id = current_couple_id
    and wp.user_id = actor_id;

  update public.couple_members cm
  set couple_id = target_couple_id,
      joined_at = now()
  where cm.couple_id = current_couple_id
    and cm.user_id = actor_id;

  delete from public.couples c
  where c.id = current_couple_id;

  return target_couple_id;
end
$$;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'couple_members'
  ) then
    alter publication supabase_realtime add table public.couple_members;
  end if;
end
$$;
