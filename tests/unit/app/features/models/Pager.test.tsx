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
})
