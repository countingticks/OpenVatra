import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatItem, Transcript } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { selectSidebarOpen } from '@app/store/uiSlice'
import type { Settings } from '../../../../src/shared/settings'
import { endFakeFrames } from '../../endFakeFrames'
import { renderWithStore } from '../../renderWithStore'
import { coreWrites } from '../../fakeCoreHttp'
import { FloatingPanelProvider, useFloatingPanel, type FloatingPanel } from '@app/ui/floatingPanel'

const panel = (): HTMLElement => document.getElementById('sidebar') as HTMLElement
const toggle = (): HTMLElement => screen.getByRole('button', { name: 'Sidebar' })
const hover = (): void => {
  fireEvent.mouseEnter(toggle())
}
const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}
const moveTo = (clientX: number, buttons = 0): void => {
  fireEvent.mouseMove(window, { clientX, clientY: 300, buttons })
}
const expectState = (state: string, inert: boolean): void => {
  expect(panel()).toHaveAttribute('data-state', state)
  if (inert) expect(panel()).toHaveAttribute('inert')
  else expect(panel()).not.toHaveAttribute('inert')
}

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
const aChat: ChatItem = {
  id: 'c1',
  title: 'A chat',
  titleSource: 'auto',
  model: 'tiny',
  createdAt: 0,
  updatedAt: 0,
  activeRun: null
}
const transcript: Transcript = {
  seq: 0,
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
}

function show(
  saved: Partial<Settings> = {},
  storage?: Record<string, string>
): ReturnType<typeof renderWithStore> {
  const rendered = renderWithStore(<Shell />, { sidebarOpen: false, ...saved }, { models: [tiny], storage })
  rendered.coreHttp.answer('/api/chats', { seq: 1, chats: [aChat] })
  rendered.coreHttp.answer('/api/chats/c1', { seq: 1, chat: aChat })
  rendered.coreHttp.answer('/api/chats/c1/messages', transcript)
  return rendered
}

function fakeTimers(): void {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame']
  })
}

/** Rests on the button for the 300 ms, so the panel floats. */
function float(): void {
  hover()
  advance(300)
  expectState('floating', false)
}

afterEach(() => {
  endFakeFrames()
})

