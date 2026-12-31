import { describe, expect, it } from 'vitest'
import { hotkeyProblem, isHotkey } from '../../../src/shared/hotkey'

describe('hotkeyProblem', () => {
  it.each([
    'Control+Alt+Space',
    'Control+Shift+Space',
    'Alt+Shift+O',
    'Control+Alt+Shift+7',
    'Control+Alt+F1',
    'Alt+Shift+F11'
  ])('allows %s', (hotkey) => expect(isHotkey(hotkey)).toBe(true))

  it.each([
    ['Alt+Space', 'windows'],
    ['Alt+F4', 'windows'],
    ['Control+Shift+N', 'own'],
    ['Control+Shift+B', 'own'],
    ['Control+C', 'shape'],
    ['Shift+A', 'shape'],
    ['Alt+Tab', 'shape'],
    ['Control+Alt+Tab', 'shape'],
    ['F5', 'shape'],
    ['Space', 'shape'],
    ['Control+Alt', 'shape'],
    ['Control+Alt+F12', 'shape'],
    ['Control+Alt+a', 'shape'],
    // One spelling each: nothing else Electron would also take.
    ['Alt+Control+Space', 'shape'],
    ['Control+Control+K', 'shape'],
    ['Super+Alt+K', 'shape'],
    ['Control+Alt+K\n', 'shape'],
    ['', 'shape']
  ])('refuses %j: %s', (hotkey, problem) => expect(hotkeyProblem(hotkey)).toBe(problem))
})
