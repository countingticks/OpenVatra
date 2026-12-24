import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SidePanel } from '@app/features/panel'
import { pageOpened, panelClosed, selectChatPanel } from '@app/features/panel/panelSlice'
import { DialogHost } from '@app/shell/DialogHost'
import { settingsOpened } from '@app/store/uiSlice'
import type { PageState } from '@shared/browser'
import type { Settings } from '@shared/settings'
import { renderWithStore } from '../../../renderWithStore'

const chat = 'c1'
const a = 'https://a.test/'
const b = 'https://b.test/next'

type Shown = ReturnType<typeof renderWithStore>

/** The panel with one page tab, opened at `url`; null: an empty one. */
function show(url: string | null = a, saved: Partial<Settings> = {}): Shown {
  const shown = renderWithStore(
    <>
      <SidePanel chat={chat} toggle={createRef()} />
      <DialogHost />
    </>,
    saved
  )
  act(() => void shown.store.dispatch(pageOpened({ chat, url })))
  return shown
}
/** What main says about the page. */
const say = ({ platform }: Shown, change: Partial<PageState> = {}): void =>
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

const address = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Address' })
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const panel = (): HTMLElement | null => screen.queryByRole('region', { name: 'Side panel' })
const focusAddress = (): void => act(() => address().focus())
const type = (text: string): void => {
  focusAddress()
  fireEvent.change(address(), { target: { value: text } })
}
const press = (key: string): boolean => fireEvent.keyDown(address(), { key })
const pressCtrlL = (): boolean => fireEvent.keyDown(window, { key: 'l', ctrlKey: true })
const selection = (): (number | null)[] => [address().selectionStart, address().selectionEnd]
const choose = async (name: string): Promise<void> => {
  fireEvent.click(button('More'))
  fireEvent.click(await screen.findByRole('menuitem', { name }))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}
const quiet = (): void => void vi.spyOn(console, 'error').mockImplementation(() => undefined)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the buttons of a web page', () => {
  it('Back and Forward work only where there is a page to go to', () => {
    const shown = show()
    const { browser } = shown.platform
    say(shown)
    for (const name of ['Back', 'Forward']) {
      expect(button(name)).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(button(name))
    }
    expect(browser.back).not.toHaveBeenCalled()
    expect(browser.forward).not.toHaveBeenCalled()

    say(shown, { canGoBack: true, canGoForward: true })
    fireEvent.click(button('Back'))
    fireEvent.click(button('Forward'))
    expect(browser.back.mock.calls).toEqual([[1]])
    expect(browser.forward.mock.calls).toEqual([[1]])
  })

  it('Reload is Stop while the page loads', () => {
    const shown = show()
    const { browser } = shown.platform
    say(shown)
    fireEvent.click(button('Reload'))
    expect(browser.reload.mock.calls).toEqual([[1]])

    say(shown, { loading: true })
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull()
    fireEvent.click(button('Stop'))
    expect(browser.stop.mock.calls).toEqual([[1]])
  })

  it('an empty tab has nothing to reload', () => {
    const { platform } = show(null)

    expect(button('Reload')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(button('Reload'))

    expect(platform.browser.reload).not.toHaveBeenCalled()
  })

  it('a line shows that the page loads, only then', () => {
    const shown = show()
    say(shown, { loading: true })
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument()

    say(shown)
    expect(screen.queryByRole('progressbar')).toBeNull()
  })
})

describe('the address of a web page', () => {
  it('is the one asked for until there is a page, then the page’s', () => {
    const shown = show()
    expect(address()).toHaveValue(a)

    say(shown, { url: b })
    expect(address()).toHaveValue(b)
  })

  it('is kept as it is typed while the page moves on, and is the page’s again after', () => {
    const shown = show()
    say(shown)
    type('b.te')

    say(shown, { url: b })
    expect(address()).toHaveValue('b.te')

    act(() => address().blur())
    expect(address()).toHaveValue(b)
  })

  it('does not change under the focus before anything is typed', () => {
    const shown = show()
    say(shown)
    focusAddress()

    say(shown, { url: b })

    expect(address()).toHaveValue(a)
  })

  it('Enter opens what was typed in the same tab', async () => {
    const { store, platform } = show(null)

    type('example.com')
    press('Enter')

    await waitFor(() => expect(platform.browser.open.mock.calls).toEqual([[1, 'https://example.com/']]))
    expect(selectChatPanel(store.getState(), chat).tabs).toHaveLength(1)
    expect(address()).toHaveValue('https://example.com/')
    expect(address()).not.toHaveAttribute('aria-invalid')
  })

  it.each(['weather tomorrow', 'file:///c:/x', 'javascript:alert(1)'])(
    '%s is no address: it is marked and opens nothing',
    async (text) => {
      const { store, platform } = show(null)
      const before = store.getState().panel

      type(text)
      press('Enter')
      await act(async () => undefined)

      expect(address()).toHaveAttribute('aria-invalid', 'true')
      expect(address()).toHaveValue(text)
      expect(store.getState().panel).toBe(before)
      expect(platform.browser.open).not.toHaveBeenCalled()

      type(`${text}/`)
      expect(address()).not.toHaveAttribute('aria-invalid')
    }
  )

  it('Esc puts it back and keeps the panel; the next Esc closes the panel', () => {
    const shown = show()
    say(shown)
    type('no address')
    press('Enter')

    expect(press('Escape')).toBe(false)
    expect(address()).toHaveValue(a)
    expect(address()).not.toHaveAttribute('aria-invalid')
    expect(panel()).toBeInTheDocument()

    press('Escape')
    expect(panel()).toBeNull()
  })

  it('Ctrl+L goes to it and selects all of it', () => {
    show()

    expect(pressCtrlL()).toBe(false)

    expect(address()).toHaveFocus()
    expect(selection()).toEqual([0, a.length])
    address().setSelectionRange(2, 2)
    pressCtrlL()
    expect(selection()).toEqual([0, a.length])
  })

  it('Ctrl+L does nothing in a closed panel', () => {
    const { store } = show()
    const field = address()
    act(() => void store.dispatch(panelClosed({ chat })))

    expect(pressCtrlL()).toBe(true)

    expect(field).not.toHaveFocus()
  })

  it('Ctrl+L does nothing while a dialog is open', async () => {
    const { store } = show()
    const field = address()
    act(() => void store.dispatch(settingsOpened()))
    await screen.findByRole('dialog')

    expect(pressCtrlL()).toBe(true)

    expect(field).not.toHaveFocus()
  })
})

