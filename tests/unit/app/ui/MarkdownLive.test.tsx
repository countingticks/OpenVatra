import { cleanup, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { FreshText } from '@app/ui/freshText'
import { Markdown } from '@app/ui/Markdown'

vi.mock('@app/ui/expandableMeasure', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/ui/expandableMeasure')>()),
  measureLines: vi.fn(() => 20)
}))

const seen = vi.hoisted(() => ({ children: [] as string[] }))

vi.mock('react-markdown', async (importOriginal) => {
  const real = await importOriginal<typeof import('react-markdown')>()
  const Real = real.default
  return {
    ...real,
    default: (props: React.ComponentProps<typeof Real>) => {
      seen.children.push(String(props.children))
      return Real(props)
    }
  }
})

describe('Markdown live', () => {
  it('re-renders only the last chunk when the text grows', () => {
    const { rerender } = render(<Markdown live text={'one\n\ntwo\n\nthree\n'} />)
    seen.children.length = 0

    rerender(<Markdown live text={'one\n\ntwo\n\nthree\nmore'} />)

    expect(seen.children).toEqual(['three\nmore'])
  })

  it('parses a finished answer once, even when it mounts again', () => {
    seen.children.length = 0
    render(<Markdown text="Reopened answer" />).unmount()
    render(<Markdown text="Reopened answer" />)

    expect(seen.children).toEqual(['Reopened answer'])
  })

  it('shows a live math block as text until its closing $$ arrives', () => {
    const { rerender } = render(<Markdown live text={'$$\nx = 1'} />)
    expect(screen.queryByRole('math')).toBeNull()

    rerender(<Markdown live text={'$$\nx = 1\n$$\n'} />)

    expect(screen.getAllByRole('math')).toHaveLength(1)
  })

  it('shows a live answer closed code block whole', () => {
    render(<Markdown live text={'```ts\nconst a = 1\n```\n\nmore'} />)

    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Expand' })).toBeNull()
  })

  describe('fresh words', () => {
    /** The piece of `text` that `part` is, at its last place. */
    const piece = (text: string, part: string, age = 0): FreshText => {
      const from = text.lastIndexOf(part)
      return { from, to: from + part.length, age }
    }
    const spans = (container: HTMLElement): HTMLElement[] => [
      ...container.querySelectorAll<HTMLElement>('[data-fresh]')
    ]
    const texts = (container: HTMLElement): (string | null)[] =>
      spans(container).map((span) => span.textContent)

    it('are spans, and a span stays the same element when an older one goes', () => {
      const text = 'one two three '
      const { container, rerender } = render(
        <Markdown live text={text} fresh={[piece(text, 'two ', 16), piece(text, 'three ')]} />
      )
      // Markdown drops the space a paragraph ends in.
      expect(texts(container)).toEqual(['two ', 'three'])
      expect(container.querySelector('p')).toHaveTextContent(/^one two three$/)
      const three = spans(container)[1]

      rerender(<Markdown live text={text} fresh={[piece(text, 'three ', 16)]} />)

      expect(spans(container)).toHaveLength(1)
      expect(spans(container)[0]).toBe(three)
      expect(three.style.animationDelay).toBe('0ms')
      expect(container.querySelector('p')).toHaveTextContent(/^one two three$/)
    })

    it('go on fading from where they were when bold closes around them', () => {
      const open = '**bold wor'
      const fresh = [piece(open, 'wor', 200)]
      const { container, rerender } = render(<Markdown live text={open} fresh={fresh} />)
      expect(texts(container)).toEqual(['wor'])

      rerender(<Markdown live text="**bold word**" fresh={fresh} />)

      const [span] = spans(container)
      expect(span.closest('strong')).toHaveTextContent('bold word')
      expect(span).toHaveTextContent(/^wor$/)
      expect(span.style.animationDelay).toBe('-200ms')
    })

    it.each([
      ['over the border of inline code', 'run `npm ci` now', 'npm ci` now', ['npm ci', ' now']],
      ['at the end of an open fence', '```ts\nconst a = 1', '= 1', ['= 1']],
      ['in an open fence of a list', '- x\n  ```ts\n  const a\n  = 1\n', '1\n', ['1\n']],
      ['after a formula', 'with $x$ and more', 'more', ['more']],
      ['after an escape', 'a \\* b &amp; more', 'more', ['more']]
    ])('are found %s', (_name, text, part, expected) => {
      const { container } = render(<Markdown live text={text} fresh={[piece(text, part)]} />)
      const marked = texts(container)
      const whole = container.textContent
      cleanup()

      expect(marked).toEqual(expected)
      expect(render(<Markdown live text={text} />).container.textContent).toBe(whole)
    })

    it('do not make the finished chunks parse again', () => {
      const before = 'one\n\ntwo\n\nthree\n'
      const after = before + 'more'
      const { rerender } = render(
        <Markdown live text={before} fresh={[piece(before, 'two'), piece(before, 'three')]} />
      )
      seen.children.length = 0

      rerender(<Markdown live text={after} fresh={[piece(after, 'two', 16), piece(after, 'more')]} />)

      expect(seen.children).toEqual(['three\nmore'])
    })
  })
})
