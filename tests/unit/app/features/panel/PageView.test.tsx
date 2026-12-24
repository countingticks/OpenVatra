import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelInfo } from '@app/core/types'
import { pageOpened, pageSized, panelToggled, selectChatPanel } from '@app/features/panel/panelSlice'
import { Shell } from '@app/shell/Shell'
import { navigated, settingsOpened, tabSelected } from '@app/store/uiSlice'
import { setOverPanel } from '@app/ui/overPanel'
import type { PageState } from '@shared/browser'
import type { Settings } from '@shared/settings'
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
const chat = 'c1'
const a = 'https://a.test/'
const placeBox = { x: 700, y: 78, width: 500, height: 700 }
/** Over the page, and to the left of it. */
const over = new DOMRect(900, 74, 224, 120)
const beside = new DOMRect(400, 74, 224, 120)

type Shown = ReturnType<typeof renderWithStore>

/** Where the page's place and what opens over the app are; jsdom lays nothing out. */
let boxes: { place: DOMRect; overlay: DOMRect }
const usualWidth = window.innerWidth

beforeEach(() => {
  window.innerWidth = 1200
  boxes = { place: DOMRect.fromRect(placeBox), overlay: over }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.parentElement?.getAttribute('role') === 'tabpanel') return boxes.place
    // A button that gets the focus back shows its hint, which would be over the page too.
    const isHint = this.closest('[data-hint]') ?? this.querySelector('[data-hint]')
    return this.hasAttribute('data-open') && !isHint ? boxes.overlay : new DOMRect()
  })
})

afterEach(() => {
  act(() => setOverPanel(false))
  vi.useRealTimers()
  vi.restoreAllMocks()
  window.innerWidth = usualWidth
})

/** The app on a chat with a closed panel, on fake timers. */
async function show(saved: Partial<Settings> = {}): Promise<Shown> {
  const shown = renderWithStore(<Shell />, { lastRoute: `chat/${chat}`, ...saved }, { models: [tiny] })
  for (const id of [chat, 'c2']) {
    shown.coreHttp.answer(`/api/chats/${id}`, {
      seq: 0,
      chat: { id, title: id, titleSource: 'auto', model: 'tiny', updatedAt: 0 }
    })
    shown.coreHttp.answer(`/api/chats/${id}/messages`, {
      seq: 0,
      items: [],
      runs: [],
      activeRun: null,
      context: { used: 0, size: 0, parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 } }
    })
  }
  await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
  await screen.findByRole('button', { name: 'Side panel' })
  vi.useFakeTimers()
  return shown
}
/** In small steps: React renders, and so starts its next timer, only at the end of each act. */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 8)
    await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 8))))
}
const openPage = ({ store }: Shown, url: string | null = a): void =>
  act(() => void store.dispatch(pageOpened({ chat, url })))
/** The app with a page in its place; what main was told so far is forgotten. */
async function showPage(saved: Partial<Settings> = {}): Promise<Shown> {
  const shown = await show(saved)
  openPage(shown)
  await pass(400)
  expect(shown.platform.browser.place).toHaveBeenCalled()
  shown.platform.browser.place.mockClear()
  shown.platform.browser.hide.mockClear()
  return shown
}
const say = ({ platform }: Shown, change: Partial<PageState>): void =>
  act(() =>
    platform.browser.emitState({
      tab: 1,
      url: a,
      title: 'A',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      failure: null,
      ...change
    })
  )

const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const placed = ({ platform }: Shown): unknown[] => platform.browser.place.mock.calls
const hidden = ({ platform }: Shown): number => platform.browser.hide.mock.calls.length
const covers = ({ platform }: Shown): boolean[] => platform.browser.cover.mock.calls.map(([on]) => on)
const hole = (): string | null => document.documentElement.getAttribute('data-page')

