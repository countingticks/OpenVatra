import { render, screen } from '@testing-library/react'
import ReactMarkdown from 'react-markdown'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownView } from '@app/features/panel/MarkdownView'
import { plainAbove } from '@app/ui/highlightCode'

// Still the real parser; wrapped, so one test can make it fail.
vi.mock('react-markdown', async (importOriginal) => {
  const original = await importOriginal<typeof import('react-markdown')>()
  return { ...original, default: vi.fn(original.default) }
})

/** Draws the file at the passage that runs from `first` to the end of `last`. */
function show(text: string, first?: string, last = first): HTMLElement {
  const at = first === undefined ? -1 : text.indexOf(first)
  const place =
    first === undefined || last === undefined ? null : { at, len: text.indexOf(last, at) + last.length - at }
  render(
    <div role="tabpanel">
      <MarkdownView text={text} place={place} asked={1} />
    </div>
  )
  return screen.getByRole('tabpanel')
}

const placed = (): (string | null)[] =>
  Array.from(document.querySelectorAll('[data-place]'), (part) => part.textContent)

describe('a Markdown file', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is formatted, with a passage over a heading and two paragraphs placed in each', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(900)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
    const view = show(
      'Before.\n\n## The *tower*\n\nOpened in 1889.\n\nStill open.\n\nAfter.',
      'The',
      'Still open.'
    )

    expect(screen.getByRole('heading', { name: 'The tower' })).toBeInTheDocument()
    expect(placed()).toEqual(['The tower', 'Opened in 1889.', 'Still open.'])
    expect(view.scrollTop).toBe(800)
  })

  it('is shown as plain text at a passage inside a fence', () => {
    const text = '# Setup\n\n```sh\nnpm ci\nnpm start\n```\n'

    const view = show(text, 'npm start')

    expect(view.textContent).toBe(text)
    expect(placed()).toEqual(['npm start'])
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it.each([
    ['a script', 'Hi <script>alert(1)</script> there', '<script>alert(1)</script>'],
    ['an image with a handler', 'Hi <img src=x onerror="alert(1)"> there', 'onerror="alert(1)"'],
    ['a remote image', 'Hi ![a chart](https://example.com/a.png) there', 'a chart'],
    ['a javascript: link', 'Hi [press me](javascript:alert(1)) there', 'press me'],
    ['a web link', 'Hi [the docs](https://example.com) there', 'the docs']
  ])('shows %s as text only', (_name, text, shown) => {
    const view = show(text)

    expect(view).toHaveTextContent(shown)
    expect(view.querySelector('script, img, a')).toBeNull()
  })

  it('is shown as plain text at the passage when it is long', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(900)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
    vi.mocked(ReactMarkdown).mockClear()
    const text = `# Title\n\nThe passage.\n\n${'word '.repeat(plainAbove / 5)}`

    const view = show(text, 'The passage.')

    // Compared here, as a failure would print both texts.
    expect(view.textContent === text).toBe(true)
    // By tag: a role query would print the long text too.
    expect(view.querySelector('h1')).toBeNull()
    expect(placed()).toEqual(['The passage.'])
    expect(view.scrollTop).toBe(800)
    expect(ReactMarkdown).not.toHaveBeenCalled()
  })

  it('is shown as plain text when it is nested too deep to format', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const text = '>>> deep'
    // What the parser does for some thousands of them; how many depends on the stack the test runs with.
    vi.mocked(ReactMarkdown).mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded')
    })

    expect(show(text).textContent).toBe(text)
    expect(logged).toHaveBeenCalledOnce()
  })
})
