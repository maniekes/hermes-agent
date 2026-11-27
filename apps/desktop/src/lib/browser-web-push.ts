import { LOCAL_CONNECTION_ID } from '@hermes/shared'

import { findBrowserPushAdmission, ownsBrowserPushAdmission } from '@/lib/browser-notification-turns'
import { browserNotificationPermission } from '@/lib/browser-notifications'
import { existingPushWorker, registerPushWorker } from '@/lib/browser-push-worker'
import { ensurePushInstallation, PUSH_INSTALLATION_HEADER, pushInstallation } from '@/lib/browser-push-installation'
import { browserApi, type BrowserBootstrap, browserBootstrap, endpointUrl } from '@/lib/browser-transport'
import { type BrowserHostGlobals, browserLaunchProfileOrDefault, isBrowserHostedDesktop } from '@/lib/platform'
import { askBrowserNotificationPermission } from '@/store/browser-notification-permission'
import { $connection } from '@/store/session'
import { isBrowserWindow, isHudWindow, isWatchWindow } from '@/store/windows'

export interface WebPushStatus {
  active: boolean
  available: boolean
  setupRequired?: boolean
  enrolled?: boolean
  publicKey?: string
  preview?: boolean
  needsRepair?: boolean
}

export interface ResponseReadyProfileDefault {
  enabled: boolean
  revision: number
}

const unavailable = { active: false, available: false }

export function webPushBootstrap() {
  if (typeof window === 'undefined' || (window as Window & BrowserHostGlobals).__HERMES_UI_SURFACE__ !== 'webapp') { return undefined }

  const bootstrap = browserBootstrap()

  return bootstrap?.authRequired ? bootstrap : undefined
}

export function browserPushCapability() {
  const permission = browserNotificationPermission()

  if (permission === 'unsupported' || permission === 'insecure') { return permission }
  if (!navigator.serviceWorker || !('PushManager' in window)) { return 'noWorker' }

  return permission
}

interface PushContext {
  bootstrap: BrowserBootstrap
  installation: string
  profile: string
}

function context(profile: string): PushContext | undefined {
  const bootstrap = webPushBootstrap()
  const installation = bootstrap && pushInstallation(bootstrap.basePath)

  return bootstrap && installation ? { bootstrap, installation, profile } : undefined
}

function stillCurrent({ bootstrap, installation }: PushContext) {
  return pushInstallation(bootstrap.basePath) === installation
}
const path = '/api/webapp/web-push'

export async function readProfileDefault(profile: string): Promise<ResponseReadyProfileDefault | undefined> {
  const bootstrap = webPushBootstrap()

  if (!bootstrap?.authRequired) { return undefined }

  try {
    const value = await browserApi<ResponseReadyProfileDefault>(bootstrap, {
      method: 'GET', path: `${path}/profile-default`, profile, timeoutMs: 5000
    })

    if (typeof value?.enabled !== 'boolean' || !Number.isSafeInteger(value.revision) || value.revision < 0) {
      throw new Error('Invalid Response ready profile default')
    }

    return value
  } catch (error) {
    if (error instanceof Error && /^(404|405):/.test(error.message)) { return undefined }

    throw error
  }
}

export async function writeProfileDefault(profile: string, enabled: boolean, expectedRevision: number) {
  const bootstrap = webPushBootstrap()

  if (!bootstrap?.authRequired) { throw new Error('Webapp sign-in required') }

  await browserApi(bootstrap, {
    body: { enabled, expected_revision: expectedRevision },
    method: 'POST', path: `${path}/profile-default`, profile, timeoutMs: 5000
  })
}

async function request<T>(ctx: PushContext, action?: string, body?: unknown) {
  if (!stillCurrent(ctx)) { throw new Error('Web Push installation changed') }

  return browserApi<T>(ctx.bootstrap, {
    body,
    method: action ? 'POST' : 'GET',
    path: action ? `${path}/${action}` : path,
    profile: ctx.profile,
    timeoutMs: action?.startsWith('disable') ? 10000 : 5000
  }, { [PUSH_INSTALLATION_HEADER]: ctx.installation })
}

