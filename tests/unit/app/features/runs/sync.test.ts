import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@app/createApp'
import { coreApi } from '@app/core/coreApi'
import type { ChatBody, ContextUse, Event, SchedState, Transcript } from '@app/core/generated'
import { runView, selectEndedAnswer, selectSched } from '@app/features/runs'
import type { AppStore } from '@app/store/store'
import { fakePlatform } from '../../../fakePlatform'
import { createFakeCoreHttp, type FakeCoreHttp } from '../../../fakeCoreHttp'

const transcriptPath = '/api/chats/c1/messages'

const snapshot = (seq: number): Transcript => ({
  seq,
  items: [],
  runs: [],
  activeRun: null,
  context: {
    rev: 0,
    used: 0,
    size: 0,
    parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 },
    estimated: []
  }
})

const event = (type: string, seq: number, data: object, stream = 'run:r1'): Event =>
  ({ type, stream, seq, v: 1, time: 0, data }) as Event

const input = (seq: number, text: string): Event =>
  event('input.received', seq, { chatId: 'c1', requestId: `req-${seq}`, text })

const stats = {
  promptTokens: 10,
  answerTokens: 2,
  exact: true,
  tokensPerSecond: 0,
  firstTokenMs: 0,
  durationMs: 0,
  contextSize: 4096,
  reasoningMs: 0
}

interface Connected {
  store: AppStore
  http: FakeCoreHttp
  push(...events: Event[]): void
  /** Pushes a sched.state marker after what came before and waits for it: everything before it has been applied. */
  flush(): Promise<void>
  /** Holds GET /messages until release() is called; hold() holds the ones after it again. */
  gate: { hold(): void; release(): void }
}

let marker = 0

async function connect(options: { gated?: boolean } = {}): Promise<Connected> {
  const http = createFakeCoreHttp()
  let release = (): void => {}
  let opened = Promise.resolve()
  const hold = (): void => {
    opened = new Promise<void>((resolve) => {
      release = resolve
    })
  }
  if (options.gated) hold()
  const fetch: typeof globalThis.fetch = async (request, init) => {
    const url = request instanceof Request ? request.url : String(request)
    if (url.endsWith(transcriptPath)) await opened
    return http.fetch(request, init)
  }
  vi.stubGlobal('fetch', fetch)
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
  const push = (...events: Event[]): void => events.forEach((data) => http.push({ data }))
  const flush = async (): Promise<void> => {
    const sched: SchedState = { holder: `marker-${++marker}`, waiting: [] }
    push({ type: 'sched.state', stream: 'system', v: 1, time: 0, data: sched } as Event)
    await vi.waitFor(() => expect(selectSched(store.getState())).toEqual(sched))
  }
  return { store, http, push, flush, gate: { hold, release: () => release() } }
}

