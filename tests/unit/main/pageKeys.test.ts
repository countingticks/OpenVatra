// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { pageKey, type PageKey } from '../../../src/main/browser/pageKeys'

type Modifier = 'control' | 'shift' | 'alt' | 'meta'
const modifiers: Modifier[] = ['control', 'shift', 'alt', 'meta']

function press(key: string, held: Modifier[] = [], type = 'keyDown'): PageKey {
  const has = (modifier: Modifier): boolean => held.includes(modifier)
  return pageKey({
    type,
    key,
    control: has('control'),
    shift: has('shift'),
    alt: has('alt'),
    meta: has('meta')
  })
}

const pageCases: { key: string; held: Modifier[]; page: string }[] = [
  { key: 'ArrowLeft', held: ['alt'], page: 'back' },
  { key: 'ArrowRight', held: ['alt'], page: 'forward' },
  { key: 'F5', held: [], page: 'reload' },
  { key: 'r', held: ['control'], page: 'reload' }
]

const appCases: { key: string; held: Modifier[] }[] = [
  ...['k', 'n', ',', 'w', 'q', 'b', 'f', 'l', '1', '2', '3'].map((key) => ({
    key,
    held: ['control' as const]
  })),
  { key: 'B', held: ['control', 'shift'] },
  ...['f', 'e', 'v', 'g', 'h'].map((key) => ({ key, held: ['alt' as const] }))
]

const all = [...pageCases, ...appCases]
const isListed = (key: string, held: Modifier[]): boolean =>
  all.some(
    (other) =>
      other.key.toLowerCase() === key.toLowerCase() &&
      other.held.length === held.length &&
      other.held.every((modifier) => held.includes(modifier))
  )

describe('pageKey', () => {
  it.each(pageCases)('$held $key is the page: $page', ({ key, held, page }) => {
    expect(press(key, held)).toEqual({ page })
  })

  it.each(appCases)('$held $key is the app, in either case', ({ key, held }) => {
    const keys = { ctrl: held.includes('control'), shift: held.includes('shift'), alt: held.includes('alt') }
    expect(press(key, held)).toEqual({ app: { key, ...keys } })
    const upper = key.toUpperCase()
    expect(press(upper, held)).toEqual({ app: { key: upper, ...keys } })
  })

  it.each(all)('$held $key is left to the page with one modifier more or less', ({ key, held }) => {
    const more = modifiers.filter((modifier) => !held.includes(modifier)).map((extra) => [...held, extra])
    const less = held.map((gone) => held.filter((modifier) => modifier !== gone))
    // Ctrl+B and Ctrl+Shift+B are one modifier apart, and both the app's.
    for (const other of [...more, ...less].filter((other) => !isListed(key, other)))
      expect(press(key, other), other.join('+')).toBeNull()
  })

  it.each(all)('$held $key does nothing when it is let go', ({ key, held }) => {
    expect(press(key, held, 'keyUp')).toBeNull()
  })

  it.each<{ name: string; key: string; held: Modifier[] }>([
    { name: 'AltGr+S', key: 'ș', held: ['control', 'alt'] },
    { name: 'AltGr+E', key: 'e', held: ['control', 'alt'] },
    { name: 'a letter', key: 'k', held: [] },
    { name: 'a capital letter', key: 'K', held: ['shift'] },
    { name: 'Ctrl+C', key: 'c', held: ['control'] },
    { name: 'Ctrl+V', key: 'v', held: ['control'] },
    { name: 'Ctrl+A', key: 'a', held: ['control'] },
    { name: 'Ctrl+4', key: '4', held: ['control'] },
    { name: 'Escape', key: 'Escape', held: [] },
    { name: 'Tab', key: 'Tab', held: [] }
  ])('$name is left to the page', ({ key, held }) => {
    expect(press(key, held)).toBeNull()
  })
})
