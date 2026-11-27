import type { GatewayEvent } from '@hermes/shared'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { bindBrowserPushTurn, trackBrowserPushTurn } from '@/lib/browser-notification-turns'
import { showBrowserNotification } from '@/lib/browser-notifications'
import { setPrimaryGatewayConnectionId } from '@/store/gateway'
import { setNativeNotifyEnabled, setNativeNotifyKind } from '@/store/native-notifications'
import { __resetNativeNotifyBaselineForTests } from '@/store/notify-baseline'
import { $activeGatewayProfile } from '@/store/profile'
import { $connection, $selectedStoredSessionId, setActiveSessionId, setMessages } from '@/store/session'
import { $sessionStates } from '@/store/session-states'

import { useSessionStateCache } from '../use-session-state-cache'
import { useMessageStream } from './index'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const PROFILE = 'default'
const noop = async () => undefined
let turnCount = 0

function mount(role: 'a' | 'b' | 'native' = 'a') {
  const n = ++turnCount
  const session = `synthetic-${n}`
  const submission = `synthetic-submission-${n}`
  const admission = n.toString(16).padStart(32, '0')
  const fallback = vi.fn()
  const fetchMock = vi.fn<typeof fetch>()
  const focus = vi.spyOn(window, 'focus').mockImplementation(() => {})
  const open = vi.spyOn(window, 'open').mockImplementation(() => null)
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('isSecureContext', true)
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  if (role !== 'native') {
    document.documentElement.dataset.hermesDesktopHost = 'browser'
    vi.stubGlobal('__HERMES_AUTH_REQUIRED__', true)
    vi.stubGlobal('__HERMES_UI_SURFACE__', 'webapp')
    localStorage.setItem('hermes:web-push-installation:', role === 'a' ? A : B)
    vi.stubGlobal('Notification', class {
      static permission = 'granted'
      constructor(title: string, options: NotificationOptions) { fallback(title, options) }
    })
  }
  vi.stubGlobal('hermesDesktop', { notify: role === 'native' ? fallback : showBrowserNotification })
  setPrimaryGatewayConnectionId('local', 'local', PROFILE)
  $connection.set({ connectionId: 'local', profile: PROFILE } as NonNullable<ReturnType<typeof $connection.get>>)
  $activeGatewayProfile.set(PROFILE)
  setActiveSessionId(session)
  $selectedStoredSessionId.set(session)
  setNativeNotifyEnabled(true)
  setNativeNotifyKind('turnDone', true)
  __resetNativeNotifyBaselineForTests()

  const queryClient = new QueryClient()
  const hook = renderHook(() => {
    const busyRef = useRef(false)
    const cache = useSessionStateCache({
      activeSessionId: session, selectedStoredSessionId: session, busyRef,
      setAwaitingResponse: () => {}, setBusy: value => { busyRef.current = value }, setMessages
    })

    return { cache, stream: useMessageStream({
      activeSessionIdRef: cache.activeSessionIdRef,
      sessionStateByRuntimeIdRef: cache.sessionStateByRuntimeIdRef,
      updateSessionState: cache.updateSessionState,
      queryClient, hydrateFromStoredSession: noop, refreshHermesConfig: noop, refreshSessions: noop
    }) }
  })
  act(() => { hook.result.current.cache.ensureSessionState(session, session) })

  async function send(overrides: Partial<GatewayEvent> = {}) {
    await act(async () => {
      hook.result.current.stream.handleGatewayEvent({
        type: 'message.complete',
        session_id: session, profile: PROFILE, connectionId: 'local', admission_id: admission,
        payload: { status: 'complete', web_push: true, text: `fixture response ${n}` },
        ...overrides
      })
    })
  }

  function track(receipt = true) {
    trackBrowserPushTurn(submission, { installation: A, profile: PROFILE, runtime: session, session })
    if (receipt) { bindBrowserPushTurn(submission, admission, session) }
  }

  function expectRequest() {
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, options] = fetchMock.mock.calls[0]
    const target = new URL(String(url))
    expect(target.origin).toBe(window.location.origin)
    expect(target.pathname).toBe('/api/webapp/web-push/delivery-decision')
    expect(Object.fromEntries(target.searchParams)).toEqual({ profile: PROFILE, session, admission })
    expect(options).toMatchObject({ method: 'GET', credentials: 'same-origin', mode: 'same-origin', redirect: 'error' })
    expect(new Headers(options?.headers).get('X-Hermes-Push-Installation')).toBe(A)
    expect(new Headers(options?.headers).has('Origin')).toBe(false)
  }

  return { send, track, expectRequest, fallback, fetchMock, focus, open, session, submission,
    dispose: () => { hook.unmount(); queryClient.clear() } }
}

