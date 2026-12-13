import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CountingNumber } from '@app/ui/CountingNumber'
import { applyMotion } from '@app/ui/motion'

const whole = (value: number): string => String(Math.round(value))

describe('CountingNumber', () => {
  it('counts from where it stands to a new value', async () => {
    const { rerender } = render(<CountingNumber value={100} format={whole} />)
    expect(screen.getByText('100')).toBeInTheDocument()

    rerender(<CountingNumber value={200} format={whole} />)

    expect(screen.getByText('100')).toBeInTheDocument()
    expect(await screen.findByText('200')).toBeInTheDocument()
  })

  it('shows the value at once with reduced motion', () => {
    applyMotion(true)
    render(<CountingNumber value={200} from={100} format={whole} />)

    expect(screen.getByText('200')).toBeInTheDocument()
  })
})
