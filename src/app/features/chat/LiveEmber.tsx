import { useEffect, useRef } from 'react'
import { answerState, selectSched, useLiveAnswer, useReading, type RunView } from '@app/features/runs'
import { useAppSelector } from '@app/store/hooks'
import { Ember, type EmberHandle, type EmberLayer, type Roam } from '@app/ui/Ember'
import { useAnswerEnd } from './useAnswerEnd'

// The live answer changes every frame: only this and LiveContextPopover read it, so the transcript does not re-render with it.
export function LiveEmber({
  chatId,
  view,
  modelLoading,
  scale,
  layer,
  roam
}: {
  chatId: string | undefined
  view: RunView | null
  modelLoading: boolean
  scale: 2 | 3
  /** Where Ember's dust and sparks go. */
  layer: EmberLayer
  /** Lets Ember be dragged (the new chat page only). */
  roam?: Roam
}): React.JSX.Element {
  const activeRun = view?.activeRun ?? null
  const hasLiveEntry = view?.entries.some((entry) => entry.kind === 'live') ?? false
  const live = useLiveAnswer(activeRun?.id)
  const sched = useAppSelector(selectSched)
  const reading = useReading(live?.progress)
  const { failed, done, calm } = useAnswerEnd(chatId, view)
  const ember = useRef<EmberHandle>(null)
  const cheered = useRef(done)

  // After the render that made Ember idle, so the hops start from a settled picture.
  useEffect(() => {
    if (done > cheered.current) ember.current?.cheer()
    cheered.current = done
  }, [done])

  const answer = answerState({ activeRun, live, hasLiveEntry, sched, modelLoading, reading })
  const state = answer.state === 'idle' && failed ? 'error' : answer.state
  return (
    <Ember
      ref={ember}
      state={state}
      progress={answer.state === 'loading' ? answer.progress : undefined}
      scale={scale}
      layer={layer}
      roam={roam}
      onClick={calm}
      lively
    />
  )
}
