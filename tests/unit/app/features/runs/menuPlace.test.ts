import { describe, expect, it } from 'vitest'
import { menuPlace, type MenuSpot } from '@app/features/runs/menuPlace'

interface Case {
  field: [number, number]
  line?: [number, number]
  viewBottom?: number
  wanted?: number
  spot?: MenuSpot
}

const box = ([top, bottom]: [number, number]): { top: number; bottom: number } => ({ top, bottom })

describe('menuPlace', () => {
  const fieldAbove: MenuSpot = { by: 'field', side: 'above' }
  const fieldBelow: MenuSpot = { by: 'field', side: 'below' }
  const lineAbove: MenuSpot = { by: 'line', side: 'above' }
  const lineBelow: MenuSpot = { by: 'line', side: 'below' }

  it.each<[string, Case, MenuSpot, number, boolean]>([
    ['the whole menu fits above', { field: [340, 384] }, fieldAbove, 278, true],
    ['no room above', { field: [60, 103] }, fieldBelow, 278, true],
    ['just over the message box', { field: [600, 643] }, fieldAbove, 278, true],
    ['one row fits in little room', { field: [100, 143], wanted: 42 }, fieldAbove, 52, true],
    ['keeps its side while it fits', { field: [330, 373], spot: fieldBelow }, fieldBelow, 278, true],
    ['the text grew, its side is too small', { field: [330, 397], spot: fieldBelow }, fieldAbove, 278, true],
    [
      'fits on neither side of the bubble',
      { field: [280, 323], viewBottom: 450, line: [290, 310] },
      lineAbove,
      242,
      true
    ],
    ['the same, no line to read', { field: [280, 323], viewBottom: 450 }, fieldAbove, 232, true],
    [
      'the same room on both sides of the line',
      { field: [222, 262], viewBottom: 452, line: [232, 252] },
      lineAbove,
      184,
      true
    ],
    [
      'keeps its side of the line',
      { field: [170, 213], viewBottom: 450, line: [180, 200], spot: lineAbove },
      lineAbove,
      132,
      true
    ],
    [
      "opens on the line's larger side",
      { field: [170, 213], viewBottom: 450, line: [180, 200] },
      lineBelow,
      234,
      true
    ],
    ['taller than the view, caret low', { field: [-300, 900], line: [600, 620] }, lineAbove, 278, true],
    ['taller than the view, caret high', { field: [-300, 900], line: [60, 80] }, lineBelow, 278, true],
    [
      'stays by the line when the bubble has room again',
      { field: [340, 384], line: [350, 370], spot: lineAbove },
      lineAbove,
      278,
      true
    ],
    ['under one row of room', { field: [-300, 900], viewBottom: 150, line: [80, 100] }, lineBelow, 34, false],
    ['scrolled under the title row', { field: [-60, -17], spot: fieldBelow }, fieldBelow, 278, false],
    ['scrolled behind the message box', { field: [675, 718], spot: fieldAbove }, fieldAbove, 278, false]
  ])('%s', (_, at, spot, maxHeight, shown) => {
    const place = menuPlace({
      field: box(at.field),
      line: at.line ? box(at.line) : null,
      viewBottom: at.viewBottom ?? 670,
      wanted: at.wanted ?? 278,
      spot: at.spot ?? null
    })

    expect(place).toEqual({ ...spot, maxHeight, shown })
  })
})
