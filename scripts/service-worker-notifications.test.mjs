import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

const serviceWorkerSource = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8')

function createServiceWorker(clients) {
  const handlers = new Map()
  const notifications = []
  const self = {
    location: { href: 'https://bound.example/StudyApp/sw.js' },
    registration: {
      showNotification: (title, options) => {
        notifications.push({ title, options })
        return Promise.resolve()
      },
    },
    clients,
    addEventListener: (name, handler) => handlers.set(name, handler),
  }
  runInNewContext(serviceWorkerSource, { self, URL, Response })
  return { handlers, notifications }
}

test('service worker displays push payload as a Bound notification', async () => {
  const { handlers, notifications } = createServiceWorker({ matchAll: async () => [], openWindow: async () => null })
  let pendingNotification
  handlers.get('push')({
    data: { json: () => ({ title: 'Reading reminder', body: 'Come, Follow Me' }) },
    waitUntil: (promise) => { pendingNotification = promise },
  })

  await pendingNotification
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0].title, 'Reading reminder')
  assert.equal(notifications[0].options.body, 'Come, Follow Me')
  assert.equal(notifications[0].options.icon, 'https://bound.example/StudyApp/icons/icon-192.png')
  assert.equal(notifications[0].options.data.url, 'https://bound.example/StudyApp/')
})

test('notification tap opens the Bound app URL and focuses an existing app window', async () => {
  let navigatedTo = ''
  let focused = false
  let closed = false
  const client = {
    url: 'https://bound.example/StudyApp/',
    navigate: async (url) => { navigatedTo = url },
    focus: async () => { focused = true },
  }
  const { handlers } = createServiceWorker({ matchAll: async () => [client], openWindow: async () => null })
  let pendingClick
  handlers.get('notificationclick')({
    notification: { data: { url: './' }, close: () => { closed = true } },
    waitUntil: (promise) => { pendingClick = promise },
  })

  await pendingClick
  assert.equal(closed, true)
  assert.equal(navigatedTo, 'https://bound.example/StudyApp/')
  assert.equal(focused, true)
})

test('notification tap opens a new Bound window when none is already open', async () => {
  let openedUrl = ''
  const { handlers } = createServiceWorker({
    matchAll: async () => [],
    openWindow: async (url) => { openedUrl = url; return null },
  })
  let pendingClick
  handlers.get('notificationclick')({
    notification: { data: { url: './' }, close: () => undefined },
    waitUntil: (promise) => { pendingClick = promise },
  })

  await pendingClick
  assert.equal(openedUrl, 'https://bound.example/StudyApp/')
})
