create table public.reflection_activity (
  couple_id uuid not null references public.couples (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  week_id text not null,
  shared_day date not null,
  primary key (couple_id, user_id, week_id, shared_day)
);

alter table public.reflection_activity enable row level security;
revoke all on public.reflection_activity from anon, authenticated;
grant select on public.reflection_activity to authenticated;

create policy "Couple members can read reflection activity"
on public.reflection_activity for select to authenticated
using (couple_id = (select public.get_my_couple_id()));

create function public.sync_reflection_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.reflection_activity activity
    where activity.couple_id = old.couple_id
      and activity.user_id = old.user_id
      and activity.week_id = old.week_id
      and activity.shared_day = old.shared_day
      and not exists (
        select 1
        from public.reflections reflection
        where reflection.couple_id = old.couple_id
          and reflection.user_id = old.user_id
          and reflection.week_id = old.week_id
          and reflection.shared_day = old.shared_day
      );
    return old;
  end if;

  insert into public.reflection_activity (couple_id, user_id, week_id, shared_day)
  values (new.couple_id, new.user_id, new.week_id, new.shared_day)
  on conflict (couple_id, user_id, week_id, shared_day) do nothing;

  if tg_op = 'UPDATE' then
    delete from public.reflection_activity activity
    where activity.couple_id = old.couple_id
      and activity.user_id = old.user_id
      and activity.week_id = old.week_id
      and activity.shared_day = old.shared_day
      and not exists (
        select 1
        from public.reflections reflection
        where reflection.couple_id = old.couple_id
          and reflection.user_id = old.user_id
          and reflection.week_id = old.week_id
          and reflection.shared_day = old.shared_day
      );
  end if;

  return new;
end;
$$;

revoke all on function public.sync_reflection_activity() from public, anon, authenticated;

create trigger reflections_sync_activity
after insert or update of couple_id, user_id, week_id, shared_day or delete
on public.reflections
for each row
execute function public.sync_reflection_activity();

insert into public.reflection_activity (couple_id, user_id, week_id, shared_day)
select distinct couple_id, user_id, week_id, shared_day
from public.reflections
on conflict (couple_id, user_id, week_id, shared_day) do nothing;

alter publication supabase_realtime add table public.reflection_activity;
