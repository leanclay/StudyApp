create or replace function public.can_read_reflection(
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
        where own_progress.couple_id = target_couple_id
          and own_progress.user_id = (select auth.uid())
          and own_progress.week_id = target_week_id
          and own_progress.completed
      )
    )
$$;
