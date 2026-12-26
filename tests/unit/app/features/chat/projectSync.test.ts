import { describe, expect, it, vi } from 'vitest'
import { createApp } from '@app/createApp'
import { coreApi } from '@app/core/coreApi'
import type { Event, ProjectItem, ProjectList, SchedState } from '@app/core/generated'
import { selectSched } from '@app/features/runs'
import type { AppStore } from '@app/store/store'
import { createFakeCoreHttp } from '../../../fakeCoreHttp'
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
async function connect(body: ProjectList, options: { gated?: boolean } = {}): Promise<Connected> {
  const http = createFakeCoreHttp()
  http.answer('/api/projects', body)
  let release = (): void => {}
  const opened = new Promise<void>((resolve) => {
    release = resolve
  })
  const fetch: typeof globalThis.fetch = async (request, init) => {
    const url = request instanceof Request ? request.url : String(request)
    if (options.gated && url.endsWith('/api/projects')) await opened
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
