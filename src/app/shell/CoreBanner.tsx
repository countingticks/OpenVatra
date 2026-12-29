// The line along the bottom of the window while core, or its events, are away.
import { useEffect, useState } from 'react'
import { CircleAlert, LoaderCircle } from 'lucide-react'
import { selectStreamLive } from '@app/core/streamSlice'
import { useCoreState } from '@app/core/useCoreState'
import { capitalized } from '@app/lib/capitalized'
import { usePlatform } from '@app/platform/usePlatform'
import { useAppSelector } from '@app/store/hooks'
import { Button } from '@app/ui/button'
import { runAction } from './runAction'

// Longer than main waits before it starts a crashed core again, so that a short outage shows nothing.
const quietMs = 3000

/** Whether it has been so for `quietMs` without a break. */
function useLasting(so: boolean): boolean {
  const [due, setDue] = useState(false)
  useEffect(() => {
    if (!so) return
    const timer = setTimeout(() => setDue(true), quietMs)
    return () => {
      clearTimeout(timer)
      setDue(false)
    }
  }, [so])
  return so && due
}

export function CoreBanner(): React.JSX.Element {
  const { core } = usePlatform()
  const state = useCoreState()
  const live = useAppSelector(selectStreamLive)
  const here = state?.status === 'ready' && live
  const [wasHere, setWasHere] = useState(false)
  if (here && !wasHere) setWasHere(true)
  const away = useLasting(!here)
  // Main finds a crashed core some seconds late and calls it a problem for the second before it starts it again: red
  // only once it stays one.
  const stuck = useLasting(state?.status === 'problem')

  const reason = stuck && state?.status === 'problem' ? capitalized(state.reason) : null
  const text = reason ?? (wasHere ? 'Reconnecting…' : 'Starting…')

  return (
    // Always in the page: a screen reader says only what comes into a region that was there before.
    <div role="status" aria-label="Core" className="shrink-0">
      {away && (
        <div className="flex h-9 items-center gap-2 border-t bg-card px-[18px] text-[13px]">
          {reason === null ? (
            <LoaderCircle
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin"
            />
          ) : (
            <CircleAlert aria-hidden className="size-4 shrink-0 text-destructive" />
          )}
          <span title={text} className="min-w-0 flex-1 fade-cut select-text">
            {text}
          </span>
          {reason !== null && core.openLog && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => runAction(async () => core.openLog?.(), "Couldn't open the log")}
            >
              Open log
            </Button>
          )}
          {reason !== null && core.restart && (
            <Button
              variant="outline"
              size="xs"
              onClick={() => runAction(async () => core.restart?.(), "Couldn't restart core")}
            >
              Restart
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
