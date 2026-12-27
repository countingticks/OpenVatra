export type MenuSide = 'above' | 'below'

/** Heights and places in px of the window. */
export interface MenuPlace {
  side: MenuSide
  maxHeight: number
  shown: boolean
}

export const menuMaxHeight = 278
/** The title row's height (h-10), which the menu stays under. */
export const titleRow = 40

/** Between the menu and the field. */
const gap = 8
/** Left free under a menu that is below the field. */
const bottomMargin = 12
/** The height of a menu of one row: less shows nothing. */
const oneRow = 42

/** Where a menu stands beside a field that scrolls with the chat. */
export function menuPlace({
  field,
  viewBottom,
  windowHeight,
  wanted,
  side
}: {
  field: { top: number; bottom: number }
  /** The bottom of what the chat shows: the message box starts there. */
  viewBottom: number
  windowHeight: number
  /** The whole menu's height, at most `menuMaxHeight`. */
  wanted: number
  /** The side it has while open; null: it opens now. */
  side: MenuSide | null
}): MenuPlace {
  const above = field.top - titleRow - gap
  const below = windowHeight - field.bottom - gap - bottomMargin
  const chosen = side ?? (above >= wanted || above >= below ? 'above' : 'below')
  const maxHeight = Math.max(0, Math.min(menuMaxHeight, chosen === 'above' ? above : below))
  const inSight = field.bottom > titleRow && field.top < viewBottom
  return { side: chosen, maxHeight, shown: inSight && maxHeight >= oneRow }
}
