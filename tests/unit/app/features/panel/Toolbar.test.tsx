import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it } from 'vitest'
import type { Attachment, Source, Transcript } from '@app/core/generated'
import { SidePanel } from '@app/features/panel'
import { fileShown, panelToggled, selectChatPanel, type PanelPlace } from '@app/features/panel/panelSlice'
import { renderWithStore } from '../../../renderWithStore'

const chat = 'c1'
const path = 'C:\\Users\\ana\\Documents\\tower.txt'
const source = (overrides: Partial<Source> = {}): Source => ({
  id: 'a1',
  name: 'tower.txt',
  path,
  state: 'ok',
  ...overrides
})

type Shown = ReturnType<typeof renderWithStore>

/** The panel of a chat, once core can be asked. */
async function show(): Promise<Shown> {
  const shown = renderWithStore(
    <SidePanel
      chat={chat}
      toggle={createRef()}
      besideRing={false}
      sidebarWidth={224}
      sidebarResizing={false}
    />
  )
  shown.coreHttp.respond('GET', '/api/attachments/a1/content', () => ({ body: 'The tower' }))
  await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
  return shown
}
const open = ({ store }: Shown, place: PanelPlace | null = null): void => {
  const file = { id: 'a1', name: 'tower.txt', pdf: false, opened: false }
  act(() => void store.dispatch(fileShown({ chat, file, place })))
}

const address = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Address' })
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const asked = ({ coreHttp }: Shown, url: string): number =>
  coreHttp.requests.filter((request) => new URL(request.url).pathname === url).length

describe('the panel’s toolbar', () => {
  it('shows where the file is, to select and copy, not to edit', async () => {
    const shown = await show()
    shown.coreHttp.answer('/api/sources/a1', source())
    open(shown)

    await waitFor(() => expect(address()).toHaveValue(path))
    expect(address()).toHaveAttribute('readonly')
    expect(address()).toHaveAttribute('title', path)

    act(() => address().focus())
    expect([address().selectionStart, address().selectionEnd]).toEqual([0, path.length])
    address().setSelectionRange(3, 3)
    fireEvent.click(address())
    expect([address().selectionStart, address().selectionEnd]).toEqual([0, path.length])
  })

  it.each([
    ['core has no path', { body: source({ path: '', state: 'moved' }) }],
    ['core answers an error', { status: 404, body: { error: 'attachment_not_found', message: 'gone' } }]
  ])('shows the name when %s', async (_name, answer) => {
    const shown = await show()
    shown.coreHttp.respond('GET', '/api/sources/a1', () => answer)
    open(shown)

    await waitFor(() => expect(asked(shown, '/api/sources/a1')).toBe(1))
    await act(() => new Promise((done) => setTimeout(done, 0)))
    expect(address()).toHaveValue('tower.txt')
  })

  it('goes back and forward between the places the file was opened at', async () => {
    const shown = await show()
    open(shown, { at: 0, len: 3 })
    expect(button('Back')).toHaveAttribute('aria-disabled', 'true')
    expect(button('Forward')).toHaveAttribute('aria-disabled', 'true')
    open(shown, { at: 4, len: 5 })
    const step = (): number => selectChatPanel(shown.store.getState(), chat).tabs[0].step

    fireEvent.click(button('Back'))
    expect(step()).toBe(0)
    expect(button('Back')).toHaveAttribute('aria-disabled', 'true')
    expect(button('Forward')).toHaveAttribute('aria-disabled', 'false')

    fireEvent.click(button('Forward'))
    expect(step()).toBe(1)
    expect(button('Forward')).toHaveAttribute('aria-disabled', 'true')
  })

  it('ends with a menu, which asks where the file is again when it opens', async () => {
    const shown = await show()
    shown.coreHttp.answer('/api/sources/a1', source())
    open(shown)
    await waitFor(() => expect(address()).toHaveValue(path))
    shown.coreHttp.answer('/api/sources/a1', source({ path: 'D:\\tower.txt' }))

    expect(screen.getByRole('toolbar').lastElementChild).toBe(button('More'))
    fireEvent.click(button('More'))

    await waitFor(() => expect(address()).toHaveValue('D:\\tower.txt'))
  })

  it('Reload asks for the place and the text again', async () => {
    const shown = await show()
    shown.coreHttp.answer('/api/sources/a1', source())
    open(shown)
    await waitFor(() => expect(address()).toHaveValue(path))
    const before = asked(shown, '/api/attachments/a1/content')
    shown.coreHttp.answer('/api/sources/a1', source({ path: 'D:\\tower.txt' }))

    fireEvent.click(button('Reload'))

    await waitFor(() => expect(address()).toHaveValue('D:\\tower.txt'))
    expect(asked(shown, '/api/sources/a1')).toBe(2)
    await waitFor(() => expect(asked(shown, '/api/attachments/a1/content')).toBe(before + 1))
  })
})

describe('the start page', () => {
  const file = (id: string, kind: Attachment['kind'], name: string): Attachment => ({
    id,
    kind,
    mime: kind === 'image' ? 'image/png' : 'text/plain',
    name,
    size: 1,
    tokens: 1
  })
  const transcript: Transcript = {
    seq: 1,
    items: [
      {
        kind: 'input',
        seq: 1,
        runId: 'r1',
        time: 0,
        text: 'When?',
        attachments: [file('a1', 'text', 'tower.txt'), file('p1', 'image', 'photo.png')]
      }
    ],
    runs: [],
    activeRun: null,
    context: {
      rev: 0,
      used: 0,
      size: 0,
      parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 },
      estimated: []
    }
  }

  it('lists the text files of the chat, and a click opens one in its place', async () => {
    const shown = await show()
    shown.coreHttp.answer('/api/chats/c1/messages', transcript)
    act(() => void shown.store.dispatch(panelToggled({ chat })))

    fireEvent.click(await screen.findByRole('button', { name: 'tower.txt' }))

    expect(screen.queryByText('photo.png')).toBeNull()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['tower.txt'])
    expect(screen.getByRole('tabpanel', { name: 'tower.txt' })).toHaveFocus()
  })
})
