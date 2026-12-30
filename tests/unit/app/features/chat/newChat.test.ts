import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@app/createApp'
import { coreApi } from '@app/core/coreApi'
import { openNewChat } from '@app/features/chat'
import type { Route } from '@app/store/route'
import type { AppStore } from '@app/store/store'
import { navigated, selectRoute, temporaryChatStarted } from '@app/store/uiSlice'
import { createFakeCoreHttp } from '../../../fakeCoreHttp'
import { fakePlatform } from '../../../fakePlatform'

const item = (id: string, projectId?: string): object => ({ id, title: id, model: 'm', projectId })

/** A window whose cache holds the chats, chat `old` asked for by itself, and, unless left out, project `p`. */
async function start({ projects = true } = {}): Promise<AppStore> {
  const http = createFakeCoreHttp()
  vi.stubGlobal('fetch', http.fetch)
  http.answer('/api/chats', { seq: 0, chats: [item('in', 'p'), item('out'), item('orphan', 'gone')] })
  http.answer('/api/chats/old', { seq: 0, chat: item('old', 'p') })
  http.answer('/api/projects', { seq: 0, projects: [{ id: 'p', name: 'Taxes' }] })
  const fake = fakePlatform({
    coreState: {
      status: 'ready',
      port: 53121,
      version: '1.0.0',
      connection: { baseUrl: 'http://127.0.0.1:53121', token: 'a'.repeat(64) }
    }
  })
  const store = createApp({ platform: fake.platform })
  await vi.waitFor(() => expect(http.openStreams()).toBe(1))
  await store.dispatch(coreApi.endpoints.listChats.initiate({})).unwrap()
  await store.dispatch(coreApi.endpoints.getChat.initiate({ id: 'old' })).unwrap()
  if (projects) await store.dispatch(coreApi.endpoints.listProjects.initiate()).unwrap()
  return store
}

/** Where New chat leads from `from`. */
function newChatFrom(store: AppStore, from: Route): Route {
  store.dispatch(navigated(from))
  store.dispatch(openNewChat())
  return selectRoute(store.getState())
}

const inProject: Route = { tab: 'chat', projectId: 'p', newChat: true }
const nowhere: Route = { tab: 'chat' }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('openNewChat', () => {
  it.each<[string, Route, Route]>([
    ['an open chat in a project', { tab: 'chat', chatId: 'in' }, inProject],
    ['an open chat without a project', { tab: 'chat', chatId: 'out' }, nowhere],
    ["a chat whose project isn't in the list", { tab: 'chat', chatId: 'orphan' }, nowhere],
    ['a chat that only getChat has', { tab: 'chat', chatId: 'old' }, inProject],
    ["a project's page", { tab: 'chat', projectId: 'p' }, inProject],
    ['a new chat in a project', inProject, inProject],
    ['a new chat without a project', nowhere, nowhere],
    ['a new temporary chat', { tab: 'chat', temporary: true }, nowhere],
    ['a new temporary chat in a project', { ...inProject, temporary: true }, inProject]
  ])('from %s', async (_from, from, expected) => {
    const store = await start()

    expect(newChatFrom(store, from)).toEqual(expected)
  })

  it('from a temporary chat with messages, starts in its project, temporary or not', async () => {
    const store = await start()
    store.dispatch(navigated({ tab: 'chat', temporary: true }))
    store.dispatch(temporaryChatStarted('in'))

    store.dispatch(openNewChat(true))
    expect(selectRoute(store.getState())).toEqual({ ...inProject, temporary: true })

    store.dispatch(openNewChat())
    expect(selectRoute(store.getState())).toEqual(inProject)
  })

  it('without the list of projects, starts in none', async () => {
    const store = await start({ projects: false })

    expect(newChatFrom(store, { tab: 'chat', chatId: 'in' })).toEqual(nowhere)
  })
})
