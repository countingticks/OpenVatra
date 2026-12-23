import { describe, expect, it } from 'vitest'
import { thumbOf, wheelGoal } from '@app/features/panel/stripScroll'

describe('the line under the tabs', () => {
  it.each([
    ['fits', 200, 300],
    ['fits exactly', 300, 300],
    ['is wider by a rounded pixel', 301, 300]
  ])('is not there when everything %s', (_name, all, seen) => {
    expect(thumbOf(0, all, seen)).toBeNull()
  })

  it('is as wide as the share of the tabs that is seen, and goes from end to end', () => {
    expect(thumbOf(0, 600, 300)).toEqual({ width: 150, left: 0 })
    expect(thumbOf(150, 600, 300)).toEqual({ width: 150, left: 75 })
    expect(thumbOf(300, 600, 300)).toEqual({ width: 150, left: 150 })
  })

  it('is at least 24px wide, and still reaches the end', () => {
    expect(thumbOf(9900, 10_000, 100)).toEqual({ width: 24, left: 76 })
  })
})

describe('the wheel over the tabs', () => {
  it.each([
    ['down', 100, 148],
    ['up', -100, 52],
    ['with a bigger step from Windows', 300, 148],
    ['by less than a notch', 50, 124]
  ])('moves 48px a notch: %s', (_name, deltaY, goal) => {
    expect(wheelGoal(100, deltaY, 1000, 300)).toBe(goal)
  })

  it('adds quick notches up, and stops at the ends', () => {
    const turn = (from: number, deltaY: number, notches: number): number =>
      Array.from({ length: notches }).reduce<number>((goal) => wheelGoal(goal, deltaY, 1000, 300), from)

    expect(turn(0, 100, 3)).toBe(144)
    expect(turn(0, 100, 50)).toBe(700)
    expect(turn(700, -100, 50)).toBe(0)
  })
})
