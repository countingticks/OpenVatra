import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WholeNumberInput } from '@app/features/models/WholeNumberInput'

function setup(): {
  box: HTMLElement
  onCommit: ReturnType<typeof vi.fn>
  onDraft: ReturnType<typeof vi.fn>
  onProblem: ReturnType<typeof vi.fn>
  parentKey: ReturnType<typeof vi.fn>
} {
  const onCommit = vi.fn()
  const onDraft = vi.fn()
  const onProblem = vi.fn()
  const parentKey = vi.fn()
  render(
    <div role="presentation" onKeyDown={parentKey}>
      <WholeNumberInput
        label="Size"
        min={2048}
        max={40960}
        stored={32768}
        initial={32768}
        unit="tokens"
        onCommit={onCommit}
        onDraft={onDraft}
        onProblem={onProblem}
      />
    </div>
  )
  return { box: screen.getByRole('textbox', { name: 'Size' }), onCommit, onDraft, onProblem, parentKey }
}

describe('WholeNumberInput', () => {
  it.each([
    ['12a', '32768'],
    ['1,024', '32768'],
    ['-5', '32768'],
    ['12.5', '32768'],
    [' 4096 ', '4096']
  ])('typing %j leaves %j', (typed, shown) => {
    const { box } = setup()

    fireEvent.change(box, { target: { value: typed } })

    expect(box).toHaveValue(shown)
  })

  it('turns a number past the maximum into the maximum, and never reports a larger one', () => {
    const { box, onDraft } = setup()

    fireEvent.change(box, { target: { value: '99999' } })

    expect(box).toHaveValue('40960')
    expect(onDraft).toHaveBeenLastCalledWith(40960)
    expect(onDraft).not.toHaveBeenCalledWith(99999)
  })

  it('refuses a number below the minimum on Enter, and the next edit clears the problem', () => {
    const { box, onCommit, onProblem } = setup()

    fireEvent.change(box, { target: { value: '1000' } })
    fireEvent.keyDown(box, { key: 'Enter' })

    expect(onCommit).not.toHaveBeenCalled()
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(onProblem).toHaveBeenLastCalledWith('At least 2,048')
    fireEvent.change(box, { target: { value: '10000' } })
    expect(onProblem).toHaveBeenLastCalledWith(undefined)
    expect(box).not.toHaveAttribute('aria-invalid')
  })

  it('says so when it lowers a number to the maximum, without calling it invalid', () => {
    const { box, onProblem } = setup()

    fireEvent.change(box, { target: { value: '99999' } })

    expect(onProblem).toHaveBeenLastCalledWith('At most 40,960')
    expect(box).not.toHaveAttribute('aria-invalid')
  })

  it('has no note for the maximum itself', () => {
    const { box, onProblem } = setup()

    fireEvent.change(box, { target: { value: '40960' } })

    expect(onProblem).toHaveBeenLastCalledWith(undefined)
  })

  it.each([
    ['the next change', (box: HTMLElement) => fireEvent.change(box, { target: { value: '5000' } })],
    ['Escape', (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Escape' })],
    ['Enter', (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Enter' })]
  ])('clears that note with %s', (_, act) => {
    const { box, onProblem } = setup()
    fireEvent.change(box, { target: { value: '99999' } })

    act(box)

    expect(onProblem).toHaveBeenLastCalledWith(undefined)
  })

  it('reports nothing when an untouched box is left', () => {
    const { box, onProblem } = setup()

    fireEvent.blur(box)

    expect(onProblem).not.toHaveBeenCalled()
  })

  it('shows the starting number again when emptied and left, saving nothing', () => {
    const { box, onCommit } = setup()

    fireEvent.change(box, { target: { value: '' } })
    fireEvent.blur(box)

    expect(box).toHaveValue('32768')
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('undoes the typing on Escape without the parent seeing the key', () => {
    const { box, parentKey } = setup()

    fireEvent.change(box, { target: { value: '5000' } })
    fireEvent.keyDown(box, { key: 'Escape' })

    expect(box).toHaveValue('32768')
    expect(parentKey).not.toHaveBeenCalled()
  })

  it('starts focused with the whole number selected on selectOnMount', () => {
    render(
      <WholeNumberInput
        label="Size"
        min={2048}
        max={40960}
        stored={undefined}
        initial={16384}
        unit="tokens"
        selectOnMount
        onCommit={vi.fn()}
      />
    )

    const box = screen.getByRole('textbox', { name: 'Size' }) as HTMLInputElement
    expect(box).toHaveFocus()
    expect(box.selectionStart).toBe(0)
    expect(box.selectionEnd).toBe(5)
  })

  it('keeps the number it started with when initial changes, so an untouched box saves nothing on blur', () => {
    const onCommit = vi.fn()
    const box = (initial: number): React.JSX.Element => (
      <WholeNumberInput
        label="Size"
        min={2048}
        max={40960}
        stored={undefined}
        initial={initial}
        unit="tokens"
        onCommit={onCommit}
      />
    )
    const { rerender } = render(box(16384))

    rerender(box(32768))
    const input = screen.getByRole('textbox', { name: 'Size' })
    fireEvent.blur(input)

    expect(input).toHaveValue('16384')
    expect(onCommit).not.toHaveBeenCalled()
  })
})
