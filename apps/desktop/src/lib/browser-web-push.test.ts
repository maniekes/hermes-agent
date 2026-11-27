import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { bindBrowserPushTurn, matchingBrowserPushTurn, trackBrowserPushTurn } from './browser-notification-turns'
import { PUSH_INSTALLATION_HEADER } from './browser-push-installation'
import {
  acknowledgeBrowserPush,
  browserPushCapability,
  browserPushClickRoute,
  browserPushStatus,
  disableBrowserPush,
  enableBrowserPush
} from './browser-web-push'

const id = '1'.repeat(32)
const installation = '9'.repeat(64)
const path = '/app'
const domain = window.location.origin
const publicKey = 'AQID'
const profile = 'work'
const scope = new URL('/app/hermes-notifications/', domain).href
const scriptURL = new URL('/app/hermes-notifications-sw.js', domain).href

function mockBrowser() {
  const request = vi.fn(async () => {
    notification.permission = 'granted'

    return 'granted'
  })
  const notification = { permission: 'default', requestPermission: request }
  const subscription = {
    options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
    toJSON: () => ({ synthetic: true }),
    unsubscribe: vi.fn().mockResolvedValue(true)
  }
  const worker = { scriptURL, state: 'activated', postMessage: vi.fn() }
  const pushManager = {
    getSubscription: vi.fn<() => Promise<null | typeof subscription>>().mockResolvedValue(subscription),
    subscribe: vi.fn().mockResolvedValue(subscription)
  }
  const registration = { active: worker, pushManager, scope, update: vi.fn(), unregister: vi.fn() }
  const serviceWorker = {
    getRegistration: vi.fn().mockResolvedValue(registration),
    register: vi.fn().mockResolvedValue(registration)
  }
  const storage = { getItem: vi.fn().mockReturnValue(installation), setItem: vi.fn() }

  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('navigator', { serviceWorker })
  vi.stubGlobal('localStorage', storage)

  return { notification, pushManager, registration, request, serviceWorker, storage, subscription, worker }
}

function transport() {
  const fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)

  return fetchMock
}

function confirmRoute(from: string) {
  return browserPushClickRoute(new URL(from, domain))
}

beforeEach(() => {
  vi.stubGlobal('__HERMES_AUTH_REQUIRED__', true)
  vi.stubGlobal('__HERMES_UI_SURFACE__', 'webapp')
  vi.stubGlobal('__HERMES_BASE_PATH__', path)
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('PushManager', class {})
})

afterEach(() => vi.unstubAllGlobals())

