import { describe, expect, it, vi } from 'vitest'
import { createApp } from '@app/createApp'
import { coreApi } from '@app/core/coreApi'
import type { Event, ProjectFiles, ProjectItem, ProjectList, SchedState } from '@app/core/generated'
import { selectSched } from '@app/features/runs'
import { newChatRoute } from '@app/store/route'
import type { AppStore } from '@app/store/store'
import { navigated, selectRoute } from '@app/store/uiSlice'
import { createFakeCoreHttp, type FakeCoreHttp } from '../../../fakeCoreHttp'
import { fakePlatform } from '../../../fakePlatform'

const project = (id: string, name: string, overrides: Partial<ProjectItem> = {}): ProjectItem => ({
  id,
  name,
  instructions: '',
  createdAt: 1,
  ...overrides
})

const event = (type: string, seq: number, data: object, id = 'p1', time = 0): Event =>
  ({ type, stream: `project:${id}`, seq, v: 1, time, data }) as Event
const deleted = (seq: number, id: string): Event =>
  ({ type: 'project.deleted', stream: 'system', seq, v: 1, time: 0, data: { projectId: id } }) as Event

let marker = 0

interface Connected {
  store: AppStore
  http: FakeCoreHttp
  push(...events: Event[]): void
  /** Pushes a sched.state marker after what came before and waits for it: everything before it has been applied. */
  flush(): Promise<void>
  /** Asks for the list, as the sidebar does; the promise is its answer. */
  load(): Promise<unknown>
  /** Lets a gated list through. */
  release(): void
  list(): ProjectList | undefined
}

