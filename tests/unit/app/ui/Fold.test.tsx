import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Fold } from '@app/ui/Fold'

describe('Fold', () => {
  it('keeps its content out of the page while closed', () => {
    render(<Fold open={false}>Hidden words</Fold>)

    expect(screen.queryByText('Hidden words')).toBeNull()
  })

  it('shows its content when opened and removes it once closed again', async () => {
    const { rerender } = render(<Fold open={false}>Hidden words</Fold>)

    rerender(<Fold open>Hidden words</Fold>)
    expect(await screen.findByText('Hidden words')).toBeInTheDocument()

    rerender(<Fold open={false}>{null}</Fold>)
    // Base UI removes the panel after its transition.
    await vi.waitFor(() => expect(screen.queryByText('Hidden words')).toBeNull())
  })
})
