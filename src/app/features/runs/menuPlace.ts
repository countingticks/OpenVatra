export type MenuSide = 'above' | 'below'

/** What the menu stands beside, and on which side. */
export interface MenuSpot {
  by: 'field' | 'line'
  side: MenuSide
}

/** Heights and places in px of the window. */
export interface MenuPlace extends MenuSpot {
  maxHeight: number
  shown: boolean
}

export const menuMaxHeight = 278
/** The title row's height (h-10), which the menu stays under. */
export const titleRow = 40

/** Between the menu and what it stands beside, and left free over the title row and the message box. */
const gap = 8
/** The height of a menu of one row: less shows nothing. */
const oneRow = 42

interface Box {
  top: number
  bottom: number
}

/** Where a menu stands beside a field that scrolls with the chat, or beside the caret's line in a tall one. */
export function menuPlace({
  field,
  line,
  viewBottom,
  wanted,
  spot
}: {
  field: Box
  /** The caret's line; null when it can't be read. */
  line: Box | null
  /** The bottom of what the chat shows: the message box starts there. */
  viewBottom: number
  /** The whole menu's height, at most `menuMaxHeight`. */
  wanted: number
  /** The spot it has while open; null: it opens now. */
  spot: MenuSpot | null
}): MenuPlace {
  const boxOf = (by: MenuSpot['by']): Box => (by === 'line' && line ? line : field)
  const room = ({ by, side }: MenuSpot): number =>
    side === 'above' ? boxOf(by).top - titleRow - gap : viewBottom - boxOf(by).bottom - 2 * gap

  const last = line ? 'line' : 'field'
  const spots: MenuSpot[] = [
    ...(spot && (spot.by === 'field' || line) ? [spot] : []),
    { by: 'field', side: 'above' },
    { by: 'field', side: 'below' },
    { by: last, side: 'above' },
    { by: last, side: 'below' }
  ]
  let chosen = spots.find((candidate) => room(candidate) >= wanted)
  if (!chosen) {
    // The whole menu fits nowhere.
    if (spot?.by === last && room(spot) >= oneRow) chosen = spot
    else {
      const above: MenuSpot = { by: last, side: 'above' }
      const below: MenuSpot = { by: last, side: 'below' }
      chosen = room(above) >= room(below) ? above : below
    }
  }

  const maxHeight = Math.max(0, Math.min(menuMaxHeight, room(chosen)))
  const box = boxOf(chosen.by)
  const inSight = box.bottom > titleRow && box.top < viewBottom
  return { by: chosen.by, side: chosen.side, maxHeight, shown: inSight && maxHeight >= oneRow }
}
