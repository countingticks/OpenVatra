import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import ReactMarkdown from 'react-markdown'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Markdown } from '@app/ui/Markdown'

// Still the real parser; counted, because reusing a parsed answer shows only in the time it takes.
vi.mock('react-markdown', async (importOriginal) => {
  const original = await importOriginal<typeof import('react-markdown')>()
  return { ...original, default: vi.fn(original.default) }
})

function Mark({
  index,
  first,
  last,
  children
}: {
  index: number
  first: boolean
  last: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <span data-testid={`mark-${index}`} data-first={first} data-last={last}>
      {children}
    </span>
  )
}

function MarkEnd({ index }: { index: number }): React.JSX.Element {
  return <i data-testid={`end-${index}`} />
}

/** Draws `text` with ends after its marks. */
function drawEnds(text: string, stretches: readonly string[]): HTMLElement {
  return render(<Markdown text={text} marks={marksOf(text, stretches)} Mark={Mark} MarkEnd={MarkEnd} />)
    .container
}

interface Marks {
  from: number
  to: number
}

/** The place of each stretch in `text`, searched from the one before it. */
function marksOf(text: string, stretches: readonly string[]): Marks[] {
  let after = 0
  return stretches.map((stretch) => {
    const from = text.indexOf(stretch, after)
    if (from < 0) throw new Error(`not in the text: ${stretch}`)
    after = from + stretch.length
    return { from, to: after }
  })
}

/** Draws `text` with marks and gives each mark's pieces as text, after checking that the marks change no character. */
function pieces(text: string, marks: readonly Marks[]): string[][] {
  const bare = render(<Markdown text={text} />)
  const visible = bare.container.textContent
  bare.unmount()
  const { container } = render(<Markdown text={text} marks={marks} Mark={Mark} />)
  expect(container.textContent).toBe(visible)
  return marks.map((_, index) => screen.queryAllByTestId(`mark-${index}`).map((el) => el.textContent ?? ''))
}

