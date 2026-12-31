import { describe, expect, it } from 'vitest'
import { panelAlone, panelWidth, sidebarWidth, yieldsSidebar } from '@app/features/panel/panelWidth'

describe('yieldsSidebar', () => {
  it.each([
    [983, true, true],
    [984, true, false],
    [623, false, true],
    [624, false, false]
  ])('in a window of %i px, panel open %s: %s', (windowWidth, panelOpen, yields) => {
    expect(yieldsSidebar(windowWidth, panelOpen)).toBe(yields)
  })
})

describe('sidebarWidth', () => {
  it.each([
    [1200, false, null, 224],
    [1200, false, 400, 400],
    [1200, true, 400, 400],
    [1000, true, 400, 240],
    [984, true, 400, 224],
    [900, true, 400, 224],
    [700, false, 400, 300],
    [600, false, 400, 224],
    [600, false, 200, 200]
  ])('in a window of %i px, panel open %s, wanted %s: %i', (windowWidth, panelOpen, wanted, width) => {
    expect(sidebarWidth(windowWidth, panelOpen, wanted)).toBe(width)
  })
})

describe('panelAlone', () => {
  it.each([
    [759, true],
    [760, false]
  ])('in a window of %i px: %s', (windowWidth, alone) => {
    expect(panelAlone(windowWidth)).toBe(alone)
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
