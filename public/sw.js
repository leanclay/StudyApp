const CACHE_NAME = 'bound-shell-v2'
const APP_ROOT = new URL('./', self.location.href)
const APP_SHELL_URL = APP_ROOT.href
const MANIFEST_URL = new URL('manifest.webmanifest', APP_ROOT).href

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME)
    const shellResponse = await fetch(APP_SHELL_URL)
    if (!shellResponse.ok) throw new Error(`Unable to cache the app shell: ${shellResponse.status}`)
    const shellHtml = await shellResponse.clone().text()
    const appAssets = Array.from(
      shellHtml.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g),
      (match) => new URL(match[1], APP_ROOT).href,
    )
    await cache.put(APP_SHELL_URL, shellResponse)
    await cache.addAll([
      MANIFEST_URL,
      new URL('icons/icon-192.png', APP_ROOT).href,
      new URL('icons/icon-512.png', APP_ROOT).href,
      new URL('icons/apple-touch-icon.png', APP_ROOT).href,
      new URL('icons/LoadingScreen.jpg', APP_ROOT).href,
      ...appAssets,
    ])
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys()
    await Promise.all(cacheNames
      .filter((name) => name.startsWith('bound-shell-') && name !== CACHE_NAME)
      .map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const requestUrl = new URL(request.url)
  if (requestUrl.origin !== self.location.origin || !requestUrl.pathname.startsWith(APP_ROOT.pathname)) return

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME)
      try {
        const response = await fetch(request)
        if (response.ok) await cache.put(APP_SHELL_URL, response.clone())
        return response
      } catch {
        const cachedShell = await cache.match(APP_SHELL_URL, { ignoreVary: true })
        return cachedShell ?? new Response('Bound is offline. Reconnect to use your shared study.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }
    })())
    return
  }

  const isStaticAsset = requestUrl.pathname.startsWith(`${APP_ROOT.pathname}assets/`)
    || requestUrl.pathname.startsWith(`${APP_ROOT.pathname}icons/`)
    || requestUrl.pathname === new URL('manifest.webmanifest', APP_ROOT).pathname
  if (!isStaticAsset) return

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME)
    const cachedResponse = await cache.match(request, { ignoreVary: true })
    if (cachedResponse) return cachedResponse

    const response = await fetch(request)
    if (response.ok) await cache.put(request, response.clone())
    return response
  })())
})

self.addEventListener('push', (event) => {
  if (!event.data) return
  const payload = event.data.json()
  const notification = self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: new URL('icons/icon-192.png', APP_ROOT).href,
    badge: new URL('icons/icon-192.png', APP_ROOT).href,
    tag: payload.tag || 'bound-daily-reading',
    data: { url: payload.url || APP_SHELL_URL },
  })
  event.waitUntil(notification)
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = new URL(event.notification.data?.url || APP_SHELL_URL, APP_ROOT).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      if (client.url.startsWith(APP_ROOT.href) && 'focus' in client) {
        await client.navigate(targetUrl)
        await client.focus()
        return
      }
    }
    await self.clients.openWindow(targetUrl)
  })())
})
