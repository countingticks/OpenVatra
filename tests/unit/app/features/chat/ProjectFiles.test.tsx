import { webcrypto } from 'node:crypto'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event, ProjectFile } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { navigated } from '@app/store/uiSlice'
import { useNodeUploads } from '../../../nodeUploads'
import { renderWithStore } from '../../../renderWithStore'

const tiny: ModelInfo = {
  id: 'tiny',
  state: 'stopped',
  busy: false,
  sizeBytes: 1024 ** 3,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: 'tiny',
  quant: null,
  tags: [],
  memory: null
}

const file = (id: string, name: string, index?: ProjectFile['index']): ProjectFile => ({
  id,
  name,
  kind: 'text',
  mime: 'text/plain',
  size: 5,
  tokens: 2,
  ...(index && { index })
})
const picked = (name: string): File => new File(['hello'], name)

interface Shown extends ReturnType<typeof renderWithStore> {
  /** What core has now. */
  setFiles(files: ProjectFile[]): void
  /** Holds core's answers to these requests on the project's files until the returned function is called. */
  hold(method: string): () => void
}

let projects = 0
let path = ''

/** The app on the page of a project of its own, with these files; core answers a removal and an upload. */
function show(start: ProjectFile[], maxFiles = 50): Shown {
  const id = `files-${++projects}`
  path = `/api/projects/${id}/files`
  let files = start
  const rendered = renderWithStore(<Shell />, { lastRoute: `chat/project/${id}` }, { models: [tiny] })
  const { coreHttp } = rendered
  const holds = new Map<string, Promise<void>>()
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const answer = await coreHttp.fetch(input, init)
    if (input instanceof Request && new URL(input.url).pathname.startsWith(path))
      await holds.get(input.method)
    return answer
  })
  const canRemove = ({ id }: ProjectFile): void =>
    coreHttp.respond('DELETE', `${path}/${id}`, () => {
      files = files.filter((item) => item.id !== id)
      return { status: 204 }
    })
  coreHttp.answer('/api/projects', {
    seq: 1,
    projects: [{ id, name: 'Taxes', instructions: '', createdAt: 1 }]
  })
  coreHttp.respond('GET', path, () => ({ body: { files, maxFiles, maxTokens: 3_000_000 } }))
  coreHttp.respond('POST', path, (request) => {
    const added = file(`added-${files.length}`, request.files[0].filename)
    files = [added, ...files]
    canRemove(added)
    return { status: 201, body: added }
  })
  files.forEach(canRemove)
  return {
    ...rendered,
    setFiles: (next) => {
      files = next
    },
    hold: (method) => {
      const { promise, resolve } = Promise.withResolvers<void>()
      holds.set(method, promise)
      return resolve
    }
  }
}

const main = (): HTMLElement => screen.getByRole('main')
const section = (): Promise<HTMLElement> => within(main()).findByRole('region', { name: 'Files' })
const button = (name: string): HTMLElement => within(main()).getByRole('button', { name })
/** What each row says, without its button's icon. */
const rows = (): string[] =>
  within(within(main()).getByRole('region', { name: 'Files' }))
    .queryAllByRole('listitem')
    .map((row) => row.textContent)

async function add(...files: File[]): Promise<void> {
  const input = (await section()).querySelector('input[type="file"]')
  if (!(input instanceof HTMLInputElement)) throw new Error('no file input')
  Object.defineProperty(input, 'files', { value: files, configurable: true })
  fireEvent.change(input)
}

