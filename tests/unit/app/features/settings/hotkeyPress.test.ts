import { describe, expect, it } from 'vitest'
import { readPress } from '@app/features/settings/hotkeyPress'

const press = (init: KeyboardEventInit): KeyboardEvent => new KeyboardEvent('keydown', init)
const ctrlAlt = { ctrlKey: true, altKey: true }

describe('readPress', () => {
  it.each<[string, KeyboardEventInit, string]>([
    ['Space', { ...ctrlAlt, key: ' ', code: 'Space' }, 'Control+Alt+Space'],
    ['a letter', { ...ctrlAlt, key: 'k', code: 'KeyK' }, 'Control+Alt+K'],
    ['a letter with Shift', { altKey: true, shiftKey: true, key: 'O', code: 'KeyO' }, 'Alt+Shift+O'],
    ['a letter where AZERTY has it', { ...ctrlAlt, key: 'a', code: 'KeyQ' }, 'Control+Alt+A'],
    [
      'a Cyrillic letter by its position',
      { ctrlKey: true, shiftKey: true, key: 'Й', code: 'KeyQ' },
      'Control+Shift+Q'
    ],
    [
      'a digit whose text Shift changes',
      { ctrlKey: true, shiftKey: true, key: '&', code: 'Digit7' },
      'Control+Shift+7'
    ],
    ['the same with Alt', { ...ctrlAlt, shiftKey: true, key: '&', code: 'Digit7' }, 'Control+Alt+Shift+7'],
    ['AltGr, which is Ctrl+Alt', { modifierAltGraph: true, key: ' ', code: 'Space' }, 'Control+Alt+Space'],
    ['an F-key', { ...ctrlAlt, key: 'F9', code: 'F9' }, 'Control+Alt+F9']
  ])('reads %s', (_name, init, hotkey) => expect(readPress(press(init))).toEqual({ hotkey, problem: null }))

  it.each(['Control', 'Alt', 'AltGraph', 'Shift', 'Meta'])('waits while only %s is down', (key) =>
    expect(readPress(press({ key }))).toBeNull()
  )

  it.each<[string, KeyboardEventInit]>([
    ['Ctrl+Alt+S types ș (Romanian)', { ...ctrlAlt, key: 'ș', code: 'KeyS' }],
    ['the same reported as AltGr', { modifierAltGraph: true, key: 'ș', code: 'KeyS' }],
    ['with Shift', { modifierAltGraph: true, shiftKey: true, key: 'Ș', code: 'KeyS' }],
    ['a digit (German {)', { modifierAltGraph: true, key: '{', code: 'Digit7' }],
    ['an accent that waits for its letter', { ...ctrlAlt, key: 'Dead', code: 'KeyA' }]
  ])('refuses what types a character: %s', (_name, init) =>
    expect(readPress(press(init))?.problem).toBe('character')
  )

  it.each<[string, KeyboardEventInit, string]>([
    ['Ctrl+C', { ctrlKey: true, key: 'c', code: 'KeyC' }, 'shape'],
    ['a key alone', { key: 'k', code: 'KeyK' }, 'shape'],
    ['the Windows key', { ...ctrlAlt, metaKey: true, key: 'k', code: 'KeyK' }, 'shape'],
    ['the keypad', { ...ctrlAlt, key: '7', code: 'Numpad7' }, 'shape'],
    ['Alt+Space', { altKey: true, key: ' ', code: 'Space' }, 'windows'],
    ['Alt+F4', { altKey: true, key: 'F4', code: 'F4' }, 'windows'],
    ['Ctrl+Shift+N', { ctrlKey: true, shiftKey: true, key: 'N', code: 'KeyN' }, 'own']
  ])('refuses %s', (_name, init, problem) => expect(readPress(press(init))?.problem).toBe(problem))
})
