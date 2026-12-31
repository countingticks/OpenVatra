import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidePanel } from '@app/features/panel'
import {
  fileShown,
  newChatKey,
  panelMoved,
  panelToggled,
  stepped,
  tabAdded,
  tabClosed,
  tabSelected,
  type PanelPlace
} from '@app/features/panel/panelSlice'
import { TextView } from '@app/features/panel/TextView'
import { renderWithStore } from '../../../renderWithStore'

const passage = 'The tower opened in 1889.'
const body = `Start \u{1F600}\n${passage}\nThe end.`
const at = body.indexOf(passage)
const place: PanelPlace = { at, len: passage.length }

const placed = (): (string | null)[] =>
  Array.from(document.querySelectorAll('[data-place]'), (part) => part.textContent)

describe("a file's text", () => {
  /** jsdom has no layout: the passage starts this far down a view of 300px. */
  let passageTop = 900

  beforeEach(() => {
    passageTop = 900
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(() => passageTop)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const view = (shown: PanelPlace | null, asked = 1): React.JSX.Element => (
    <div role="tabpanel">
      <TextView text={body} place={shown} asked={asked} />
    </div>
  )
  const scroller = (): HTMLElement => screen.getByRole('tabpanel')

  it('scrolls the start of the passage to a third of the height, without marking it', () => {
    render(view(place))

    expect(placed()).toEqual([passage])
    expect(document.querySelector('mark')).toBeNull()
    expect(scroller().textContent).toBe(body)
    expect(scroller().scrollTop).toBe(800)
  })

  it('scrolls there again each time it is asked for, and not otherwise', () => {
    const { rerender } = render(view(place))
    scroller().scrollTop = 10

    rerender(view({ ...place }))
    expect(scroller().scrollTop).toBe(10)

    rerender(view(place, 2))
    expect(scroller().scrollTop).toBe(800)
  })

  it.each([
    ['a place past the end', { at: 5000, len: 10 }],
    ['a place that ends past the end', { at, len: 5000 }],
    ['no place, as from its chip', null]
  ])('stays at the top for %s', (_name, shown) => {
    render(view(shown))

    expect(placed()).toEqual([])
    expect(scroller().textContent).toBe(body)
    expect(scroller().scrollTop).toBe(0)
  })

  it.each([
    ['keeps a passage in view where it was', 800, 1100],
    ['leaves the reader alone who has scrolled past it', 2000, 2000]
  ])('wrapped to another width, it %s', (_name, scrolledTo, after) => {
    let resized = (): void => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe = vi.fn()
        disconnect = vi.fn()
      }
    )
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400)
    render(view(place))
    scroller().scrollTop = scrolledTo
    fireEvent.scroll(scroller())

    passageTop = 1200
    width.mockReturnValue(300)
    resized()

    expect(scroller().scrollTop).toBe(after)
  })
})

