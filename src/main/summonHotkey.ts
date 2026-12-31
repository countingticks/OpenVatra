// The system-wide shortcut that calls the window from any app: which one is held, and what a press does.
// No Electron imports, so it's unit-testable.
import type { SummonHotkey } from '../shared/settings'
import type { SettingsStore } from './settingsStore'

export interface HotkeyRegistrar {
  /** false: another app has it. */
  register(hotkey: string, onPress: () => void): boolean
  unregister(hotkey: string): void
}

/** Electron repeats a held shortcut; Windows waits 500 ms before it starts. */
const repeatMs = 600

export function createSummonHotkey({
  registrar,
  store,
  onPress,
  now = Date.now
}: {
  registrar: HotkeyRegistrar
  store: Pick<SettingsStore, 'get' | 'setSummonHotkey'>
  onPress(): void
  now?: () => number
}): { set(hotkey: SummonHotkey | null): Promise<boolean> } {
  let held: SummonHotkey | null = null
  let lastPress = -Infinity
  // Each call waits for the one before it, so `held` is what the registrar holds.
  let queue: Promise<unknown> = Promise.resolve()

  function press(): void {
    const at = now()
    const repeated = at - lastPress < repeatMs
    lastPress = at
    if (!repeated) onPress()
  }

  function tryRegister(hotkey: SummonHotkey): boolean {
    try {
      return registrar.register(hotkey, press)
    } catch {
      return false
    }
  }

  async function apply(hotkey: SummonHotkey | null): Promise<boolean> {
    // Registering the held one again would answer false.
    const added = hotkey !== null && hotkey !== held
    if (added && !tryRegister(hotkey)) return false
    try {
      if (store.get().summonHotkey !== hotkey) await store.setSummonHotkey(hotkey)
    } catch (error) {
      if (added) registrar.unregister(hotkey)
      throw error
    }
    if (held !== null && held !== hotkey) registrar.unregister(held)
    held = hotkey
    return true
  }

  return {
    set: (hotkey) => {
      const run = queue.then(() => apply(hotkey))
      queue = run.catch(() => undefined)
      return run
    }
  }
}
