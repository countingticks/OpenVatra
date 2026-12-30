// Where the window is: what is open in it. A Route is the typed form; its path form ("chat/<id>") is what gets saved, so
// the app reopens where it was left.

/** A chat, or a project's page, or with `newChat` a new chat in that project. Never a chat and a project.
 * `temporary`: the chat, or the new chat, is deleted when it is left.
 * `tab` has one value; it stays for the second kind of place to come. */
export type Route = {
  tab: 'chat'
  chatId?: string
  projectId?: string
  newChat?: true
  temporary?: true
}

/** What stands in a chat path where a chat's id would. Ids are UUIDs, so none is called this. */
const projectSegment = 'project'
const temporarySegment = 'temporary'
const newSegment = 'new'

/** The route as a path: `chat`, `chat/<chatId>`, `chat/temporary[/<chatId>]`, `chat/project/<projectId>[/new|/temporary]`. Ids are URI-encoded; '' counts as absent. */
export function routePath(route: Route): string {
  let ids: (string | undefined)[]
  if (route.temporary) {
    ids =
      route.projectId && !route.chatId
        ? [projectSegment, route.projectId, temporarySegment]
        : [temporarySegment, route.chatId]
  }
  // An open chat says by itself which project it is in.
  else if (route.chatId || !route.projectId) ids = [route.chatId]
  else ids = [projectSegment, route.projectId, route.newChat ? newSegment : undefined]
  const parts: string[] = [route.tab]
  for (const id of ids) {
    if (!id) break
    parts.push(encodeURIComponent(id))
  }
  return parts.join('/')
}

const maxSegments = 4

/** The route a path names, or null when it names none. Never throws. */
export function parseRoute(path: string): Route | null {
  const segments = path.split('/')
  if (segments.some((segment) => segment === '')) return null
  const [tab, ...rest] = segments
  if (tab !== 'chat' || segments.length > maxSegments) return null
  let ids: string[]
  try {
    ids = rest.map(decodeURIComponent)
  } catch {
    return null
  }
  // Only the keys present, so toEqual and round trips hold without `undefined` entries.
  const [first, projectId, last] = ids
  if (first === undefined) return { tab }
  if (first === temporarySegment) {
    if (ids.length > 2) return null
    return ids.length === 1 ? { tab, temporary: true } : { tab, chatId: ids[1], temporary: true }
  }
  if (first !== projectSegment) return ids.length === 1 ? { tab, chatId: first } : null
  if (projectId === undefined) return null
  if (last === undefined) return { tab, projectId }
  if (last === newSegment) return newChatRoute(projectId)
  return last === temporarySegment ? newChatRoute(projectId, true) : null
}

/** A new chat, in a project or in none. */
export function newChatRoute(projectId?: string, temporary = false): Route {
  return {
    tab: 'chat',
    ...(projectId ? { projectId, newChat: true } : {}),
    ...(temporary ? { temporary } : {})
  }
}

/** The route to open the app on when it was closed on this one: a temporary chat isn't kept, so not even named. */
export function savedRoute(route: Route): Route {
  return route.temporary ? { tab: 'chat' } : route
}

export function sameRoute(a: Route, b: Route): boolean {
  return routePath(a) === routePath(b)
}
