// Whether a page may open a window now: once for each press of the mouse or a key in it, within a second.

export interface PopupTurn {
  /** An input event of the page, by its Electron type. */
  input(type: string): void
  /** Uses the turn up; false when there is none. */
  take(): boolean
}

const turnMs = 1000
const presses = new Set(['mouseDown', 'rawKeyDown', 'gestureTap'])

export function createPopupTurn(now: () => number): PopupTurn {
  /** When the second started; null without a turn. It stays after the second is over: a release may start it anew. */
  let since: number | null = null
  let mouseHeld = false

  return {
    input(type) {
      if (presses.has(type)) {
        since = now()
        if (type === 'mouseDown') mouseHeld = true
      } else if (type === 'mouseUp') {
        // A link opens at the release, which can come long after the press.
        if (mouseHeld && since !== null) since = now()
        mouseHeld = false
      }
    },
    take() {
      if (since === null || now() - since > turnMs) return false
      since = null
      return true
    }
  }
}