describe('the menu of a web page', () => {
  /** The rows from the top, '—' for a line between them. */
  const rows = async (): Promise<(string | null)[]> => {
    fireEvent.click(button('More'))
    const menu = await screen.findByRole('menu')
    return [...menu.querySelectorAll('[role="menuitem"], [role="separator"], [role="group"]')]
      .filter((row) => !row.parentElement?.closest('[role="group"]'))
      .map((row) => {
        const role = row.getAttribute('role')
        if (role === 'separator') return '—'
        return role === 'group' ? row.getAttribute('aria-label') : row.textContent
      })
  }
  const pageRows = [
    'Copy link',
    'Save screenshot',
    'Open file…',
    'Open in your browser',
    'Mute tab',
    '—',
    'Zoom',
    'ViewportResponsive',
    '—',
    'Keep cookiesUntil you quit',
    'Clear browsing data'
  ]

  it('has the rows of a page', async () => {
    say(show())

    expect(await rows()).toEqual(pageRows)
  })

  it('has no screenshot of a failed page', async () => {
    say(show(), { failure: 'unreachable' })

    expect(await rows()).toEqual(pageRows.filter((row) => row !== 'Save screenshot'))
  })

  it('has Open file… and the cookie rows in an empty tab', async () => {
    show(null)

    expect(await rows()).toEqual(['Open file…', '—', 'Keep cookiesUntil you quit', 'Clear browsing data'])
  })

  const openKeeping = async (): Promise<HTMLElement[]> => {
    fireEvent.click(button('More'))
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Keep cookies/ }))
    return screen.findAllByRole('menuitemradio')
  }

  it.each([
    ['quit', ['true', 'false']],
    ['clear', ['false', 'true']]
  ] as const)('checks how long cookies are kept as saved: %s', async (keepCookies, checked) => {
    show(null, { browser: { keepCookies } })

    const choices = await openKeeping()

    expect(choices.map((choice) => choice.textContent)).toEqual(['Until you quit', 'Until you clear them'])
    expect(choices.map((choice) => choice.getAttribute('aria-checked'))).toEqual(checked)
  })

  it('saves another choice for cookies, and nothing for the one that is chosen', async () => {
    const { saveSettings } = show(null)

    fireEvent.click((await openKeeping())[0])
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(saveSettings).not.toHaveBeenCalled()

    fireEvent.click((await openKeeping())[1])
    await waitFor(() => expect(saveSettings.mock.calls).toEqual([[{ browser: { keepCookies: 'clear' } }]]))
  })

  it('clears the browsing data at once, and says when it fails', async () => {
    quiet()
    const { platform } = show(null)

    await choose('Clear browsing data')
    expect(platform.browser.clearData).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()

    platform.browser.clearData.mockRejectedValueOnce(new Error('The data could not be cleared'))
    await choose('Clear browsing data')
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't clear the browsing data.")
  })

  it('copies the link and opens it in the browser', async () => {
    const shown = show()
    say(shown, { url: b })
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }))

    await choose('Copy link')
    expect(writeText.mock.calls).toEqual([[b]])

    await choose('Open in your browser')
    expect(shown.platform.browser.openInBrowser.mock.calls).toEqual([[1]])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('saves a screenshot, says nothing when cancelled and says when it fails', async () => {
    quiet()
    const shown = show()
    say(shown)
    const { saveScreenshot } = shown.platform.browser

    await choose('Save screenshot')
    saveScreenshot.mockResolvedValueOnce(false)
    await choose('Save screenshot')
    await act(async () => undefined)
    expect(saveScreenshot.mock.calls).toEqual([[1], [1]])
    expect(screen.queryByRole('alert')).toBeNull()

    saveScreenshot.mockRejectedValueOnce(new Error('Unknown page'))
    await choose('Save screenshot')
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save the screenshot.")
  })

  it('mutes the tab, then offers to unmute it', async () => {
    const shown = show()
    say(shown)

    await choose('Mute tab')
    expect(shown.platform.browser.setMuted.mock.calls).toEqual([[1, true]])

    await choose('Unmute tab')
    expect(shown.platform.browser.setMuted.mock.calls).toEqual([
      [1, true],
      [1, false]
    ])
  })

  it('zooms to 200% and to 50% and stays open', async () => {
    const shown = show()
    say(shown)
    await rows()
    const zoom = (name: string): HTMLElement => screen.getByRole('menuitem', { name })
    const press = async (name: string, times: number): Promise<void> => {
      for (let i = 0; i < times; i++) await act(async () => void fireEvent.click(zoom(name)))
    }

    await press('Zoom in', 5)
    expect(screen.getByRole('status')).toHaveTextContent('200%')
    expect(zoom('Zoom in')).toHaveAttribute('aria-disabled', 'true')
    expect(shown.platform.browser.setZoom.mock.calls.at(-1)).toEqual([1, 2])
    expect(shown.platform.browser.setZoom).toHaveBeenCalledTimes(4)

    await press('Zoom out', 7)
    expect(screen.getByRole('status')).toHaveTextContent('50%')
    expect(zoom('Zoom out')).toHaveAttribute('aria-disabled', 'true')
    expect(shown.platform.browser.setZoom.mock.calls.at(-1)).toEqual([1, 0.5])
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  const openViewports = async (): Promise<HTMLElement[]> => {
    fireEvent.click(button('More'))
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Viewport/ }))
    return screen.findAllByRole('menuitemradio')
  }

  it('sizes the page from a list with the chosen viewport checked, and closes the menu', async () => {
    const shown = show()
    say(shown)
    // A click focuses the button in a browser, which jsdom's doesn't.
    act(() => button('More').focus())

    const choices = await openViewports()
    expect(choices.map((choice) => choice.textContent)).toEqual([
      'Responsive',
      'Phone375 × 812',
      'Tablet768 × 1024',
      'Desktop1280 × 800'
    ])
    expect(choices.map((choice) => choice.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false'
    ])
    fireEvent.click(choices[1])

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(shown.platform.browser.setViewport.mock.calls).toEqual([[1, 'phone']])
    await waitFor(() => expect(button('More')).toHaveFocus())
    expect((await openViewports())[1]).toHaveAttribute('aria-checked', 'true')
  })

  it('Esc closes the list, then the menu, and not the panel', async () => {
    say(show())
    const [first] = await openViewports()

    fireEvent.keyDown(first, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menuitemradio')).toBeNull())
    expect(screen.getByRole('menu')).toBeInTheDocument()

    fireEvent.keyDown(screen.getByRole('menuitem', { name: /^Viewport/ }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(panel()).toBeInTheDocument()
  })

  it('says what failed, until the next action', async () => {
    quiet()
    const { platform } = show()
    platform.browser.openInBrowser.mockRejectedValueOnce(new Error('The page could not be opened'))
    await choose('Open in your browser')
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't open your browser.")

    platform.files.openFile.mockRejectedValueOnce(
      new Error("Error invoking remote method 'files:open-file': Error: This file is too large.")
    )
    await choose('Open file…')
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('This file is too large.'))

    await choose('Open in your browser')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('where a web page would be', () => {
  it('an empty tab says what to do', () => {
    show(null)

    expect(screen.getByText('Type an address to open a page.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['unreachable', "gone.test didn't answer."],
    ['local', "Pages on this PC or your own network can't be opened here."],
    ['certificate', "The certificate of gone.test isn't valid."],
    ['crashed', 'This page stopped working.']
  ] as const)('%s says why, and Try again reloads', (failure, line) => {
    const shown = show()
    say(shown, { url: 'https://gone.test/x', title: '', failure })

    const alert = screen.getByRole('alert')
    expect(alert).toContainElement(screen.getByRole('heading', { name: "Couldn't open this page" }))
    expect(alert).toHaveTextContent(line)
    fireEvent.click(button('Try again'))
    expect(shown.platform.browser.reload.mock.calls).toEqual([[1]])

    say(shown, { loading: true })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a file can be opened in the browser, which can fail too', async () => {
    quiet()
    const shown = show()
    say(shown, { url: 'https://a.test/setup.exe', title: 'setup.exe', failure: 'file' })
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load this file.")
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    const { openInBrowser } = shown.platform.browser

    openInBrowser.mockRejectedValueOnce(new Error('The page could not be opened'))
    fireEvent.click(button('Open in your browser'))
    expect(await screen.findByText("Couldn't open your browser.")).toBeInTheDocument()

    fireEvent.click(button('Open in your browser'))
    expect(screen.queryByText("Couldn't open your browser.")).toBeNull()
    expect(openInBrowser.mock.calls).toEqual([[1], [1]])
  })
})
