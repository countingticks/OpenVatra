import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Markdown } from '@app/ui/Markdown'
import { markdownText } from '@app/ui/markdownText'

const parser = vi.hoisted(() => ({ fails: false }))

vi.mock('react-markdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-markdown')>()
  return {
    ...actual,
    default: (options: Parameters<typeof actual.default>[0]) => {
      if (parser.fails) throw new RangeError('Maximum call stack size exceeded')
      return actual.default(options)
    }
  }
})

/** The page's text as Find reads it. */
function pageText(root: Element): string {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('.katex, .katex-error, [data-find-ignore]')) continue
    text += node.nodeValue ?? ''
  }
  return text
}

describe('markdownText', () => {
  it.each([
    ['bold, italic and strike', 'Some **bold**, *italic* and ~~struck~~ words.'],
    ['a link', 'Read [the docs](https://example.com/a) first.'],
    ['inline code', 'Type `npm run` now.'],
    ['a list and a task list', '- one\n- two\n\n1. three\n\n- [x] done\n- [ ] not yet'],
    ['a table', '| Name | Size |\n| --- | --- |\n| a | 1 |\n| b | 2 |'],
    ['a fenced block with a language', 'Run:\n\n```python\nprint("hi")\n```\n\nThen stop.'],
    ['a fenced block without a language', '```\nplain text\n```'],
    ['an image with and without alt', '![a cat](https://example.com/c.png) ![](https://example.com/d.png)'],
    ['inline and block formulas', 'Here \\(x^2\\) and\n\n$$\ny = 1\n$$\n\ndone.'],
    ['a formula in a math block', 'Here:\n\n```math\nz = 2\n```\n\ndone.'],
    ['prices', 'It costs between $5 and $10 today.'],
    ['a quote', '> quoted **line**\n> and more\n\nafter'],
    ['a footnote', 'A claim.[^1]\n\n[^1]: Its source.']
  ])('gives the text Markdown shows for %s', (_, text) => {
    const { container } = render(<Markdown text={text} />)

    expect(markdownText(text)).toBe(pageText(container))
  })

  it('gives the text as it is when it cannot be parsed', () => {
    parser.fails = true
    try {
      expect(markdownText('**nested** too deep')).toBe('**nested** too deep')
    } finally {
      parser.fails = false
    }
  })
})
