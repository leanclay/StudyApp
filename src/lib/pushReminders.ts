import { supabase } from './supabase'

const VAPID_PUBLIC_KEY = 'BDEUhiUOneDS9JFGSjy0G1sqdNBb1ODbA10fuN0L6nqqV0z46oHo1uXtw5Xz0OLGpsshqoEyPHwHCYJmlokibqQ'

export type PushReminderSettings = {
  supported: boolean
  enabled: boolean
  time: string
  permission: NotificationPermission | 'unsupported'
}

function supportsPushReminders() {
  return /android/i.test(navigator.userAgent)
    && window.isSecureContext
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
}

async function getPushRegistration() {
  if (!supportsPushReminders()) return null
  const registration = await navigator.serviceWorker.getRegistration()
  return registration?.active ? registration : null
}

function decodeApplicationServerKey(value: string) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
  const binary = window.atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function getReminderRecord(userId: string, endpoint: string) {
  if (!supabase) throw new Error('Supabase is not configured.')
  const { data, error } = await supabase
    .from('push_reminders')
    .select('reminder_time, enabled')
    .eq('user_id', userId)
    .eq('endpoint', endpoint)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function loadPushReminderSettings(userId: string): Promise<PushReminderSettings> {
  const registration = await getPushRegistration()
  if (!registration) {
    return { supported: false, enabled: false, time: '19:00', permission: 'unsupported' }
  }
  const subscription = await registration.pushManager.getSubscription()
  if (!subscription) {
    return { supported: true, enabled: false, time: '19:00', permission: Notification.permission }
  }
  const record = await getReminderRecord(userId, subscription.endpoint)
  return {
    supported: true,
    enabled: Boolean(record?.enabled),
    time: record?.reminder_time?.slice(0, 5) ?? '19:00',
    permission: Notification.permission,
  }
}

async function saveSubscription(userId: string, coupleId: string, subscription: PushSubscription, time: string) {
  if (!supabase) throw new Error('Supabase is not configured.')
  const payload = subscription.toJSON()
  if (!payload.keys?.auth || !payload.keys.p256dh) {
    throw new Error('This device did not provide a valid push subscription. Try again.')
  }
  const { error } = await supabase
    .from('push_reminders')
    .upsert({
      user_id: userId,
      couple_id: coupleId,
      endpoint: subscription.endpoint,
      subscription: payload,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      reminder_time: time,
      enabled: true,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'endpoint' })
  if (error) throw error
}

export async function enablePushReminder(userId: string, coupleId: string, time: string) {
  if (!supabase) throw new Error('Supabase is not configured.')
  if (!supportsPushReminders()) throw new Error('Daily push reminders are available in the installed Bound app on Android.')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Choose a valid reminder time.')

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked for Bound. Allow them in Android app settings, then try again.'
      : 'Allow notifications from Bound to turn on reminders.')
  }

  const registration = await getPushRegistration()
  if (!registration) throw new Error('Open Bound from its installed Android app and try again.')
  let subscription = await registration.pushManager.getSubscription()
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeApplicationServerKey(VAPID_PUBLIC_KEY),
    })
  }

  try {
    await saveSubscription(userId, coupleId, subscription, time)
  } catch (error) {
    if (subscription) await subscription.unsubscribe()
    throw error
  }
}

export async function updatePushReminderTime(userId: string, time: string) {
  if (!supabase) throw new Error('Supabase is not configured.')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Choose a valid reminder time.')
  const registration = await getPushRegistration()
  if (!registration) throw new Error('Open Bound from its installed Android app and try again.')
  const subscription = await registration.pushManager.getSubscription()
  if (!subscription) throw new Error('This device is no longer subscribed. Turn reminders on again.')

  const { error } = await supabase
    .from('push_reminders')
    .update({
      reminder_time: time,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('endpoint', subscription.endpoint)
  if (error) throw error
}

export async function disablePushReminder(userId: string) {
  if (!supabase) throw new Error('Supabase is not configured.')
  const registration = await getPushRegistration()
  if (!registration) throw new Error('Open Bound from its installed Android app and try again.')
  const subscription = await registration.pushManager.getSubscription()
  if (!subscription) return

  const { error } = await supabase
    .from('push_reminders')
    .delete()
    .eq('user_id', userId)
    .eq('endpoint', subscription.endpoint)
  if (error) throw error
  await subscription.unsubscribe()
}
