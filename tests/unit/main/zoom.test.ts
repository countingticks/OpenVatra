// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { zoomed, zoomKey } from '../../../src/main/zoom'

describe('zoomed', () => {
  it.each([
    [1, 'in', 1.1],
    [1, 'out', 0.9],
    [1.3, 'in', 1.5],
    [1.3, 'out', 1.25],
    [0.67, 'out', 0.67],
    [0.67, 'in', 0.75],
    [2, 'in', 2],
    [2, 'out', 1.75],
    [1.3, 'reset', 1],
    [2, 'reset', 1]
  ] as const)('takes %s %s to %s', (now, action, expected) => {
    expect(zoomed(now, action)).toBe(expected)
  })
})

describe('zoomKey', () => {
  const press = {
    type: 'keyDown',
    key: '',
    code: '',
    control: true,
    shift: false,
    alt: false,
    meta: false
  }

  it.each([
    ['+', { key: '+' }, 'in'],
    ['Shift and +', { key: '+', shift: true }, 'in'],
    ['=', { key: '=' }, 'in'],
    ['-', { key: '-' }, 'out'],
    ['0', { key: '0' }, 'reset'],
    ['the 0 key of AZERTY', { key: 'à', code: 'Digit0' }, 'reset'],
    ['AltGr and +', { key: '+', alt: true }, null],
    ['the Windows key and +', { key: '+', meta: true }, null],
    ['Shift and -', { key: '-', shift: true }, null],
    ['Shift and =', { key: '=', shift: true }, null],
    ['Shift+0 of QWERTZ', { key: '=', code: 'Digit0', shift: true }, null],
    ['a key that is let go', { key: '+', type: 'keyUp' }, null],
    ['+ without Ctrl', { key: '+', control: false }, null],
    ['another key', { key: 'r', code: 'KeyR' }, null]
  ] as const)('reads %s', (_name, input, expected) => {
    expect(zoomKey({ ...press, ...input })).toBe(expected)
  })
})
