import { describe, expect, it } from 'vitest'
import {
  canvasMax,
  canvasScale,
  layOut,
  pageGap,
  pagesNear,
  scrollTo,
  spotAt
} from '@app/features/panel/pdfLayout'

describe('pagesNear', () => {
  // Ten pages of 100px: 12-112, 122-222, ... 912-1012.
  const { tops, heights } = layOut(10, 100, () => 1)

  it.each([
    ['at the top', 0, 0, [0, 1]],
    ['at the top, with a height around', 0, 200, [0, 3]],
    ['in the middle', 450, 0, [4, 5]],
    ['in the middle, with a height around', 450, 200, [2, 7]],
    ['at the end', 824, 0, [7, 9]],
    ['at the end, with a height around', 824, 200, [5, 9]]
  ])('%s', (_name, at, reach, expected) => {
    expect(pagesNear(tops, heights, at, 200, reach)).toEqual(expected)
  })

  it('gives the next page for a view that is all in a gap', () => {
    expect(pagesNear(tops, heights, 112, pageGap, 0)).toEqual([1, 1])
  })
})

describe('canvasScale', () => {
  it('is the ratio of the screen for a page within the limit', () => {
    expect(canvasScale(820, 1160, 1.5)).toBe(1.5)
  })

  it.each([
    ['large', 2460, 3480],
    ['very high', 820, 2_000_000]
  ])('is less for a %s page, so its canvas stays drawable', (_name, width, height) => {
    const scale = canvasScale(width, height, 2)
    expect(scale).toBeLessThan(2)
    expect(Math.floor(width * scale) * Math.floor(height * scale)).toBeLessThanOrEqual(canvasMax)
    expect(height * scale).toBeLessThanOrEqual(32_767)
  })
})

describe('a place among the pages', () => {
  it('stays in the view at another size of the pages', () => {
    const small = layOut(10, 100, () => 1)
    const large = layOut(10, 200, () => 1)
    // A third down the view of 300px is 550, almost the end of the fifth page.
    const spot = spotAt(small, 450, 300)
    expect(spot).toEqual({ page: 4, into: (550 - small.tops[4]) / 100, line: 100 })
    expect(scrollTo(large, spot)).toBe(large.tops[4] + spot.into * 200 - 100)
    expect(scrollTo(small, spot)).toBe(450)
  })

  it('is the start of the file at its top', () => {
    const large = layOut(3, 300, () => 1)
    const small = layOut(3, 100, () => 1)
    expect(scrollTo(small, spotAt(large, 0, 300))).toBe(0)
  })
})
