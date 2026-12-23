import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidePanel } from '@app/features/panel'
import {
  fileShown,
  panelToggled,
  stepped,
  tabSelected,
  type PanelPlace
} from '@app/features/panel/panelSlice'
import { TextView } from '@app/features/panel/TextView'
import { renderWithStore } from '../../../renderWithStore'

const passage = 'The tower opened in 1889.'
const body = `Start \u{1F600}\n${passage}\nThe end.`
const at = body.indexOf(passage)
const place: PanelPlace = { at, len: passage.length }

const marks = (): (string | null)[] =>
  Array.from(document.querySelectorAll('mark'), (mark) => mark.textContent)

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

  it('marks exactly the passage and scrolls its start to a third of the height', () => {
    render(view(place))

    expect(marks()).toEqual([passage])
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
  ])('marks nothing for %s', (_name, shown) => {
    render(view(shown))

    expect(marks()).toEqual([])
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

  async function show(answer: () => { status?: number; body?: unknown }): Promise<{
    store: ReturnType<typeof renderWithStore>['store']
    content(): HTMLElement
  }> {
    const { store, coreHttp } = renderWithStore(<SidePanel chat={chat} toggle={createRef()} />)
    for (const id of ['a', 'b']) coreHttp.respond('GET', `/api/attachments/${id}/content`, answer)
    await waitFor(() => expect(store.getState().coreConnection).not.toBeNull())
    return { store, content: () => screen.getByRole('tabpanel') }
  }

  it('says that it loads, then shows the text the model read', async () => {
    const { store, content } = await show(() => ({ body }))

    act(() => void store.dispatch(fileShown({ chat, file: file('a'), place })))

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await waitFor(() => expect(content().textContent).toBe(body))
    expect(marks()).toEqual([passage])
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
})
