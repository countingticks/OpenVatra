// Keeps a chat's cached transcript and chat entry current from core's events (APP-DESIGN 7): events past the
// snapshot's seq are applied, and events that arrive while a snapshot loads wait for it.
import type { ChatContextEvent, Event } from '@app/core/generated'
import { coreApi } from '@app/core/coreApi'
import { coreEvent } from '@app/core/events'
import { rootReducer, type AppStartListening, type AppStore } from '@app/store/store'
import { answerEnded, liveSlice, selectLiveAnswer } from './liveSlice'
import { applyFiling, applyRunEvent, chatIdOf, runIdOf } from './runView'

/** Puts every number of a chat.context in its chat's cached transcript, so a new one needs no change here. */
function putContext(api: Pick<AppStore, 'dispatch'>, data: ChatContextEvent['data']): void {
  const { chatId, ...context } = data
  api.dispatch(
    coreApi.util.updateQueryData('getTranscript', { id: chatId }, (draft) => {
      draft.context = context
    })
  )
}

export function registerRuns(startListening: AppStartListening): void {
  liveSlice.injectInto(rootReducer)
  // Per chat: the events that arrived while its transcript was loading, in arrival order.
  const held = new Map<string, Event[]>()
  // Per chat: the chat.context with the highest rev that arrived while its transcript was loading.
  const heldContext = new Map<string, ChatContextEvent['data']>()

  startListening({
    actionCreator: coreEvent,
    effect: (action, api) => {
      const event = action.payload
      if (event.type !== 'chat.context') return
      const arg = { id: event.data.chatId }
      const { rev } = event.data
      const transcript = coreApi.endpoints.getTranscript.select(arg)(api.getState())
      if (transcript.status === 'pending') {
        const before = heldContext.get(arg.id)
        if (before === undefined || rev > before.rev) heldContext.set(arg.id, event.data)
      } else if (transcript.data !== undefined) {
        // After a reconnect core sends its last one again, which can be older than the transcript read since.
        if (rev <= transcript.data.context.rev) return
        putContext(api, event.data)
      }
    }
  })

  startListening({
    actionCreator: coreEvent,
    effect: (action, api) => {
      const event = action.payload
      const chatId = chatIdOf(event)
      if (event.seq === undefined || chatId === null) return
      const arg = { id: chatId }

      const transcript = coreApi.endpoints.getTranscript.select(arg)(api.getState())
      // Core's new numbers come a moment after the answer ends: until then it is counted with the old ones. A
      // transcript that already holds the answer has it in its context.
      if (
        (event.type === 'message.completed' || event.type === 'run.finished') &&
        transcript.data !== undefined &&
        transcript.data.seq < event.seq
      ) {
        // The reducer has dropped the live answer by now; this works only before the effect first waits.
        const live = selectLiveAnswer(api.getOriginalState(), runIdOf(event) ?? '')
        if (live && (live.text || live.reasoning)) {
          api.dispatch(answerEnded({ rev: transcript.data.context.rev, live }))
        }
      }
      if (transcript.status === 'pending') {
        // Loading or refetching: the snapshot on its way may or may not hold this event; decide when it lands.
        held.set(chatId, [...(held.get(chatId) ?? []), event])
      } else if (transcript.data !== undefined) {
        // Also after a read that failed: the conversation of the last good one is still on screen.
        const next = applyRunEvent(transcript.data, event)
        if (next !== transcript.data) {
          api.dispatch(coreApi.util.updateQueryData('getTranscript', arg, () => next))
        }
      }
      // Nothing cached: opening the chat fetches it whole.

      const chat = coreApi.endpoints.getChat.select(arg)(api.getState()).data
      if (chat === undefined || event.seq <= chat.seq) return
      const seq = event.seq
      const runId = runIdOf(event)
      api.dispatch(
        coreApi.util.updateQueryData('getChat', arg, (draft) => {
          draft.seq = seq
          const active = draft.chat.activeRun
          switch (event.type) {
            case 'chat.model':
              draft.chat.model = event.data.model
              return
            case 'chat.options':
              draft.chat.options = event.data
              return
            case 'chat.pinned':
            case 'chat.archived':
            case 'chat.project':
              applyFiling(draft.chat, event)
              return
            case 'chat.temporary':
              draft.chat.temporary = event.data.temporary
              return
            case 'chat.titled':
              // A model-made title never replaces one the user chose.
              if (event.data.source === 'auto' && draft.chat.titleSource === 'user') return
              draft.chat.title = event.data.title
              draft.chat.titleSource = event.data.source
              return
            case 'run.queued':
              if (runId !== null) draft.chat.activeRun = { id: runId, state: 'queued' }
              return
            case 'run.started':
            case 'run.resumed':
              if (active && active.id === runId) active.state = 'running'
              return
            case 'run.paused':
              if (active && active.id === runId) active.state = 'interrupted'
              return
            case 'run.finished':
              if (active && active.id === runId) draft.chat.activeRun = null
              return
          }
        })
      )
    }
  })

  // Once a read has ended, what waited for it goes onto the cached transcript: the new snapshot, or the last good one
  // when the read failed. With nothing cached it is dropped.
  const release = (id: string, api: Pick<AppStore, 'getState' | 'dispatch'>): void => {
    const arg = { id }
    const events = held.get(id) ?? []
    const context = heldContext.get(id)
    held.delete(id)
    heldContext.delete(id)
    const data = coreApi.endpoints.getTranscript.select(arg)(api.getState()).data
    if (data === undefined) return
    // Each is still seq-gated: those the snapshot already holds change nothing.
    const next = events.reduce(applyRunEvent, data)
    if (next !== data) api.dispatch(coreApi.util.updateQueryData('getTranscript', arg, () => next))
    if (context !== undefined && context.rev > data.context.rev) putContext(api, context)
  }

  startListening({
    matcher: coreApi.endpoints.getTranscript.matchFulfilled,
    effect: (action, api) => release(action.meta.arg.originalArgs.id, api)
  })

  startListening({
    matcher: coreApi.endpoints.getTranscript.matchRejected,
    effect: (action, api) => {
      // A request skipped because one is already on its way is not the answer the held events wait for.
      if (action.meta.condition) return
      release(action.meta.arg.originalArgs.id, api)
    }
  })
}
