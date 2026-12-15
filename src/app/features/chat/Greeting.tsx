import { useEffect, useRef, useState } from 'react'
import { useListChatsQuery } from '@app/core/generated'
import { usePlatform } from '@app/platform/usePlatform'
import { pickGreeting } from './greetings'

const storageKey = 'chat.greeting'
// Core may still be starting, or failing: greet without knowing the chats rather than not at all.
const waitMs = 2000

/** The new chat page's h1. Picks one line per mount, once the chat list is known or 2 s have passed. */
export function Greeting({ ref }: { ref?: React.Ref<HTMLHeadingElement> }): React.JSX.Element | null {
  const { storage } = usePlatform()
  const { data } = useListChatsQuery({})
  const [waited, setWaited] = useState(false)
  const [line, setLine] = useState<string | null>(null)
  const picked = useRef(false)
  const ready = data !== undefined || waited

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), waitMs)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (picked.current || !ready) return
    picked.current = true
    const next = pickGreeting({
      now: new Date(),
      lastChatAt:
        data === undefined
          ? undefined
          : data.chats.reduce<number | null>(
              (latest, chat) => (latest === null ? chat.updatedAt : Math.max(latest, chat.updatedAt)),
              null
            ),
      online: navigator.onLine,
      previous: storage.get(storageKey),
      random: Math.random
    })
    storage.set(storageKey, next)
    setLine(next)
  }, [ready, data, storage])

  if (line === null) return null
  return (
    <h1
      ref={ref}
      className="text-balance text-center font-serif text-[38px] leading-[1.2] font-[330] tracking-[-0.01em]"
    >
      {line}
    </h1>
  )
}
