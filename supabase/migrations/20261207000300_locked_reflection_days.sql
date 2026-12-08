create function public.get_locked_reflection_days()
returns table (week_id text, shared_day date)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct partner_reflection.week_id, partner_reflection.shared_day
  from public.reflections partner_reflection
  where partner_reflection.couple_id = (select public.get_my_couple_id())
    and partner_reflection.user_id <> (select auth.uid())
    and not (
      select public.can_read_reflection(
        partner_reflection.couple_id,
        partner_reflection.user_id,
        partner_reflection.week_id,
        partner_reflection.shared_day
      )
    )
$$;

revoke all on function public.get_locked_reflection_days() from public;
grant execute on function public.get_locked_reflection_days() to authenticated;
