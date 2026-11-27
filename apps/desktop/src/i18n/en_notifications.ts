// Notification settings copy used when the desktop locale loads.
export const enNotifications = {
  webPushPolicy: {
    title: 'Response ready',
    inherit: 'Default (off)',
    inheritOn: 'Default (on)',
    on: 'On',
    off: 'Off',
    unconfirmed: 'Could not confirm the conversation setting after saving.',
    failed: 'The conversation notification setting could not be saved. Try again.'
  },
  webPushProfileDefault: {
    label: 'Response ready default ({profile})',
    description: 'Applies across devices to new and existing conversations set to Default in this profile.',
    unconfirmed: 'Could not confirm the profile default after saving.',
    failed: 'The profile default could not be saved.',
    unavailable: 'The profile default could not be read.'
  },
  webPushPreview: {
    label: 'Show message previews',
    description: 'Include the conversation title and part of the final reply on this device’s lock screen. Off shows a generic alert.'
  },
  webPush: {
    disable: 'Disable for this profile',
    disableAll: 'Disable for all profiles on this device',
    noWorker: 'This browser does not provide service workers or the Push API.',
    workerFailed: 'The notification service worker could not start.',
    unavailableFeature: 'Background notifications are unavailable for this profile.',
    permissionFailed: 'The browser could not request notification permission.',
    title: 'Response ready when Hermes is closed',
    enable: 'Set up on this device',
    repair: 'Repair',
    setup: 'Set up Web Push for this profile on this device.',
    active: 'Web Push is active for this profile on this device.',
    needsRepair: 'Reconnect background notifications on this device.',
    retry: 'Retry status',
    unavailable: 'Could not read background notification status.',
    setupUnconfirmed: 'Could not confirm background notification setup. Check the status before trying again.',
    previewUnconfirmed: 'Could not confirm the message preview setting.',
    failed: 'Web Push settings could not be saved. Try again.',
    checking: 'Checking Web Push status…',
  },
  title: 'Notifications',
  intro: 'OS notifications (not in-app toasts). Per device.',
  enableAll: 'Enable notifications',
  enableAllDesc: 'Off silences every notification below.',
  focusedHint: 'Completion alerts only fire while Hermes is in the background.',
  kinds: {
    approval: {
      label: 'Approval needed',
      description: 'A command is waiting for you to approve or reject it.'
    },
    input: {
      label: 'Input needed',
      description: 'Hermes asked a question or needs a password or secret.'
    },
    turnDone: {
      label: 'Response ready',
      description: 'A turn finished while Hermes was in the background.'
    },
    turnError: {
      label: 'Turn failed',
      description: 'Background turn errors.'
    },
    backgroundDone: {
      label: 'Background task finished',
      description: 'A backgrounded terminal command completed.'
    },
    credits: {
      label: 'Credit alerts',
      description: 'Credit access is paused or restored.'
    },
    plugin: {
      label: 'Plugin notifications',
      description: 'A desktop plugin sent a notification while Hermes was in the background.'
    }
  },
  browserPermission: {
    title: 'Browser notifications',
    allow: 'Allow',
    states: {
      default:
        'Show alerts from this browser while the tab is in the background. Until you allow it, only the tab title flashes.',
      granted: 'Allowed. Alerts show while this tab is in the background; the tab title flashes too.',
      denied: "Blocked in this browser's site settings. The tab title still flashes.",
      insecure: 'Needs HTTPS, such as Tailscale serve. Over plain HTTP the tab title still flashes.',
      unsupported: 'This browser cannot show notifications. The tab title still flashes.'
    }
  },
  phonePresence: {
    title: 'This computer for phone notifications',
    description: 'What this window tells Hermes about you being here. A phone notification plugin decides what to do with it.',
    unsupported: 'Phone notifications are not affected by activity on this backend.',
    disconnected: 'Not connected.',
    watchingComputer: (time: string) => `While a conversation is open in this window, Hermes is told when you last used this computer. Last input ${time} ago.`,
    watchingWindow: (time: string) => `While a conversation is open in this window, Hermes is told when you last used this window. Last input ${time} ago.`,
    watchingWindowNoInput: 'While a conversation is open in this window, Hermes is told when you last used this window. No input seen yet.'
  },
  test: 'Send test notification',
  testTitle: 'Hermes',
  testBody: 'Notifications are working.',
  testSent: 'Test sent. If nothing appears, check your OS notification permissions and Focus/Do Not Disturb.',
  testUnsupported: 'This system does not support native notifications.',
  muteSoundsTitle: 'Mute interface sounds',
  muteSoundsDesc:
    'Silences automatic completion, wake-word and thinking cues, haptic feedback, and OS notification sounds. Sound previews and spoken replies still play.',
  completionSoundTitle: 'Completion Sound',
  completionSoundDesc: 'Plays when an agent turn finishes. Pick a preset and preview it here.',
  completionSoundPreview: 'Preview'
}
