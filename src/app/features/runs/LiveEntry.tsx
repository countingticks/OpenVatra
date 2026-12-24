import { useState } from 'react'
import { useAppSelector } from '@app/store/hooks'
import { AnswerBlock } from './AnswerBlock'
import { PromptProgress } from './PromptProgress'
import { joined, searchProgressLine, thoughtLabel, sourceUrls } from './answerText'
import { selectSched } from './liveSlice'
import { waitingLine, type LiveAnswer, type RunView, type TranscriptEntry } from './runView'
import { useEvenText } from './useEvenText'
import { useLiveAnswer } from './useLiveAnswer'

/**
 * The answer a run is writing now; before any of it arrives, why it has not started (when there is a reason).
 * A search's note or list waits for the finished answer, so it does not sit mid-page while the text grows above it.
 */
export function LiveEntry({
  runId,
  view,
  model,
  modelLoading,
  final
}: {
  runId: string
  view: RunView
  model: string
  modelLoading: boolean
  /** The finished answer, while its last words still come out. */
  final?: Extract<TranscriptEntry, { kind: 'answer' }>
}): React.JSX.Element | null {
  const current = useLiveAnswer(runId)
  // The store drops the live answer a moment before the view brings the finished one. Until then the last one stays:
  // without it the words would leave the page and come back, and their fades would start over.
  const [last, setLast] = useState<{ live: LiveAnswer | undefined; view: RunView }>({ live: current, view })
  if (current !== undefined && (current !== last.live || view !== last.view)) setLast({ live: current, view })
  const live = current ?? (last.view === view ? last.live : undefined)
  const sched = useAppSelector(selectSched)
  // Fixed at the first frame with text, so the label stops counting once the model starts answering.
  const [thoughtMs, setThoughtMs] = useState<number | null>(null)
  if (thoughtMs === null && live !== undefined && live.text !== '' && live.reasoningAt !== null) {
    const { reasoningAt } = live
    setThoughtMs(() => Date.now() - reasoningAt)
  }
  const text = final ? joined(final.parts, 'text') : (live?.text ?? '')
  const paced = useEvenText(text, final !== undefined)

  if (final) {
    return (
      <AnswerBlock
        links={final.search ? sourceUrls(final.search) : undefined}
        text={paced.text}
        fresh={paced.fresh}
        live
        reasoning={joined(final.parts, 'reasoning')}
        thinkingLabel={thoughtLabel(thoughtMs === null ? final.stats?.reasoningMs : Math.max(1, thoughtMs))}
      />
    )
  }
  if (live === undefined || (live.text === '' && live.reasoning === '')) {
    const line = waitingLine({ activeRun: view.activeRun, live, sched, model, modelLoading })
    const searching = live?.search && !live.searched ? searchProgressLine(live.search) : null
    const status =
      line !== null || searching !== null ? (
        <p className="text-sm text-muted-foreground">
          <span className="sweep">{line ?? searching}</span>
        </p>
      ) : live?.progress ? (
        <PromptProgress progress={live.progress} />
      ) : null
    return status
  }
  return (
    <AnswerBlock
      links={live.searched ? sourceUrls(live.searched) : undefined}
      text={paced.text}
      fresh={paced.fresh}
      live
      thinking={live.text === ''}
      reasoning={live.reasoning}
      thinkingLabel={live.text === '' ? 'Thinking…' : thoughtLabel(Math.max(1, thoughtMs ?? 0))}
    />
  )
}
