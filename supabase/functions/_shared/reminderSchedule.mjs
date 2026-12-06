export function getLocalDateTime(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  }
}

export function findReadingWeek(weeks, localDate) {
  return weeks.find((week) => week.startDate <= localDate && week.endDate >= localDate)
}

export function isReminderTimeDue(localTime, reminderTime) {
  return localTime >= reminderTime.slice(0, 5)
}

export function getDueReadingReminder(weeks, now, timeZone, reminderTime, lastSentOn, weekCompleted) {
  const local = getLocalDateTime(now, timeZone)
  if (!isReminderTimeDue(local.time, reminderTime) || lastSentOn === local.date || weekCompleted) return null
  const week = findReadingWeek(weeks, local.date)
  return week ? { localDate: local.date, week } : null
}

export function isSupportedPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:'
      && url.hostname === 'fcm.googleapis.com'
      && url.pathname.startsWith('/fcm/send/')
  } catch {
    return false
  }
}
