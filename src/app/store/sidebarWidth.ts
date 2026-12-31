// The width the user wants for the sidebar, in px, and how it is kept. Pure.

export const sidebarMin = 200
export const sidebarMax = 400
export const usualSidebarWidth = 224
/** Its key in the host's storage. */
export const sidebarWidthKey = 'sidebar.width'

/** The stored width, brought into its limits; null (the usual one) when nothing readable is stored. */
export function parseSidebarWidth(text: string | null): number | null {
  if (text === null || text.trim() === '') return null
  const width = Number(text)
  if (!Number.isFinite(width)) return null
  return Math.max(sidebarMin, Math.min(sidebarMax, Math.round(width)))
}
