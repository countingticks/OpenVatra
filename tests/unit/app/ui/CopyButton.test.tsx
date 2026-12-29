import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CopyButton } from '@app/ui/CopyButton'
import { MessageRegion } from '@app/ui/MessageRegion'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CopyButton', () => {
  it('says when it could not copy, and does not say "Copied"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }
    })
    render(
      <>
        <CopyButton text="hello" label="Copy code" />
        <MessageRegion expanded={false} />
      </>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't copy")
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument()
  })
})
