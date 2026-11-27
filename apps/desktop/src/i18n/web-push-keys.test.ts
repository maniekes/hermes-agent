import './pl_notifications'

import { expect, it } from 'vitest'

import { BUNDLED_LOCALES } from './catalog'
import { isRegisteredLocale, registerAppLocale, resolveTranslations } from './registry'

it('keeps the PWA catalog keys available for every bundled language and a registered language pack', () => {
  const groups = ['webPush', 'webPushPolicy', 'webPushPreview', 'webPushProfileDefault'] as const
  const english = resolveTranslations('en').settings.notifications

  expect(isRegisteredLocale('pl')).toBe(true)
  const unregister = registerAppLocale('synthetic-locale', {
    translations: { 'settings.notifications.webPush.enable': 'Synthetic enable' }
  })
  try {
    for (const locale of [...BUNDLED_LOCALES, 'pl', 'synthetic-locale']) {
      const selected = resolveTranslations(locale).settings.notifications
      for (const group of groups) {
        expect(Object.keys(selected[group] ?? {}).sort()).toEqual(Object.keys(english[group] ?? {}).sort())
      }
    }
    expect(resolveTranslations('pl').settings.notifications.webPush?.title).not.toBe(english.webPush?.title)
    expect(resolveTranslations('synthetic-locale').settings.notifications.webPush?.enable).toBe('Synthetic enable')
    expect(resolveTranslations('synthetic-locale').settings.notifications.webPush?.workerFailed)
      .toBe(english.webPush?.workerFailed)
  } finally {
    unregister()
  }
})
