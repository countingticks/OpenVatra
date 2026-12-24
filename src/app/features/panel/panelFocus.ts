// Where the focus goes when the panel opens and closes. Elements can't be kept in Redux, so what opened it is kept here.

/** The panel's content: what gets the focus when it opens. */
export const contentId = 'side-panel-content'
/** The tab row's button that expands and shrinks the panel. */
export const expandButtonId = 'side-panel-expand'
/** A web page's address. */
export const addressId = 'side-panel-address'

let opener: HTMLElement | null = null

/** Remembers what is about to open the panel; the page itself counts as nothing. */
export function rememberOpener(element: HTMLElement | null): void {
  opener = element === document.body ? null : element
}

/** Gives the focus back to what opened the panel, or to `fallback` when that is gone. The chat stays where it was read. */
export function returnFocus(fallback: HTMLElement | null): void {
  const target = opener?.isConnected ? opener : fallback
  opener = null
  target?.focus({ preventScroll: true })
  // It is there but takes no focus, as a chat in the hidden sidebar.
  if (document.activeElement !== target) fallback?.focus()
}

export function focusContent(): void {
  document.getElementById(contentId)?.focus({ preventScroll: true })
}

/** Selects the address of the shown web page, to type another. */
export function focusAddress(): void {
  const address = document.getElementById(addressId)
  if (!(address instanceof HTMLInputElement)) return
  address.focus({ preventScroll: true })
  address.select()
}

/** Nothing has the focus: the element that had it is gone. */
export function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body
}
