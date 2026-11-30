create function public.remove_partner()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  target_couple_id uuid;
  target_partner_id uuid;
begin
  if actor_id is null then
    raise exception 'Sign in before managing your shared space';
  end if;

  select cm.couple_id into target_couple_id
  from public.couple_members cm
  where cm.user_id = actor_id;
  if target_couple_id is null then
    raise exception 'Your account is not part of a shared space';
  end if;

  perform 1 from public.couples c where c.id = target_couple_id for update;

  select cm.user_id into target_partner_id
  from public.couple_members cm
  where cm.couple_id = target_couple_id
    and cm.user_id <> actor_id
  for update;
  if target_partner_id is null then
    raise exception 'There is no partner to remove from this shared space';
  end if;

  delete from public.reflections
  where couple_id = target_couple_id
    and user_id = target_partner_id;
  delete from public.weekly_progress
  where couple_id = target_couple_id
    and user_id = target_partner_id;
  delete from public.couple_members
  where couple_id = target_couple_id
    and user_id = target_partner_id;

  update public.couples
  set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16))
  where id = target_couple_id;
end
$$;

create function public.leave_couple()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  target_couple_id uuid;
  remaining_members integer;
begin
  if actor_id is null then
    raise exception 'Sign in before leaving your shared space';
  end if;

  select cm.couple_id into target_couple_id
  from public.couple_members cm
  where cm.user_id = actor_id;
  if target_couple_id is null then
    raise exception 'Your account is not part of a shared space';
  end if;

  perform 1 from public.couples c where c.id = target_couple_id for update;

  delete from public.reflections
  where couple_id = target_couple_id
    and user_id = actor_id;
  delete from public.weekly_progress
  where couple_id = target_couple_id
    and user_id = actor_id;
  delete from public.couple_members
  where couple_id = target_couple_id
    and user_id = actor_id;

  select count(*) into remaining_members
  from public.couple_members
  where couple_id = target_couple_id;

  if remaining_members = 0 then
    delete from public.couples where id = target_couple_id;
  else
    update public.couples
    set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16))
    where id = target_couple_id;
  end if;
end
$$;

create function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  target_couple_id uuid;
  remaining_members integer;
begin
  if actor_id is null then
    raise exception 'Sign in before deleting your account';
  end if;

  select cm.couple_id into target_couple_id
  from public.couple_members cm
  where cm.user_id = actor_id;
  if target_couple_id is not null then
    perform 1 from public.couples c where c.id = target_couple_id for update;
  end if;

  delete from auth.users where id = actor_id;
  if not found then
    raise exception 'The signed-in account could not be found';
  end if;

  if target_couple_id is not null then
    select count(*) into remaining_members
    from public.couple_members
    where couple_id = target_couple_id;

    if remaining_members = 0 then
      delete from public.couples where id = target_couple_id;
    else
      update public.couples
      set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16))
      where id = target_couple_id;
    end if;
  end if;
end
$$;

revoke all on function public.remove_partner() from public, anon;
revoke all on function public.leave_couple() from public, anon;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.remove_partner() to authenticated;
grant execute on function public.leave_couple() to authenticated;
grant execute on function public.delete_my_account() to authenticated;
