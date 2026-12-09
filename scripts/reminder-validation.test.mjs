import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  findReadingWeek,
  getDueReadingReminder,
  getLocalDateTime,
  isReminderTimeDue,
  isSupportedPushEndpoint,
} from '../supabase/functions/_shared/reminderSchedule.mjs'

const weeks = JSON.parse(await readFile(new URL('../supabase/functions/_shared/reading-weeks.json', import.meta.url), 'utf8'))

test('daily reminder uses the device time zone across a UTC date boundary', () => {
  assert.deepEqual(
    getLocalDateTime(new Date('2026-12-06T04:30:00.000Z'), 'America/Chicago'),
    { date: '2026-12-05', time: '22:30' },
  )
})

test('reminder chooses the scheduled reading for the local calendar date', () => {
  const week = findReadingWeek(weeks, '2026-12-05')
  assert.equal(week.id, '2026-49')
  assert.equal(findReadingWeek(weeks, week.startDate).id, week.id)
  assert.equal(findReadingWeek(weeks, week.endDate).id, week.id)
})

test('daily reminder becomes due at the selected local time', () => {
  assert.equal(isReminderTimeDue('18:59', '19:00'), false)
  assert.equal(isReminderTimeDue('19:00', '19:00:00'), true)
  assert.equal(isReminderTimeDue('19:01', '19:00'), true)
})

test('daily reminder is skipped before its time, after a daily read, and after one send that day', () => {
  const now = new Date('2026-12-05T19:00:00.000Z')
  const timeZone = 'UTC'
  const notReadYet = false
  const hasReadToday = true
  assert.equal(getDueReadingReminder(weeks, now, timeZone, '19:01', null, false), null)
  assert.equal(getDueReadingReminder(weeks, now, timeZone, '19:00', null, hasReadToday), null)
  assert.equal(getDueReadingReminder(weeks, now, timeZone, '19:00', '2026-12-05', notReadYet), null)
  assert.equal(getDueReadingReminder(weeks, now, timeZone, '19:00', null, notReadYet).week.id, '2026-49')
})

test('push endpoints are restricted to Chrome Android push service URLs', () => {
  assert.equal(isSupportedPushEndpoint('https://fcm.googleapis.com/fcm/send/test-token'), true)
  assert.equal(isSupportedPushEndpoint('https://example.com/fcm/send/test-token'), false)
  assert.equal(isSupportedPushEndpoint('http://fcm.googleapis.com/fcm/send/test-token'), false)
  assert.equal(isSupportedPushEndpoint('not a url'), false)
})
