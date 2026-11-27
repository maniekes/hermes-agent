import { LOCAL_CONNECTION_ID } from '@hermes/shared'
import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { enNotifications } from '@/i18n/en_notifications'
import {
  browserPushCapability,
  browserPushStatus,
  disableBrowserPush,
  enableBrowserPush,
  setBrowserPushPreview,
  type WebPushStatus,
  webPushBootstrap
} from '@/lib/browser-web-push'
import { $activeGatewayProfile, normalizeProfileKey } from '@/store/profile'
import { $connection } from '@/store/session'

import { ListRow, ToggleRow } from './primitives'
import { ResponseReadyProfileDefaultRow } from './response-ready-profile-default'

export function WebPushSettings() {
  const connection = useStore($connection)
  const profile = normalizeProfileKey(useStore($activeGatewayProfile))

  if (!connection || (connection.connectionId && connection.connectionId !== LOCAL_CONNECTION_ID) ||
    !webPushBootstrap()) { return null }

  return <DevicePushSettings key={profile} profile={profile} />
}

type Feedback = 'failed' | 'readFailed' | 'setupUnconfirmed' | 'previewUnconfirmed' |
  'noWorker' | 'workerFailed' | 'unavailableFeature' | 'permissionFailed'

function DevicePushSettings({ profile }: { profile: string }) {
  const { t, locale } = useI18n()
  const copy = { ...enNotifications.webPush, ...t.settings.notifications.webPush }
  const previewCopy = t.settings.notifications.webPushPreview
  const [status, setStatus] = useState<WebPushStatus>()
  const [feedback, setFeedback] = useState<Feedback>()
  const [busy, setBusy] = useState(false)
  const lifecycle = useRef(0)
  const running = useRef(false)

  const read = useCallback(async (version: number) => {
    try {
      const next = await browserPushStatus(profile)
      if (version === lifecycle.current) { setStatus(next) }

      return true
    } catch {
      if (version === lifecycle.current) { setFeedback('readFailed') }

      return false
    }
  }, [profile])

  const run = useCallback(async (operation: (version: number) => Promise<void>) => {
    if (running.current) { return }

    const version = lifecycle.current
    running.current = true
    setBusy(true)
    setFeedback(undefined)
    try {
      await operation(version)
    } finally {
      if (version === lifecycle.current) {
        running.current = false
        setBusy(false)
      }
    }
  }, [])

  useEffect(() => {
    void run(async version => { await read(version) })

    return () => {
      lifecycle.current++
      running.current = false
    }
  }, [read, run])

  const enable = () => run(async version => {
    let result: Awaited<ReturnType<typeof enableBrowserPush>>
    try {
      result = await enableBrowserPush(profile, locale)
    } catch {
      result = 'failed'
    }
    if (version !== lifecycle.current) { return }
    if (result === 'saved') {
      if (!await read(version) && version === lifecycle.current) { setFeedback('setupUnconfirmed') }
    } else if (result === 'setupUnconfirmed' || result === 'noWorker' || result === 'workerFailed' ||
      result === 'unavailableFeature' || result === 'failed' || result === 'permissionFailed') {
      setFeedback(result)
    }
  })

  const disable = (allProfiles: boolean) => run(async version => {
    const saved = await disableBrowserPush(profile, allProfiles).then(() => true, () => false)
    if (version !== lifecycle.current) { return }

    if (saved) {
      setStatus(undefined)
      await read(version)
    } else {
      setFeedback('failed')
    }
  })

  const changePreview = (preview: boolean) => run(async version => {
    try {
      const saved = await setBrowserPushPreview(profile, preview)
      if (version === lifecycle.current) { setStatus(previous => previous && { ...previous, preview: saved }) }
    } catch {
      if (version === lifecycle.current) { setFeedback('previewUnconfirmed') }
    }
  })

  const permission = browserPushCapability()
  const permissionBlocked = permission !== 'default' && permission !== 'granted'
  const canEnable = !permissionBlocked && (status?.available || status?.setupRequired) && !status.active
  const canDisable = status?.active || status?.enrolled || feedback === 'setupUnconfirmed'
  const retry = feedback === 'readFailed' || feedback === 'setupUnconfirmed' || feedback === 'previewUnconfirmed'
  const permissionCopy = t.settings.notifications.browserPermission.states
  const description = feedback === 'readFailed' ? copy.unavailable : feedback ? copy[feedback] :
    permission === 'noWorker' ? copy.noWorker : permissionBlocked ? permissionCopy[permission] :
    status?.active ? copy.active : status?.needsRepair ? copy.needsRepair :
    status?.available === false && !status.setupRequired ? copy.unavailableFeature : busy && !status ? copy.checking : copy.setup

  return (
    <>
      <ListRow
        title={copy.title}
        description={<span role="status">{description}</span>}
        action={
          <div className="flex flex-wrap gap-2">
            {retry && <Button disabled={busy} onClick={() => void run(async version => { await read(version) })}
              size="sm" type="button" variant="outline">{copy.retry}</Button>}
            {canEnable && !retry && <Button disabled={busy} onClick={() => void enable()}
              size="sm" type="button" variant="outline">{status.needsRepair ? copy.repair : copy.enable}</Button>}
            {canDisable && <Button disabled={busy} onClick={() => void disable(false)}
              size="sm" type="button" variant="outline">{copy.disable}</Button>}
            {canDisable && <Button disabled={busy} onClick={() => void disable(true)}
              size="sm" type="button" variant="outline">{copy.disableAll}</Button>}
          </div>
        }
      />
      {status?.active && (
        <ToggleRow
          checked={status.preview === true}
          description={previewCopy.description}
          disabled={busy}
          label={previewCopy.label}
          onChange={value => void changePreview(value)}
        />
      )}
      <ResponseReadyProfileDefaultRow profile={profile} />
    </>
  )
}
