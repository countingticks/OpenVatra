import { stepFence, type Fence } from './splitLive'

const blankRe = /^[ \t]*$/
const spaceRe = /[ \t\r\n]/
const onlyBlanksRe = /^[ \t\r]*$/

/** The closing `$$` of a pair opened before `from`, or -1. */
function findDouble(s: string, from: number): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') j++
    else if (s[j] === '$' && s[j + 1] === '$') return j
  }
  return -1
}

/** Pandoc's rule: preceded by a non-space, not followed by a digit, not escaped. */
function findSingle(s: string, from: number): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') j++
    else if (s[j] === '$') {
      if (s[j + 1] === '$') j++
      else if (!spaceRe.test(s[j - 1]) && !/\d/.test(s[j + 1] ?? '')) return j
    }
  }
  return -1
}

/** The end of the next backtick run of exactly `length`, or -1. */
function closingBacktickRun(s: string, from: number, length: number): number {
  let j = from
  while (j < s.length) {
    if (s[j] !== '`') {
      j++
      continue
    }
    let end = j
    while (s[end] === '`') end++
    if (end - j === length) return end
    j = end
  }
  return -1
}

/** `from`–`to` of a text written as something `added` characters longer. */
interface Rewrite {
  from: number
  to: number
  added: number
}

/**
 * A paragraph: math pairs rewritten to `$$…$$`, currency and unpaired delimiters left as text. What it rewrites goes
 * to `rewrites`, in the text the paragraph starts at `base` of.
 */
function normalizeParagraph(s: string, base: number, rewrites: Rewrite[]): string {
  let out = ''
  let i = 0
  const rewrite = (to: number, as: string): void => {
    rewrites.push({ from: base + i, to: base + to, added: as.length - (to - i) })
    out += as
    i = to
  }
  // A pair opened at `open` and closed at `closeEnd`, written as a block when alone on its lines.
  const block = (open: number, closeEnd: number, content: string): string | undefined => {
    const lineStart = s.lastIndexOf('\n', open - 1) + 1
    const lineEnd = s.indexOf('\n', closeEnd)
    const before = s.slice(lineStart, open)
    const after = s.slice(closeEnd, lineEnd === -1 ? s.length : lineEnd)
    if (!onlyBlanksRe.test(before) || !onlyBlanksRe.test(after)) return undefined
    return `$$\n${content.trim()}\n${before}$$`
  }
  while (i < s.length) {
    const c = s[i]
    if (c === '`') {
      let end = i
      while (s[end] === '`') end++
      const close = closingBacktickRun(s, end, end - i)
      const stop = close === -1 ? end : close
      out += s.slice(i, stop)
      i = stop
    } else if (c === '\\') {
      const next = s[i + 1]
      const closer = next === '(' ? '\\)' : next === '[' ? '\\]' : undefined
      const close = closer ? s.indexOf(closer, i + 2) : -1
      const content = close === -1 ? '' : s.slice(i + 2, close)
      if (close !== -1 && content.trim() !== '') {
        rewrite(
          close + 2,
          (next === '[' ? block(i, close + 2, content) : undefined) ?? `$$${content.trim()}$$`
        )
      } else {
        out += s.slice(i, i + 2)
        i += 2
      }
    } else if (c === '$' && s[i + 1] === '$') {
      const close = findDouble(s, i + 2)
      const content = close === -1 ? '' : s.slice(i + 2, close)
      if (close !== -1 && content.trim() !== '') {
        rewrite(close + 2, block(i, close + 2, content) ?? s.slice(i, close + 2))
      } else {
        rewrite(i + 2, '\\$\\$')
      }
    } else if (c === '$' && i + 1 < s.length && !spaceRe.test(s[i + 1])) {
      const close = findSingle(s, i + 1)
      if (close === -1) {
        out += c
        i++
      } else {
        rewrite(close + 1, `$$${s.slice(i + 1, close)}$$`)
      }
    } else {
      out += c
      i++
    }
  }
  return out
}

/**
 * Rewrites the math an answer writes (`$x$`, `\(x\)`, `\[x\]`, `$$x$$`) to `$$…$$`, the one form remark-math reads
 * once single dollars are off, so "between $5 and $10" stays text. Code is left alone and no pair spans a blank
 * line, so a finished paragraph never changes as the answer grows.
 */
export function normalizeMath(text: string): string {
  return mapMath(text).source
}

/** normalizeMath, with where each place of `text` went. */
export function mapMath(text: string): { source: string; toSource(offset: number): number } {
  if (!text.includes('$') && !text.includes('\\(') && !text.includes('\\[')) {
    return { source: text, toSource: (offset) => offset }
  }
  const out: string[] = []
  const rewrites: Rewrite[] = []
  let fence: Fence | undefined
  let paragraph: string[] = []
  // Where the line and the paragraph being read start in `text`.
  let at = 0
  let paragraphAt = 0
  const flush = (): void => {
    if (paragraph.length) out.push(normalizeParagraph(paragraph.join('\n'), paragraphAt, rewrites))
    paragraph = []
  }
  for (const line of text.split('\n')) {
    const before = fence
    fence = stepFence(line.endsWith('\r') ? line.slice(0, -1) : line, fence)
    if (before || fence || blankRe.test(line)) {
      flush()
      out.push(line)
    } else {
      if (!paragraph.length) paragraphAt = at
      paragraph.push(line)
    }
    at += line.length + 1
  }
  flush()
  return {
    source: out.join('\n'),
    toSource: (offset) => {
      let added = 0
      for (const rewrite of rewrites) {
        if (offset < rewrite.from) break
        // Inside a pair no character has a place of its own: its content was trimmed or moved to other lines.
        if (offset < rewrite.to) return rewrite.from + added
        added += rewrite.added
      }
      return offset + added
    }
  }
}
