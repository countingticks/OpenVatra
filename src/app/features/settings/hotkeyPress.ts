import { hotkeyProblem, type HotkeyProblem } from '@shared/hotkey'

export type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'getModifierState'
>

/** 'character': the keys type one on this keyboard, which would then be lost in every app. */
export type PressProblem = HotkeyProblem | 'character'

const modifierKeys = ['Control', 'Alt', 'AltGraph', 'Shift', 'Meta']

/** The modifiers that are down, in the order of a shortcut. AltGr is Ctrl+Alt to Windows. */
export function heldModifiers(press: KeyPress): string[] {
  const altGr = press.getModifierState('AltGraph')
  return [
    ...(press.ctrlKey || altGr ? ['Control'] : []),
    ...(press.altKey || altGr ? ['Alt'] : []),
    ...(press.shiftKey ? ['Shift'] : [])
  ]
}

function keyName({ key, code }: KeyPress): string {
  if (code === 'Space') return 'Space'
  // Windows has other codes for the keypad, which Electron's digits don't mean.
  if (code.startsWith('Numpad')) return code
  // By position: with Shift the key's text is another one.
  if (/^Digit\d$/.test(code)) return code.slice(-1)
  // By letter, as Windows does, except where the keyboard has no Latin ones or the press types something else.
  if (/^[a-z]$/i.test(key)) return key.toUpperCase()
  if (/^Key[A-Z]$/.test(code)) return code.slice(-1)
  return key
}

function typesCharacter(press: KeyPress, name: string): boolean {
  const held = heldModifiers(press)
  if (!held.includes('Control') || !held.includes('Alt') || !/^[A-Z0-9]$/.test(name)) return false
  if (press.key === 'Dead') return true
  if (press.key.length !== 1 || press.key.toUpperCase() === name) return false
  // Shift alone makes another character of a digit.
  return /[A-Z]/.test(name) || !press.shiftKey || press.getModifierState('AltGraph')
}

/** The shortcut a key press stands for, or why it can't be one; null while only modifiers are down. */
export function readPress(press: KeyPress): { hotkey: string; problem: PressProblem | null } | null {
  if (modifierKeys.includes(press.key)) return null
  const name = keyName(press)
  const hotkey = [...heldModifiers(press), name].join('+')
  if (press.metaKey) return { hotkey, problem: 'shape' }
  return { hotkey, problem: typesCharacter(press, name) ? 'character' : hotkeyProblem(hotkey) }
}
