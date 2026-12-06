create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create table public.push_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  couple_id uuid not null references public.couples (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://fcm\.googleapis\.com/fcm/send/[^[:space:]]+$'),
  subscription jsonb not null check (
    subscription ->> 'endpoint' = endpoint
    and coalesce(subscription #>> '{keys,p256dh}', '') <> ''
    and coalesce(subscription #>> '{keys,auth}', '') <> ''
  ),
  time_zone text not null,
  reminder_time time without time zone not null default time '19:00',
  enabled boolean not null default true,
  last_sent_on date,
  last_attempt_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index push_reminders_enabled_idx
  on public.push_reminders (reminder_time)
  where enabled;

create function public.validate_push_reminder_time_zone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.time_zone) then
    raise exception 'Choose a valid device time zone';
  end if;
  return new;
end
$$;

create trigger validate_push_reminder_time_zone
before insert or update of time_zone on public.push_reminders
for each row execute function public.validate_push_reminder_time_zone();

create function public.sync_push_reminders_with_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    update public.push_reminders
    set couple_id = new.couple_id,
        updated_at = now()
    where user_id = new.user_id
      and couple_id = old.couple_id;
    return new;
  end if;

  delete from public.push_reminders
  where user_id = old.user_id
    and couple_id = old.couple_id;
  return old;
end
$$;

create trigger sync_push_reminders_with_membership
after update of couple_id or delete on public.couple_members
for each row execute function public.sync_push_reminders_with_membership();

alter table public.push_reminders enable row level security;
grant select, insert, update, delete on public.push_reminders to authenticated;

create policy "Members can view their own push reminders"
on public.push_reminders for select to authenticated
using (
  user_id = (select auth.uid())
  and couple_id = (select public.get_my_couple_id())
);

create policy "Members can add their own push reminders"
on public.push_reminders for insert to authenticated
with check (
  user_id = (select auth.uid())
  and couple_id = (select public.get_my_couple_id())
);

create policy "Members can update their own push reminders"
on public.push_reminders for update to authenticated
using (
  user_id = (select auth.uid())
  and couple_id = (select public.get_my_couple_id())
)
with check (
  user_id = (select auth.uid())
  and couple_id = (select public.get_my_couple_id())
);

create policy "Members can remove their own push reminders"
on public.push_reminders for delete to authenticated
using (
  user_id = (select auth.uid())
  and couple_id = (select public.get_my_couple_id())
);

create function public.claim_reading_reminder(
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
      from public.weekly_progress progress
      where progress.couple_id = reminder.couple_id
        and progress.user_id = reminder.user_id
        and progress.week_id = target_week_id
        and progress.completed
    );

  return found;
end
$$;

create function public.mark_reading_reminder_sent(
  target_subscription_id uuid,
  target_local_date date
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'Only the reminder service may update notification status';
  end if;

  update public.push_reminders
  set last_sent_on = target_local_date,
      last_attempt_at = null,
      updated_at = now()
  where id = target_subscription_id
    and last_attempt_at is not null;
end
$$;

create function public.release_reading_reminder_claim(target_subscription_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'Only the reminder service may update notification status';
  end if;

  update public.push_reminders
  set last_attempt_at = null
  where id = target_subscription_id
    and last_sent_on is distinct from (now() at time zone time_zone)::date;
end
$$;

revoke all on function public.claim_reading_reminder(uuid, date, text) from public, anon, authenticated;
revoke all on function public.mark_reading_reminder_sent(uuid, date) from public, anon, authenticated;
revoke all on function public.release_reading_reminder_claim(uuid) from public, anon, authenticated;
grant execute on function public.claim_reading_reminder(uuid, date, text) to service_role;
grant execute on function public.mark_reading_reminder_sent(uuid, date) to service_role;
grant execute on function public.release_reading_reminder_claim(uuid) to service_role;

do $$
begin
  if not exists (
    select 1
    from vault.decrypted_secrets
    where name = 'bound_project_url'
  ) or not exists (
    select 1
    from vault.decrypted_secrets
    where name = 'bound_service_role_key'
  ) then
    raise exception 'Before applying this migration, add Vault secrets named bound_project_url and bound_service_role_key as described in README.md';
  end if;

  perform cron.unschedule(job.jobid)
  from cron.job job
  where job.jobname = 'bound-daily-reading-reminders';

  perform cron.schedule(
    'bound-daily-reading-reminders',
    '* * * * *',
    $job$
      select net.http_post(
        url := (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'bound_project_url'
        ) || '/functions/v1/send-reading-reminders',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', (
            select decrypted_secret
            from vault.decrypted_secrets
            where name = 'bound_service_role_key'
          ),
          'Authorization', 'Bearer ' || (
            select decrypted_secret
            from vault.decrypted_secrets
            where name = 'bound_service_role_key'
          )
        ),
        body := '{}'::jsonb
      );
    $job$
  );
end
$$;
