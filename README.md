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
4. In Authentication settings, turn off email confirmation for this prototype. That avoids relying on paid/custom SMTP; users still sign in with their email and password.
5. Copy `.env.example` to `.env.local`, then fill in the Project URL and publishable key from Supabase's project API settings.
6. Restart `npm run dev`. Create an account and shared space on one device, then create an account on the second device and join with the invite code.

The invite code stays visible on Home until a second member joins. The Account screen lets either member remove the other or leave the shared space; the affected member's reflections and weekly progress are deleted, and the remaining member gets a new invite code. Account deletion removes that person's account and data while preserving the other member's account and data.

Only the Supabase publishable key belongs in the browser app. Never use a `service_role` key here. Existing local demo data stays in that browser and is not uploaded to the shared account.

## Using Bound

When signed in without a shared space, choose whether to create one and share its code or join with your partner's code. The Home screen includes a first-use walkthrough, which can be reopened with **How Bound works**. Mark the weekly Come, Follow Me reading complete when you have finished it; when both partners attest, the shared weekly reflections unlock.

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