describe('floating sidebar', () => {
  it('floats after 300 ms on the button, without opening it or saving anything', () => {
    fakeTimers()
    const { store, saveSettings } = show()

    hover()
    advance(299)
    expectState('closed', true)

    advance(1)
    expectState('floating', false)
    expect(selectSidebarOpen(store.getState())).toBe(false)
    expect(saveSettings).not.toHaveBeenCalled()
  })

  it('does nothing when the mouse leaves or the button is clicked before 300 ms', () => {
    fakeTimers()
    show()

    hover()
    advance(200)
    fireEvent.mouseLeave(toggle())
    advance(500)
    expectState('closed', true)

    hover()
    advance(200)
    fireEvent.click(toggle())
    advance(500)
    expectState('open', false)
  })

  it('does not open when the button only gets the keyboard focus', () => {
    fakeTimers()
    show()

    toggle().focus()
    advance(1000)

    expectState('closed', true)
  })

  describe('leaving', () => {
    it('closes 220 ms after the mouse went outside, and slides out for 200 ms more', () => {
      fakeTimers()
      show()
      float()

      moveTo(400)
      advance(219)
      expectState('floating', false)

      advance(1)
      expectState('leaving', true)

      advance(199)
      expectState('leaving', true)
      advance(1)
      expectState('closed', true)
    })

    it('counts as left 8 px past the stored width', () => {
      fakeTimers()
      show({}, { 'sidebar.width': '300' })
      float()

      moveTo(305)
      advance(1000)
      expectState('floating', false)

      moveTo(309)
      advance(219)
      expectState('floating', false)
      advance(1)
      expectState('leaving', true)
    })

    it('stays when the mouse comes back over the panel', () => {
      fakeTimers()
      show()
      float()

      moveTo(400)
      advance(100)
      moveTo(100)
      advance(1000)

      expectState('floating', false)
    })

    it('ignores moves with a button held, such as dragging the list scrollbar', () => {
      fakeTimers()
      show()
      float()

      moveTo(400, 1)
      advance(1000)

      expectState('floating', false)
    })

    it('closes the same way when the mouse leaves the window', () => {
      fakeTimers()
      show()
      float()

      fireEvent.mouseLeave(document.documentElement)
      advance(220)
      expectState('leaving', true)
      advance(200)
      expectState('closed', true)
    })

    it('closes at once with Esc, unless the key was already used', () => {
      fakeTimers()
      show()
      float()

      const used = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
      used.preventDefault()
      act(() => {
        window.dispatchEvent(used)
      })
      expectState('floating', false)

      fireEvent.keyDown(window, { key: 'Escape' })
      expectState('leaving', true)
    })

    it('goes straight to closed with animations off', () => {
      fakeTimers()
      show({ motion: 'off' })
      float()

      moveTo(400)
      advance(220)

      expectState('closed', true)
    })

    it('hands the focus to the button when it closes with the focus inside', () => {
      fakeTimers()
      show()
      float()
      within(screen.getByRole('navigation', { name: 'Main' }))
        .getByRole('button', { name: 'Search' })
        .focus()

      moveTo(400)
      advance(220)

      expect(toggle()).toHaveFocus()
    })

    it('floats again when the mouse returns to the button while it slides out', () => {
      fakeTimers()
      show()
      float()
      moveTo(400)
      advance(220)
      expectState('leaving', true)

      hover()
      advance(300)

      expectState('floating', false)
    })
  })

  describe('while the panel is in use', () => {
    it('stays with the rename field focused, until the next move outside', async () => {
      const { coreHttp } = show()
      coreHttp.respond('PATCH', '/api/chats/c1', () => ({ body: { seq: 1, chat: aChat } }))
      // Its … button is there once it is open.
      fireEvent.click(await screen.findByTitle('A chat'))
      await screen.findByRole('button', { name: 'Actions for A chat' })
      fakeTimers()
      float()
      fireEvent.click(screen.getByRole('button', { name: 'Actions for A chat' }))
      await vi.waitFor(() => expect(screen.getByRole('menu')).toBeInTheDocument())
      fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
      await vi.waitFor(() => expect(screen.getByRole('textbox', { name: 'Chat title' })).toHaveFocus())
      const field = screen.getByRole('textbox', { name: 'Chat title' })

      moveTo(400)
      advance(220)
      expectState('floating', false)

      fireEvent.change(field, { target: { value: 'Renamed' } })
      act(() => field.blur())
      await vi.waitFor(() =>
        expect(coreWrites(coreHttp)).toEqual([
          { method: 'PATCH', path: '/api/chats/c1', body: { title: 'Renamed' } }
        ])
      )
      moveTo(410)
      advance(220)
      expectState('leaving', true)
    })

    it('stays with a chat menu open, until the next move outside', async () => {
      show()
      // Its … button is there once it is open.
      fireEvent.click(await screen.findByTitle('A chat'))
      await screen.findByRole('button', { name: 'Actions for A chat' })
      fakeTimers()
      float()
      fireEvent.click(screen.getByRole('button', { name: 'Actions for A chat' }))
      await vi.waitFor(() => expect(screen.getByRole('menu')).toBeInTheDocument())

      moveTo(400)
      advance(220)
      fireEvent.keyDown(window, { key: 'Escape' })
      expectState('floating', false)

      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
      await vi.waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
      moveTo(410)
      advance(220)
      expectState('leaving', true)
    })
  })

  describe('pinning', () => {
    it('pins with a click, at once', () => {
      fakeTimers()
      const { store } = show()
      float()

      fireEvent.click(toggle())
      expectState('open', false)
      expect(selectSidebarOpen(store.getState())).toBe(true)

      advance(1000)
      expectState('open', false)
    })

    it('pins with Ctrl+B', () => {
      fakeTimers()
      const { store } = show()
      float()

      fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
      expectState('open', false)
      expect(selectSidebarOpen(store.getState())).toBe(true)
    })

    it('pins at once while it slides out', () => {
      fakeTimers()
      show()
      float()
      moveTo(400)
      advance(220)
      expectState('leaving', true)

      fireEvent.keyDown(window, { key: 'b', ctrlKey: true })

      expectState('open', false)
    })

    it('opens directly when Ctrl+B comes before the 300 ms are over, and stays open', () => {
      fakeTimers()
      show()

      hover()
      advance(200)
      fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
      expectState('open', false)

      advance(100 + 100)
      expectState('open', false)
    })

    it('stays closed when Ctrl+B is pressed twice before the 300 ms are over', () => {
      fakeTimers()
      show()

      hover()
      advance(100)
      fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
      fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
      advance(500)

      expectState('closed', true)
    })

    it('opens at once with animations off', () => {
      fakeTimers()
      show({ motion: 'off' })
      float()

      fireEvent.click(toggle())

      expectState('open', false)
    })

    it('stays closed under the mouse after a click that closes the open sidebar', () => {
      fakeTimers()
      show({ sidebarOpen: true })
      hover()

      fireEvent.click(toggle())
      advance(1000)

      expectState('closed', true)
    })
  })
})

describe('floating sidebar over Ember', () => {
  it('shoves Ember along when the panel floats, and Ember is home 3 s after the mouse left', async () => {
    // The painter's frames read performance.now(), so it has to move with the other fake clocks.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance']
    })
    show()
    const ember = screen.getByRole('img', { name: /^Ember/ })
    const mover = ember.parentElement as HTMLElement
    // jsdom lays nothing out: the column ends at 224 px, as it does in the app.
    vi.spyOn(panel().firstElementChild as Element, 'getBoundingClientRect').mockReturnValue({
      right: 224
    } as DOMRect)

    float()
    advance(700)
    // The column ends at 224 px, so Ember is at least 224 - u along (u is 2 or 3).
    expect(Number.parseFloat(mover.style.transform.slice('translate('.length))).toBeGreaterThanOrEqual(221)

    moveTo(400)
    // The panel closes after 220 ms; React sees it between the two.
    advance(220)
    advance(3000)
    expect(mover.style.transform).toBe('')
  })
})

describe('floating panel context', () => {
  function Probe(): React.JSX.Element {
    const { phase, edge } = useFloatingPanel()
    return <p>{`${phase}:${edge()}`}</p>
  }

  it("gives the provider's value to what stands under it", () => {
    fakeTimers()
    const value: FloatingPanel = { phase: 'leaving', edge: () => 224 }
    render(
      <FloatingPanelProvider value={value}>
        <Probe />
      </FloatingPanelProvider>
    )

    expect(screen.getByText('leaving:224')).toBeInTheDocument()
  })

  it('has no phase and an edge of 0 without a provider', () => {
    fakeTimers()
    render(<Probe />)

    expect(screen.getByText('null:0')).toBeInTheDocument()
  })
})
