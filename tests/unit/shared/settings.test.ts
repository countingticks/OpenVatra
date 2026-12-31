// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  applyPatch,
  defaultSettings,
  defaultSettingsFile,
  settingsFileSchema,
  settingsPatchSchema,
  settingsSchemaVersion,
  type Settings
} from '../../../src/shared/settings'

describe('defaultSettings', () => {
  it('uses the documented defaults', () => {
    expect(defaultSettings).toEqual({
      schemaVersion: settingsSchemaVersion,
      theme: 'system',
      startWithWindows: false,
      lastRoute: 'chat',
      closeAction: 'tray',
      sidebarOpen: true,
      motion: 'system',
      zoomFactor: 1,
      summonHotkey: null,
      browser: { keepCookies: 'quit' },
      showAdvancedModels: false,
      closeToTrayNoticeShown: false
    })
  })

  it('cannot be changed by a caller', () => {
    expect(Object.isFrozen(defaultSettings)).toBe(true)
  })
})

describe('settingsFileSchema', () => {
  it('fills in the file defaults: the view flags at the top level and no models', () => {
    expect(settingsFileSchema.parse({ schemaVersion: 10 })).toEqual({
      schemaVersion: 10,
      theme: 'system',
      startWithWindows: false,
      lastRoute: 'chat',
      closeAction: 'tray',
      sidebarOpen: true,
      motion: 'system',
      zoomFactor: 1,
      summonHotkey: null,
      browser: { keepCookies: 'quit' },
      closeToTrayNoticeShown: false,
      showAdvancedModels: false
    })
    expect(defaultSettingsFile).toEqual(settingsFileSchema.parse({ schemaVersion: 10 }))
    expect(Object.isFrozen(defaultSettingsFile)).toBe(true)
  })

  it('strips a legacyModels key a file still has', () => {
    const parsed = settingsFileSchema.parse({ schemaVersion: 10, legacyModels: { modelsDir: 'D:/models' } })
    expect(parsed).not.toHaveProperty('legacyModels')
    expect(parsed).toEqual(settingsFileSchema.parse({ schemaVersion: 10 }))
  })
})

describe('the window settings', () => {
  it('has the model view flag and no models', () => {
    expect(defaultSettings).toMatchObject({ showAdvancedModels: false })
    expect(defaultSettings).not.toHaveProperty('models')
  })

  it('the patch schema accepts the flag, rejects models and the removed offer flag', () => {
    expect(settingsPatchSchema.safeParse({ showAdvancedModels: true }).success).toBe(true)
    expect(settingsPatchSchema.safeParse({ models: { engine: 'cuda' } }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ cudaOfferDismissed: true }).success).toBe(false)
  })
})

describe('settingsPatchSchema', () => {
  it('refuses the zoom, which the window changes only through window:zoom', () => {
    expect(settingsPatchSchema.safeParse({ zoomFactor: 1.5 }).success).toBe(false)
  })

  it('accepts a route path as lastRoute', () => {
    expect(settingsPatchSchema.safeParse({ lastRoute: 'chat/abc' }).success).toBe(true)
  })

  it.each(['quit', 'clear'])('accepts cookies kept until %s', (keepCookies) => {
    expect(settingsPatchSchema.parse({ browser: { keepCookies } })).toEqual({ browser: { keepCookies } })
  })

  it.each([
    ['another value', { keepCookies: 'always' }],
    ['no value', {}],
    ['another key', { keepCookies: 'quit', partition: 'persist:x' }]
  ])('rejects browser settings with %s', (_case, browser) => {
    expect(settingsPatchSchema.safeParse({ browser }).success).toBe(false)
  })

  it.each([
    ['a path that starts with no tab', { lastRoute: 'settings' }],
    ['a path over 512 characters', { lastRoute: 'chat'.padEnd(513, 'x') }],
    ['the old lastTab', { lastTab: 'chat' }]
  ])('rejects %s', (_case, input) => {
    expect(settingsPatchSchema.safeParse(input).success).toBe(false)
  })

  it.each([
    ['not an object', null],
    ['schemaVersion', { schemaVersion: 10 }],
    ['window bounds', { window: { x: 0, y: 0, width: 1280, height: 800 } }],
    ['the close-to-tray notice flag', { closeToTrayNoticeShown: true }],
    ['an unknown key', { theme: 'dark', admin: true }],
    ['an invalid value', { theme: 'blue' }]
  ])('rejects %s', (_case, input) => {
    expect(settingsPatchSchema.safeParse(input).success).toBe(false)
  })
})

describe('applyPatch', () => {
  const chosen: Settings = { ...defaultSettings, theme: 'light', showAdvancedModels: true }

  it('replaces top-level keys and leaves the rest', () => {
    expect(applyPatch(chosen, { theme: 'dark', showAdvancedModels: false })).toEqual({
      ...chosen,
      theme: 'dark',
      showAdvancedModels: false
    })
  })

  it('treats undefined as no change', () => {
    expect(applyPatch(chosen, { theme: undefined, showAdvancedModels: undefined })).toEqual(chosen)
  })

  it('does not change the settings it was given', () => {
    const before = structuredClone(chosen)
    applyPatch(chosen, { theme: 'dark' })
    expect(chosen).toEqual(before)
  })
})
