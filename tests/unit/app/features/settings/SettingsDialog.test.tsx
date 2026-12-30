import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Shell } from '@app/shell/Shell'
import { exampleLocations, renderWithStore } from '../../../renderWithStore'
import { showHint } from '../../../showHint'
import { ready } from '../models/openModelsSection'

const gear = (): HTMLElement => screen.getByRole('button', { name: 'Settings' })
const dialog = (): HTMLElement => screen.getByRole('dialog', { name: 'Settings' })
const picker = (name: string): HTMLElement => within(dialog()).getByRole('combobox', { name })

async function choose(name: string, option: string): Promise<void> {
  fireEvent.click(picker(name))
  // Base UI's Select picks on the whole pointer sequence, not on click alone; its list is outside the dialog.
  const item = await screen.findByRole('option', { name: option })
  fireEvent.pointerDown(item)
  fireEvent.mouseDown(item)
  fireEvent.pointerUp(item)
  fireEvent.mouseUp(item)
  fireEvent.click(item)
}

async function openSettings(): Promise<HTMLElement> {
  fireEvent.click(gear())
  return screen.findByRole('dialog', { name: 'Settings' })
}

describe('Settings dialog', () => {
  describe('opening and closing', () => {
    it('opens from the gear at the bottom of the sidebar, over the page', async () => {
      renderWithStore(<Shell />)
      expect(gear()).toHaveAttribute('aria-haspopup', 'dialog')
      const greeting = await screen.findByRole('heading', { level: 1 })

      await openSettings()

      // The page stays underneath, but a modal dialog hides it from screen readers while it's open.
      expect(screen.getByRole('heading', { level: 1, hidden: true })).toBe(greeting)
      expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    })

    it('opens with Ctrl+,', async () => {
      renderWithStore(<Shell />)

      fireEvent.keyDown(window, { key: ',', ctrlKey: true })

      expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    })

    it('closes with its ✕, and gives focus back to the gear', async () => {
      renderWithStore(<Shell />)
      gear().focus()
      const open = await openSettings()

      fireEvent.click(within(open).getByRole('button', { name: 'Close settings' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await waitFor(() => expect(gear()).toHaveFocus())
    })

    it('hints its ✕ as Close with Esc, without a native title', async () => {
      renderWithStore(<Shell />)
      const open = await openSettings()
      const close = within(open).getByRole('button', { name: 'Close settings' })

      expect(close).not.toHaveAttribute('title')
      expect(await showHint(close)).toHaveTextContent('CloseEsc')
    })

    it('closes with Esc', async () => {
      renderWithStore(<Shell />)
      const open = await openSettings()

      fireEvent.keyDown(open, { key: 'Escape' })

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('opens on General and switches to Models', async () => {
      renderWithStore(<Shell />)
      const open = await openSettings()
      const sections = within(open).getByRole('navigation', { name: 'Settings sections' })

      expect(within(sections).getByRole('button', { name: 'General' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      expect(within(open).getByRole('heading', { level: 2, name: 'General' })).toBeInTheDocument()
      expect(
        within(sections)
          .getAllByRole('button')
          .map((button) => button.textContent)
      ).toEqual(['General', 'Models', 'Chat', 'Prompts'])

      fireEvent.click(within(sections).getByRole('button', { name: 'Models' }))

      expect(within(sections).getByRole('button', { name: 'Models' })).toHaveAttribute('aria-current', 'page')
      expect(within(open).getByRole('heading', { level: 2, name: 'Models' })).toBeInTheDocument()
      expect(within(open).getByRole('button', { name: 'Close settings' })).toBeInTheDocument()
    })

    it('names each section’s button, and says the name in its title too', async () => {
      renderWithStore(<Shell />)
      const sections = within(await openSettings()).getByRole('navigation', { name: 'Settings sections' })

      for (const name of ['General', 'Models', 'Chat', 'Prompts']) {
        expect(within(sections).getByRole('button', { name })).toHaveAttribute('title', name)
      }
    })

    it('starts a section at its top when switching from a scrolled one', async () => {
      renderWithStore(<Shell />)
      const open = await openSettings()
      const viewport = within(open).getByRole('region', { name: 'Settings body' })
      viewport.scrollTop = 120
      expect(viewport.scrollTop).toBe(120)

      fireEvent.click(
        within(within(open).getByRole('navigation', { name: 'Settings sections' })).getByRole('button', {
          name: 'Models'
        })
      )

      await waitFor(() => expect(viewport.scrollTop).toBe(0))
    })
  })

  it('opens a section headed Chat', async () => {
    renderWithStore(<Shell />)
    const open = await openSettings()
    const sections = within(open).getByRole('navigation', { name: 'Settings sections' })

    fireEvent.click(within(sections).getByRole('button', { name: 'Chat' }))

    expect(within(open).getByRole('heading', { level: 2, name: 'Chat' })).toBeInTheDocument()
  })

  describe('Motion', () => {
    it('has no page that animates in', async () => {
      renderWithStore(<Shell />, {}, { coreState: ready })
      await openSettings()
      const nav = within(within(dialog()).getByRole('navigation', { name: 'Settings sections' }))
      const expectStill = (): void => {
        const body = within(dialog()).getByRole('region', { name: 'Settings body' })
        expect(body.querySelector('.animate-in')).toBeNull()
        for (let node = body; node !== dialog(); node = node.parentElement!) {
          expect(node).not.toHaveClass('animate-in')
        }
      }
      const button = (name: string): Promise<HTMLElement> => within(dialog()).findByRole('button', { name })

      expectStill()
      fireEvent.click(nav.getByRole('button', { name: 'Models' }))
      const more = await button('Get more models')
      expectStill()
      fireEvent.click(more)
      await within(dialog()).findByRole('searchbox', { name: 'Search Hugging Face' })
      expectStill()
      fireEvent.click(nav.getByRole('button', { name: 'Chat' }))
      await within(dialog()).findByRole('heading', { level: 2, name: 'Chat' })
      expectStill()
      fireEvent.click(nav.getByRole('button', { name: 'Prompts' }))
      const add = await button('New prompt')
      expectStill()
      fireEvent.click(add)
      await within(dialog()).findByRole('heading', { level: 2, name: 'New prompt' })
      expectStill()
    })

    it("the dialog fades and doesn't grow", async () => {
      renderWithStore(<Shell />)
      await openSettings()

      expect(dialog()).toHaveClass('data-open:animate-in', 'data-open:fade-in-0')
      expect(dialog().className).not.toMatch(/zoom-|slide-/)
    })
  })

  describe('Theme', () => {
    it('offers System, Light and Dark, showing the saved one', async () => {
      renderWithStore(<Shell />, { theme: 'light' })
      await openSettings()

      expect(picker('Theme')).toHaveTextContent('Light')
      fireEvent.click(picker('Theme'))
      const options = await screen.findAllByRole('option')
      expect(options.map((option) => option.textContent)).toEqual(['System', 'Light', 'Dark'])
      expect(screen.getByRole('option', { name: 'Light' })).toHaveAttribute('aria-selected', 'true')
    })

    it('saves the theme the user picks', async () => {
      const { saveSettings } = renderWithStore(<Shell />)
      await openSettings()

      await choose('Theme', 'Dark')

      await waitFor(() => expect(picker('Theme')).toHaveTextContent('Dark'))
      await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ theme: 'dark' }))
    })
  })

  describe('Animations', () => {
    it('follows Windows by default', async () => {
      renderWithStore(<Shell />)
      await openSettings()

      expect(picker('Animations')).toHaveTextContent('System')
    })

    it('Off saves the choice and turns motion off for the whole app at once', async () => {
      const { saveSettings } = renderWithStore(<Shell />)
      await openSettings()
      expect(document.documentElement).toHaveAttribute('data-motion', 'full')

      await choose('Animations', 'Off')

      await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ motion: 'off' }))
      await waitFor(() => expect(document.documentElement).toHaveAttribute('data-motion', 'reduce'))
    })
  })

  describe('Start with Windows', () => {
    it('is a switch, off by default, explained by its hint', async () => {
      renderWithStore(<Shell />)
      await openSettings()
      const toggle = within(dialog()).getByRole('switch', { name: 'Start with Windows' })

      expect(toggle).not.toBeChecked()
      expect(toggle).toHaveAccessibleDescription(/starts in the tray/i)
    })

    it('saves the change when switched on', async () => {
      const { saveSettings } = renderWithStore(<Shell />)
      await openSettings()

      fireEvent.click(within(dialog()).getByRole('switch', { name: 'Start with Windows' }))

      await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ startWithWindows: true }))
    })
  })

  describe('Keep running when closed', () => {
    it('is on by default, explained by its hint, and saves the choice to quit', async () => {
      const { saveSettings } = renderWithStore(<Shell />)
      await openSettings()
      const toggle = within(dialog()).getByRole('switch', { name: 'Keep running when closed' })

      expect(toggle).toBeChecked()
      expect(toggle).toHaveAccessibleDescription('Stays in the tray')
      fireEvent.click(toggle)

      await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ closeAction: 'quit' }))
    })

    it('is off when the app quits on close, and saves the choice to stay in the tray', async () => {
      const { saveSettings } = renderWithStore(<Shell />, { closeAction: 'quit' })
      await openSettings()
      const toggle = within(dialog()).getByRole('switch', { name: 'Keep running when closed' })

      expect(toggle).not.toBeChecked()
      fireEvent.click(toggle)

      await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ closeAction: 'tray' }))
    })
  })

  describe('Files', () => {
    it('are not shown on a host without files', async () => {
      renderWithStore(<Shell />, {}, { omit: ['files'] })
      await openSettings()

      expect(within(dialog()).queryByRole('heading', { name: 'Files' })).toBeNull()
      expect(within(dialog()).queryByText(exampleLocations.settingsFile)).toBeNull()
    })

    it('shows where the settings file and the logs are', async () => {
      renderWithStore(<Shell />)
      await openSettings()

      expect(await within(dialog()).findByText(exampleLocations.settingsFile)).toBeInTheDocument()
      expect(within(dialog()).getByText(exampleLocations.logsFolder)).toBeInTheDocument()
    })

    it('opens each folder by name, never by path', async () => {
      const { openFolder } = renderWithStore(<Shell />)
      await openSettings()

      fireEvent.click(within(dialog()).getByRole('button', { name: 'Open the settings file folder' }))
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Open the logs folder' }))

      await vi.waitFor(() => expect(openFolder.mock.calls).toEqual([['settings'], ['logs']]))
    })

    it('says so in place of the path when a folder cannot be opened, until the next press', async () => {
      const { openFolder } = renderWithStore(<Shell />)
      openFolder.mockRejectedValueOnce(new Error('gone'))
      await openSettings()
      await within(dialog()).findByText(exampleLocations.logsFolder)

      fireEvent.click(within(dialog()).getByRole('button', { name: 'Open the logs folder' }))

      expect(await within(dialog()).findByRole('alert')).toHaveTextContent('That folder could not be opened.')
      expect(within(dialog()).queryByText(exampleLocations.logsFolder)).toBeNull()
      expect(within(dialog()).getByText(exampleLocations.settingsFile)).toBeInTheDocument()

      fireEvent.click(within(dialog()).getByRole('button', { name: 'Open the logs folder' }))

      expect(await within(dialog()).findByText(exampleLocations.logsFolder)).toBeInTheDocument()
      expect(within(dialog()).queryByRole('alert')).toBeNull()
    })

    it('says so once when the locations cannot be read, and the buttons still work', async () => {
      const { platform, openFolder } = renderWithStore(<Shell />)
      platform.files.locations.mockRejectedValueOnce(new Error('gone'))
      await openSettings()

      expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
        'The file locations could not be read.'
      )
      expect(within(dialog()).getAllByRole('alert')).toHaveLength(1)
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Open the logs folder' }))
      await vi.waitFor(() => expect(openFolder).toHaveBeenCalledWith('logs'))
    })
  })
})