describe('a file in the panel', () => {
  const chat = 'c1'
  const file = (id: string): { id: string; name: string; pdf: boolean; opened: boolean } => ({
    id,
    name: `${id}.txt`,
    pdf: false,
    opened: false
  })

  /** A panel of whichever chat `setChat` named last. */
  let setChat: (next: string) => void
  function Panel(): React.JSX.Element {
    const [shown, setShown] = useState(chat)
    setChat = setShown
    return (
      <SidePanel
        chat={shown}
        toggle={createRef()}
        besideRing={false}
        sidebarWidth={224}
        sidebarResizing={false}
      />
    )
  }

  async function show(answer: () => { status?: number; body?: unknown }): Promise<{
    store: ReturnType<typeof renderWithStore>['store']
    content(): HTMLElement
  }> {
    const { store, coreHttp } = renderWithStore(<Panel />)
    for (const id of ['a', 'b']) coreHttp.respond('GET', `/api/attachments/${id}/content`, answer)
    await waitFor(() => expect(store.getState().coreConnection).not.toBeNull())
    return { store, content: () => screen.getByRole('tabpanel') }
  }

  it('says that it loads, then shows the text the model read', async () => {
    const { store, content } = await show(() => ({ body }))

    act(() => void store.dispatch(fileShown({ chat, file: file('a'), place })))

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await waitFor(() => expect(content().textContent).toBe(body))
    expect(placed()).toEqual([passage])
  })

  it("says so when it can't be loaded", async () => {
    const { store } = await show(() => ({ status: 404, body: { error: 'not_found', message: 'gone' } }))

    act(() => void store.dispatch(fileShown({ chat, file: file('a'), place })))

    expect(await screen.findByText("Couldn't load this file.")).toBeInTheDocument()
  })

  it('keeps the shown text while Reload asks for it again', async () => {
    let text = body
    const { store, content } = await show(() => ({ body: text }))
    act(() => void store.dispatch(fileShown({ chat, file: file('a'), place })))
    await waitFor(() => expect(content().textContent).toBe(body))
    content().scrollTop = 40

    text = `${body} More.`
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))

    expect(content().textContent).toBe(body)
    await waitFor(() => expect(content().textContent).toBe(text))
    expect(content().scrollTop).toBe(40)
  })

  it('each tab keeps its scroll, also over a close; a step wins over it', async () => {
    const { store, content } = await show(() => ({ body }))
    const go = (action: Parameters<typeof store.dispatch>[0]): void => act(() => void store.dispatch(action))
    go(fileShown({ chat, file: file('a'), place: null }))
    go(fileShown({ chat, file: file('a'), place }))
    await waitFor(() => expect(content().textContent).toBe(body))
    content().scrollTop = 120
    fireEvent.scroll(content())

    go(fileShown({ chat, file: file('b'), place: null }))
    await waitFor(() => expect(content().textContent).toBe(body))
    expect(content().scrollTop).toBe(0)
    go(tabSelected({ chat, key: 'a' }))
    expect(content().scrollTop).toBe(120)

    go(panelToggled({ chat }))
    go(panelToggled({ chat }))
    expect(content().scrollTop).toBe(120)

    go(stepped({ chat, by: -1 }))
    expect(content().scrollTop).toBe(0)
  })

  describe('whose tab is gone', () => {
    // Without layout: each passage is as far down as its text, so another one is at another place.
    const other: PanelPlace = { at: 0, len: 5 }
    const topOf = (stretch: string): number => stretch.length * 10

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
        return topOf(this.textContent)
      })
    })
    afterEach(() => vi.restoreAllMocks())

    it.each([
      ['the last tab', false],
      ['one of two tabs', true]
    ])('opens at the new place after %s was closed', async (_name, second) => {
      const { store, content } = await show(() => ({ body }))
      const go = (action: Parameters<typeof store.dispatch>[0]): void =>
        act(() => void store.dispatch(action))
      if (second) go(fileShown({ chat, file: file('b'), place: null }))
      go(fileShown({ chat, file: file('a'), place }))
      await waitFor(() => expect(content().scrollTop).toBe(topOf(passage)))
      content().scrollTop = 120
      fireEvent.scroll(content())

      go(tabClosed({ chat, key: 'a' }))
      go(fileShown({ chat, file: file('a'), place: other }))

      await waitFor(() => expect(placed()).toEqual(['Start']))
      expect(content().scrollTop).toBe(topOf('Start'))
    })
  })

  it('two chats with the same file each keep their own scroll', async () => {
    const { store, content } = await show(() => ({ body }))
    const go = (action: Parameters<typeof store.dispatch>[0]): void => act(() => void store.dispatch(action))
    go(fileShown({ chat, file: file('a'), place: null }))
    await waitFor(() => expect(content().textContent).toBe(body))
    content().scrollTop = 120
    fireEvent.scroll(content())
    go(fileShown({ chat: 'c2', file: file('a'), place: null }))

    act(() => setChat('c2'))
    expect(content().scrollTop).toBe(0)
    act(() => setChat(chat))
    expect(content().scrollTop).toBe(120)
  })

  it('a new chat that gets its id takes its scroll along; the next new chat starts afresh', async () => {
    const { store, content } = await show(() => ({ body }))
    const go = (action: Parameters<typeof store.dispatch>[0]): void => act(() => void store.dispatch(action))
    act(() => setChat(newChatKey))
    go(fileShown({ chat: newChatKey, file: file('a'), place: null }))
    await waitFor(() => expect(content().textContent).toBe(body))
    content().scrollTop = 120
    fireEvent.scroll(content())
    go(tabAdded({ chat: newChatKey }))

    act(() => {
      store.dispatch(panelMoved({ to: 'c9' }))
      setChat('c9')
    })
    go(tabSelected({ chat: 'c9', key: 'a' }))
    expect(content().scrollTop).toBe(120)

    act(() => setChat(newChatKey))
    go(fileShown({ chat: newChatKey, file: file('a'), place: null }))
    expect(content().scrollTop).toBe(0)
  })
})
