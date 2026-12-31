// The system-wide shortcut that calls the window from any app: which one is held, and what a press does.
// No Electron imports, so it's unit-testable.
import type { SettingsStore } from './settingsStore'

export interface HotkeyRegistrar {
  /** false: another app has it. */
  register(hotkey: string, onPress: () => void): boolean
  unregister(hotkey: string): void
}

export interface SummonHotkeyControl {
  /** Registers the shortcut, saves it and lets go of the one before. false: another app has it, and nothing changed. */
  set(hotkey: string | null): Promise<boolean>
  /** true lets go of the shortcut, so that its keys reach the page; false takes the saved one again. */
  pause(paused: boolean): Promise<void>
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
}): SummonHotkeyControl {
  let held: string | null = null
  let lastPress = -Infinity
  // Each call waits for the one before it, so `held` is what the registrar holds.
  let queue: Promise<unknown> = Promise.resolve()

  function press(): void {
    const at = now()
    const repeated = at - lastPress < repeatMs
    lastPress = at
    if (!repeated) onPress()
  }

  function tryRegister(hotkey: string): boolean {
    // Its keys may still be down, just pressed in Settings: their repeats are no press.
    lastPress = now()
    try {
      return registrar.register(hotkey, press)
    } catch {
      return false
    }
  }

  async function apply(hotkey: string | null): Promise<boolean> {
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

  function applyPause(paused: boolean): void {
    if (paused) {
      if (held !== null) registrar.unregister(held)
      held = null
      return
    }
    const { summonHotkey } = store.get()
    if (held === null && summonHotkey !== null && tryRegister(summonHotkey)) held = summonHotkey
  }

  function enqueue<T>(action: () => T | Promise<T>): Promise<T> {
    const run = queue.then(action)
    queue = run.catch(() => undefined)
    return run
  }

  return {
    set: (hotkey) => enqueue(() => apply(hotkey)),
    pause: (paused) => enqueue(() => applyPause(paused))
  }
}
