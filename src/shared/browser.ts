// The web pages of the side panel, as main tells the UI about them.

/** In the window's own pixels, from its top left corner. */
export interface PageRect {
  x: number
  y: number
  width: number
  height: number
}

const pageFailures = ['unreachable', 'local', 'certificate', 'file', 'crashed'] as const
export type PageFailure = (typeof pageFailures)[number]

export interface PageState {
  tab: number
  /** Of the page that is really there, or of the one that failed; '' before the first. As shownAddress gives it. */
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  failure: PageFailure | null
}

/** A window a page asked for: `tab` is the page's own. */
export interface NewTab {
  tab: number
  url: string
}

/** One of the app's shortcuts, pressed while a page had the focus. */
export interface AppShortcut {
  key: string
  ctrl: boolean
  shift: boolean
  alt: boolean
}

// The checks of what crossed a process boundary; the preload uses them, so the UI only ever sees well-formed values.

export function isPageState(value: unknown): value is PageState {
  if (typeof value !== 'object' || value === null) return false
  const { tab, url, title, loading, canGoBack, canGoForward, failure } = value as Record<string, unknown>
  return (
    typeof tab === 'number' &&
    typeof url === 'string' &&
    typeof title === 'string' &&
    typeof loading === 'boolean' &&
    typeof canGoBack === 'boolean' &&
    typeof canGoForward === 'boolean' &&
    (failure === null || pageFailures.some((known) => known === failure))
  )
}

export function isNewTab(value: unknown): value is NewTab {
  if (typeof value !== 'object' || value === null) return false
  const { tab, url } = value as Record<string, unknown>
  return typeof tab === 'number' && typeof url === 'string'
}

export function isAppShortcut(value: unknown): value is AppShortcut {
  if (typeof value !== 'object' || value === null) return false
  const { key, ctrl, shift, alt } = value as Record<string, unknown>
  return (
    typeof key === 'string' &&
    typeof ctrl === 'boolean' &&
    typeof shift === 'boolean' &&
    typeof alt === 'boolean'
  )
}
