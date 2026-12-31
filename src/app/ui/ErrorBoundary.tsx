import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@app/ui/button'

interface ErrorBoundaryProps {
  children: ReactNode
  /** Where the window is: once a page has failed, going elsewhere tries again. Left out, only the button does. */
  place?: unknown
  /** Shown instead of the page's message, by a part of the window that has its own. */
  fallback?: ReactNode
  /** Called for each error caught, once it is logged. */
  onError?: () => void
}

interface ErrorBoundaryState {
  failed: boolean
}

/**
 * Keeps one broken page from blanking the whole window: without it, an error while rendering unmounts everything,
 * sidebar included. A class because React only offers this for class components.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Main copies the page's console errors into main.log, so this ends up in the log file.
    console.error('A page failed to render', error, info.componentStack)
    this.props.onError?.()
  }

  componentDidUpdate(previous: ErrorBoundaryProps, previousState: ErrorBoundaryState): void {
    // Not in the update that failed: going to a broken page would render it twice.
    if (previousState.failed && this.state.failed && previous.place !== this.props.place) {
      this.setState({ failed: false })
    }
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    if (this.props.fallback !== undefined) return this.props.fallback
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <h1 className="text-xl font-semibold tracking-tight">Something went wrong here</h1>
        <p className="max-w-sm text-muted-foreground">
          This page couldn&apos;t be shown. The rest of the app still works, and the details are in the log
          file.
        </p>
        <Button variant="outline" onClick={() => this.setState({ failed: false })}>
          Try again
        </Button>
      </div>
    )
  }
}
