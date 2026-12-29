// Computes what the theme's colour tokens look like, so tests can check contrast without a browser.
import { readFileSync } from 'node:fs'
import path from 'node:path'

export type Theme = 'light' | 'dark'

/** sRGB, each 0 to 1. */
export type Rgba = readonly [red: number, green: number, blue: number, alpha: number]

interface Oklch {
  lightness: number
  chroma: number
  hue: number
  alpha: number
}

const css = readFileSync(path.resolve(__dirname, '../../src/app/ui/styles/globals.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

function tokensOf(selector: RegExp): Map<string, string> {
  const block = selector.exec(css)?.[1]
  if (block === undefined) throw new Error(`No block ${selector.source} in globals.css`)
  const tokens = new Map<string, string>()
  for (const declaration of block.split(';')) {
    const colon = declaration.indexOf(':')
    if (colon < 0) continue
    tokens.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim())
  }
  return tokens
}

const light = tokensOf(/^:root \{([^}]*)\}/m)
const themes: Record<Theme, Map<string, string>> = {
  light,
  dark: new Map([...light, ...tokensOf(/^\.dark \{([^}]*)\}/m)])
}

/** Splits at the commas that aren't inside brackets. */
function argumentsOf(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let at = 0; at < list.length; at++) {
    if (list[at] === '(') depth++
    else if (list[at] === ')') depth--
    else if (list[at] === ',' && depth === 0) {
      parts.push(list.slice(start, at).trim())
      start = at + 1
    }
  }
  parts.push(list.slice(start).trim())
  return parts
}

function mixed(first: Oklch, second: Oklch, share: number): Oklch {
  // A mix with `transparent` is the other colour, fainter.
  if (second.alpha === 0) return { ...first, alpha: first.alpha * share }
  if (first.alpha === 0) return { ...second, alpha: second.alpha * (1 - share) }
  if (first.alpha < 1 || second.alpha < 1) throw new Error('Cannot mix two translucent colours')
  const between = (a: number, b: number): number => a * share + b * (1 - share)
  const firstHue = first.chroma === 0 ? second.hue : first.hue
  const secondHue = second.chroma === 0 ? firstHue : second.hue
  // The shorter way around the circle.
  const turn = ((((secondHue - firstHue) % 360) + 540) % 360) - 180
  return {
    lightness: between(first.lightness, second.lightness),
    chroma: between(first.chroma, second.chroma),
    hue: (firstHue + turn * (1 - share) + 360) % 360,
    alpha: 1
  }
}

function parsed(theme: Theme, value: string): Oklch {
  const text = value.replace(/\s+/g, ' ').trim()
  if (text === 'black') return { lightness: 0, chroma: 0, hue: 0, alpha: 1 }
  if (text === 'white') return { lightness: 1, chroma: 0, hue: 0, alpha: 1 }
  if (text === 'transparent') return { lightness: 0, chroma: 0, hue: 0, alpha: 0 }

  const name = /^(?:var\( ?(--[\w-]+) ?\)|(--[\w-]+))$/.exec(text)
  if (name) {
    const token = themes[theme].get(name[1] ?? name[2])
    if (token === undefined) throw new Error(`Unknown colour: ${text}`)
    return parsed(theme, token)
  }

  const oklch = /^oklch\( ?([\d.]+) ([\d.]+) ([\d.]+) ?\)$/.exec(text)
  if (oklch) {
    return { lightness: Number(oklch[1]), chroma: Number(oklch[2]), hue: Number(oklch[3]), alpha: 1 }
  }

  const mix = /^color-mix\((.*)\)$/.exec(text)
  const [space, ...sides] = mix ? argumentsOf(mix[1]) : []
  if (space === 'in oklch' && sides.length === 2) {
    const [first, second] = sides.map((side) => {
      const share = /^(.*) ([\d.]+)%$/.exec(side)
      return share ? { colour: share[1], percent: Number(share[2]) } : { colour: side, percent: undefined }
    })
    const firstPercent = first.percent ?? (second.percent === undefined ? 50 : 100 - second.percent)
    const secondPercent = second.percent ?? 100 - firstPercent
    if (firstPercent + secondPercent === 100) {
      return mixed(parsed(theme, first.colour), parsed(theme, second.colour), firstPercent / 100)
    }
  }
  throw new Error(`Unknown colour: ${text}`)
}

/** `value` is a token's name (`--link`) or a CSS value. */
export function colour(theme: Theme, value: string): Rgba {
  const { lightness, chroma, hue, alpha } = parsed(theme, value)
  const a = chroma * Math.cos((hue * Math.PI) / 180)
  const b = chroma * Math.sin((hue * Math.PI) / 180)
  const long = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const medium = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const short = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const encoded = (linear: number): number => {
    const cut = Math.min(1, Math.max(0, linear))
    return cut <= 0.0031308 ? 12.92 * cut : 1.055 * cut ** (1 / 2.4) - 0.055
  }
  return [
    encoded(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short),
    encoded(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short),
    encoded(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short),
    alpha
  ]
}

/** `top` laid over `below`, blended on the gamma-coded channels, as Chromium does. */
export function over(top: Rgba, below: Rgba): Rgba {
  const rest = below[3] * (1 - top[3])
  const alpha = top[3] + rest
  const channel = (at: 0 | 1 | 2): number => (alpha === 0 ? 0 : (top[at] * top[3] + below[at] * rest) / alpha)
  return [channel(0), channel(1), channel(2), alpha]
}

function luminance(value: Rgba): number {
  if (value[3] !== 1) throw new Error('Contrast needs opaque colours: put a translucent one over its surface')
  const [red, green, blue] = [value[0], value[1], value[2]].map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  )
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** WCAG's contrast ratio, 1 to 21. */
export function contrast(a: Rgba, b: Rgba): number {
  const [darker, lighter] = [luminance(a), luminance(b)].sort((first, second) => first - second)
  return (lighter + 0.05) / (darker + 0.05)
}
