// The short messages at the top of the chat (MessageRegion shows them). Kept here and not in the Redux store: `ui` may
// not import that, and a message's action is a function.
import { useSyncExternalStore } from 'react'

interface Action {
  label: string
  run(): void
}

export interface Message {
  id: number
  text: string
  error: boolean
  action?: Action
  /** What it is about: the next one about the same takes its place. */
  about?: string
  /** How long it is shown. */
  ms: number
  /** Goes up when the same text comes again and the time starts anew. */
  round: number
  /** Closed, and fading out. */
  leaving: boolean
}

const most = 3
const fadeMs = 100

let messages: readonly Message[] = []
let held: number | null = null
let lastId = 0
const listeners = new Set<() => void>()

function change(next: readonly Message[]): void {
  messages = next
  listeners.forEach((listener) => listener())
}

/** Nothing goes while one is held: what the hand or the eye is on would move. */
function cutToNewest(): void {
  if (held !== null) return
  const staying = messages.filter((message) => !message.leaving)
  staying.slice(0, -most).forEach((message) => closeMessage(message.id))
}

export function showMessage({
  text,
  error = false,
  action,
  about
}: {
  text: string
  error?: boolean
  action?: Action
  about?: string
}): void {
  const same = messages.find(
    (message) =>
      !message.leaving && (message.text === text || (about !== undefined && message.about === about))
  )
  const message: Message = {
    id: same?.id ?? ++lastId,
    text,
    error,
    action,
    about,
    ms: error ? 10_000 : 5000,
    round: same ? same.round + 1 : 0,
    leaving: false
  }
  // Last, also when it is there already: over a dialog only the newest shows.
  change([...messages.filter((other) => other !== same), message])
  cutToNewest()
}

export function closeMessage(id: number): void {
  if (!messages.some((message) => message.id === id && !message.leaving)) return
  change(messages.map((message) => (message.id === id ? { ...message, leaving: true } : message)))
  // A timer, not `animationend`: it ends the same way with animations off.
  setTimeout(() => change(messages.filter((message) => message.id !== id)), fadeMs)
}

/** The message under the mouse or with the focus; null lets them go on. */
export function holdMessages(id: number | null): void {
  held = id
  cutToNewest()
}

/** For tests. */
export function clearMessages(): void {
  held = null
  change([])
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMessages(): readonly Message[] {
  return useSyncExternalStore(subscribe, () => messages)
}
