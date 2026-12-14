import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Pager } from '@app/features/models/Pager'

describe('Pager', () => {
  it('shows nothing for one page', () => {
    render(<Pager page={0} pages={1} text="1–3 of 3" onPage={() => {}} />)

    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument()
  })

  it('disables Previous on the first page, and Next asks for the following one', () => {
    const onPage = vi.fn()
    render(<Pager page={0} pages={2} text="1–5 of 9" onPage={onPage} />)

    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()
    expect(screen.getByText('1–5 of 9')).toHaveAttribute('aria-live', 'polite')
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))

    expect(onPage).toHaveBeenCalledWith(1)
  })

  it('hands the focus to Previous when Next turns disabled', () => {
    const { rerender } = render(<Pager page={0} pages={2} text="1–5 of 9" onPage={() => {}} />)
    const next = screen.getByRole('button', { name: 'Next page' })
    next.focus()
    fireEvent.click(next)

    rerender(<Pager page={1} pages={2} text="6–9 of 9" onPage={() => {}} />)

    expect(screen.getByRole('button', { name: 'Previous page' })).toHaveFocus()
  })

  it('keeps the focus on Next while more pages follow', () => {
    const { rerender } = render(<Pager page={0} pages={3} text="1–5 of 12" onPage={() => {}} />)
    const next = screen.getByRole('button', { name: 'Next page' })
    next.focus()
    fireEvent.click(next)

    rerender(<Pager page={1} pages={3} text="6–10 of 12" onPage={() => {}} />)

    expect(screen.getByRole('button', { name: 'Next page' })).toHaveFocus()
  })

  it('keeps the focus on a busy Next, marks it disabled and does nothing when it is pressed', () => {
    const onPage = vi.fn()
    render(<Pager page={0} pages={3} text="Page 1" busy onPage={onPage} />)
    const next = screen.getByRole('button', { name: 'Next page' })
    next.focus()

    fireEvent.click(next)

    expect(next).toHaveFocus()
    expect(next).toHaveAttribute('aria-disabled', 'true')
    expect(onPage).not.toHaveBeenCalled()
  })

  it('still lets Previous go back while Next is busy', () => {
    const onPage = vi.fn()
    render(<Pager page={1} pages={3} text="Page 2" busy onPage={onPage} />)

    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }))

    expect(onPage).toHaveBeenCalledWith(0)
  })
})