/** An app connected to a fake core that has these projects. */
async function connect(
  body: ProjectList,
  options: { gated?: boolean; gatedPath?: string } = {}
): Promise<Connected> {
  const http = createFakeCoreHttp()
  http.answer('/api/projects', body)
  let release = (): void => {}
  const opened = new Promise<void>((resolve) => {
    release = resolve
  })
  const fetch: typeof globalThis.fetch = async (request, init) => {
    const url = request instanceof Request ? request.url : String(request)
    if (options.gated && url.endsWith(options.gatedPath ?? '/api/projects')) await opened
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
  return {
    store,
    http,
    push,
    flush: async () => {
      const sched: SchedState = { holder: `marker-${++marker}`, waiting: [] }
      push({ type: 'sched.state', stream: 'system', v: 1, time: 0, data: sched } as Event)
      await vi.waitFor(() => expect(selectSched(store.getState())).toEqual(sched))
    },
    load: () => store.dispatch(coreApi.endpoints.listProjects.initiate()),
    release,
    list: () => coreApi.endpoints.listProjects.select()(store.getState()).data
  }
}

describe('registerProjects', () => {
  it('adds a created project, with no instructions and the time of the event', async () => {
    const { push, flush, load, list } = await connect({ seq: 1, projects: [project('p1', 'Taxes')] })
    await load()

    push(event('project.created', 2, { name: 'Kitchen' }, 'p2', 20))
    await flush()

    expect(list()).toEqual({
      seq: 2,
      projects: [project('p2', 'Kitchen', { createdAt: 20 }), project('p1', 'Taxes')]
    })
  })

  it('changes the name and the instructions, and leaves the other projects', async () => {
    const { push, flush, load, list } = await connect({
      seq: 1,
      projects: [project('p2', 'Kitchen'), project('p1', 'Taxes')]
    })
    await load()

    push(event('project.updated', 2, { name: 'Taxes 2026', instructions: 'Quote the page.' }))
    await flush()

    expect(list()?.projects).toEqual([
      project('p2', 'Kitchen'),
      project('p1', 'Taxes 2026', { instructions: 'Quote the page.' })
    ])
  })

  it('removes a deleted project', async () => {
    const { push, flush, load, list } = await connect({
      seq: 1,
      projects: [project('p2', 'Kitchen'), project('p1', 'Taxes')]
    })
    await load()

    push(deleted(2, 'p1'))
    await flush()

    expect(list()?.projects).toEqual([project('p2', 'Kitchen')])
  })

  it.each([false, true])('takes a new chat out of a deleted project, temporary: %s', async (temporary) => {
    const { store, push, flush, load } = await connect({ seq: 1, projects: [project('p1', 'Taxes')] })
    await load()
    store.dispatch(navigated(newChatRoute('p1', temporary)))

    push(deleted(2, 'p1'))
    await flush()

    expect(selectRoute(store.getState())).toEqual(newChatRoute(undefined, temporary))
  })

  it('applies an event that arrived while the list loaded, except one the list already holds', async () => {
    const { push, flush, load, release, list } = await connect(
      { seq: 3, projects: [project('p1', 'Taxes')] },
      { gated: true }
    )
    const loading = load()

    push(
      event('project.updated', 3, { name: 'Already in the list', instructions: '' }),
      event('project.created', 4, { name: 'Kitchen' }, 'p2', 20)
    )
    await flush()
    expect(list()).toBeUndefined()
    release()
    await loading

    await vi.waitFor(() =>
      expect(list()?.projects).toEqual([project('p2', 'Kitchen', { createdAt: 20 }), project('p1', 'Taxes')])
    )
  })

  it('ignores an event older than the list', async () => {
    const { push, flush, load, list } = await connect({ seq: 5, projects: [project('p1', 'Taxes')] })
    await load()

    push(event('project.updated', 4, { name: 'Too old', instructions: '' }), deleted(5, 'p1'))
    await flush()

    expect(list()).toEqual({ seq: 5, projects: [project('p1', 'Taxes')] })
  })
})

describe('registerProjectFiles', () => {
  const file = (
    id: string,
    index?: ProjectFiles['files'][number]['index']
  ): ProjectFiles['files'][number] => ({
    id,
    name: `${id}.txt`,
    kind: 'text',
    mime: 'text/plain',
    size: 5,
    tokens: 2,
    ...(index && { index })
  })
  const indexing = (id: string, done: number, failed?: boolean): Event =>
    ({
      type: 'attachment.indexing',
      stream: 'system',
      v: 1,
      time: 0,
      data: { id, done, total: 4, ...(failed && { failed }) }
    }) as Event

  /** An app whose project p1 has these files; `gated`: their list waits for release. */
  async function connectFiles(
    files: ProjectFiles['files'],
    options: { gated?: boolean } = {}
  ): Promise<
    Pick<Connected, 'push' | 'flush' | 'release' | 'load'> & { files(): ProjectFiles['files'] | undefined }
  > {
    const { http, store, push, flush, release } = await connect(
      { seq: 1, projects: [project('p1', 'Taxes')] },
      { gated: options.gated, gatedPath: '/api/projects/p1/files' }
    )
    http.answer('/api/projects/p1/files', { files, maxFiles: 50, maxTokens: 3_000_000 })
    const { listProjectFiles } = coreApi.endpoints
    return {
      push,
      flush,
      release,
      load: () => store.dispatch(listProjectFiles.initiate({ id: 'p1' })),
      files: () => listProjectFiles.select({ id: 'p1' })(store.getState()).data?.files
    }
  }

  it.each([
    ['its numbers while it goes on', indexing('f1', 1), file('f1', { state: 'indexing', done: 1, total: 4 })],
    ['that it failed', indexing('f1', 1, true), file('f1', { state: 'failed' })],
    ['nothing once it is done', indexing('f1', 4), file('f1')]
  ])("gives a file's index %s, and leaves the others", async (_, sent, expected) => {
    const { push, flush, load, files } = await connectFiles([
      file('f1', { state: 'waiting' }),
      file('f2', { state: 'waiting' })
    ])
    await load()

    push(sent)
    await flush()

    expect(files()).toEqual([expected, file('f2', { state: 'waiting' })])
  })

  it('applies the last event of a file that came while the list loaded', async () => {
    const { push, flush, load, release, files } = await connectFiles(
      [file('f1', { state: 'indexing', done: 1, total: 4 }), file('f2', { state: 'waiting' })],
      { gated: true }
    )
    const loading = load()

    push(indexing('f1', 2), indexing('f1', 4), indexing('unknown', 1))
    await flush()
    expect(files()).toBeUndefined()
    release()
    await loading

    await vi.waitFor(() => expect(files()).toEqual([file('f1'), file('f2', { state: 'waiting' })]))
  })

  it('asks for the files again after a gap in the stream', async () => {
    const { http, store } = await connect({ seq: 1, projects: [project('p1', 'Taxes')] })
    const path = '/api/projects/p1/files'
    http.answer(path, { files: [file('f1', { state: 'waiting' })], maxFiles: 50, maxTokens: 3_000_000 })
    const { listProjectFiles } = coreApi.endpoints
    await store.dispatch(listProjectFiles.initiate({ id: 'p1' }))

    http.answer(path, { files: [file('f1')], maxFiles: 50, maxTokens: 3_000_000 })
    http.hello = { log: 'log-2', head: 0, reset: true }
    http.endStreams()

    await vi.waitFor(
      () => expect(listProjectFiles.select({ id: 'p1' })(store.getState()).data?.files).toEqual([file('f1')]),
      { timeout: 5000 }
    )
  })
})