export async function browserPushStatus(profile: string): Promise<WebPushStatus> {
  const ctx = context(profile)

  if (!ctx) { return { ...unavailable, setupRequired: true } }

  let status: WebPushStatus
  try {
    status = await request<WebPushStatus>(ctx)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('404:')) { return unavailable }

    throw error
  }
  if (!status.available || !status.active) { return status }

  const registration = await existingPushWorker(ctx.bootstrap.basePath)
  const subscription = await registration?.pushManager.getSubscription()
  const active = Boolean(subscription && browserNotificationPermission() === 'granted' && status.publicKey &&
    sameKey(subscription, applicationKey(status.publicKey)) &&
    (await request<{ active: boolean }>(ctx, 'check', subscription.toJSON())).active === true)

  // /check compares the existing subscription server-side without writing.
  return { ...status, enrolled: true, active, needsRepair: !active }
}

function applicationKey(value: string): Uint8Array<ArrayBuffer> {
  const base = value.replaceAll('-', '+').replaceAll('_', '/')

  return Uint8Array.from(atob(base.padEnd(Math.ceil(base.length / 4) * 4, '=')), char => char.charCodeAt(0))
}

function sameKey(subscription: PushSubscription, key: Uint8Array) {
  const current = new Uint8Array(subscription.options.applicationServerKey ?? new ArrayBuffer(0))

  return current.length === key.length && current.every((byte, index) => byte === key[index])
}

export async function enableBrowserPush(profile: string, locale: string) {
  const capability = browserPushCapability()
  if (capability !== 'default' && capability !== 'granted') { return capability }

  const bootstrap = webPushBootstrap()
  if (!bootstrap) { return 'failed' }

  // Keep the permission request within the caller's explicit activation.
  const previous = pushInstallation(bootstrap.basePath)
  const permission = await askBrowserNotificationPermission().catch(() => 'permissionFailed' as const)
  if (permission !== 'granted') { return permission }

  const installation = previous ?? await ensurePushInstallation(bootstrap.basePath)
  if (!installation) { return 'failed' }
  const ctx = { bootstrap, installation, profile }

  let status: WebPushStatus
  try {
    status = await request<WebPushStatus>(ctx)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('404:')) { return 'unavailableFeature' }
    throw error
  }
  if (!status.available || !status.publicKey) { return 'unavailableFeature' }

  const key = applicationKey(status.publicKey)
  let registration: ServiceWorkerRegistration
  try {
    const registered = await registerPushWorker(ctx.bootstrap.basePath)
    registration = registered.registration
    registered.worker.postMessage({ type: 'hermes:push-locale', locale })
  } catch {
    return 'workerFailed'
  }

  let subscription = await registration.pushManager.getSubscription()
  if (!stillCurrent(ctx)) { return 'failed' }
  if (subscription && !sameKey(subscription, key)) {
    if (!await subscription.unsubscribe()) { return 'failed' }
    subscription = null
  }
  subscription ??= await registration.pushManager.subscribe({ applicationServerKey: key, userVisibleOnly: true })

  try {
    return (await request<{ active: boolean }>(ctx, 'subscribe', subscription.toJSON())).active ? 'saved' : 'failed'
  } catch (error) {
    if (error instanceof TypeError || (error instanceof Error &&
      (error.name === 'AbortError' || /^503:.*web_push_enrollment_unconfirmed/.test(error.message)))) {
      return 'setupUnconfirmed'
    }

    throw error
  }
}

export async function updateBrowserPushLocale(locale: string) {
  const bootstrap = webPushBootstrap()

  if (!bootstrap || !pushInstallation(bootstrap.basePath)) { return }

  const registration = await existingPushWorker(bootstrap.basePath)
  if (registration?.active?.scriptURL === endpointUrl('/hermes-notifications-sw.js', bootstrap.basePath).href) {
    registration.active.postMessage({ type: 'hermes:push-locale', locale })
  }
}

