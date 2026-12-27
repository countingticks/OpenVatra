import { describe, expect, it } from 'vitest'
import { menuPlace, type MenuSide } from '@app/features/runs/menuPlace'

interface Case {
  top: number
  bottom: number
  windowHeight?: number
  viewBottom?: number
  wanted?: number
  side?: MenuSide
}

describe('menuPlace', () => {
  it.each<[string, Case, MenuSide, number, boolean]>([
    ['the whole menu fits above', { top: 340, bottom: 408 }, 'above', 278, true],
    ['no room above', { top: 60, bottom: 128 }, 'below', 278, true],
    ['a menu of one row fits in little room', { top: 100, bottom: 168, wanted: 42 }, 'above', 52, true],
    [
      'fits on neither side, more room above',
      { top: 280, bottom: 348, windowHeight: 560, viewBottom: 440 },
      'above',
      232,
      true
    ],
    [
      'the same room on both sides',
      { top: 260, bottom: 328, windowHeight: 560, viewBottom: 440 },
      'above',
      212,
      true
    ],
    ['keeps its side with less room', { top: 100, bottom: 168, side: 'above' }, 'above', 52, true],
    ['under one row of room', { top: 80, bottom: 148, side: 'above' }, 'above', 32, false],
    ['scrolled under the title row', { top: -30, bottom: 38, side: 'below' }, 'below', 278, false],
    ['scrolled behind the message box', { top: 675, bottom: 743, side: 'above' }, 'above', 278, false]
  ])('%s', (_, at, side, maxHeight, shown) => {
    const place = menuPlace({
      field: { top: at.top, bottom: at.bottom },
      viewBottom: at.viewBottom ?? 670,
      windowHeight: at.windowHeight ?? 800,
      wanted: at.wanted ?? 278,
      side: at.side ?? null
    })

    expect(place).toEqual({ side, maxHeight, shown })
  })
})
