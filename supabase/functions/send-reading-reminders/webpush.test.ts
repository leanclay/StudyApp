import {
  ApplicationServer,
  exportVapidKeys,
  generateVapidKeys,
  importVapidKeys,
  Urgency,
} from 'jsr:@negrel/webpush@0.5.0'
import { assert, assertMatch } from 'jsr:@std/assert@1'

function encodeBase64Url(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

Deno.test('Web Push encrypts and signs a notification without calling a real push service', async () => {
  const generatedKeys = await generateVapidKeys({ extractable: true })
  const vapidKeys = await importVapidKeys(await exportVapidKeys(generatedKeys))
  const applicationServer = await ApplicationServer.new({
    contactInformation: 'mailto:push-test@example.invalid',
    vapidKeys,
  })
  const userAgentKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey'],
  )
  const userAgentPublicKey = encodeBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', userAgentKeys.publicKey)))
  const authSecret = encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)))
  const originalFetch = globalThis.fetch
  const requests: { headers: Headers; body: Uint8Array }[] = []
  globalThis.fetch = async (_input, init) => {
    const body = new Uint8Array(await new Response(init?.body).arrayBuffer())
    requests.push({ headers: new Headers(init?.headers), body })
    return new Response(null, { status: 201 })
  }

  try {
    await applicationServer.subscribe({
      endpoint: 'https://fcm.googleapis.com/fcm/send/test-token',
      keys: { p256dh: userAgentPublicKey, auth: authSecret },
    }).pushTextMessage('A little time for Come, Follow Me', { urgency: Urgency.High, ttl: 7200 })
  } finally {
    globalThis.fetch = originalFetch
  }

  const request = requests[0]
  assert(request)
  assertMatch(request.headers.get('Authorization') ?? '', /^vapid t=.+, k=.+$/)
  assert(request.headers.get('Content-Encoding') === 'aes128gcm')
  assert(request.headers.get('Content-Type') === 'application/octet-stream')
  assert(request.headers.get('Urgency') === 'high')
  assert(request.headers.get('TTL') === '7200')
  assert(request.body.byteLength > 16)
})
