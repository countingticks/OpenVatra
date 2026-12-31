// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSummonHotkey, type HotkeyRegistrar } from '../../../src/main/summonHotkey'
import { defaultSettingsFile } from '../../../src/shared/settings'

const first = 'Control+Alt+Space'
const second = 'Control+Shift+Space'

/** Shortcuts another app has. */
let taken: Set<string>
/** What this app holds, with what a press of each does. */
let held: Map<string, () => void>
let saved: string | null
let clock: number

const registrar = {
  register: vi.fn<HotkeyRegistrar['register']>(),
  unregister: vi.fn<HotkeyRegistrar['unregister']>()
}
const store = {
  get: () => ({ ...defaultSettingsFile, summonHotkey: saved }),
  setSummonHotkey: vi.fn<(hotkey: string | null) => Promise<typeof defaultSettingsFile>>()
}
const onPress = vi.fn()

const press = (hotkey: string): void => held.get(hotkey)?.()
const create = (): ReturnType<typeof createSummonHotkey> =>
  createSummonHotkey({ registrar, store, onPress, now: () => clock })

beforeEach(() => {
  taken = new Set()
  held = new Map()
  saved = null
  clock = 0
  onPress.mockReset()
  // As Electron: false for a shortcut anyone holds, this app included.
  registrar.register.mockReset().mockImplementation((hotkey, callback) => {
    if (taken.has(hotkey) || held.has(hotkey)) return false
    held.set(hotkey, callback)
    return true
  })
  registrar.unregister.mockReset().mockImplementation((hotkey) => void held.delete(hotkey))
  store.setSummonHotkey.mockReset().mockImplementation(async (hotkey) => {
    saved = hotkey
    return store.get()
  })
})

describe('the summon hotkey', () => {
  it('registers a free one, saves it and answers true', async () => {
    expect(await create().set(first)).toBe(true)
    expect([...held.keys()]).toEqual([first])
    expect(saved).toBe(first)
  })

  it('answers false for a taken one, and the one before goes on working', async () => {
    const hotkey = create()
    await hotkey.set(first)
    store.setSummonHotkey.mockClear()
    taken.add(second)

    expect(await hotkey.set(second)).toBe(false)

    expect(store.setSummonHotkey).not.toHaveBeenCalled()
    expect([...held.keys()]).toEqual([first])
    clock = 1000
    press(first)
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('answers false when the registrar throws', async () => {
    registrar.register.mockImplementation(() => {
      throw new Error('no')
    })

    expect(await create().set(first)).toBe(false)
    expect(store.setSummonHotkey).not.toHaveBeenCalled()
  })

  it('replaces the first with another one', async () => {
    const hotkey = create()
    await hotkey.set(first)

    expect(await hotkey.set(second)).toBe(true)

    expect(registrar.unregister).toHaveBeenCalledWith(first)
    expect([...held.keys()]).toEqual([second])
    expect(saved).toBe(second)
  })

  it('unregisters and saves null when turned off', async () => {
    const hotkey = create()
    await hotkey.set(first)

    expect(await hotkey.set(null)).toBe(true)

    expect(held.size).toBe(0)
    expect(saved).toBeNull()
  })

  it('registers the saved one without a save, and does nothing the second time', async () => {
    saved = first
    const hotkey = create()

    expect(await hotkey.set(first)).toBe(true)
    expect(registrar.register).toHaveBeenCalledTimes(1)
    expect(store.setSummonHotkey).not.toHaveBeenCalled()

    expect(await hotkey.set(first)).toBe(true)
    expect(registrar.register).toHaveBeenCalledTimes(1)
    expect(store.setSummonHotkey).not.toHaveBeenCalled()
  })

  it('keeps the old one when saving fails, and works again after', async () => {
    const hotkey = create()
    await hotkey.set(first)
    store.setSummonHotkey.mockRejectedValueOnce(new Error('disk full'))

    await expect(hotkey.set(second)).rejects.toThrow('disk full')

    expect(registrar.unregister).toHaveBeenCalledWith(second)
    expect([...held.keys()]).toEqual([first])
    expect(await hotkey.set(second)).toBe(true)
    expect([...held.keys()]).toEqual([second])
  })

  it('runs two calls at once in order, ending with the second', async () => {
    const hotkey = create()

    await Promise.all([hotkey.set(first), hotkey.set(second)])

    expect([...held.keys()]).toEqual([second])
    expect(saved).toBe(second)
  })

  it('ignores the repeats of a held shortcut', async () => {
    await create().set(first)

    for (const at of [1000, 1500, 1530, 1560]) {
      clock = at
      press(first)
    }
    expect(onPress).toHaveBeenCalledTimes(1)

    clock = 2200
    press(first)
    expect(onPress).toHaveBeenCalledTimes(2)
  })

  it('takes the keys still held from choosing it for no press', async () => {
    clock = 1000
    await create().set(first)

    for (const at of [1500, 1530, 1560]) {
      clock = at
      press(first)
    }

    expect(onPress).not.toHaveBeenCalled()
  })

  it('lets go of it while paused, and takes it again after', async () => {
    const hotkey = create()
    await hotkey.set(first)

    await hotkey.pause(true)
    expect(held.size).toBe(0)
    expect(saved).toBe(first)

    await hotkey.pause(false)
    await hotkey.pause(false)
    expect([...held.keys()]).toEqual([first])
    expect(registrar.register).toHaveBeenCalledTimes(2)
  })

  it('keeps the old one when a taken one was tried while paused', async () => {
    const hotkey = create()
    await hotkey.set(first)
    taken.add(second)

    await hotkey.pause(true)
    expect(await hotkey.set(second)).toBe(false)
    await hotkey.pause(false)

    expect([...held.keys()]).toEqual([first])
  })

  it('holds only the new one when it was chosen while paused', async () => {
    const hotkey = create()
    await hotkey.set(first)

    await hotkey.pause(true)
    await hotkey.set(second)
    await hotkey.pause(false)

    expect([...held.keys()]).toEqual([second])
  })

  it('takes nothing after a pause when it is off', async () => {
    const hotkey = create()
    await hotkey.pause(true)
    await hotkey.pause(false)

    expect(registrar.register).not.toHaveBeenCalled()
  })
})
