# Bound

Bound is a mobile-first scripture journaling app for couples. It supports a local demo or automatic sync through a Supabase Free project, alongside Come Together schedules for 2025, 2026, and 2027.

## Run locally

```sh
npm install
npm run dev
```

## Free automatic sync setup

Sync uses Supabase Auth, Postgres, and Realtime, which are available on Supabase's Free plan. No paid add-ons or billing are required for this setup. Free projects may pause after a period of inactivity.

1. Create a Supabase project on the Free plan.
2. In the Supabase SQL Editor, run [`supabase/migrations/20261129000100_create_couple_sync.sql`](./supabase/migrations/20261129000100_create_couple_sync.sql).
3. Run [`supabase/migrations/20261129000200_account_and_partner_controls.sql`](./supabase/migrations/20261129000200_account_and_partner_controls.sql) in the SQL Editor.
4. Run [`supabase/migrations/20261129000300_short_invite_codes.sql`](./supabase/migrations/20261129000300_short_invite_codes.sql) to switch to eight-character share codes. This rotates existing codes, so share the updated code with anyone who has not joined yet.
5. Run [`supabase/migrations/20261130000100_join_existing_solo_space.sql`](./supabase/migrations/20261130000100_join_existing_solo_space.sql) to let someone with an existing solo space join their partner's space while keeping their own reflections and progress.
6. Run [`supabase/migrations/20261207000100_reflections_shared_per_day.sql`](./supabase/migrations/20261207000100_reflections_shared_per_day.sql) so your own reflections are always visible and a partner's entries are shared day by day.
7. Run [`supabase/migrations/20261207000200_weekly_reflection_unlock.sql`](./supabase/migrations/20261207000200_weekly_reflection_unlock.sql) so each person's weekly reading confirmation reveals all reflections for that week to their account.
8. Run [`supabase/migrations/20261207000300_locked_reflection_days.sql`](./supabase/migrations/20261207000300_locked_reflection_days.sql) so Shared can show which partner reflections are locked without exposing their contents.
9. Run [`supabase/migrations/20261207000400_daily_reflection_status.sql`](./supabase/migrations/20261207000400_daily_reflection_status.sql) so the Home daily status can update when a partner writes without exposing reflection text.
10. In Authentication settings, turn off email confirmation for this prototype. Set the Site URL and allowed redirect URLs to your app's URL so password recovery links return to Bound. Supabase's built-in email service is rate-limited; configure custom SMTP for reliable production password-reset delivery.
11. Copy `.env.example` to `.env.local`, then fill in the Project URL and publishable key from Supabase's project API settings.
12. Restart `npm run dev`. Create an account and shared space on one device, then create an account on the second device and join with the invite code.

## Android reading reminders

Daily reading reminders use Android push notifications from the installed Bound app. Each device can enable reminders and choose a local time in **Account**. Bound sends one reminder per day if that person has not saved a reflection for that day. A reflection is the personal daily read check-in; spouse activity and weekly completion do not affect reminders.

Reminders use high-priority push delivery and remain queued for up to two hours if a device is offline or unreachable. A device that is offline for longer may miss that day's reminder.

Before applying the daily reminder migrations:

1. Generate a VAPID key pair and keep its private key in a secure place. The matching public key must be set in `src/lib/pushReminders.ts`.
2. Deploy `supabase/functions/send-reading-reminders` to the same Supabase project.
3. Set the Edge Function secrets `VAPID_PRIVATE_JWK` (the private P-256 JWK), `VAPID_SUBJECT` (a contact URI such as a `mailto:` address or HTTPS URL), and `REMINDER_CRON_SECRET` (a random secret of at least 32 characters). Keep private keys and cron secrets out of the browser app and repository.
4. Turn off **Verify JWT with legacy secret** for this function. The function authenticates the scheduled request with `REMINDER_CRON_SECRET` instead of exposing a service-role key to the scheduler.
5. In **Database → Vault**, create secrets named `bound_project_url` (the project URL, without a trailing slash) and `bound_reminder_cron_secret` (the same value as `REMINDER_CRON_SECRET`). The migration schedules the Edge Function once per minute using these encrypted Vault values.
6. Run `20261205000100_daily_push_reminders.sql` and `20261208000100_daily_reflection_reminders.sql` in timestamp order in the Supabase SQL Editor. The first enables the reminder table, permissions, and scheduled job; the second makes reminders depend on that user's daily reflection instead of weekly completion.

The app's public VAPID key is in `src/lib/pushReminders.ts`. If that public key is ever rotated, update it there and rebuild the app with its matching private key.

The invite code stays visible on Home until a second member joins. The Account screen lets either member remove the other or leave the shared space; the affected member's reflections and weekly progress are deleted, and the remaining member gets a new invite code. Account deletion removes that person's account and data while preserving the other member's account and data.

Only the Supabase publishable key belongs in the browser app. Never use a `service_role` key here. Existing local demo data stays in that browser and is not uploaded to the shared account.

## Using Bound

When signed in without a shared space, choose whether to create one and share its code or join with your partner's code. The Home screen includes a first-use walkthrough, which can be reopened with **How Bound works**. Mark the weekly Come, Follow Me reading complete when you have finished it; when both partners attest, the shared weekly reflections unlock.

## Install Bound

Bound can be installed from its deployed HTTPS site. In a supported browser, use the browser's **Install app** or **Add to Home Screen** option. On iPhone or iPad, open the site in Safari, tap **Share**, then **Add to Home Screen**.

After the first online visit, the service worker keeps the app shell and static assets available offline. Sign-in, shared reflections, and partner sync still require an internet connection; private synced data is not cached by the service worker.

Before deploying, validate the local datasets and build:

```sh
npm run test:data
npm run validate:data
npm run build
```

## Data sources

- Canon names: [official scripture index](https://www.churchofjesuschrist.org/study/scriptures?lang=eng).
- 2025–2027 weekly assignments: the official [Doctrine and Covenants 2025](https://www.churchofjesuschrist.org/study/manual/come-follow-me-for-home-and-church-doctrine-and-covenants-2025?lang=eng), [Old Testament 2026](https://www.churchofjesuschrist.org/study/manual/come-follow-me-for-home-and-church-old-testament-2026?lang=eng), and [New Testament 2027](https://www.churchofjesuschrist.org/study/manual/come-follow-me-for-home-and-church-new-testament-2027?lang=eng) manuals.
- Chapter and verse bounds: metadata derived from the [public-domain reference dataset](https://github.com/bcbooks/scriptures-json/tree/3bda76e40add4582165340ea6b1198dc6ad26ae1/reference). Only book names and verse counts are included in this app; no scripture text is included.