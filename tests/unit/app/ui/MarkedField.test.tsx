import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MarkedField } from '@app/ui/MarkedField'

const box = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Text' })
/** The layer that draws the text while something in it is marked: hidden from assistive technology, beside the box. */
const layer = (): HTMLElement | null =>
  box().parentElement!.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')
const name = [{ start: 5, end: 13 }]

const field = (
  value: string,
  marks: { start: number; end: number }[],
  measured?: boolean
): React.JSX.Element => (
  <MarkedField aria-label="Text" value={value} marks={marks} measured={measured} onChange={() => {}} />
)

describe('MarkedField', () => {
  it('has no layer without marks', () => {
    render(field('read /summary now', []))

    expect(box()).toHaveValue('read /summary now')
    expect(layer()).toBeNull()
  })

  it('draws the whole text in the layer, the marked part in a span', () => {
    render(field('read /summary now', name))

    expect(layer()!.textContent).toBe('read /summary now')
    expect([...layer()!.querySelectorAll('span')].map((span) => span.textContent)).toEqual(['/summary'])
  })

  it('has a see-through layer with the whole text while measured without marks', () => {
    render(field('read /summar now', [], true))

    expect(layer()!.textContent).toBe('read /summar now')
    expect(layer()).toHaveClass('text-transparent')
    expect(box()).not.toHaveClass('text-transparent')
  })

  it('keeps the measured layer when the first mark comes, and turns both round', () => {
    const { rerender } = render(field('read /summar', [], true))
    const first = layer()

    rerender(field('read /summary', name, true))

    expect(layer()).toBe(first)
    expect(layer()).not.toHaveClass('text-transparent')
    expect(box()).toHaveClass('text-transparent')
  })

  it('has a character after a line break at the end', () => {
    render(field('read /summary\n', name))

    expect(layer()!.textContent).toBe('read /summary\n\u200b')
  })

  it('keeps its textarea and the focus when the first mark comes and when it goes', () => {
    const { rerender } = render(field('read /summar', []))
    const first = box()
    first.focus()

    rerender(field('read /summary', name))
    expect(layer()).not.toBeNull()
    expect(box()).toBe(first)
    expect(first).toHaveFocus()

    rerender(field('read /summar', []))
    expect(layer()).toBeNull()
    expect(box()).toBe(first)
    expect(first).toHaveFocus()
  })

  it('scrolls the layer with the textarea', () => {
    render(field('read /summary\n'.repeat(20), name))

    box().scrollTop = 40
    fireEvent.scroll(box())

    expect(layer()!.scrollTop).toBe(40)
  })

  it('draws its own text only while an input method composes', () => {
    render(field('read /summary', name))
    expect(box()).toHaveClass('text-transparent')

    fireEvent.compositionStart(box())
    expect(box()).not.toHaveClass('text-transparent')

    fireEvent.compositionEnd(box())
    expect(box()).toHaveClass('text-transparent')
  })
})
