// Which shortcuts may call the window from any app, in Electron's names ('Control+Alt+Space'). The settings file, main
// and the field in Settings all ask here.

const modifiers = ['Control', 'Alt', 'Shift']
// Not F12: Windows keeps it for debuggers.
const keys = /^(?:[A-Z0-9]|Space|F(?:[1-9]|1[01]))$/

/** The app's own shortcuts that have two modifiers (src/app/shell). */
const own = ['Control+Shift+N', 'Control+Shift+B']

/** 'windows': Windows uses it; 'own': OpenVatra does; 'shape': too few modifiers, or a key that can't be used. */
export type HotkeyProblem = 'windows' | 'own' | 'shape'

/** Why the shortcut can't be used, or null. With one modifier it would take a key every app needs, like Ctrl+C. */
export function hotkeyProblem(hotkey: string): HotkeyProblem | null {
  if (hotkey === 'Alt+Space' || hotkey === 'Alt+F4') return 'windows'
  if (own.includes(hotkey)) return 'own'
  const parts = hotkey.split('+')
  const key = parts.pop() ?? ''
  // One spelling for each shortcut, so two can be compared as text.
  const ordered = modifiers.filter((name) => parts.includes(name))
  if (parts.length < 2 || parts.join() !== ordered.join() || !keys.test(key)) return 'shape'
  return null
}

export function isHotkey(hotkey: string): boolean {
  return hotkeyProblem(hotkey) === null
}