export async function disableBrowserPush(profile: string, allProfiles = false) {
  const ctx = context(profile)
  if (!ctx) { throw new Error('Web Push installation unavailable') }

  await request<{ applied: boolean }>(ctx, allProfiles ? 'disable-all' : 'disable', {})
  if (allProfiles && stillCurrent(ctx)) {
    const registration = await existingPushWorker(ctx.bootstrap.basePath)
    await (await registration?.pushManager.getSubscription())?.unsubscribe()
  }
}

export async function setBrowserPushPreview(profile: string, preview: boolean) {
  const ctx = context(profile)
  if (!ctx) { throw new Error('Web Push installation unavailable') }

  const answer = await request<{ preview: boolean }>(ctx, 'privacy', { preview })
  if (answer?.preview !== preview) { throw new Error('Web Push privacy choice could not be read back') }

  return answer.preview
}

export function acknowledgeBrowserPush(admissionId: string, profile: string, installation: string) {
  const ctx = context(profile)
  if (ctx?.installation === installation) { void request(ctx, 'seen', admissionId).catch(() => {}) }
}

async function authorizeClick(ctx: PushContext, id: string, session: string, signal: AbortSignal) {
  if (!stillCurrent(ctx)) { return false }

  const response = await fetch(endpointUrl(`${path}/open`, ctx.bootstrap.basePath, ctx.profile), {
    body: JSON.stringify({ id, session }),
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', [PUSH_INSTALLATION_HEADER]: ctx.installation },
    method: 'POST',
    redirect: 'error',
    signal
  })

  return response.ok && (await response.json()).allowed === true && stillCurrent(ctx)
}

const PUSH_CLICK_CONFIRM_MS = 1000

interface BrowserPushClick {
  commitBy: number
  deadline: number
  profile: string
  proof: string
  session: string
}

const pushTargetPart = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)

function isPushClick(value: Record<string, unknown>): value is Record<string, unknown> & BrowserPushClick {
  const now = Date.now()

  return value.version === 2 && typeof value.proof === 'string' && /^[0-9a-f]{64}$/.test(value.proof) &&
    pushTargetPart(value.profile) && pushTargetPart(value.session) && typeof value.deadline === 'number' &&
    value.deadline > now && value.deadline <= now + PUSH_CLICK_CONFIRM_MS &&
    value.commitBy === value.deadline + PUSH_CLICK_CONFIRM_MS
}

