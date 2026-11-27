// Notification settings types used by every desktop locale.
export interface NotificationSettingsTranslations {
  title: string
  intro: string
  enableAll: string
  enableAllDesc: string
  focusedHint: string
  webPushPreview: { label: string; description: string }
  webPushProfileDefault: { label: string; description: string; failed: string; unconfirmed?: string; unavailable: string }
  webPushPolicy: { title: string; inherit: string; inheritOn: string; on: string; off: string; failed: string; unconfirmed?: string }
  webPush?: {
    disable?: string
    disableAll?: string
    noWorker?: string
    workerFailed?: string
    unavailableFeature?: string
    permissionFailed?: string
    title: string
    enable: string
    repair: string
    needsRepair?: string
    retry?: string
    setup: string
    active: string
    unavailable: string
    setupUnconfirmed?: string
    previewUnconfirmed?: string
    failed: string
    checking?: string
  }
  kinds: Record<
    'approval' | 'backgroundDone' | 'credits' | 'input' | 'plugin' | 'turnDone' | 'turnError',
    { label: string; description: string }
  >
  browserPermission: {
    title: string
    allow: string
    states: Record<'default' | 'denied' | 'granted' | 'insecure' | 'unsupported', string>
  }
  phonePresence: {
    title: string
    description: string
    unsupported: string
    disconnected: string
    watchingComputer: (time: string) => string
    watchingWindow: (time: string) => string
    watchingWindowNoInput: string
  }
  test: string
  testTitle: string
  testBody: string
  testSent: string
  testUnsupported: string
  muteSoundsTitle: string
  muteSoundsDesc: string
  completionSoundTitle: string
  completionSoundDesc: string
  completionSoundPreview: string
}
