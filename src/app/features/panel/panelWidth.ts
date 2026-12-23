// How the window's width is shared between sidebar, chat and panel, in px. Pure.

/** The least width of the chat beside the panel. */
export const chatMin = 400
export const panelMin = 360
/** The sidebar's w-56. */
export const sidebarWidth = 224

/** Sidebar, chat and panel don't all fit: the sidebar gives way, never the chat. */
export function yieldsSidebar(windowWidth: number): boolean {
  return windowWidth < sidebarWidth + chatMin + panelMin
}

/** The panel's width: what the user wanted, or half of the room, as far as the chat keeps its own. */
export function panelWidth(room: number, wanted: number | null): number {
  return Math.max(panelMin, Math.min(room - chatMin, wanted ?? Math.round(room / 2)))
}