/** Offer/commit runs only for a click. The live view never follows an unverified payload. */
export function onBrowserPushClick(
  profile: string,
  canOpen: (session: string) => boolean,
  open: (session: string) => void
): (() => void) | undefined {
  const bootstrap = webPushBootstrap()
  const serviceWorker = navigator.serviceWorker

  if (!serviceWorker || !bootstrap?.authRequired || !isBrowserHostedDesktop() ||
      (window as Window & BrowserHostGlobals).__HERMES_UI_SURFACE__ !== 'webapp' ||
      isBrowserWindow() || isHudWindow() || isWatchWindow()) { return }

  const script = endpointUrl('/hermes-notifications-sw.js', bootstrap.basePath).href
  const pending = new Set<() => void>()
  let listening = true

  const eligible = (data: BrowserPushClick) => {
    const current = $connection.get()

    return listening && data.profile === profile && current &&
      (current.connectionId || LOCAL_CONNECTION_ID) === LOCAL_CONNECTION_ID &&
      (current.profile || browserLaunchProfileOrDefault()) === profile &&
      canOpen(data.session)
  }

  const prepare = async (data: BrowserPushClick, port: MessagePort) => {
    const installation = eligible(data) ? pushInstallation(bootstrap.basePath, false) : undefined

    if (!installation) {
      port.postMessage({ ready: false })
      port.close()

      return
    }

    const controller = new AbortController()
    let ready = false
    let settled = false

    const release = () => {
      window.clearTimeout(timer)
      pending.delete(reject)
      controller.abort()
      port.close()
    }

    const reject = () => {
      if (settled) { return }

      settled = true
      port.postMessage(ready ? { outcome: 'rejected' } : { ready: false })
      release()
    }

    const timer = window.setTimeout(reject, Math.max(0, data.commitBy - Date.now()))
    pending.add(reject)

    try {
      // The offer carries a digest so a reply cannot just echo the receipt
      // ID. Use this document's receipts and check the server's scope too.
      const id = await findBrowserPushAdmission(data.proof, profile, data.session, installation)

      if (!id || settled || Date.now() >= data.deadline || !eligible(data)) {
        reject()

        return
      }

      // A 401 here declines the offer. The worker's cold document link carries the
      // target through login, so this request must never redirect the current page.
      const allowed = await authorizeClick({ bootstrap, installation, profile }, id, data.session, controller.signal)

      if (allowed && !settled && Date.now() < data.deadline && eligible(data) && ownsBrowserPushAdmission(id, profile, data.session, installation) &&
        pushInstallation(bootstrap.basePath) === installation) {
        port.onmessage = ({ data: choice }) => {
          if (settled || choice?.open !== true) { return }

          if (Date.now() >= data.commitBy || !eligible(data) || !ownsBrowserPushAdmission(id, profile, data.session, installation) ||
              pushInstallation(bootstrap.basePath) !== installation) {
            reject()

            return
          }

          // Navigation can synchronously dispose the listener. From this point
          // a missing result is uncertain, never a safe rejection.
          settled = true

          try {
            open(data.session)
            port.postMessage({ outcome: 'applied' })
          } catch {
            // The route or pane may already have changed.
          } finally {
            release()
          }
        }

        ready = true
        port.postMessage({ ready: true, id, version: 2 })

        return
      }
    } catch {
      // No usable authorization for the warm path.
    }

    reject()
  }

  const onMessage = (event: MessageEvent) => {
    const { data, source, ports: [port] } = event

    if (port && typeof ServiceWorker !== 'undefined' && source instanceof ServiceWorker && source.scriptURL === script &&
      data?.type === 'hermes:prepare-push-click' && isPushClick(data)) {
      void prepare(data, port)
    }
  }

  serviceWorker.addEventListener('message', onMessage)

  return () => {
    listening = false
    serviceWorker.removeEventListener('message', onMessage)

    for (const finish of pending) { finish() }
  }
}

/** An opened document enters the normal route only after the server confirms the click tuple. */
export async function browserPushClickRoute(location: URL): Promise<URL | undefined> {
  const session = location.searchParams.get('pushSession')
  const profile = location.searchParams.get('pushProfile')
  const id = location.searchParams.get('pushAdmission')
  const fields = ['pushSession', 'pushProfile', 'pushAdmission']

  if (!fields.some(key => location.searchParams.has(key))) { return undefined }

  const clean = new URL(location)
  for (const key of [...fields, 'profile']) { clean.searchParams.delete(key) }
  clean.hash = ''

  const bootstrap = webPushBootstrap()
  if (!bootstrap || location.origin !== window.location.origin ||
    location.pathname !== endpointUrl('/', bootstrap.basePath).pathname || location.hash || location.searchParams.has('profile') ||
    fields.some(key => location.searchParams.getAll(key).length !== 1) ||
    !pushTargetPart(profile) || !pushTargetPart(session) || !id || !/^[0-9a-f]{32}$/.test(id)) { return clean }

  const ctx = context(profile)
  if (!ctx) { return clean }

  const allowed = await authorizeClick(ctx, id, session, AbortSignal.timeout(5000)).catch(() => false)
  if (allowed) {
    clean.searchParams.set('profile', profile)
    clean.hash = `/${encodeURIComponent(session)}`
  }

  return clean
}

export async function followBrowserPushClick() {
  const original = new URL(window.location.href)
  const route = await browserPushClickRoute(original)

  if (route && window.location.href === original.href) {
    window.history.replaceState(window.history.state, '', route)
  }
}
