// Keeps the list of projects current from core's events, the way chatListSync.ts keeps the chats: events past the
// list's seq are applied, and events that arrive while the list loads wait for it. And how far the index of each
// project's files is.
import type { AttachmentIndexing, Event, ProjectFiles, ProjectList } from '@app/core/generated'
import { coreApi } from '@app/core/coreApi'
import { coreEvent } from '@app/core/events'
import { newChatRoute } from '@app/store/route'
import type { AppStartListening } from '@app/store/store'
import { routeReplaced, selectRoute } from '@app/store/uiSlice'

const streamPrefix = 'project:'

/** The project an event is about; null for an event about something else. */
function projectIdOf(event: Event): string | null {
  switch (event.type) {
    case 'project.deleted':
      return event.data.projectId
    case 'project.created':
    case 'project.updated':
      return event.stream.startsWith(streamPrefix) ? event.stream.slice(streamPrefix.length) : null
    default:
      return null
  }
}

function applyProjectEvent(list: ProjectList, event: Event): ProjectList {
  const id = projectIdOf(event)
  if (id === null || event.seq === undefined || event.seq <= list.seq) return list
  const { seq } = event
  switch (event.type) {
    case 'project.created': {
      const created = { id, name: event.data.name, instructions: '', createdAt: event.time }
      return { seq, projects: [created, ...list.projects] }
    }
    case 'project.updated': {
      const { name, instructions } = event.data
      return {
        seq,
        projects: list.projects.map((item) => (item.id === id ? { ...item, name, instructions } : item))
      }
    }
    case 'project.deleted':
      return { seq, projects: list.projects.filter((item) => item.id !== id) }
    default:
      return list
  }
}

/** Keeps listProjects current from project.created, project.updated and project.deleted. */
export function registerProjects(startListening: AppStartListening): void {
  const { listProjects } = coreApi.endpoints
  // The events that arrived while the list was loading, in arrival order.
  let held: Event[] = []

  startListening({
    actionCreator: coreEvent,
    effect: (action, api) => {
      const event = action.payload
      const id = projectIdOf(event)
      if (id === null) return
      // The page that is open, or a new chat in the project, has nothing left to show. A temporary one stays temporary.
      if (event.type === 'project.deleted') {
        const route = selectRoute(api.getState())
        if (!route.chatId && route.projectId === id) {
          api.dispatch(routeReplaced(newChatRoute(undefined, route.temporary)))
        }
      }
      const entry = listProjects.select()(api.getState())
      if (entry.status === 'pending') {
        // The list on its way may or may not hold this event; decide when it lands.
        held.push(event)
      } else if (entry.status === 'fulfilled' && entry.data !== undefined) {
        const next = applyProjectEvent(entry.data, event)
        if (next !== entry.data) {
          api.dispatch(coreApi.util.updateQueryData('listProjects', undefined, () => next))
        }
      }
      // No list: the sidebar fetches it whole when it shows.
    }
  })

  startListening({
    matcher: listProjects.matchFulfilled,
    effect: (_action, api) => {
      const events = held
      held = []
      const { data } = listProjects.select()(api.getState())
      if (data === undefined) return
      // Each is still seq-gated: those the new list already holds change nothing.
      const next = events.reduce(applyProjectEvent, data)
      if (next !== data) api.dispatch(coreApi.util.updateQueryData('listProjects', undefined, () => next))
    }
  })

  startListening({
    matcher: listProjects.matchRejected,
    effect: (action) => {
      // A request skipped because one is already on its way is not the answer the held events wait for.
      if (!action.meta.condition) held = []
    }
  })
}

function applyIndexing(list: ProjectFiles, { id, done, total, failed }: AttachmentIndexing): void {
  const file = list.files.find((item) => item.id === id)
  if (!file) return
  if (failed) file.index = { state: 'failed' }
  else if (done >= total) delete file.index
  else file.index = { state: 'indexing', done, total }
}

/** Keeps the index of the files in every listProjectFiles current from attachment.indexing. */
export function registerProjectFiles(startListening: AppStartListening): void {
  const { listProjectFiles } = coreApi.endpoints
  // The last event of each file that came while a project's list was loading, by project. These events have no seq: the
  // list may be older or newer, but the last event of a file always comes after what the list says of it.
  const held = new Map<string, Map<string, AttachmentIndexing>>()

  startListening({
    actionCreator: coreEvent,
    effect: ({ payload: event }, api) => {
      if (event.type !== 'attachment.indexing') return
      const { data } = event
      for (const arg of coreApi.util.selectCachedArgsForQuery(api.getState(), 'listProjectFiles')) {
        const entry = listProjectFiles.select(arg)(api.getState())
        if (entry.status === 'pending') {
          held.set(arg.id, (held.get(arg.id) ?? new Map<string, AttachmentIndexing>()).set(data.id, data))
        }
        // An event of another project's file, or of a chat's, changes nothing.
        if (entry.data?.files.some((file) => file.id === data.id)) {
          api.dispatch(
            coreApi.util.updateQueryData('listProjectFiles', arg, (list) => applyIndexing(list, data))
          )
        }
      }
    }
  })

  startListening({
    matcher: listProjectFiles.matchFulfilled,
    effect: ({ meta }, api) => {
      const arg = meta.arg.originalArgs
      const events = held.get(arg.id)
      if (!events) return
      held.delete(arg.id)
      api.dispatch(
        coreApi.util.updateQueryData('listProjectFiles', arg, (list) =>
          events.forEach((data) => applyIndexing(list, data))
        )
      )
    }
  })

  startListening({
    matcher: listProjectFiles.matchRejected,
    effect: ({ meta }) => {
      if (!meta.condition) held.delete(meta.arg.originalArgs.id)
    }
  })
}
