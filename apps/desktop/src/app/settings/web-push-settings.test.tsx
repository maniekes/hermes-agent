import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import '@/i18n/pl_notifications'
import { I18nProvider } from '@/i18n'
import { $activeGatewayProfile } from '@/store/profile'
import { $connection } from '@/store/session'

import { WebPushSettings } from './web-push-settings'

const api = vi.hoisted(() => ({
  browserPushCapability: vi.fn(),
  browserPushStatus: vi.fn(),
  disableBrowserPush: vi.fn(),
  enableBrowserPush: vi.fn(),
  setBrowserPushPreview: vi.fn(),
  webPushBootstrap: vi.fn()
}))

vi.mock('@/lib/browser-web-push', () => api)
vi.mock('./response-ready-profile-default', () => ({ ResponseReadyProfileDefaultRow: () => null }))

beforeEach(() => {
  vi.resetAllMocks()
  api.webPushBootstrap.mockReturnValue({ authRequired: true })
  api.browserPushCapability.mockReturnValue('default')
  api.browserPushStatus.mockResolvedValue({ available: true, active: false })
  $connection.set({ connectionId: 'local' } as NonNullable<ReturnType<typeof $connection.get>>)
  $activeGatewayProfile.set('synthetic-profile')
})

afterEach(() => {
  cleanup()
  $connection.set(null)
  $activeGatewayProfile.set('default')
})

function settings(locale = 'en') {
  return render(
    <I18nProvider configClient={null} initialLocale={locale}>
      <WebPushSettings />
    </I18nProvider>
  )
}

it('waits for an explicit click and performs only a status read after uncertain enrollment', async () => {
  api.enableBrowserPush.mockResolvedValue('setupUnconfirmed')
  settings()
  const setup = await screen.findByRole('button', { name: 'Set up on this device' })
  expect(api.enableBrowserPush).not.toHaveBeenCalled()

  fireEvent.click(setup)
  const retry = await screen.findByRole('button', { name: 'Retry status' })
  expect(api.enableBrowserPush).toHaveBeenCalledExactlyOnceWith('synthetic-profile', 'en')
  expect(screen.getByRole('status').textContent).toMatch(/could not confirm/i)

  api.browserPushStatus.mockResolvedValue({ available: true, active: true, enrolled: true, preview: false })
  fireEvent.click(retry)
  await screen.findByText('Web Push is active for this profile on this device.')
  expect(api.browserPushStatus).toHaveBeenCalledTimes(2)
  expect(api.enableBrowserPush).toHaveBeenCalledOnce()
  expect(api.disableBrowserPush).not.toHaveBeenCalled()
  expect(api.setBrowserPushPreview).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('switch', { name: 'Show message previews' }))
  await waitFor(() => expect(api.setBrowserPushPreview).toHaveBeenCalledExactlyOnceWith('synthetic-profile', true))
  expect(api.enableBrowserPush).toHaveBeenCalledOnce()
})

it('separates a missing worker, a missing API, and denied permission', async () => {
  api.browserPushCapability.mockReturnValue('noWorker')
  const view = await act(async () => settings())
  expect(screen.getByRole('status').textContent).toMatch(/does not provide service workers or the Push API/)
  expect(screen.queryByRole('button', { name: /set up/i })).toBeNull()

  view.unmount()
  api.browserPushCapability.mockReturnValue('unsupported')
  const unsupported = await act(async () => settings())
  expect(screen.getByRole('status').textContent).toMatch(/cannot show notifications/)
  unsupported.unmount()

  api.browserPushCapability.mockReturnValue('denied')
  await act(async () => settings())
  expect(screen.getByRole('status').textContent).toMatch(/blocked/i)
})

it('honors the selected Polish locale and keeps settings unavailable on a relay', async () => {
  const view = settings('pl')
  expect(await screen.findByRole('button', { name: /skonfiguruj/i })).toBeTruthy()
  view.unmount()
  api.browserPushStatus.mockClear()
  $connection.set({ connectionId: 'synthetic-relay' } as NonNullable<ReturnType<typeof $connection.get>>)
  settings()
  expect(screen.queryByRole('status')).toBeNull()
  expect(api.browserPushStatus).not.toHaveBeenCalled()
})

it('keeps actions explicit and distinguishes server refusal from an uncertain write', async () => {
  api.enableBrowserPush.mockRejectedValue(new Error('409: refused'))
  settings()
  fireEvent.click(await screen.findByRole('button', { name: 'Set up on this device' }))
  await screen.findByText('Web Push settings could not be saved. Try again.')
  expect(screen.queryByRole('button', { name: 'Retry status' })).toBeNull()
})
