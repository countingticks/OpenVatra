import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '@app/ui/ErrorBoundary'

let broken = true
function Page(): React.JSX.Element {
  if (broken) throw new Error('page broke')
  return <p>Page content</p>
}

beforeEach(() => {
  broken = true
  // React reports caught render errors to the console; keep the test output readable.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ErrorBoundary', () => {
  it('shows a short message instead of a blank window when a page fails', () => {
    render(<ErrorBoundary place="a">{<Page />}</ErrorBoundary>)

    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong here')
  })

  it('logs what failed, so it ends up in main.log', () => {
    render(<ErrorBoundary place="a">{<Page />}</ErrorBoundary>)

    expect(console.error).toHaveBeenCalledWith(
      'A page failed to render',
      expect.objectContaining({ message: 'page broke' }),
      expect.any(String)
    )
  })

  it('tries the page again on request', () => {
    render(<ErrorBoundary place="a">{<Page />}</ErrorBoundary>)

    broken = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(screen.getByText('Page content')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows its content untouched when nothing fails', () => {
    broken = false
    render(<ErrorBoundary place="a">{<Page />}</ErrorBoundary>)

    expect(screen.getByText('Page content')).toBeInTheDocument()
  })

  it('tries the page again once the window goes elsewhere', () => {
    const { rerender } = render(<ErrorBoundary place="a">{<Page />}</ErrorBoundary>)

    broken = false
    rerender(<ErrorBoundary place="b">{<Page />}</ErrorBoundary>)

    expect(screen.getByText('Page content')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the message while the window stays where it is', () => {
    const { rerender } = render(<ErrorBoundary place="a">{<Page />}</ErrorBoundary>)

    broken = false
    rerender(<ErrorBoundary place="a">{<Page />}</ErrorBoundary>)

    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong here')
  })

  it('shows the fallback instead of its message, and its content again elsewhere', () => {
    const fallback = <p>Own message</p>
    const { rerender } = render(
      <ErrorBoundary place="a" fallback={fallback}>
        <Page />
      </ErrorBoundary>
    )

    expect(screen.getByText('Own message')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    broken = false
    rerender(
      <ErrorBoundary place="b" fallback={fallback}>
        <Page />
      </ErrorBoundary>
    )

    expect(screen.getByText('Page content')).toBeInTheDocument()
    expect(screen.queryByText('Own message')).not.toBeInTheDocument()
  })

  it('tells onError once for each failure it catches', () => {
    const onError = vi.fn()
    const { rerender } = render(
      <ErrorBoundary place="a" onError={onError}>
        <Page />
      </ErrorBoundary>
    )
    expect(onError).toHaveBeenCalledTimes(1)

    rerender(
      <ErrorBoundary place="b" onError={onError}>
        <Page />
      </ErrorBoundary>
    )

    expect(onError).toHaveBeenCalledTimes(2)
  })

  it('never tells onError while nothing fails', () => {
    broken = false
    const onError = vi.fn()
    const { rerender } = render(
      <ErrorBoundary place="a" onError={onError}>
        <Page />
      </ErrorBoundary>
    )

    rerender(
      <ErrorBoundary place="b" onError={onError}>
        <Page />
      </ErrorBoundary>
    )

    expect(onError).not.toHaveBeenCalled()
  })

  it('leaves a page that works as it was when the window goes elsewhere', () => {
    broken = false
    const page = <input aria-label="Draft" />
    const { rerender } = render(<ErrorBoundary place="a">{page}</ErrorBoundary>)
    fireEvent.change(screen.getByRole('textbox', { name: 'Draft' }), { target: { value: 'kept' } })

    rerender(<ErrorBoundary place="b">{page}</ErrorBoundary>)

    expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue('kept')
  })
})