describe('Web Push enrollment and observable state', () => {
  it('does not create an installation, request permission or register a worker during status read', async () => {
    const browser = mockBrowser()
    const fetchMock = transport()
    browser.storage.getItem.mockReturnValue(null)

    expect(await browserPushStatus(profile)).toMatchObject({ active: false, setupRequired: true })
    expect(browser.storage.setItem).not.toHaveBeenCalled()
    expect(browser.request).not.toHaveBeenCalled()
    expect(browser.serviceWorker.register).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('enrolls only following explicit activation, with one profile and the ticket installation', async () => {
    const browser = mockBrowser()
    browser.pushManager.getSubscription.mockResolvedValue(null)
    const fetchMock = transport()
      .mockResolvedValueOnce(Response.json({ available: true, active: false, publicKey }))
      .mockResolvedValueOnce(Response.json({ active: true }))

    await expect(enableBrowserPush(profile, 'pl')).resolves.toBe('saved')
    expect(browser.request).toHaveBeenCalledOnce()
    expect(browser.serviceWorker.register).toHaveBeenCalledWith(scriptURL, { scope })
    expect(browser.pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }))
    expect(browser.worker.postMessage).toHaveBeenCalledWith({ type: 'hermes:push-locale', locale: 'pl' })
    const [url, request] = fetchMock.mock.calls[1]
    expect(String(url)).toBe(`${domain}/app/api/webapp/web-push/subscribe?profile=work`)
    expect(new Headers(request?.headers).get(PUSH_INSTALLATION_HEADER)).toBe(installation)
  })

  it.each(['denied', 'noWorker', 'unsupported'] as const)('keeps %s separate from an enrollment refusal', async state => {
    const browser = mockBrowser()
    const fetchMock = transport()
    if (state === 'denied') { browser.notification.permission = 'denied' }
    if (state === 'noWorker') { vi.stubGlobal('navigator', {}) }
    if (state === 'unsupported') { Reflect.deleteProperty(window, 'Notification') }

    expect(browserPushCapability()).toBe(state)
    await expect(enableBrowserPush(profile, 'en')).resolves.toBe(state)
    expect(browser.request).not.toHaveBeenCalled()
    expect(browser.serviceWorker.register).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports an inactive service worker separately from write failure', async () => {
    const browser = mockBrowser()
    browser.worker.state = 'redundant'
    const fetchMock = transport().mockResolvedValueOnce(Response.json({ available: true, active: false, publicKey }))

    await expect(enableBrowserPush(profile, 'en')).resolves.toBe('workerFailed')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(browser.pushManager.subscribe).not.toHaveBeenCalled()
  })

  it('keeps a possibly persisted enrollment and checks status without repair or another permission request', async () => {
    const browser = mockBrowser()
    const fetchMock = transport()
      .mockResolvedValueOnce(Response.json({ available: true, active: false, publicKey }))
      .mockResolvedValueOnce(Response.json({ detail: 'web_push_enrollment_unconfirmed' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ available: true, active: true, preview: false, publicKey }))
      .mockResolvedValueOnce(Response.json({ active: true }))

    await expect(enableBrowserPush(profile, 'en')).resolves.toBe('setupUnconfirmed')
    await expect(browserPushStatus(profile)).resolves.toMatchObject({ active: true, enrolled: true, preview: false })
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').pop()))
      .toEqual(['web-push', 'subscribe', 'web-push', 'check'])
    expect(browser.request).toHaveBeenCalledOnce()
    expect(browser.serviceWorker.register).toHaveBeenCalledOnce()
    expect(browser.registration.update).not.toHaveBeenCalled()
    expect(browser.pushManager.subscribe).not.toHaveBeenCalled()
    expect(browser.subscription.unsubscribe).not.toHaveBeenCalled()
    expect(browser.storage.setItem).not.toHaveBeenCalled()
  })

  it('does not report a definite server refusal as saved', async () => {
    mockBrowser()
    transport()
      .mockResolvedValueOnce(Response.json({ available: true, active: false, publicKey }))
      .mockResolvedValueOnce(Response.json({ detail: 'assigned to another installation' }, { status: 409 }))

    await expect(enableBrowserPush(profile, 'en')).rejects.toThrow('409:')
  })

  it('keeps browser subscription on a profile opt-out and unsubscribes only on explicit device-wide opt-out', async () => {
    const browser = mockBrowser()
    const fetchMock = transport().mockImplementation(async () => Response.json({ applied: true }))

    await disableBrowserPush(profile)
    expect(browser.subscription.unsubscribe).not.toHaveBeenCalled()
    await disableBrowserPush(profile, true)
    expect(browser.subscription.unsubscribe).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').pop()))
      .toEqual(['disable', 'disable-all'])
  })
})

