import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  ApplicationServer,
  importVapidKeys,
  PushMessageError,
  type PushSubscription,
  Urgency,
} from 'jsr:@negrel/webpush@0.5.0'
import readingWeeks from '../_shared/reading-weeks.json' with { type: 'json' }
import { getDueReadingReminder, isSupportedPushEndpoint } from '../_shared/reminderSchedule.mjs'

type ReadingWeek = { id: string; startDate: string; endDate: string; title: string }
type ReminderRow = {
  id: string
  user_id: string
  couple_id: string
  endpoint: string
  subscription: PushSubscription
  time_zone: string
  reminder_time: string
  last_sent_on: string | null
  last_attempt_at: string | null
}

const weeks = readingWeeks as ReadingWeek[]
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-reminder-cron-secret',
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const vapidPrivateJwk = Deno.env.get('VAPID_PRIVATE_JWK')
  const vapidSubject = Deno.env.get('VAPID_SUBJECT')
  const reminderCronSecret = Deno.env.get('REMINDER_CRON_SECRET')
  if (!supabaseUrl || !serviceRoleKey || !vapidPrivateJwk || !vapidSubject || !reminderCronSecret) {
    console.error('Reminder sender is missing required server configuration.')
    return Response.json({ error: 'Reminder sender is not configured.' }, { status: 500, headers: corsHeaders })
  }
  if (request.headers.get('x-reminder-cron-secret') !== reminderCronSecret) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401, headers: corsHeaders })
  }

  let exportedVapidKeys: { publicKey: JsonWebKey; privateKey: JsonWebKey }
  try {
    const privateJwk: JsonWebKey = JSON.parse(vapidPrivateJwk)
    if (privateJwk.kty !== 'EC' || privateJwk.crv !== 'P-256' || !privateJwk.x || !privateJwk.y || !privateJwk.d) {
      throw new Error('Expected a private P-256 JWK.')
    }
    exportedVapidKeys = {
      publicKey: {
        kty: privateJwk.kty,
        crv: privateJwk.crv,
        x: privateJwk.x,
        y: privateJwk.y,
        ext: true,
        key_ops: ['verify'],
      },
      privateKey: {
        kty: privateJwk.kty,
        crv: privateJwk.crv,
        x: privateJwk.x,
        y: privateJwk.y,
        d: privateJwk.d,
        ext: true,
        key_ops: ['sign'],
      },
    }
  } catch {
    console.error('Reminder sender has an invalid VAPID key configuration.')
    return Response.json({ error: 'Reminder sender is not configured.' }, { status: 500, headers: corsHeaders })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  try {
    const vapidKeys = await importVapidKeys(exportedVapidKeys)
    const applicationServer = await ApplicationServer.new({ contactInformation: vapidSubject, vapidKeys })
    const { data: reminders, error } = await supabase
      .from('push_reminders')
      .select('id, user_id, couple_id, endpoint, subscription, time_zone, reminder_time, last_sent_on, last_attempt_at')
      .eq('enabled', true)
    if (error) throw error

    let sent = 0
    for (const reminder of (reminders ?? []) as ReminderRow[]) {
      try {
        if (!isSupportedPushEndpoint(reminder.endpoint)) {
          const { error: deleteError } = await supabase.from('push_reminders').delete().eq('id', reminder.id)
          if (deleteError) throw deleteError
          continue
        }

        const now = new Date()
        const reminderCandidate = getDueReadingReminder(
          weeks,
          now,
          reminder.time_zone,
          reminder.reminder_time,
          reminder.last_sent_on,
          false,
        )
        if (!reminderCandidate) continue
        const { localDate, week } = reminderCandidate
        const { data: todayReflection, error: reflectionError } = await supabase
          .from('reflections')
          .select('id')
          .eq('couple_id', reminder.couple_id)
          .eq('user_id', reminder.user_id)
          .eq('week_id', week.id)
          .eq('shared_day', localDate)
          .limit(1)
          .maybeSingle()
        if (reflectionError) throw reflectionError

        const dueReminder = getDueReadingReminder(
          weeks,
          now,
          reminder.time_zone,
          reminder.reminder_time,
          reminder.last_sent_on,
          Boolean(todayReflection),
        )
        if (!dueReminder) continue

        const { data: claimed, error: claimError } = await supabase.rpc('claim_reading_reminder', {
          target_subscription_id: reminder.id,
          target_local_date: localDate,
          target_week_id: week.id,
        })
        if (claimError) throw claimError
        if (!claimed) continue

        try {
          const subscriber = applicationServer.subscribe(reminder.subscription)
          await subscriber.pushTextMessage(JSON.stringify({
            title: 'A little time for today’s reading',
            body: `Take a few minutes to read today’s Come, Follow Me assignment: ${week.title}.`,
            url: './',
            tag: 'bound-daily-reading',
          }), { urgency: Urgency.High, ttl: 7200, topic: 'daily-reading' })
          const { error: markError } = await supabase.rpc('mark_reading_reminder_sent', {
            target_subscription_id: reminder.id,
            target_local_date: localDate,
          })
          if (markError) throw markError
          sent += 1
        } catch (pushError) {
          if (pushError instanceof PushMessageError && (pushError.isGone() || pushError.response.status === 404)) {
            const { error: deleteError } = await supabase.from('push_reminders').delete().eq('id', reminder.id)
            if (deleteError) throw deleteError
          } else {
            const { error: releaseError } = await supabase.rpc('release_reading_reminder_claim', {
              target_subscription_id: reminder.id,
            })
            if (releaseError) throw releaseError
            throw pushError
          }
        }
      } catch (error) {
        console.error(`Unable to process one reading reminder: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }

    return Response.json({ sent }, { headers: corsHeaders })
  } catch (error) {
    console.error(`Unable to send reading reminders: ${error instanceof Error ? error.message : 'unknown error'}`)
    return Response.json({ error: 'Unable to send reading reminders.' }, { status: 500, headers: corsHeaders })
  }
})
