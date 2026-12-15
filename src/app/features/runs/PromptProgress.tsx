import type { LiveAnswer } from './runView'
import { useReading } from './useReading'

/** "Reading context… N%" while the model reads a long prompt. Not announced: it sits in the transcript. */
export function PromptProgress({
  progress
}: {
  progress: NonNullable<LiveAnswer['progress']>
}): React.JSX.Element | null {
  const reading = useReading(progress)
  if (reading === null) return null
  const pct = Math.floor(reading * 100)
  return (
    <p className="text-sm text-muted-foreground">
      <span className="sweep">Reading context… {pct}%</span>
    </p>
  )
}