const cachedTranscript = (store: AppStore): Transcript | undefined =>
  coreApi.endpoints.getTranscript.select({ id: 'c1' })(store.getState()).data

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('registerRuns', () => {
  it('applies input.received and message.completed to a cached transcript', async () => {
    const { store, http, push, flush } = await connect()
    http.answer(transcriptPath, snapshot(3))
    await store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))

    push(
      input(4, 'hi'),
      event('message.completed', 5, {
        chatId: 'c1',
        model: 'tiny',
        partial: false,
        parts: [{ kind: 'text', text: 'Hello' }],
        stats
      })
    )
    await flush()

    expect(runView(cachedTranscript(store)!).entries).toMatchObject([
      { kind: 'input', text: 'hi' },
      { kind: 'answer', parts: [{ kind: 'text', text: 'Hello' }] }
    ])
  })

  it("puts an answer's links in the cached transcript without reading it again", async () => {
    const { store, http, push, flush } = await connect()
    http.answer(transcriptPath, {
      ...snapshot(5),
      items: [{ kind: 'answer', seq: 5, runId: 'r1', time: 0, parts: [{ kind: 'text', text: 'Hello' }] }]
    })
    await store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
    const reads = (): number => http.requests.filter(({ url }) => url.endsWith(transcriptPath)).length
    const before = reads()
    const links = [{ from: 0, to: 5, attachmentId: 'a1', text: 'Hello' }]

    push(event('answer.linked', 6, { chatId: 'c1', seq: 5, links }))
    await flush()

    expect(cachedTranscript(store)).toMatchObject({ seq: 6, items: [{ kind: 'answer', links }] })
    expect(before).toBe(1)
    expect(reads()).toBe(1)
  })

  it('ignores an event at or below the snapshot seq', async () => {
    const { store, http, push, flush } = await connect()
    http.answer(transcriptPath, snapshot(7))
    await store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
    const before = cachedTranscript(store)

    push(input(6, 'old'), input(7, 'same'))
    await flush()

    expect(cachedTranscript(store)).toBe(before)
  })

  it('applies the events that arrived while the transcript loaded, except those it already holds', async () => {
    const { store, http, push, flush, gate } = await connect({ gated: true })
    http.answer(transcriptPath, snapshot(7))
    const loading = store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))

    push(input(6, 'old'), input(8, 'new'))
    await flush()
    gate.release()
    await loading

    await vi.waitFor(() => expect(cachedTranscript(store)?.seq).toBe(8))
    expect(cachedTranscript(store)?.items.map((item) => item.text)).toEqual(['new'])
  })

  it('drops an event for a chat with no cached transcript, without asking core', async () => {
    const { store, http, push, flush } = await connect()

    push(input(4, 'hi'))
    await flush()

    expect(cachedTranscript(store)).toBeUndefined()
    expect(http.requests.some((request) => request.url.includes('/api/chats/c1'))).toBe(false)
  })

  const contextEvent = (rev: number, used: number, chatId = 'c1', estimated: string[] = []): Event =>
    ({
      type: 'chat.context',
      stream: `chat:${chatId}`,
      v: 1,
      time: 0,
      data: {
        chatId,
        rev,
        used,
        size: 4096,
        parts: { system: 1, messages: used - 1, messageCount: 2, search: 0, files: 0 },
        estimated
      }
    }) as Event

  it.each([
    ['cached', false],
    ['held', true]
  ])('brings the estimated of a newer chat.context, %s', async (_case, held) => {
    const { store, http, push, flush, gate } = await connect({ gated: held })
    http.answer(transcriptPath, snapshotWithRev(1, 100))
    const loading = store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
    if (!held) await loading

    push(contextEvent(2, 200, 'c1', ['used', 'messages']))
    await flush()
    if (held) gate.release()

    await vi.waitFor(() => expect(cachedTranscript(store)?.context.estimated).toEqual(['used', 'messages']))
  })

  it.each([
    ['cached', false],
    ['held', true]
  ])('takes over every number of a chat.context, %s', async (_case, held) => {
    const { store, http, push, flush, gate } = await connect({ gated: held })
    http.answer(transcriptPath, snapshotWithRev(1, 100))
    const loading = store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
    if (!held) await loading
    const context: Required<Omit<ContextUse, 'parts'>> & { parts: Required<ContextUse['parts']> } = {
      rev: 2,
      used: 45,
      size: 4096,
      parts: {
        system: 1,
        instructions: 2,
        summary: 3,
        messages: 4,
        messageCount: 5,
        files: 6,
        images: 7,
        search: 8,
        passages: 14
      },
      estimated: ['summary'],
      answerRoom: 1024,
      summariseAt: 2458
    }

    push({
      type: 'chat.context',
      stream: 'chat:c1',
      v: 1,
      time: 0,
      data: { chatId: 'c1', ...context }
    } as Event)
    await flush()
    if (held) gate.release()

    await vi.waitFor(() => expect(cachedTranscript(store)?.context).toEqual(context))
  })

  it('replaces the cached context with the numbers of a chat.context', async () => {
    const { store, http, push, flush } = await connect()
    http.answer(transcriptPath, snapshot(1))
    await store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))

    push(contextEvent(1, 500))
    await flush()

    expect(cachedTranscript(store)?.context).toEqual({
      rev: 1,
      used: 500,
      size: 4096,
      parts: { system: 1, messages: 499, messageCount: 2, search: 0, files: 0 },
      estimated: []
    })
  })

  const snapshotWithRev = (rev: number, used: number): Transcript => ({
    ...snapshot(1),
    context: { ...snapshot(1).context, rev, used }
  })

  it('changes nothing for a chat.context with a lower or an equal rev, and replaces it for a higher one', async () => {
    const { store, http, push, flush } = await connect()
    http.answer(transcriptPath, snapshotWithRev(5, 50))
    await store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
    const before = cachedTranscript(store)?.context

    push(contextEvent(4, 400), contextEvent(5, 500))
    await flush()
    expect(cachedTranscript(store)?.context).toBe(before)

    push(contextEvent(6, 600))
    await flush()
    expect(cachedTranscript(store)?.context).toMatchObject({ rev: 6, used: 600 })
  })

  it.each([
    ['the higher of two held revs, though it came first', 1, [5, 3], 5],
    ['the snapshot, when the held rev is lower', 7, [5], 7],
    ['the held rev, when it is over the snapshot', 7, [9], 9]
  ])('after loading keeps %s', async (_case, inSnapshot, revs, kept) => {
    const { store, http, push, flush, gate } = await connect({ gated: true })
    http.answer(transcriptPath, snapshotWithRev(inSnapshot, inSnapshot * 100))
    const loading = store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))

    // input(8) tells when the held events have been worked off.
    push(...revs.map((rev) => contextEvent(rev, rev * 100)), input(8, 'new'))
    await flush()
    gate.release()
    await loading

    await vi.waitFor(() => expect(cachedTranscript(store)?.seq).toBe(8))
    expect(cachedTranscript(store)?.context).toMatchObject({ rev: kept, used: kept * 100 })
  })

  it('keeps the transcript read after a reconnect over an older chat.context that core sends again', async () => {
    const { store, http, push, flush } = await connect()
    http.answer(transcriptPath, snapshotWithRev(1, 100))
    const query = store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
    await query
    push(contextEvent(2, 200))
    await flush()

    http.answer(transcriptPath, snapshotWithRev(3, 300))
    http.hello = { log: 'log-2', head: 0, reset: true }
    http.endStreams()
    await vi.waitFor(() => expect(cachedTranscript(store)?.context.rev).toBe(3), { timeout: 5000 })
    await vi.waitFor(() => expect(http.openStreams()).toBe(1))
    const before = cachedTranscript(store)?.context
    push(contextEvent(2, 200))
    await flush()

    expect(cachedTranscript(store)?.context).toBe(before)
  })

  it('keeps the newest chat.context that arrived while the transcript loaded, after the held events', async () => {
    const { store, http, push, flush, gate } = await connect({ gated: true })
    http.answer(transcriptPath, snapshot(7))
    const loading = store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))

    push(contextEvent(1, 100), input(8, 'new'), contextEvent(2, 200))
    await flush()
    gate.release()
    await loading

    await vi.waitFor(() => expect(cachedTranscript(store)?.seq).toBe(8))
    expect(cachedTranscript(store)?.items.map((item) => item.text)).toEqual(['new'])
    expect(cachedTranscript(store)?.context.used).toBe(200)
  })

  it('keeps a cached transcript current when reading it again fails, during that read and after it', async () => {
    const { store, http, push, flush, gate } = await connect()
    http.answer(transcriptPath, snapshotWithRev(1, 100))
    await store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
    http.answer(transcriptPath, { error: 'internal', message: 'no' }, { status: 500 })
    gate.hold()
    const again = store.dispatch(
      coreApi.endpoints.getTranscript.initiate({ id: 'c1' }, { forceRefetch: true })
    )

    push(input(8, 'during'), contextEvent(2, 200))
    await flush()
    expect(cachedTranscript(store)?.items).toEqual([])
    gate.release()
    expect((await again).isError).toBe(true)

    await vi.waitFor(() => expect(cachedTranscript(store)?.context.used).toBe(200))
    push(input(9, 'after'), contextEvent(3, 300))
    await flush()
    expect(cachedTranscript(store)?.items.map((item) => item.text)).toEqual(['during', 'after'])
    expect(cachedTranscript(store)?.context.used).toBe(300)
  })

  it('ignores a chat.context for a chat with no cached transcript, without asking core', async () => {
    const { store, http, push, flush } = await connect()

    push(contextEvent(1, 500))
    await flush()

    expect(cachedTranscript(store)).toBeUndefined()
    expect(http.requests.some((request) => request.url.includes('/api/chats/c1'))).toBe(false)
  })

  it("leaves another chat's cached context as it was", async () => {
    const { store, http, push, flush } = await connect()
    http.answer(transcriptPath, snapshot(1))
    await store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
    const before = cachedTranscript(store)?.context

    push(contextEvent(1, 500, 'c2'))
    await flush()

    expect(cachedTranscript(store)?.context).toBe(before)
  })

  it('patches a cached getChat with chat.model, run.queued and run.finished', async () => {
    const { store, http, push, flush } = await connect()
    const body: ChatBody = {
      seq: 2,
      chat: {
        id: 'c1',
        model: 'tiny',
        title: 'Hello',
        titleSource: 'auto',
        createdAt: 0,
        updatedAt: 0,
        activeRun: null
      }
    }
    http.answer('/api/chats/c1', body)
    await store.dispatch(coreApi.endpoints.getChat.initiate({ id: 'c1' }))
    const chat = (): ChatBody | undefined =>
      coreApi.endpoints.getChat.select({ id: 'c1' })(store.getState()).data

    push(
      event('chat.model', 3, { model: 'big' }, 'chat:c1'),
      event('run.queued', 4, { chatId: 'c1', model: 'big', origin: 'user', profile: 'chat', requestId: 'q' })
    )
    await flush()
    expect(chat()).toMatchObject({ seq: 4, chat: { model: 'big', activeRun: { id: 'r1', state: 'queued' } } })

    push(event('run.finished', 5, { chatId: 'c1', state: 'done' }))
    await flush()
    expect(chat()).toMatchObject({ seq: 5, chat: { activeRun: null } })
  })

  it('patches a cached getChat with chat.options and moves its seq', async () => {
    const { store, http, push, flush } = await connect()
    http.answer('/api/chats/c1', {
      seq: 2,
      chat: {
        id: 'c1',
        model: 'tiny',
        title: 'Hello',
        titleSource: 'auto',
        createdAt: 0,
        updatedAt: 0,
        activeRun: null
      }
    } satisfies ChatBody)
    await store.dispatch(coreApi.endpoints.getChat.initiate({ id: 'c1' }))

    const options = { thinking: false, effort: 'high', preset: 'precise', instructions: 'Be brief' }
    push(event('chat.options', 3, options, 'chat:c1'))
    await flush()

    expect(coreApi.endpoints.getChat.select({ id: 'c1' })(store.getState()).data).toMatchObject({
      seq: 3,
      chat: { options }
    })
  })

  it('patches a cached getChat with chat.titled, but never an auto title over a user one', async () => {
    const { store, http, push, flush } = await connect()
    const body: ChatBody = {
      seq: 2,
      chat: {
        id: 'c1',
        model: 'tiny',
        title: 'Hello',
        titleSource: 'auto',
        createdAt: 0,
        updatedAt: 0,
        activeRun: null
      }
    }
    http.answer('/api/chats/c1', body)
    await store.dispatch(coreApi.endpoints.getChat.initiate({ id: 'c1' }))
    const chat = (): ChatBody | undefined =>
      coreApi.endpoints.getChat.select({ id: 'c1' })(store.getState()).data

    push(event('chat.titled', 3, { title: 'Trip to Cluj', source: 'user' }, 'chat:c1'))
    await flush()
    expect(chat()).toMatchObject({ seq: 3, chat: { title: 'Trip to Cluj', titleSource: 'user' } })

    push(event('chat.titled', 4, { title: 'Cluj trip plans', source: 'auto' }, 'chat:c1'))
    await flush()
    expect(chat()).toMatchObject({ chat: { title: 'Trip to Cluj', titleSource: 'user' } })
  })

  it('patches a cached getChat with chat.archived and chat.pinned, never both', async () => {
    const { store, http, push, flush } = await connect()
    http.answer('/api/chats/c1', {
      seq: 2,
      chat: {
        id: 'c1',
        model: 'tiny',
        title: 'Hello',
        titleSource: 'auto',
        createdAt: 0,
        updatedAt: 0,
        activeRun: null
      }
    } satisfies ChatBody)
    await store.dispatch(coreApi.endpoints.getChat.initiate({ id: 'c1' }))
    const chat = (): ChatBody['chat'] | undefined =>
      coreApi.endpoints.getChat.select({ id: 'c1' })(store.getState()).data?.chat
    const filed = (type: string, seq: number, data: object): Event =>
      ({ type, stream: 'chat:c1', seq, v: 1, time: seq * 10, data }) as Event

    push(filed('chat.archived', 3, { archived: true }))
    await flush()
    expect(chat()).toMatchObject({ archivedAt: 30, updatedAt: 0 })

    push(filed('chat.archived', 4, { archived: false }))
    await flush()
    expect(chat()).not.toHaveProperty('archivedAt')

    push(filed('chat.archived', 5, { archived: true }), filed('chat.pinned', 6, { pinned: true }))
    await flush()
    expect(chat()).toMatchObject({ pinnedAt: 60 })
    expect(chat()).not.toHaveProperty('archivedAt')
  })

  it('patches a cached getChat with chat.project, in and out', async () => {
    const { store, http, push, flush } = await connect()
    http.answer('/api/chats/c1', {
      seq: 2,
      chat: {
        id: 'c1',
        model: 'tiny',
        title: 'Hello',
        titleSource: 'auto',
        createdAt: 0,
        updatedAt: 0,
        pinnedAt: 5,
        activeRun: null
      }
    } satisfies ChatBody)
    await store.dispatch(coreApi.endpoints.getChat.initiate({ id: 'c1' }))
    const chat = (): ChatBody['chat'] | undefined =>
      coreApi.endpoints.getChat.select({ id: 'c1' })(store.getState()).data?.chat

    push(event('chat.project', 3, { projectId: 'p1' }, 'chat:c1'))
    await flush()
    expect(chat()).toMatchObject({ projectId: 'p1', pinnedAt: 5, updatedAt: 0 })

    push(event('chat.project', 4, { projectId: '' }, 'chat:c1'))
    await flush()
    expect(chat()).not.toHaveProperty('projectId')
    expect(chat()).toMatchObject({ pinnedAt: 5, updatedAt: 0 })
  })

  describe('the answer that ended last', () => {
    const delta = (type: 'message.delta' | 'reasoning.delta', n: number): Event =>
      ({ type, stream: 'run:r1', v: 1, time: 0, data: { text: 'Hello', n } }) as Event
    const completed = (seq: number): Event =>
      event('message.completed', seq, {
        chatId: 'c1',
        model: 'tiny',
        partial: false,
        parts: [{ kind: 'text', text: 'Hello' }],
        stats
      })
    const finished = (seq: number): Event => event('run.finished', seq, { chatId: 'c1', state: 'done' })

    async function opened(context = snapshotWithRev(1, 100)): Promise<Connected> {
      const connected = await connect()
      connected.http.answer(transcriptPath, context)
      await connected.store.dispatch(coreApi.endpoints.getTranscript.initiate({ id: 'c1' }))
      return connected
    }

    const kept = (store: AppStore, rev: number): unknown => selectEndedAnswer(store.getState(), rev)

    it('is kept with the cached rev after message.completed, until a context with a higher one', async () => {
      const { store, push, flush } = await opened()

      push(delta('message.delta', 1), completed(2))
      await flush()

      expect(kept(store, 1)).toMatchObject({ text: 'Hello' })

      push(contextEvent(2, 200))
      await flush()

      expect(kept(store, cachedTranscript(store)!.context.rev)).toBeUndefined()
    })

    it('is kept after run.finished for thinking alone', async () => {
      const { store, push, flush } = await opened()

      push(delta('reasoning.delta', 1), finished(2))
      await flush()

      expect(kept(store, 1)).toMatchObject({ text: '', reasoning: 'Hello' })
    })

    it('stays as it is when run.finished follows message.completed', async () => {
      const { store, push, flush } = await opened()
      push(delta('message.delta', 1), completed(2))
      await flush()
      const before = kept(store, 1)

      push(finished(3))
      await flush()

      expect(before).toBeDefined()
      expect(kept(store, 1)).toBe(before)
    })

    it('is not kept without any live text', async () => {
      const { store, push, flush } = await opened()

      push(event('prompt.progress', 2, { processed: 1, total: 2 }), completed(3))
      await flush()

      expect(kept(store, 1)).toBeUndefined()
    })

    it('is kept with the rev of a context that came during the answer', async () => {
      const { store, push, flush } = await opened()

      push(delta('message.delta', 1), contextEvent(2, 200), completed(2))
      await flush()

      expect(kept(store, 2)).toMatchObject({ text: 'Hello' })
    })

    it('is not kept for a transcript that already covers it', async () => {
      const { store, push, flush } = await opened({ ...snapshotWithRev(1, 100), seq: 5 })

      push(delta('message.delta', 1), completed(5))
      await flush()

      expect(kept(store, 1)).toBeUndefined()
    })

    it("is kept with the old rev while the transcript is read again, and the snapshot's ends it", async () => {
      const { store, http, push, flush, gate } = await opened()
      http.answer(transcriptPath, snapshotWithRev(3, 300))
      gate.hold()
      const again = store.dispatch(
        coreApi.endpoints.getTranscript.initiate({ id: 'c1' }, { forceRefetch: true })
      )

      push(delta('message.delta', 1), completed(2))
      await flush()

      expect(kept(store, 1)).toMatchObject({ text: 'Hello' })
      gate.release()
      await again

      expect(kept(store, cachedTranscript(store)!.context.rev)).toBeUndefined()
    })
  })
})
