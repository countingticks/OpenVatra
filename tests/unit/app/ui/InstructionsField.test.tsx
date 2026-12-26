import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { InstructionsField } from '@app/ui/InstructionsField'

const field = (): HTMLTextAreaElement => screen.getByRole('textbox')

function type(text: string): void {
  fireEvent.focus(field())
  fireEvent.change(field(), { target: { value: text } })
}

describe('InstructionsField', () => {
  it('commits once on blur after a change, and not on a blur without one', () => {
    const onCommit = vi.fn()
    render(<InstructionsField id="i" value="Be brief" onCommit={onCommit} />)

    fireEvent.focus(field())
    fireEvent.blur(field())
    expect(onCommit).not.toHaveBeenCalled()

    type('Be brief, in Romanian')
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.blur(field())
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('Be brief, in Romanian')
  })

  it('hands over what was typed when it is taken away without a blur, and nothing twice', () => {
    const onCommit = vi.fn()
    const first = render(<InstructionsField id="i" value="Be brief" onCommit={onCommit} />)
    type('Be kind')
    first.unmount()
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('Be kind')

    onCommit.mockClear()
    const second = render(<InstructionsField id="i" value="Be brief" onCommit={onCommit} />)
    type('Be kind')
    fireEvent.blur(field())
    second.unmount()
    expect(onCommit).toHaveBeenCalledOnce()
  })

  it('shows its counter only past 3,500 characters', () => {
    render(<InstructionsField id="i" value="" onCommit={vi.fn()} />)

    type('a'.repeat(3500))
    expect(screen.queryByText(/ \/ 4,000/)).not.toBeInTheDocument()

    type('a'.repeat(3501))
    expect(screen.getByText('3,501 / 4,000')).toBeInTheDocument()
  })
})
