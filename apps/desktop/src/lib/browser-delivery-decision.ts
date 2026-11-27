import { LOCAL_CONNECTION_ID } from '@hermes/shared'

import { pushInstallation, PUSH_INSTALLATION_HEADER, pushInstallationKey } from '@/lib/browser-push-installation'
import { endpointUrl } from '@/lib/browser-transport'
import { webPushBootstrap } from '@/lib/browser-web-push'
import { isBrowserHostedDesktop } from '@/lib/platform'
import { $gateway } from '@/store/gateway'
import { $gatewayActivationEpoch } from '@/store/gateway-activation-epoch'
import { $primaryGatewayRoute } from '@/store/gateway-primary-route'
import { $activeGatewayProfile } from '@/store/profile'
import { $activeSessionId, $connection, $gatewayState, $selectedStoredSessionId } from '@/store/session'

export interface BrowserDeliveryTarget {
  admission: string
  installation: string
  profile: string
  runtime: string
  session: string
}

const DECISION_TIMEOUT_MS = 750

async function scheduled(url: URL, installation: string, signal: AbortSignal): Promise<boolean> {
  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'error',
    headers: { [PUSH_INSTALLATION_HEADER]: installation },
    signal
  })

  return response.ok && (await response.json())?.scheduled === true
}

/** Only the original, eligible fallback is held while its private decision is read. */
export function deferBrowserDeliveryFallback(
  target: BrowserDeliveryTarget,
  fallback: () => void,
  pending: Set<() => void>
) {
  const bootstrap = webPushBootstrap()
  const connection = $connection.get()
  const selected = $selectedStoredSessionId.get()
  const matches = () => bootstrap && isBrowserHostedDesktop() && $connection.get() === connection &&
    $activeGatewayProfile.get() === target.profile && $activeSessionId.get() === target.runtime &&
    $selectedStoredSessionId.get() === selected && pushInstallation(bootstrap.basePath) === target.installation

  if (!bootstrap || !connection || (connection.connectionId || LOCAL_CONNECTION_ID) !== LOCAL_CONNECTION_ID ||
      (selected && selected !== target.session) || !matches()) {
    fallback()
    return
  }

  const installationKey = pushInstallationKey(bootstrap.basePath)
  const url = endpointUrl('/api/webapp/web-push/delivery-decision', bootstrap.basePath, target.profile)
  url.searchParams.set('session', target.session)
  url.searchParams.set('admission', target.admission)
  const controller = new AbortController()
  const deadline = performance.now() + DECISION_TIMEOUT_MS
  let finished = false

  function finish(suppress: boolean) {
    if (finished) { return }

    finished = true
    clearTimeout(timer)
    controller.abort()
    for (const unsubscribe of subscriptions) { unsubscribe() }
    window.removeEventListener('storage', onStorage)
    pending.delete(abandon)
    if (!suppress) { fallback() }
  }

  function abandon() { finish(false) }
  function onStorage(event: StorageEvent) {
    if (event.key === null || (event.key === installationKey && event.oldValue !== event.newValue)) {
      abandon()
    }
  }

  // Listen for transitions, including A → B → A before the request returns.
  const subscriptions = [
    $gatewayActivationEpoch.listen(abandon), $gateway.listen(abandon), $gatewayState.listen(abandon),
    $primaryGatewayRoute.listen(abandon),
    $connection.listen(abandon), $activeGatewayProfile.listen(abandon), $activeSessionId.listen(abandon),
    $selectedStoredSessionId.listen(abandon)
  ]
  const timer = setTimeout(abandon, DECISION_TIMEOUT_MS)
  window.addEventListener('storage', onStorage)
  pending.add(abandon)
  void scheduled(url, target.installation, controller.signal).then(
    confirmed => finish(Boolean(confirmed && performance.now() < deadline && matches())),
    abandon
  )
}
