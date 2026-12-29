import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { CircleAlert, X } from 'lucide-react'
import { cn } from '@app/lib/utils'
import { Button } from './button'
import { closeMessage, holdMessages, useMessages, type Message } from './messages'
import { useTopTaken } from './topTaken'

function onVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

/** Closes each message once it has run for its time. One that stops running keeps what was left. */
function useMessageTimes(running: readonly Message[]): void {
  // By the message itself: it is a new object when its time starts anew.
  const left = useRef(new WeakMap<Message, number>())
  useEffect(() => {
    const kept = left.current
    const started = performance.now()
    const timers = running.map((message) =>
      setTimeout(() => closeMessage(message.id), kept.get(message) ?? message.ms)
    )
    return () => {
      timers.forEach(clearTimeout)
      const passed = performance.now() - started
      running.forEach((message) => kept.set(message, (kept.get(message) ?? message.ms) - passed))
    }
  }, [running])
}

/**
 * Where the app's short messages stand: at the top of the chat, or over what lies there. Always in the page, in one
 * place of the tree, so a message keeps its focus and its time when only its place on screen changes.
 */
export function MessageRegion({ expanded }: { expanded: boolean }): React.JSX.Element {
  const messages = useMessages()
  const { dialog, find } = useTopTaken()
  const hidden = useSyncExternalStore(onVisibility, () => document.hidden)
  const region = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState<number | null>(null)
  const [hovered, setHovered] = useState<number | null>(null)
  /** Where the focus was before it came here. */
  const origin = useRef<HTMLElement | null>(null)

  const ifHere = (id: number | null): number | null =>
    messages.some((message) => message.id === id && !message.leaving) ? id : null
  const held = ifHere(focused) ?? ifHere(hovered)
  // There is room for one only.
  const single = expanded || dialog

  const drawn = useMemo(() => {
    if (!single) return messages
    const staying = messages.filter((message) => !message.leaving)
    return [staying.find((message) => message.id === held) ?? staying.at(-1) ?? messages.at(-1)].filter(
      (message) => message !== undefined
    )
  }, [messages, single, held])
  const running = useMemo(
    () => (held !== null || hidden ? [] : drawn.filter((message) => !message.leaving)),
    [drawn, held, hidden]
  )
  useMessageTimes(running)

  useLayoutEffect(() => {
    holdMessages(held)
    return () => holdMessages(null)
  }, [held])

  const newest = drawn.findLast((message) => !message.leaving)?.id
  useEffect(() => {
    if (newest === undefined) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'F6' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
      event.preventDefault()
      // The first button is its action, or its × when it has none.
      region.current?.querySelector<HTMLElement>(`[data-message="${newest}"] button`)?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [newest])

  /** The focus goes back first, so a dialog the action opens returns it to the right place. */
  const finish = (message: Message, then?: () => void): void => {
    if (origin.current?.isConnected) origin.current.focus()
    closeMessage(message.id)
    then?.()
  }

  return (
    <div
      ref={region}
      role="status"
      // Written out: Base UI hides everything behind a dialog from screen readers, but for what has it.
      aria-live="polite"
      aria-atomic="false"
      aria-label="Messages"
      className={cn(
        'pointer-events-none inset-x-0 mx-auto flex w-fit max-w-[min(400px,calc(100%-24px))] flex-col gap-1.5',
        dialog
          ? 'fixed top-1.5 z-[60]'
          : expanded
            ? // The two rows of the side panel, up to 4 px above its page.
              'absolute top-0 z-[21] h-[74px] justify-end'
            : find
              ? 'absolute top-[90px] z-[19]'
              : 'absolute top-12 z-[19]'
      )}
    >
      {drawn.map((message) => (
        // Esc belongs to the message as a whole, whichever of its buttons has the focus.
        <div
          key={message.id}
          data-message={message.id}
          role={message.error ? 'alert' : undefined}
          inert={message.leaving}
          onMouseEnter={() => setHovered(message.id)}
          onMouseLeave={() => setHovered(null)}
          onFocus={(event) => {
            if (ifHere(focused) === null) {
              origin.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null
            }
            setFocused(message.id)
          }}
          onBlur={(event) => {
            // Still the page's focused element: only the window lost the focus.
            if (event.currentTarget.contains(document.activeElement)) return
            if (!region.current?.contains(event.relatedTarget)) setFocused(null)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            // Or the dialog behind it would close too.
            event.stopPropagation()
            finish(message)
          }}
          className={cn(
            'pointer-events-auto flex items-start gap-1.5 rounded-lg border border-border-strong bg-popover p-1 pl-3 text-[13px] text-popover-foreground shadow-md duration-100 select-text [-webkit-app-region:no-drag]',
            message.leaving ? 'animate-out fade-out-0 [animation-fill-mode:forwards]' : 'animate-in fade-in-0'
          )}
        >
          {message.error && <CircleAlert aria-hidden className="mt-1 size-4 shrink-0 text-destructive" />}
          <p
            // New when the same text comes again, so a screen reader says it again.
            key={message.round}
            onMouseEnter={(event) => {
              const text = event.currentTarget
              text.title = text.scrollHeight > text.clientHeight ? message.text : ''
            }}
            className="line-clamp-3 min-w-0 flex-1 py-[3px] leading-[18px] wrap-anywhere"
          >
            {message.text}
          </p>
          {message.action && (
            <Button variant="outline" size="xs" onClick={() => finish(message, message.action?.run)}>
              {message.action.label}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Close message"
            className="text-muted-foreground"
            onClick={() => finish(message)}
          >
            <X aria-hidden />
          </Button>
        </div>
      ))}
    </div>
  )
}