describe('cold click bridge', () => {
  const url = `/app/?pushProfile=work&pushSession=chat-01&pushAdmission=${id}`

  it('authorizes the complete tuple before exposing a standard profile/chat route', async () => {
    mockBrowser()
    const fetchMock = transport().mockResolvedValueOnce(Response.json({ allowed: true }))

    expect((await confirmRoute(url))?.href).toBe(`${domain}/app/?profile=work#/chat-01`)
    const [request, init] = fetchMock.mock.calls[0]
    expect(String(request)).toBe(`${domain}/app/api/webapp/web-push/open?profile=work`)
    expect(init?.body).toBe(JSON.stringify({ id, session: 'chat-01' }))
    expect(new Headers(init?.headers).get(PUSH_INSTALLATION_HEADER)).toBe(installation)
    expect(init?.redirect).toBe('error')
  })

  it.each(['other profile', 'other chat', 'old login'] as const)('leaves the destination unset after denial for %s', async () => {
    mockBrowser()
    transport().mockResolvedValueOnce(Response.json({ allowed: false }))
    expect((await confirmRoute(url))?.href).toBe(`${domain}/app/`)
  })

  it('rejects malformed links and links from another origin before making any request', async () => {
    mockBrowser()
    const fetchMock = transport()
    for (const target of [url + '&pushSession=evil', url.replace('chat-01', '%2F..'), 'https://other.example' + url]) {
      const route = await confirmRoute(target)
      expect(route?.hash).toBe('')
      expect(route?.searchParams.has('profile')).toBe(false)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('initiating installation', () => {
  it('matches a single submission, receipt, profile, runtime and device before allowing suppression', () => {
    const tuple = { installation, profile, runtime: 'runtime-a', session: 'chat-01' }
    trackBrowserPushTurn('submission-a', tuple)
    bindBrowserPushTurn('submission-a', id, 'runtime-a')
    expect(matchingBrowserPushTurn('submission-a', id, profile, 'runtime-b', installation)).toBeUndefined()
    expect(matchingBrowserPushTurn('submission-a', id, profile, tuple.runtime, 'a'.repeat(64))).toBeUndefined()
    expect(matchingBrowserPushTurn('submission-a', id, 'other', tuple.runtime, installation)).toBeUndefined()
    expect(matchingBrowserPushTurn('submission-b', id, profile, tuple.runtime, installation)).toBeUndefined()
    expect(matchingBrowserPushTurn(undefined, id, profile, tuple.runtime, installation)).toMatchObject(tuple)
  })

  it('posts seen only for the currently matching installation', () => {
    const browser = mockBrowser()
    const fetchMock = transport().mockResolvedValueOnce(Response.json({ applied: true }))
    acknowledgeBrowserPush(id, profile, installation)
    browser.storage.getItem.mockReturnValue('2'.repeat(64))
    acknowledgeBrowserPush(id, profile, installation)

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, request] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`${domain}/app/api/webapp/web-push/seen?profile=work`)
    expect(request?.body).toBe(JSON.stringify(id))
  })
})

describe('warm click bridge', () => {
  it('opens only after a worker offer, exact verification, and an explicit commit', async () => {
    const browser = mockBrowser()
    const { webcrypto } = await import('node:crypto')
    vi.stubGlobal('crypto', webcrypto)
    const { $connection } = await import('@/store/session')
    const { onBrowserPushClick } = await import('./browser-web-push')
    const fetchMock = transport().mockResolvedValueOnce(Response.json({ allowed: true }))
    const pushId = 'e'.repeat(32)
    trackBrowserPushTurn('warm-submission', { installation, profile, runtime: 'runtime-warm', session: 'chat-warm' })
    bindBrowserPushTurn('warm-submission', pushId, 'runtime-warm')
    const proof = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(pushId))).toString('hex')
    class WorkerSource {
      constructor(readonly scriptURL: string) {}
    }
    vi.stubGlobal('ServiceWorker', WorkerSource)
    document.documentElement.dataset.hermesDesktopHost = 'browser'
    $connection.set({ connectionId: 'local', profile } as NonNullable<ReturnType<typeof $connection.get>>)
    let listener: ((event: unknown) => void) | undefined
    Object.assign(browser.serviceWorker, {
      addEventListener: (_type: string, fn: (event: unknown) => void) => { listener = fn },
      removeEventListener: vi.fn()
    })
    const open = vi.fn()
    const unsubscribe = onBrowserPushClick(profile, session => session === 'chat-warm', open)

    try {
      expect(unsubscribe).toBeTypeOf('function')
      const offer = (targetProfile: string, session: string, url = scriptURL) => {
        const port = { onmessage: (_event: unknown) => {}, postMessage: vi.fn(), close: vi.fn() }
        const deadline = Date.now() + 900
        listener?.({
          data: {
            type: 'hermes:prepare-push-click', version: 2, profile: targetProfile, session,
            deadline, commitBy: deadline + 1000, proof
          },
          ports: [port],
          source: new WorkerSource(url)
        })

        return port
      }

      expect(offer(profile, 'chat-warm', '/foreign.js').postMessage).not.toHaveBeenCalled()
      expect(offer('other', 'chat-warm').postMessage).toHaveBeenCalledWith({ ready: false })
      expect(offer(profile, 'chat-other').postMessage).toHaveBeenCalledWith({ ready: false })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()

      const port = offer(profile, 'chat-warm')
      await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ ready: true, id: pushId, version: 2 }))
      expect(open).not.toHaveBeenCalled()
      port.onmessage({ data: { open: true } })
      expect(open).toHaveBeenCalledExactlyOnceWith('chat-warm')
      expect(fetchMock).toHaveBeenCalledOnce()
    } finally {
      unsubscribe?.()
      $connection.set(null)
      delete document.documentElement.dataset.hermesDesktopHost
    }
  })
})
