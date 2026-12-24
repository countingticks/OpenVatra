// The web pages of the side panel, as main tells the UI about them.

/** In the window's own pixels, from its top left corner. */
export interface PageRect {
  x: number
  y: number
  width: number
  height: number
}

export type PageFailure = 'unreachable' | 'local' | 'certificate' | 'file' | 'crashed'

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
