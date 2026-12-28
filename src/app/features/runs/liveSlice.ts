// Live text of every answering run, from core's ephemeral deltas; never patched into the durable transcript.
import { createSlice, type PayloadAction, type WithSlice } from '@reduxjs/toolkit'
import { connectionChanged } from '@app/core/connectionSlice'
import { coreEvent, liveDeltas } from '@app/core/events'
import type { MessagePartial, SchedState } from '@app/core/generated'
import type { RootState } from '@app/store/store'
import { runIdOf, type LiveAnswer } from './runView'

export interface LiveState {
  runs: Record<string, LiveAnswer>
  /** Runs summarising the chat's earlier messages after their last answer (compaction.started). */
  compacting: Record<string, true>
  sched: SchedState | null
  /** Attached files being indexed, by id: the share done, 0–1 (attachment.indexing). */
  indexing: Record<string, number>
  /** The answer that ended last, and the rev of the context it was shown with: it counts until that chat has newer numbers. */
  ended: { rev: number; live: LiveAnswer } | null
}

const initialState: LiveState = { runs: {}, compacting: {}, sched: null, indexing: {}, ended: null }

/** The tokens a delta or a partial carries; undefined = neither field, so there is no count. */
const tokensOf = ({
  answerTokens,
  thinkingTokens
}: Pick<MessagePartial, 'answerTokens' | 'thinkingTokens'>): LiveAnswer['tokens'] =>
  answerTokens === undefined && thinkingTokens === undefined
    ? undefined
    : { answer: answerTokens ?? 0, thinking: thinkingTokens ?? 0 }

export const liveSlice = createSlice({
  name: 'live',
  initialState,
  reducers: {
    answerEnded(state, action: PayloadAction<NonNullable<LiveState['ended']>>) {
      state.ended = action.payload
    }
  },
  extraReducers: (builder) => {
    builder.addCase(liveDeltas, (state, action) => {
      for (const event of action.payload) {
        const runId = runIdOf(event)
        if (runId === null) continue
        const entry = state.runs[runId] ?? { text: '', reasoning: '', n: 0, reasoningAt: null }
        // A delta the entry already holds (from a partial, or sent twice) would double its text (decision 11).
        if (event.data.n <= entry.n) continue
        if (event.type === 'message.delta') entry.text += event.data.text
        else {
          entry.reasoning += event.data.text
          entry.reasoningAt ??= Date.now()
        }
        entry.n = event.data.n
        entry.tokens = tokensOf(event.data)
        state.runs[runId] = entry
        delete state.compacting[runId]
      }
    })
    builder.addCase(coreEvent, (state, action) => {
      const event = action.payload
      const runId = runIdOf(event)
      // The next answer beginning also ends the line: a compaction that failed with a message waiting says nothing.
      switch (event.type) {
        case 'compaction.completed':
        case 'run.finished':
        case 'prompt.progress':
        case 'search.progress':
        case 'message.partial':
        case 'message.completed':
          if (runId !== null) delete state.compacting[runId]
      }
      switch (event.type) {
        case 'compaction.started':
          if (runId !== null) state.compacting[runId] = true
          return
        case 'prompt.progress': {
          if (runId === null) return
          const entry = state.runs[runId] ?? { text: '', reasoning: '', n: 0, reasoningAt: null }
          const { processed, total } = event.data
          entry.progress = { processed, total, since: entry.progress?.since ?? Date.now() }
          state.runs[runId] = entry
          return
        }
        case 'search.progress': {
          if (runId === null) return
          const entry = state.runs[runId] ?? { text: '', reasoning: '', n: 0, reasoningAt: null }
          entry.search = { stage: event.data.stage, pages: event.data.pages ?? 0 }
          state.runs[runId] = entry
          return
        }
        case 'search.completed':
        case 'search.failed': {
          if (runId === null) return
          if (event.type === 'search.completed' && event.data.skipped) {
            // nothing was searched: drop the progress line and leave no outcome behind
            const skipped = state.runs[runId]
            if (skipped !== undefined) delete skipped.search
            return
          }
          const entry = state.runs[runId] ?? { text: '', reasoning: '', n: 0, reasoningAt: null }
          entry.searched =
            event.type === 'search.completed'
              ? { queries: event.data.queries, sources: event.data.sources }
              : { queries: event.data.queries ?? [], sources: [], failed: event.data.reason }
          delete entry.search
          state.runs[runId] = entry
          return
        }
        case 'message.partial': {
          if (runId === null) return
          const entry = state.runs[runId]
          if (entry !== undefined && event.data.n < entry.n) return
          const { text, reasoning, n } = event.data
          const reasoningAt = entry?.reasoningAt ?? (reasoning !== '' ? Date.now() : null)
          state.runs[runId] = {
            text,
            reasoning,
            n,
            reasoningAt,
            tokens: tokensOf(event.data),
            ...(entry?.search ? { search: entry.search } : {}),
            ...(entry?.searched ? { searched: entry.searched } : {})
          }
          return
        }
        case 'message.completed':
        case 'run.finished':
          // chat.deleted needs nothing: core finishes the chat's runs before it deletes the chat.
          if (runId !== null) delete state.runs[runId]
          return
        case 'sched.state':
          state.sched = event.data
          return
        case 'attachment.indexing': {
          const { id, done, total, failed } = event.data
          if (failed || total === 0 || done >= total) delete state.indexing[id]
          else state.indexing[id] = done / total
          return
        }
      }
    })
    // A core that stopped sends no end for the file it was indexing.
    builder.addCase(connectionChanged, (state, action) => {
      if (action.payload === null) state.indexing = {}
    })
  }
})

export const { answerEnded } = liveSlice.actions

declare module '@app/store/store' {
  interface LazySlices extends WithSlice<typeof liveSlice> {}
}

export const selectLiveAnswer = (state: RootState, runId: string): LiveAnswer | undefined =>
  state.live?.runs[runId]

/** The ended answer still to be counted with a context of this rev: revs never repeat, so nothing stays stuck. */
export const selectEndedAnswer = (state: RootState, rev: number | undefined): LiveAnswer | undefined => {
  const ended = state.live?.ended
  return ended && ended.rev === rev ? ended.live : undefined
}

export const selectCompacting = (state: RootState, runId: string | undefined): boolean =>
  runId !== undefined && state.live?.compacting[runId] === true

export const selectSched = (state: RootState): SchedState | null => state.live?.sched ?? null

export const selectIndexing = (state: RootState, id: string | undefined): number | undefined =>
  id === undefined ? undefined : state.live?.indexing[id]