describe('when a web page is placed', () => {
  it('once the panel has stopped moving, 250 ms after it was opened', async () => {
    const shown = await show()
    openPage(shown)

    await pass(249)
    expect(placed(shown)).toEqual([])
    expect(hole()).toBeNull()

    // The slide starts two frames after the panel is told to open.
    await pass(41)
    expect(placed(shown)).toEqual([[1, placeBox]])
    expect(hole()).toBe('beside')
  })

  it('hidden while the panel expands and shrinks, and placed again after', async () => {
    const shown = await showPage()
    const wide = { x: 224, y: 78, width: 976, height: 700 }

    fireEvent.click(button('Expand side panel'))
    expect(hidden(shown)).toBe(1)
    expect(hole()).toBeNull()
    boxes.place = DOMRect.fromRect(wide)
    await pass(249)
    expect(placed(shown)).toEqual([])
    await pass(1)
    expect(placed(shown)).toEqual([[1, wide]])
    expect(hole()).toBe('expanded')

    fireEvent.click(button('Shrink side panel'))
    expect(hidden(shown)).toBe(2)
    expect(hole()).toBeNull()
    await pass(250)
    expect(placed(shown)).toHaveLength(2)
    expect(hole()).toBe('beside')
  })

  it('at once with reduced motion', async () => {
    const shown = await show({ motion: 'off' })

    openPage(shown)
    expect(placed(shown)).toEqual([[1, placeBox]])

    boxes.place = new DOMRect(224, 78, 976, 700)
    fireEvent.click(button('Expand side panel'))
    expect(placed(shown)).toHaveLength(2)
    expect(hole()).toBe('expanded')
  })

  it('told again when its box changes, not when it is the same', async () => {
    const shown = await showPage()

    fireEvent(window, new Event('resize'))
    say(shown, { title: 'Another' })
    expect(placed(shown)).toEqual([])

    boxes.place = new DOMRect(700, 78, 500, 600)
    fireEvent(window, new Event('resize'))
    expect(placed(shown)).toEqual([[1, { ...placeBox, height: 600 }]])
    expect(hidden(shown)).toBe(0)
  })

  it('is told the box of a new viewport once, by the same element', async () => {
    const shown = await showPage()
    const place = (): Element | null => screen.getByRole('tabpanel').lastElementChild
    const element = place()
    const phone = { x: 800, y: 90, width: 300, height: 650 }
    const size = (viewport: 'phone' | 'responsive'): void =>
      act(() => void shown.store.dispatch(pageSized({ chat, key: 'page-1', viewport })))

    boxes.place = DOMRect.fromRect(phone)
    size('phone')
    expect(placed(shown)).toEqual([[1, phone]])
    expect(place()).toBe(element)

    boxes.place = DOMRect.fromRect(placeBox)
    size('responsive')
    expect(placed(shown)).toEqual([
      [1, phone],
      [1, placeBox]
    ])
    expect(place()).toBe(element)
    expect(hidden(shown)).toBe(0)
  })

  it('an address typed in an empty tab places it', async () => {
    const shown = await show()
    openPage(shown, null)
    await pass(400)
    expect(placed(shown)).toEqual([])
    expect(hole()).toBeNull()

    const address = screen.getByRole('textbox', { name: 'Address' })
    fireEvent.change(address, { target: { value: 'a.test' } })
    fireEvent.keyDown(address, { key: 'Enter' })

    expect(placed(shown)).toEqual([[1, placeBox]])
  })
})

describe('when a web page is hidden', () => {
  it.each<[string, (shown: Shown) => void]>([
    ['another tab is shown', () => fireEvent.click(button('New tab'))],
    ['the panel closes', () => fireEvent.click(button('Side panel'))],
    ['the Code tab is shown', ({ store }) => act(() => void store.dispatch(tabSelected('code')))],
    [
      'another chat is shown',
      ({ store }) => act(() => void store.dispatch(navigated({ tab: 'chat', chatId: 'c2' })))
    ],
    ['the page fails', (shown) => say(shown, { failure: 'unreachable' })]
  ])('%s', async (_case, act) => {
    const shown = await showPage()

    act(shown)

    expect(hidden(shown)).toBe(1)
    expect(hole()).toBeNull()
    await pass(400)
    expect(placed(shown)).toEqual([])
  })

  it('comes back with its tab', async () => {
    const shown = await showPage()
    fireEvent.click(button('New tab'))

    fireEvent.click(screen.getByRole('tab', { name: 'a.test' }))

    expect(placed(shown)).toEqual([[1, placeBox]])
  })

  it('stays hidden in a panel that is closed again before it has opened', async () => {
    const shown = await show()
    openPage(shown)
    await pass(100)
    act(() => void shown.store.dispatch(panelToggled({ chat })))
    await pass(1000)

    expect(selectChatPanel(shown.store.getState(), chat).open).toBe(false)
    expect(placed(shown)).toEqual([])
  })
})

describe('what lies over a web page', () => {
  it('its own menu covers it until it closes', async () => {
    const shown = await showPage()
    expect(covers(shown)).toEqual([])

    fireEvent.click(button('More'))
    await pass(50)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(covers(shown)).toEqual([true])

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await pass(50)
    expect(covers(shown)).toEqual([true, false])
    expect(hidden(shown)).toBe(0)
  })

  it('a menu elsewhere does not cover it', async () => {
    const shown = await showPage()
    boxes.overlay = beside

    fireEvent.click(button('More'))
    await pass(50)

    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(covers(shown)).toEqual([])
  })

  it('Settings covers it', async () => {
    const shown = await showPage()

    act(() => void shown.store.dispatch(settingsOpened()))
    await pass(50)

    expect(covers(shown)).toEqual([true])
  })

  it('the resize edge covers it while it is held', async () => {
    const shown = await showPage()
    const edge = screen.getByRole('separator', { name: 'Resize side panel' })
    // jsdom has no pointer capture.
    edge.setPointerCapture = () => undefined

    fireEvent.pointerDown(edge, { button: 0, pointerId: 1 })
    expect(covers(shown)).toEqual([true])

    fireEvent.lostPointerCapture(edge, { pointerId: 1 })
    expect(covers(shown)).toEqual([true, false])
  })

  it('Ember covers it while it is away, told once for more than one reason', async () => {
    const shown = await showPage()

    act(() => setOverPanel(true))
    expect(covers(shown)).toEqual([true])
    fireEvent.click(button('More'))
    await pass(50)
    act(() => setOverPanel(false))
    expect(covers(shown)).toEqual([true])

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await pass(50)
    expect(covers(shown)).toEqual([true, false])
  })
})
