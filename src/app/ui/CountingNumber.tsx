import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from './useReducedMotion'

/** How fast the number closes in, in ms: it is there after about 200 ms, as the app's other movements. */
const pace = 45

/**
 * A number that counts to its value. It closes in on whatever the value is now instead of running a fixed time from
 * the last change, so it keeps moving while a drag changes the value on every frame.
 */
export function CountingNumber({
  value,
  from = value,
  format
}: {
  value: number
  /** Where it counts from when it first appears. */
  from?: number
  format(value: number): string
}): React.JSX.Element {
  const reduced = useReducedMotion()
  const [shown, setShown] = useState(from)
  const current = useRef(from)
  const last = useRef<number | null>(null)

  useEffect(() => {
    if (current.current === value) {
      last.current = null
      return
    }
    let frame = requestAnimationFrame(function tick(now) {
      const elapsed = last.current === null ? 16 : now - last.current
      const next = value + (current.current - value) * Math.exp(-elapsed / pace)
      // The last hundredth would crawl through the smallest digits.
      const arrived = Math.abs(value - next) <= Math.abs(value) / 100 || Math.abs(value - next) < 0.005
      current.current = arrived ? value : next
      last.current = arrived ? null : now
      setShown(current.current)
      if (!arrived) frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])

  return <>{format(reduced ? value : shown)}</>
}
