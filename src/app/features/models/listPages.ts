/** The pager's height, which a page that needs one gives up. */
const pagerHeight = 36

/** Rows a page of the given room holds; never under 3. `more`: rows are still to come, so a pager is needed. */
export function rowsThatFit(room: number, rowHeight: number, total: number, more: boolean): number {
  if (!more && total * rowHeight <= room) return Math.max(3, total)
  return Math.max(3, Math.floor((room - pagerHeight) / rowHeight))
}