describe('Markdown marks', () => {
  beforeEach(() => {
    vi.mocked(ReactMarkdown).mockClear()
  })

  it.each<[string, string, string[], string[][]]>([
    ['one sentence of two', 'First one. Second one.', ['Second one.'], [['Second one.']]],
    ['two marks in one text node', 'One. Two. Three.', ['One.', 'Three.'], [['One.'], ['Three.']]],
    ['two marks side by side', 'One.Two.', ['One.', 'Two.'], [['One.'], ['Two.']]],
    ['one in a list item', '- Apples. Pears.\n- Plums.', ['Pears.'], [['Pears.']]],
    ['one in an item with a list in it', '- Apples.\n  - Pears.', ['Apples.'], [['Apples.']]],
    [
      'one in a quote over two lines',
      '> Before. It starts here\n> and ends here. After.',
      ['It starts here\n> and ends here.'],
      [['It starts here\nand ends here.']]
    ],
    ['one over a hard break', 'One  \ntwo. Three.', ['One  \ntwo.'], [['One\ntwo.']]],
    ['one after $x$', 'Let $x$ be. The rest.', ['The rest.'], [['The rest.']]],
    ['one after \\(x\\)', 'Let \\(x\\) be. The rest.', ['The rest.'], [['The rest.']]],
    ['one after \\* and &amp;', 'A \\* b &amp; c. The rest. End.', ['The rest.'], [['The rest.']]],
    ['one with \\* and &amp; in it', 'So. A \\* b &amp; c. End.', ['A \\* b &amp; c.'], [['A * b & c.']]],
    ['one after an entity as text', 'A &amp;amp; b. The rest.', ['The rest.'], [['The rest.']]],
    ['one after an emoji', 'Hi \u{1F600}! The rest. End.', ['The rest.'], [['The rest.']]],
    ['one after CRLF lines', 'One\r\ntwo. The rest. End.', ['The rest.'], [['The rest.']]],
    ['one inside inline code', 'Run `a\\*b c` now.', ['b c'], [['b c']]]
  ])('marks %s', (_name, text, stretches, expected) => {
    expect(pieces(text, marksOf(text, stretches))).toEqual(expected)
  })

  it('keeps bold, a link and inline code in one piece, and the link opens', () => {
    const text = 'Before. Use **bold**, [the docs](https://example.com/a) and `code` here. After.'

    expect(pieces(text, marksOf(text, [text.slice(8, -7)]))).toEqual([['Use bold, the docs and code here.']])

    const link = screen.getByRole('link', { name: 'the docs' })
    expect(link).toHaveAttribute('href', 'https://example.com/a')
    expect(screen.getByTestId('mark-0')).toContainElement(link)
  })

  it.each([
    [
      'from bold to bold',
      'It is **cast aluminium** made of **AlSi9Cu3**.',
      'cast aluminium** made of **AlSi9Cu3',
      'cast aluminium made of AlSi9Cu3'
    ],
    [
      'from a link to code',
      'See [the docs](https://example.com/a) and `code`.',
      'the docs](https://example.com/a) and `code',
      'the docs and code'
    ],
    [
      'of all of a bold with a link in it',
      'It is **[the docs](https://example.com/a)** here.',
      'the docs',
      'the docs'
    ]
  ])(
    'draws a mark %s as one piece, though the signs around it are outside',
    (_name, text, stretch, shown) => {
      expect(pieces(text, marksOf(text, [stretch]))).toEqual([[shown]])
    }
  )

  it('cuts a mark that starts inside bold and ends after it into two pieces, the first and the last', () => {
    const text = 'It is **one. Two** and more. End.'

    expect(pieces(text, marksOf(text, ['Two** and more.']))).toEqual([['Two', ' and more.']])

    const ends = screen.getAllByTestId('mark-0').map(({ dataset }) => [dataset.first, dataset.last])
    expect(ends).toEqual([
      ['true', 'false'],
      ['false', 'true']
    ])
  })

  it('takes an inline formula into the piece when the text on both sides is in it', () => {
    const text = 'Before. The value $x$ is small. After \\(y\\).'

    const [marked] = pieces(text, marksOf(text, ['The value $x$ is small.']))

    expect(marked).toHaveLength(1)
    expect(marked[0]).toMatch(/^The value .*x.* is small\.$/)
    expect(screen.getByTestId('mark-0').querySelectorAll('.katex')).toHaveLength(1)
  })

  it('leaves the code block, table, heading and display formula under a mark alone', () => {
    const blocks = '```\nconst a = 1\n```\n\n| A |\n| --- |\n| cell |\n\n## Title\n\n$$\nx\n$$\n\n'
    const text = `Look here.\n\n${blocks}The end.`

    expect(pieces(text, [{ from: 0, to: text.length }])).toEqual([['Look here.', 'The end.']])
  })

  it('marks a heading and a cell with marksEverywhere, and not without it, whichever was drawn first', () => {
    const text = '## The title\n\n| A | B |\n| --- | --- |\n| one | two |\n\n```\ncode\n```\n\n$$\nx\n$$'
    const marks = [...marksOf(text, ['The title', 'two']), { from: text.indexOf('```'), to: text.length }]
    const draw = (everywhere: boolean): string[] => {
      const { container, unmount } = render(
        <Markdown text={text} marks={marks} Mark={Mark} marksEverywhere={everywhere} />
      )
      const marked = Array.from(container.querySelectorAll('[data-testid]'), (el) => el.textContent ?? '')
      unmount()
      return marked
    }

    expect(draw(true)).toEqual(['The title', 'two'])
    expect(draw(false)).toEqual([])
    expect(draw(true)).toEqual(['The title', 'two'])
  })

  it('gives no piece to a mark over white space, over nothing or outside the text', () => {
    const text = 'One. Two.'

    expect(
      pieces(text, [
        { from: 4, to: 5 },
        { from: 6, to: 6 },
        { from: 90, to: 99 }
      ])
    ).toEqual([[], [], []])
  })

  it('parses an answer again for other marks, and not for the same or none', () => {
    const text = 'Cached one. Cached two.'
    const draw = (marks?: Marks[]): string[] => {
      const { unmount } = render(<Markdown text={text} marks={marks} Mark={Mark} />)
      const marked = screen.queryAllByTestId('mark-0').map((el) => el.textContent ?? '')
      unmount()
      return marked
    }
    const parses = vi.mocked(ReactMarkdown).mock.calls

    expect(draw()).toEqual([])
    expect(draw()).toEqual([])
    expect(draw([])).toEqual([])
    expect(parses).toHaveLength(1)

    expect(draw(marksOf(text, ['Cached one.']))).toEqual(['Cached one.'])
    expect(draw(marksOf(text, ['Cached two.']))).toEqual(['Cached two.'])
    expect(parses).toHaveLength(3)

    expect(draw(marksOf(text, ['Cached one.']))).toEqual(['Cached one.'])
    expect(draw()).toEqual([])
    expect(parses).toHaveLength(3)
  })

  it('keeps a drawn answer parsed when the cache has dropped it, until its marks move', () => {
    const text = 'Kept one. Kept two.'
    const plain = 'Kept without marks.'
    const parses = vi.mocked(ReactMarkdown).mock.calls
    const answers = (stretch: string): React.JSX.Element => (
      <>
        <Markdown text={text} marks={marksOf(text, [stretch])} Mark={Mark} />
        <Markdown text={plain} marks={[]} Mark={Mark} />
      </>
    )
    const { rerender } = render(answers('Kept one.'))
    for (let i = 0; i < 40; i++) render(<Markdown text={`Another answer, ${i}.`} />).unmount()
    expect(parses).toHaveLength(42)

    rerender(answers('Kept one.'))
    expect(parses).toHaveLength(42)
    expect(screen.getByTestId('mark-0')).toHaveTextContent('Kept one.')

    rerender(answers('Kept two.'))
    expect(parses).toHaveLength(43)
    expect(screen.getByTestId('mark-0')).toHaveTextContent('Kept two.')
  })

  it('draws the end after the piece, before the space that follows', () => {
    drawEnds('One. Two.', ['One.'])

    const end = screen.getByTestId('end-0')
    expect(end.previousSibling).toBe(screen.getByTestId('mark-0'))
    expect(end.nextSibling?.textContent).toBe(' Two.')
  })

  it.each([
    ['is all bold', 'Before. **All of it.** After.', '**All of it.**', 'strong'],
    ['ends in bold', 'It is **cast**. After.', 'It is **cast**', 'strong'],
    ['ends in a link', 'See [the docs](https://example.com/a) now.', 'See [the docs', 'a'],
    ['ends in inline code', 'Run `a b` now.', 'Run `a b', 'code']
  ])('draws the end of a sentence that %s after it, not in it', (_name, text, stretch, tag) => {
    const container = drawEnds(text, [stretch])

    const element = container.querySelector(tag)
    const end = screen.getByTestId('end-0')
    expect(element).not.toContainElement(end)
    expect(end.previousElementSibling).toContainElement(element as HTMLElement)
  })

  it('draws the end in bold whose text goes on after the mark', () => {
    const container = drawEnds('**One. Two.**', ['One.'])

    const end = screen.getByTestId('end-0')
    expect(container.querySelector('strong')).toContainElement(end)
    expect(end.nextSibling?.textContent).toBe(' Two.')
  })

  it.each([
    ['one mark', ['One.'], ['end-0']],
    ['two marks, in their order', ['One.', 'Two.'], ['end-0', 'end-1']]
  ])('draws the end of %s inside a link after the link', (_name, stretches, ends) => {
    const container = drawEnds('[One. Two.](https://example.com/a)', stretches)

    const link = container.querySelector('a') as HTMLElement
    const after: (string | null)[] = []
    for (let el = link.nextElementSibling; el; el = el.nextElementSibling)
      after.push(el.getAttribute('data-testid'))
    expect(after).toEqual(ends)
    expect(link.querySelector('i')).toBeNull()
  })

  it('draws the end after bold that ends in a link', () => {
    const container = drawEnds('**See [the docs](https://example.com/a)**', ['See [the docs'])

    const bold = container.querySelector('strong') as HTMLElement
    const end = screen.getByTestId('end-0')
    expect(bold).not.toContainElement(end)
    expect(end.previousElementSibling).toContainElement(bold)
  })

  it('draws one end for a mark in two pieces, after the second', () => {
    drawEnds('It is **one. Two** and more. End.', ['Two** and more.'])

    const ends = screen.getAllByTestId('end-0')
    expect(ends).toHaveLength(1)
    expect(ends[0].previousSibling).toBe(screen.getAllByTestId('mark-0')[1])
  })

  it.each([
    ['holds the last part of a formula a sentence ends in', 'So it is \\(a+b\\)', true],
    ['holds no part of a formula before a full stop', 'So it is \\(a+b\\).', false]
  ])('%s', (_name, text, held) => {
    const container = drawEnds(text, [text])

    const bases = Array.from(container.querySelectorAll('.base'))
    expect(bases.length).toBeGreaterThan(1)
    expect(bases.map((base) => base.parentElement?.classList.contains('whitespace-nowrap'))).toEqual(
      bases.map((_, i) => held && i === bases.length - 1)
    )
  })

  it('draws no end for a mark over a code block, and one in a cell with marksEverywhere', () => {
    const text = '```\ncode\n```\n\n| A |\n| --- |\n| cell |'
    const marks = [{ from: 0, to: text.indexOf('|') }, ...marksOf(text, ['cell'])]
    render(<Markdown text={text} marks={marks} Mark={Mark} MarkEnd={MarkEnd} marksEverywhere />)

    expect(screen.queryByTestId('end-0')).toBeNull()
    expect(screen.getByRole('cell')).toContainElement(screen.getByTestId('end-1'))
  })

  it('adds no element without a MarkEnd', () => {
    const text = 'One. **Two.** Three.'
    const bare = render(<Markdown text={text} />)
    const html = bare.container.innerHTML
    bare.unmount()

    const { container } = render(<Markdown text={text} marks={marksOf(text, ['**Two.**'])} />)

    expect(container.innerHTML).toBe(html)
  })

  it('shows plain text without a Mark, and while live', () => {
    const text = 'One. Two.'
    const marks = marksOf(text, ['Two.'])
    const { container, rerender } = render(<Markdown text={text} marks={marks} />)
    expect(container.querySelector('p')?.innerHTML).toBe(text)

    rerender(<Markdown text={text} marks={marks} Mark={Mark} live />)
    expect(screen.queryByTestId('mark-0')).toBeNull()
    expect(container).toHaveTextContent(text)
  })
})