describe('ProjectFiles', () => {
  useNodeUploads()
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto)
  })

  it('says what a new project is for, and draws nothing before core answered', async () => {
    const { hold } = show([])
    const release = hold('GET')
    await within(main()).findByRole('region', { name: 'Instructions' })
    expect(within(main()).queryByRole('region', { name: 'Files' })).toBeNull()
    release()

    expect(
      within(await section()).getByText(/^Answers in this project use the parts of these files/)
    ).toBeInTheDocument()
    expect(button('Add files')).toBeEnabled()
  })

  it('lists the files as core does, each with how far its index is', async () => {
    show([
      file('f1', 'waiting.txt', { state: 'waiting' }),
      file('f2', 'started.txt', { state: 'indexing', done: 0, total: 0 }),
      file('f3', 'going.txt', { state: 'indexing', done: 29, total: 100 }),
      file('f4', 'failed.txt', { state: 'failed' }),
      file('f5', 'done.txt')
    ])
    await section()

    expect(rows()).toEqual([
      'waiting.txtWaiting',
      'started.txtIndexing 0%',
      'going.txtIndexing 29%',
      'failed.txtFound by its words only',
      'done.txt'
    ])
    expect(within(main()).queryByText(/^Answers in this project/)).toBeNull()
  })

  it('follows the index of a file', async () => {
    const { coreHttp } = show([file('f1', 'a.txt', { state: 'waiting' })])
    await section()
    const push = (done: number): void =>
      act(() =>
        coreHttp.push({
          data: {
            type: 'attachment.indexing',
            stream: 'system',
            v: 1,
            time: 0,
            data: { id: 'f1', done, total: 8 }
          } as Event
        })
      )

    push(3)
    await waitFor(() => expect(rows()).toEqual(['a.txtIndexing 37%']))
    push(8)
    await waitFor(() => expect(rows()).toEqual(['a.txt']))
  })

  it('shows the files on their way first, those refused with the reason, until each is there or dismissed', async () => {
    const { hold } = show([file('f1', 'old.txt')])
    await section()
    const release = hold('POST')

    await add(picked('a.txt'), picked('photo.png'), picked('b.txt'))

    expect(rows()).toEqual([
      'a.txtReading…',
      "photo.pngImages can't be added to a project.",
      'b.txtReading…',
      'old.txt'
    ])
    expect(within(main()).getByRole('alert')).toHaveTextContent("Images can't be added to a project.")
    expect(button('Stop adding a.txt')).toBeInTheDocument()
    release()
    await waitFor(() =>
      expect(rows()).toEqual(["photo.pngImages can't be added to a project.", 'b.txt', 'a.txt', 'old.txt'])
    )
    fireEvent.click(button('Dismiss photo.png'))
    expect(rows()).toEqual(['b.txt', 'a.txt', 'old.txt'])
  })

  it('opens a file in the side panel, and closing that puts the focus back on its name', async () => {
    const { coreHttp } = show([file('f1', 'a.txt')])
    coreHttp.answer('/api/attachments/f1/content', 'what the file says')
    await section()
    button('Open a.txt').focus()

    fireEvent.click(button('Open a.txt'))
    const panel = await screen.findByRole('region', { name: 'Side panel' })
    expect(await within(panel).findByText('what the file says')).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

    await waitFor(() => expect(button('Open a.txt')).toHaveFocus())
  })

  it('removes files, the focus going to the next row, then the one before, then Add files', async () => {
    const { hold } = show([file('f1', 'a.txt'), file('f2', 'b.txt'), file('f3', 'c.txt')])
    await section()
    const remove = (name: string): void => {
      button(`Remove ${name}`).focus()
      fireEvent.click(button(`Remove ${name}`))
    }
    const release = hold('DELETE')

    remove('b.txt')
    expect(rows()).toHaveLength(3)
    release()
    await waitFor(() => expect(rows()).toEqual(['a.txt', 'c.txt']))
    expect(button('Remove c.txt')).toHaveFocus()

    remove('c.txt')
    await waitFor(() => expect(rows()).toEqual(['a.txt']))
    expect(button('Remove a.txt')).toHaveFocus()

    remove('a.txt')
    await waitFor(() => expect(rows()).toEqual([]))
    expect(button('Add files')).toHaveFocus()
  })

  it('leaves the focus alone when it went elsewhere before the file was gone', async () => {
    const { hold } = show([file('f1', 'a.txt'), file('f2', 'b.txt')])
    await section()
    const release = hold('DELETE')
    fireEvent.click(button('Remove a.txt'))
    button('Add files').focus()
    release()

    await waitFor(() => expect(rows()).toEqual(['b.txt']))
    expect(button('Add files')).toHaveFocus()
  })

  it('says in the row why a file could not be removed', async () => {
    const { coreHttp } = show([file('f1', 'a.txt'), file('f2', 'b.txt')])
    await section()
    const body = { error: 'chat_unavailable', message: 'chat storage is not available' }
    coreHttp.answer(`${path}/f1`, body, { method: 'DELETE', status: 503 })

    fireEvent.click(button('Remove a.txt'))

    await waitFor(() => expect(rows()).toEqual(['a.txtchat storage is not available', 'b.txt']))
  })

  it('keeps the focus on a file that arrives while its stop button has it', async () => {
    const { hold } = show([file('f1', 'old.txt')])
    await section()
    const release = hold('POST')
    await add(picked('a.txt'), picked('photo.png'))
    button('Stop adding a.txt').focus()
    release()

    await waitFor(() =>
      expect(rows()).toEqual(["photo.pngImages can't be added to a project.", 'a.txt', 'old.txt'])
    )
    expect(button('Open a.txt')).toHaveFocus()
  })

  it('takes no more files once the project is full, and says so for those dropped', async () => {
    show([file('f1', 'a.txt'), file('f2', 'b.txt')], 2)
    await section()

    expect(button('Add files')).toBeDisabled()
    expect(
      within(main()).getByText('This project has 2 files, the most it can hold. Remove one to add another.')
    ).toBeInTheDocument()

    fireEvent.drop(await section(), { dataTransfer: { types: ['Files'], files: [picked('c.txt')] } })
    expect(rows()).toEqual(['c.txtA project can have at most 2 files.', 'a.txt', 'b.txt'])

    fireEvent.click(button('Remove b.txt'))
    await waitFor(() => expect(button('Add files')).toBeEnabled())
  })

  it("says when the files couldn't be loaded, and tries again", async () => {
    const { coreHttp } = show([])
    const body = { error: 'chat_unavailable', message: 'chat storage is not available' }
    coreHttp.answer(path, body, { status: 503 })
    await section()

    expect(await within(main()).findByText("Files couldn't be loaded")).toBeInTheDocument()
    expect(button('Add files')).toBeDisabled()
    expect(within(main()).queryByText(/^Answers in this project/)).toBeNull()

    coreHttp.answer(path, { files: [file('f1', 'a.txt')], maxFiles: 50, maxTokens: 3_000_000 })
    button('Try again').focus()
    fireEvent.click(button('Try again'))

    await waitFor(() => expect(rows()).toEqual(['a.txt']))
    expect(within(main()).queryByText("Files couldn't be loaded")).toBeNull()
    expect(button('Add files')).toHaveFocus()
  })

  it('adds files dropped anywhere on the page, with a frame while they are over it', async () => {
    show([])
    await section()
    const title = within(main()).getByRole('heading', { level: 1, name: 'Taxes' })
    const frame = 'Drop files to add them to this project'

    fireEvent.dragEnter(title, { dataTransfer: { types: ['Files'], files: [], dropEffect: 'none' } })
    expect(screen.getByText(frame)).toBeInTheDocument()
    fireEvent.drop(title, { dataTransfer: { types: ['Files'], files: [picked('a.txt')] } })

    expect(screen.queryByText(frame)).toBeNull()
    await waitFor(() => expect(rows()).toEqual(['a.txt']))
  })

  it('goes on adding while a chat is open', async () => {
    const { store, hold } = show([])
    await section()
    const release = hold('POST')
    await add(picked('a.txt'), picked('b.txt'))
    const projectId = `files-${projects}`

    act(() => void store.dispatch(navigated({ tab: 'chat' })))
    expect(await screen.findByRole('textbox', { name: 'Message' })).toBeInTheDocument()
    act(() => void store.dispatch(navigated({ tab: 'chat', projectId })))
    await section()
    expect(rows()).toEqual(['a.txtReading…', 'b.txtReading…'])
    release()

    await waitFor(() => expect(rows()).toEqual(['b.txt', 'a.txt']))
  })

  it("lists the project's files on the side panel's start page, and opens one there", async () => {
    const { coreHttp } = show([file('f1', 'a.txt'), file('f2', 'b.txt')])
    coreHttp.answer('/api/attachments/f2/content', 'what the file says')
    await section()

    fireEvent.click(screen.getByRole('button', { name: 'Side panel' }))
    const panel = await screen.findByRole('region', { name: 'Side panel' })
    expect(within(panel).getByRole('heading', { name: 'In this project' })).toBeInTheDocument()
    expect(within(panel).queryByRole('heading', { name: 'In this chat' })).toBeNull()
    expect(within(panel).getByRole('button', { name: 'a.txt' })).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole('button', { name: 'b.txt' }))

    expect(await within(panel).findByText('what the file says')).toBeInTheDocument()
  })
})
