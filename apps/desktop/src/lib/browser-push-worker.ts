import { endpointUrl } from '@/lib/browser-transport'

export async function existingPushWorker(basePath: string) {
  const scope = endpointUrl('/hermes-notifications/', basePath).href
  const registration = await navigator.serviceWorker?.getRegistration(scope)

  return registration?.scope === scope ? registration : undefined
}

export async function registerPushWorker(basePath: string) {
  const script = endpointUrl('/hermes-notifications-sw.js', basePath).href
  const scope = endpointUrl('/hermes-notifications/', basePath).href
  const registration = await navigator.serviceWorker.register(script, { scope })
  const worker = registration.active ?? registration.installing ?? registration.waiting

  if (!worker || worker.scriptURL !== script) { throw new Error('Push service worker unavailable') }
  if (worker.state !== 'activated') {
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer)
        worker.removeEventListener('statechange', changed)
        if (error) { reject(error) } else { resolve() }
      }
      const changed = () => {
        if (worker.state === 'activated') { finish() }
        if (worker.state === 'redundant') { finish(new Error('Push service worker unavailable')) }
      }
      const timer = setTimeout(() => finish(new Error('Push service worker activation timed out')), 5000)

      worker.addEventListener('statechange', changed)
      changed()
    })
  }

  return { registration, worker }
}