afterEach(() => {
  cleanup()
  $connection.set(null)
  setPrimaryGatewayConnectionId(null)
  $activeGatewayProfile.set(PROFILE)
  setActiveSessionId(null)
  $selectedStoredSessionId.set(null)
  setMessages([])
  $sessionStates.set({})
  localStorage.clear()
  delete document.documentElement.dataset.hermesDesktopHost
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([true, false])('uses the exact decision on the initiating PWA (scheduled=%s)', async scheduled => {
  const view = mount()
  view.track()
  view.fetchMock.mockResolvedValue(Response.json({ scheduled }))
  const before = location.href

  await view.send()
  view.expectRequest()
  expect(view.fallback).toHaveBeenCalledTimes(scheduled ? 0 : 1)
  await view.send({ replayed: true })
  expect(view.fallback).toHaveBeenCalledTimes(scheduled ? 0 : 1)
  view.expectRequest()
  expect(view.focus).not.toHaveBeenCalled()
  expect(view.open).not.toHaveBeenCalled()
  expect(location.href).toBe(before)
})

it.each(['b', 'native'] as const)('%s keeps the original fallback without reading a decision for A', async role => {
  const view = mount(role)
  view.track()
  await view.send()
  expect(view.fetchMock).not.toHaveBeenCalled()
  expect(view.fallback).toHaveBeenCalledOnce()
})

it('keeps the local fallback when an event matches a submission but no receipt was returned', async () => {
  const view = mount()
  view.track(false)
  await view.send({ payload: { status: 'complete', web_push: true, text: 'synthetic',
    persisted_turn: { submission_id: view.submission } } })
  expect(view.fetchMock).not.toHaveBeenCalled()
  expect(view.fallback).toHaveBeenCalledOnce()
})

it('keeps the local fallback for a different submission', async () => {
  const view = mount()
  view.track()
  await view.send({ payload: { status: 'complete', web_push: true, text: 'synthetic',
    persisted_turn: { submission_id: 'unrelated' } } })
  expect(view.fetchMock).not.toHaveBeenCalled()
  expect(view.fallback).toHaveBeenCalledOnce()
})


it('does not renew an alert from the initiating installation’s first replay', async () => {
  const view = mount()
  view.track()
  await view.send({ replayed: true })
  expect(view.fetchMock).not.toHaveBeenCalled()
  expect(view.fallback).not.toHaveBeenCalled()
})

it('keeps the original fallback when the terminal event has no Web Push hint', async () => {
  const view = mount()
  view.track()
  await view.send({ payload: { status: 'complete', text: 'synthetic without binding' } })
  expect(view.fetchMock).not.toHaveBeenCalled()
  expect(view.fallback).toHaveBeenCalledOnce()
})

it.each(['404', '403', 'failed fetch', 'malformed JSON', 'bad shape'] as const)('falls back once on %s', async reason => {
  const view = mount()
  view.track()
  if (reason === '404' || reason === '403') { view.fetchMock.mockResolvedValue(new Response('', { status: Number(reason) })) }
  if (reason === 'failed fetch') { view.fetchMock.mockRejectedValue(new TypeError('fixture network failure')) }
  if (reason === 'malformed JSON') { view.fetchMock.mockResolvedValue(new Response('not JSON')) }
  if (reason === 'bad shape') { view.fetchMock.mockResolvedValue(Response.json({ scheduled: 'true' })) }

  await view.send()
  await view.send({ replayed: true })
  view.expectRequest()
  expect(view.fallback).toHaveBeenCalledOnce()
})

function pending(view: ReturnType<typeof mount>) {
  let resolve!: (value: Response) => void
  view.fetchMock.mockImplementation(() => new Promise<Response>(complete => { resolve = complete }))
  return async () => { await act(async () => resolve(Response.json({ scheduled: true }))) }
}

it.each(['profile A→B→A', 'conversation', 'connection', 'route A→B→A', 'unmount'] as const)(
  'preserves the captured fallback and ignores a late positive after %s', async change => {
    const view = mount()
    view.track()
    const reply = pending(view)
    await view.send()
    view.expectRequest()
    expect(view.fallback).not.toHaveBeenCalled()
    await act(async () => {
      if (change === 'profile A→B→A') {
        $activeGatewayProfile.set('other')
        $activeGatewayProfile.set(PROFILE)
      } else if (change === 'conversation') {
        setActiveSessionId('another-conversation')
        $selectedStoredSessionId.set('another-conversation')
      } else if (change === 'connection') {
        $connection.set(null)
      } else if (change === 'route A→B→A') {
        setPrimaryGatewayConnectionId('other', 'remote', PROFILE)
        setPrimaryGatewayConnectionId('local', 'local', PROFILE)
      } else {
        view.dispose()
      }
    })
    expect(view.fallback).toHaveBeenCalledOnce()
    await reply()
    expect(view.fallback).toHaveBeenCalledOnce()
  }
)

it('bounds fallback latency and discards a positive response after timeout', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] })
  const view = mount()
  view.track()
  const reply = pending(view)
  await view.send()
  view.expectRequest()
  expect(view.fallback).not.toHaveBeenCalled()

  await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
  expect(view.fallback).toHaveBeenCalledOnce()
  await reply()
  await view.send({ replayed: true })
  expect(view.fallback).toHaveBeenCalledOnce()
  view.expectRequest()

  // The first fallback's timeout must not shift the legacy throttle for the next turn.
  const next = 'e'.repeat(32)
  trackBrowserPushTurn('next-synthetic', {
    installation: A, profile: PROFILE, runtime: view.session, session: view.session
  })
  bindBrowserPushTurn('next-synthetic', next, view.session)
  view.fetchMock.mockResolvedValue(Response.json({ scheduled: false }))
  await view.send({ admission_id: next })
  expect(view.fetchMock).toHaveBeenCalledTimes(2)
  expect(view.fallback).toHaveBeenCalledTimes(2)
})
