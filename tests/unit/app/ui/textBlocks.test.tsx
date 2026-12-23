import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { highlightCode } from '@app/ui/highlightCode'
import { textBlocks } from '@app/ui/textBlocks'

const lines = (count: number): string => Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join('')

describe('a long text in blocks', () => {
  it.each<[string, string, number[]]>([
    ['an empty text', '', [0]],
    ['a short one', 'a\nb', [2]],
    ['exactly one block', lines(50), [50]],
    ['more', `${lines(120)}end`, [50, 50, 21]],
    ['empty lines', '\n'.repeat(60), [50, 10]]
  ])('%s: whole lines, and all of it', (_name, text, counts) => {
    const parts = textBlocks(text).map(({ from, to }) => text.slice(from, to))

    expect(parts.join('')).toBe(text)
    expect(parts.map((part) => part.replace(/\n$/, '').split('\n').length - (part === '' ? 1 : 0))).toEqual(
      counts
    )
  })

  it('a comment and a mark over the end of a block go on in the next', () => {
    const text = `/*\n${lines(80)}*/\nconst a = 1\n`
    const mark = { from: text.indexOf('line 45\n'), to: text.indexOf('line 55\n') }
    const { container } = render(<pre>{highlightCode(text, 'typescript', mark)}</pre>)

    expect(container.textContent).toBe(text)
    const comments = Array.from(container.querySelectorAll('.hljs-comment'), (span) => span.textContent)
    expect(comments).toHaveLength(2)
    expect(comments.join('')).toBe(text.slice(0, text.indexOf('*/') + 2))
    const marks = Array.from(container.querySelectorAll('mark'), (part) => part.textContent)
    expect(marks).toHaveLength(2)
    expect(marks.join('')).toBe(text.slice(mark.from, mark.to))
    expect(container.querySelector('.hljs-keyword')).toHaveTextContent('const')
  })
})
