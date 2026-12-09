create or replace function public.claim_reading_reminder(
  target_subscription_id uuid,
  target_local_date date,
  target_week_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'Only the reminder service may claim notifications';
  end if;

  update public.push_reminders reminder
  set last_attempt_at = clock_timestamp()
  where reminder.id = target_subscription_id
    and reminder.enabled
    and target_local_date = (now() at time zone reminder.time_zone)::date
    and reminder.reminder_time <= (now() at time zone reminder.time_zone)::time
    and reminder.last_sent_on is distinct from target_local_date
    and exists (
      select 1
      from public.couple_members member
      where member.user_id = reminder.user_id
        and member.couple_id = reminder.couple_id
    )
    and (
      reminder.last_attempt_at is null
      or reminder.last_attempt_at < now() - interval '5 minutes'
    )
    and not exists (
      select 1
      from public.reflections reflection
      where reflection.couple_id = reminder.couple_id
        and reflection.user_id = reminder.user_id
        and reflection.week_id = target_week_id
        and reflection.shared_day = target_local_date
    );

  return found;
end
$$;
