export const PUSH_INSTALLATION_HEADER = 'X-Hermes-Push-Installation'

export const pushInstallationKey = (basePath: string) => `hermes:web-push-installation:${basePath}`

/** Browser storage is shared by this installation's windows and is independent of a socket or tab. */
export function pushInstallation(basePath: string, create = false): string | undefined {
  try {
    const key = pushInstallationKey(basePath)
    const current = window.localStorage.getItem(key)

    if (current && /^[a-f0-9]{64}$/.test(current)) {
      return current
    }

    if (!create || !window.isSecureContext || !navigator.serviceWorker || !('PushManager' in window)) {
      return undefined
    }

    const value = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
      byte.toString(16).padStart(2, '0')
    ).join('')

    window.localStorage.setItem(key, value)

    return window.localStorage.getItem(key) === value ? value : undefined
  } catch {
    return undefined
  }
}


/** Serialize the first write across same-origin tabs where Web Locks is available. */
export async function ensurePushInstallation(basePath: string): Promise<string | undefined> {
  const existing = pushInstallation(basePath)
  if (existing) { return existing }

  const create = () => pushInstallation(basePath, true)
  if (!navigator.locks) { return create() }

  return navigator.locks.request(pushInstallationKey(basePath), create).catch(() => undefined)
}
