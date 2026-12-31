// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { colour, contrast, over, type Rgba, type Theme } from '../../cssColors'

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

/** A colour, or colours laid over each other with the lowest last. */
type Surface = string | readonly string[]

function painted(theme: Theme, surface: Surface): Rgba {
  const [top, ...rest] = [surface].flat()
  const below = rest.length === 0 ? undefined : painted(theme, rest)
  return below ? over(colour(theme, top), below) : colour(theme, top)
}

const themes: Theme[] = ['light', 'dark']

/** Fails with theme, pair and ratio when a pair is below the ratio in either theme. */
function expectContrast(text: string, surface: Surface, least: number, only = themes): void {
  for (const theme of only) {
    const below = painted(theme, surface)
    const ratio = contrast(over(colour(theme, text), below), below)
    const pair = `${theme}: ${text} on ${[surface].flat().join(' over ')} is ${ratio.toFixed(2)}`
    expect(ratio, pair).toBeGreaterThanOrEqual(least)
  }
}

describe('text reaches 4.5:1 in both themes', () => {
  it.each<[string, Surface]>([
    ['--link', '--background'],
    ['--link', '--muted'],
    ['--link', '--focus-fill'],
    ['--link', ['--linked-on', '--background']],
    ['--foreground', '--find'],
    ['--foreground', '--find-current'],
    ['--subtle', '--background'],
    ['--muted-foreground', '--popover']
  ])('%s on %s', (text, surface) => {
    expectContrast(text, surface, 4.5)
  })
})

const redTint: Surface = ['color-mix(in oklch, var(--destructive) 10%, transparent)', '--popover']

describe('filled buttons and red menu items', () => {
  it.each<[string, Surface]>([
    ['white', '--primary'],
    ['white', '--primary-hover'],
    ['white', '--primary-focus'],
    ['white', '--destructive-fill'],
    ['white', '--destructive-fill-hover'],
    ['white', '--destructive-fill-focus'],
    ['--destructive-on-tint', redTint]
  ])('%s on %s has 4.5:1', (text, surface) => {
    expectContrast(text, surface, 4.5)
  })

  it.each([
    ['--primary-hover', '--primary'],
    ['--destructive-fill-hover', '--destructive-fill']
  ])('%s is darker than %s', (hover, rest) => {
    for (const theme of themes) {
      // The darker a colour, the more contrast it has with white.
      const white = colour(theme, 'white')
      expect(contrast(colour(theme, hover), white), theme).toBeGreaterThan(
        contrast(colour(theme, rest), white)
      )
    }
  })
})

it('the red icon of a message has 3:1', () => {
  expectContrast('--destructive', '--popover', 3)
})

it("the red icon of core's line has 3:1", () => {
  expectContrast('--destructive', '--card', 3)
})

it('the edge of a text field is as quiet as every other line, in both themes', () => {
  for (const theme of themes) expect(colour(theme, '--input'), theme).toEqual(colour(theme, '--border'))
})

it('the knob of a switch that is off can be seen in dark', () => {
  const track: Surface = ['color-mix(in oklch, var(--border) 80%, transparent)', '--popover']
  expectContrast('--foreground', track, 3, ['dark'])
})

const sources = path.resolve(__dirname, '../../../../src/app')

const stylesheet = readFileSync(path.join(sources, 'ui/styles/globals.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

/** The token each `.hljs-` rule colours its text with, by the rule's selectors. */
const codeColours = new Map(
  [...stylesheet.matchAll(/([^{}]*\.hljs-[^{}]*)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => {
    const token = /(?<![\w-])color:\s*var\((--[\w-]+)\)/.exec(body)?.[1]
    return token ? [[selectors.trim().split(/\s*,\s*/)[0], token] as const] : []
  })
)

/** The hue as in HSL, 0 to 360. */
function hue([red, green, blue]: Rgba): number {
  const most = Math.max(red, green, blue)
  const span = most - Math.min(red, green, blue)
  const sixth =
    most === red ? (green - blue) / span : most === green ? (blue - red) / span + 2 : (red - green) / span + 4
  return (sixth * 60 + 360) % 360
}

describe('code colours', () => {
  it('every kind of code text has 4.5:1 on a code block and on the page', () => {
    expect(codeColours.size).toBeGreaterThanOrEqual(6)
    for (const token of codeColours.values()) {
      expectContrast(token, '--code-block', 4.5)
      expectContrast(token, '--background', 4.5)
    }
  })

  it.each(themes)('keywords, function names and strings are 45° of hue apart in %s', (theme) => {
    const kinds = ['.hljs-keyword', '.hljs-title', '.hljs-string'].map((selector) => {
      const token = codeColours.get(selector)
      if (!token) throw new Error(`No colour for ${selector}`)
      return { selector, hue: hue(colour(theme, token)) }
    })
    for (const [at, first] of kinds.entries()) {
      for (const second of kinds.slice(at + 1)) {
        const apart = Math.abs(first.hue - second.hue)
        const pair = `${first.selector} and ${second.selector}`
        expect(Math.min(apart, 360 - apart), pair).toBeGreaterThanOrEqual(45)
      }
    }
  })
})

it('native scrollbars have the colour of the app’s own', () => {
  const base = /^ {2}\* \{([^}]*)\}/m.exec(stylesheet)?.[1]

  expect(base).toMatch(/scrollbar-color: var\(--border-strong\) transparent;/)
})

function matching(pattern: RegExp): string[] {
  return readdirSync(sources, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => pattern.test(readFileSync(path.join(sources, file), 'utf8')))
    .sort()
}

describe('what would bring the faint colours back', () => {
  it.each([
    ['links take text-link, not text-primary', /(?<![\w-])text-primary(?![\w-])/, 'text-primary underline'],
    ['a filled button darkens under the mouse', /hover:bg-(?:primary|destructive)\//, 'hover:bg-primary/80'],
    ['--input is an edge, never a fill', /(?<![\w-])bg-input(?![\w-])/, 'dark:bg-input/30']
  ])('%s', (_rule, pattern, example) => {
    expect(matching(pattern)).toEqual([])
    expect(pattern.test(example)).toBe(true)
    for (const fine of ['text-primary-foreground', 'bg-primary/20', 'border-input']) {
      expect(pattern.test(fine), fine).toBe(false)
    }
  })
})
