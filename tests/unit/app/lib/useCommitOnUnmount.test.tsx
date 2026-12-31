import { fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useCommitOnUnmount } from '@app/lib/useCommitOnUnmount'

/** A text box that notes what is typed, and nothing once it is left. */
function Box({ commit }: { commit: (text: string) => void }): React.JSX.Element {
  const note = useCommitOnUnmount(commit)
  return <input aria-label="Text" onChange={(event) => note(event.target.value)} onBlur={() => note(null)} />
}

const type = (value: string): void =>
  void fireEvent.change(screen.getByRole('textbox'), { target: { value } })

describe('useCommitOnUnmount', () => {
  it('hands over the last text to the commit of the last render when taken away', () => {
    const first = vi.fn()
    const last = vi.fn()
    const view = render(<Box commit={first} />)
    type('a')
    type('ab')
    view.rerender(<Box commit={last} />)

    view.unmount()

    expect(last).toHaveBeenCalledExactlyOnceWith('ab')
    expect(first).not.toHaveBeenCalled()
  })

  it('calls nothing after the text was noted as dealt with', () => {
    const commit = vi.fn()
    const view = render(<Box commit={commit} />)
    type('a')
    fireEvent.blur(screen.getByRole('textbox'))

    view.unmount()

    expect(commit).not.toHaveBeenCalled()
  })

  it('calls nothing at mount under StrictMode, and once at unmount', () => {
    const commit = vi.fn()
    const view = render(
      <StrictMode>
        <Box commit={commit} />
      </StrictMode>
    )
    expect(commit).not.toHaveBeenCalled()
    type('a')

    view.unmount()

    expect(commit).toHaveBeenCalledExactlyOnceWith('a')
  })
})
