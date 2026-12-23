import { describe, expect, it } from 'vitest'
import { mapMath, normalizeMath } from '@app/ui/normalizeMath'

describe('normalizeMath', () => {
  it.each<[string, string, string]>([
    ['single dollars', '$x^2$', '$$x^2$$'],
    ['inline parens', '\\(x\\)', '$$x$$'],
    ['inline parens with spaces', '\\( x \\)', '$$x$$'],
    ['brackets alone', '\\[x\\]', '$$\nx\n$$'],
    ['brackets indented', '  \\[ x \\]', '  $$\nx\n  $$'],
    ['double dollars alone', '$$ E = mc^2 $$', '$$\nE = mc^2\n$$'],
    ['double dollars inline', 'see $$a$$ here', 'see $$a$$ here'],
    ['double dollars multi-line', '$$\na\n$$', '$$\na\n$$'],
    ['currency pair', 'costs $5 and $10', 'costs $5 and $10'],
    ['currency range', 'between $5 and $10.', 'between $5 and $10.'],
    ['currency thousands', '$20,000 and $30,000', '$20,000 and $30,000'],
    ['space after opener', '$ x$', '$ x$'],
    ['escaped dollar', '\\$5', '\\$5'],
    ['escaped backslashes', '\\\\(x\\\\)', '\\\\(x\\\\)'],
    ['unmatched backtick', '`a $x$', '`a $$x$$'],
    ['inline code', '`$x$`', '`$x$`'],
    ['code then math', '`a` and $x$', '`a` and $$x$$'],
    ['fenced block', '```\n$x$\n$$\n```', '```\n$x$\n$$\n```'],
    ['unclosed double dollars', '$$\nx', '\\$\\$\nx'],
    ['two paragraphs', '$a$\n\n$b$', '$$a$$\n\n$$b$$'],
    ['pair across a blank line', '$a\n\nb$', '$a\n\nb$'],
    ['plain text', 'just text', 'just text']
  ])('%s', (_name, input, output) => {
    expect(normalizeMath(input)).toBe(output)

    const { source, toSource } = mapMath(input)
    expect(source).toBe(output)
    // An input without a formula stays as it is, so all its letters count; in the others no formula has a word.
    const outside =
      input === output && !input.includes('$$') ? /[a-z]/g : /(?<=[a-z]{2})[a-z]|[a-z](?=[a-z]{2})/g
    for (const { index } of input.matchAll(outside)) expect(source[toSource(index)]).toBe(input[index])
  })

  it('maps the places around and inside rewritten pairs', () => {
    const input = 'If $x$ then \\( y \\), so\n\\[ z \\]\n\nbut $$ here.'
    const { source, toSource } = mapMath(input)
    const at = (part: string): string => source.slice(toSource(input.indexOf(part)))

    expect(source).toBe('If $$x$$ then $$y$$, so\n$$\nz\n$$\n\nbut \\$\\$ here.')
    expect(at('then')).toMatch(/^then /)
    expect(at(', so')).toMatch(/^, so/)
    expect(at('but')).toMatch(/^but /)
    expect(at('here.')).toBe('here.')
    // Inside a pair: its start.
    expect(at('x$')).toMatch(/^\$\$x\$\$ then/)
    expect(at('y \\)')).toMatch(/^\$\$y\$\$, so/)
    expect(at('z')).toMatch(/^\$\$\nz/)
    expect(toSource(input.length)).toBe(source.length)
  })
})
