// What Ember watches while idle: the mouse, and the text cursor for a moment after typing. No timers, only
// timestamps, so a stopped Ember costs nothing.
import type { Look } from './animation'

/** Eyes sit at two thirds of Ember's height. */
const eyeLevel = 0.66
/** Closer than this the eyes stay straight. */
const deadZone = 18
const sideShare = 0.38
const upDownShare = 0.5
/** How long the eyes stay on the text cursor after a key. */
const typingMs = 1500

/** Which way to look from an Ember at `box` to `point`, both in window pixels. */
export function lookToward(box: DOMRect, point: { x: number; y: number }): Look {
  const across = point.x - (box.x + box.width / 2)
  const down = point.y - (box.y + box.height * eyeLevel)
  const distance = Math.hypot(across, down)
  if (distance < deadZone) return [0, 0]
  return [
    Math.abs(across) > sideShare * distance ? (Math.sign(across) as -1 | 1) : 0,
    Math.abs(down) > upDownShare * distance ? (Math.sign(down) as -1 | 1) : 0
  ]
}

export interface Attention {
  look(box: DOMRect): Look
  /** ms since the user last moved the mouse or pressed a key, or since `rested()`. */
  idleMs(): number
  /** Starts the count again. */
  rested(): void
  stop(): void
}

type Field = HTMLTextAreaElement | HTMLInputElement

/** Where the text cursor of `field` is, roughly: the end of its last line, wrapped at the field's width. */
function cursorPoint(field: Field): { x: number; y: number } {
  const rect = field.getBoundingClientRect()
  const measuring = document.createElement('canvas').getContext('2d')
  if (!measuring || rect.width === 0) return { x: rect.left, y: rect.bottom }
  measuring.font = getComputedStyle(field).font
  const before = field.value.slice(0, field.selectionEnd ?? 0)
  const line = before.slice(before.lastIndexOf('\n') + 1)
  return { x: rect.left + (measuring.measureText(line).width % rect.width), y: rect.bottom }
}

const isField = (target: EventTarget | null): target is Field =>
  target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement

/** Listens on the window. `onActivity`: each real mouse move and key. */
export function watchUser(onActivity: () => void): Attention {
  let lastActivity = performance.now()
  let mouse: { x: number; y: number } | null = null
  let placed = false
  let typed: { field: Field; at: number } | null = null

  const active = (): void => {
    lastActivity = performance.now()
    onActivity()
  }
  const onMove = (event: MouseEvent): void => {
    // Chromium sends a move by itself when the page changes under a resting mouse; it is not the user.
    if (mouse && mouse.x === event.clientX && mouse.y === event.clientY) return
    mouse = { x: event.clientX, y: event.clientY }
    // The first one only says where the mouse rests (it may be that same automatic move).
    if (!placed) {
      placed = true
      return
    }
    active()
  }
  const onInput = (event: Event): void => {
    if (isField(event.target) && event.target.selectionEnd !== null) {
      typed = { field: event.target, at: performance.now() }
    }
  }
  const onLeave = (): void => {
    mouse = null
  }
  const root = document.documentElement
  window.addEventListener('keydown', active)
  window.addEventListener('mousemove', onMove)
  window.addEventListener('input', onInput)
  root.addEventListener('mouseleave', onLeave)

  return {
    look(box) {
      if (typed && typed.field.isConnected && performance.now() - typed.at < typingMs) {
        return lookToward(box, cursorPoint(typed.field))
      }
      return mouse ? lookToward(box, mouse) : [0, 0]
    },
    idleMs: () => performance.now() - lastActivity,
    rested() {
      lastActivity = performance.now()
    },
    stop() {
      window.removeEventListener('keydown', active)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('input', onInput)
      root.removeEventListener('mouseleave', onLeave)
    }
  }
}
