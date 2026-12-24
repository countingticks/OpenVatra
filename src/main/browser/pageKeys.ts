// The key presses in a web page that aren't the page's: what a browser does with them, and the app's own shortcuts.
import type { Input } from 'electron'
import type { AppShortcut } from '../../shared/browser'
import { tabIds } from '../../shared/settings'

export type PageKey = { page: 'back' | 'forward' | 'reload' } | { app: AppShortcut } | null

const pageKeys = new Map<string, 'back' | 'forward' | 'reload'>([
  ['alt+arrowleft', 'back'],
  ['alt+arrowright', 'forward'],
  ['f5', 'reload'],
  ['ctrl+r', 'reload']
])

/** The shortcuts the app listens for (src/app/shell, features/panel, features/chat). */
const appKeys = new Set([
  ...['k', 'n', ',', 'w', 'q', 'b', 'f', 'l'].map((key) => `ctrl+${key}`),
  ...tabIds.map((_id, index) => `ctrl+${index + 1}`),
  'ctrl+shift+b',
  ...['f', 'e', 'v', 'g', 'h'].map((key) => `alt+${key}`)
])

/** What a key press in a page means besides the page's own use of it; null: it is the page's. */
export function pageKey({
  type,
  key,
  control,
  shift,
  alt,
  meta
}: Pick<Input, 'type' | 'key' | 'control' | 'shift' | 'alt' | 'meta'>): PageKey {
  // Ctrl and Alt together is AltGr, which types letters on many keyboards; none of the names below has both.
  if (type !== 'keyDown' || meta) return null
  const name = `${control ? 'ctrl+' : ''}${shift ? 'shift+' : ''}${alt ? 'alt+' : ''}${key.toLowerCase()}`
  const page = pageKeys.get(name)
  if (page) return { page }
  return appKeys.has(name) ? { app: { key, ctrl: control, shift, alt } } : null
}
