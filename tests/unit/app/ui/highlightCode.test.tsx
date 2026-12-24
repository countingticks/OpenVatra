import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { highlightCode, plainAbove } from '@app/ui/highlightCode'

const typescript =
  '// the answer\r\nexport const answer: number = 42\n\nconst text = `<b>${answer}</b> &amp;`\n'
const python = '@cached\ndef area(r: float) -> float:\n\t"""Of a circle."""\n    return 3.14 * r ** 2\n'

function draw(text: string, language: string | null, stretch?: string): HTMLElement {
  const from = stretch === undefined ? 0 : text.indexOf(stretch)
  return render(
    <pre>
      {highlightCode(text, language, stretch === undefined ? null : { from, to: from + stretch.length })}
    </pre>
  ).container
}

const withClass = (element: ParentNode, name: string): (string | null)[] =>
  Array.from(element.querySelectorAll(`.${name}`), (span) => span.textContent)

describe('coloured code', () => {
  it.each([
    ['typescript', typescript, ['export', 'const', 'const']],
    ['python', python, ['def', 'return']]
  ])('has every character of a %s text, with its keywords as such', (language, text, keywords) => {
    const code = draw(text, language)

    expect(code.textContent).toBe(text)
    expect(withClass(code, 'hljs-keyword')).toEqual(keywords)
  })

  it('marks half a keyword and the next word, which keep their colours', () => {
    const code = draw('return total', 'python', 'urn tot')
    const marks = Array.from(code.querySelectorAll('[data-place]'))

    expect(marks.map((mark) => mark.textContent).join('')).toBe('urn tot')
    expect(marks.length).toBeGreaterThan(1)
    expect(marks[0].closest('.hljs-keyword')).toHaveTextContent('return')
    expect(code.textContent).toBe('return total')
  })

  it.each([
    ['no language', 'const a = 1', null],
    ['a language it does not know', 'const a = 1', 'klingon'],
    ['a text above the limit', 'const a = 1\n'.repeat(plainAbove / 12 + 1), 'typescript']
  ])('has no colours for %s, and still marks', (_name, text, language) => {
    const code = draw(text, language, 'a = 1')

    expect(code.querySelector('[class*="hljs"]')).toBeNull()
    expect(code.querySelector('[data-place]')).toHaveTextContent('a = 1')
    expect(code.textContent === text).toBe(true)
  })
})
