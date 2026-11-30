create function public.generate_invite_code()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  candidate_code text;
  random_hex text;
  character_index integer;
begin
  loop
    random_hex := replace(gen_random_uuid()::text, '-', '');
    candidate_code := '';
    for character_index in 1..8 loop
      candidate_code := candidate_code ||
        substr(
          '23456789ABCDEFGH',
          strpos('0123456789abcdef', substr(random_hex, character_index, 1)),
          1
        );
    end loop;

    if not exists (
      select 1
      from public.couples c
      where c.invite_code = candidate_code
    ) then
      return candidate_code;
    end if;
  end loop;
end
$$;

revoke all on function public.generate_invite_code() from public, anon, authenticated;

alter table public.couples
  alter column invite_code set default public.generate_invite_code();

do $$
declare
  couple_row record;
  attempts integer;
begin
  for couple_row in
    select c.id from public.couples c order by c.id
  loop
    attempts := 0;
    loop
      begin
        update public.couples
        set invite_code = public.generate_invite_code()
        where id = couple_row.id;
        exit;
      exception when unique_violation then
        attempts := attempts + 1;
        if attempts >= 10 then
          raise;
        end if;
      end;
    end loop;
  end loop;
end
$$;

alter table public.couples
  add constraint couples_invite_code_format_check
  check (invite_code ~ '^[23456789ABCDEFGH]{8}$');

create or replace function public.create_couple()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_couple_id uuid;
  attempts integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in before creating a shared space';
  end if;
  if exists (select 1 from public.couple_members where user_id = auth.uid()) then
    raise exception 'Your account already belongs to a shared space';
  end if;

  loop
    begin
      insert into public.couples default values returning id into new_couple_id;
      exit;
    exception when unique_violation then
      attempts := attempts + 1;
      if attempts >= 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.couple_members (couple_id, user_id)
  values (new_couple_id, auth.uid());
  return new_couple_id;
end
$$;

create or replace function public.remove_partner()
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
  set invite_code = public.generate_invite_code()
  where id = target_couple_id;
end
$$;

create or replace function public.leave_couple()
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
    set invite_code = public.generate_invite_code()
    where id = target_couple_id;
  end if;
end
$$;

create or replace function public.delete_my_account()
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
      set invite_code = public.generate_invite_code()
      where id = target_couple_id;
    end if;
  end if;
end
$$;

grant execute on function public.create_couple() to authenticated;
grant execute on function public.remove_partner() to authenticated;
grant execute on function public.leave_couple() to authenticated;
grant execute on function public.delete_my_account() to authenticated;
