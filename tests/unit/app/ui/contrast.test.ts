// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { colour, contrast, over, type Rgba } from '../../cssColors'

function hex(value: string): number[] {
  return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16) / 255)
}

describe('the helper', () => {
  it('black on white is 21', () => {
    expect(contrast(colour('light', 'black'), colour('light', 'white'))).toBeCloseTo(21)
  })

  it.each([
    ['light', '--primary', '#B8402A'],
    ['dark', '--primary', '#B8402A'],
    ['light', '--focus-fill', '#CFCFD2'],
    ['dark', '--focus-fill', '#37373A']
  ] as const)('%s %s is %s', (theme, token, expected) => {
    const got = colour(theme, token)
    hex(expected).forEach((channel, at) => {
      expect(Math.abs(got[at] - channel)).toBeLessThanOrEqual(1 / 255)
    })
  })

  it('80% of --primary over the light page has 3.85 against white', () => {
    const faded = over(
      colour('light', 'color-mix(in oklch, var(--primary) 80%, transparent)'),
      colour('light', '--background')
    )
    expect(Math.abs(contrast(faded, colour('light', 'white')) - 3.85)).toBeLessThanOrEqual(0.01)
  })

  it('a value it does not know throws with that value', () => {
    expect(() => colour('light', 'rgb(1 2 3)')).toThrow('rgb(1 2 3)')
  })

  it('a translucent colour in contrast throws', () => {
    const half: Rgba = [0, 0, 0, 0.5]
    expect(() => contrast(half, colour('light', 'white'))).toThrow()
  })
})
