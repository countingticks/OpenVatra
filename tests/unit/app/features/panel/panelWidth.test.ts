import { describe, expect, it } from 'vitest'
import { panelWidth, yieldsSidebar } from '@app/features/panel/panelWidth'

describe('yieldsSidebar', () => {
  it.each([
    [983, true],
    [984, false]
  ])('in a window of %i px: %s', (windowWidth, yields) => {
    expect(yieldsSidebar(windowWidth)).toBe(yields)
  })
})

describe('panelWidth', () => {
  it.each([
    ['half of the room at first', 976, null, 488],
    ['half of the room, rounded', 977, null, 489],
    ['what the user wanted', 976, 520, 520],
    ['at most what leaves the chat 400', 976, 700, 576],
    ['half of a small room, but the chat keeps 400', 780, null, 380],
    ['at least 360', 976, 200, 360],
    ['at least 360 where both limits do not fit', 700, null, 360],
    ['a wanted width that no longer fits', 800, 520, 400]
  ])('%s', (_name, room, wanted, width) => {
    expect(panelWidth(room, wanted)).toBe(width)
  })
})
