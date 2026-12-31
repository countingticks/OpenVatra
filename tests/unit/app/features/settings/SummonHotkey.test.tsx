import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Shell } from '@app/shell/Shell'
import { renderWithStore } from '../../../renderWithStore'

const dialog = (): HTMLElement => screen.getByRole('dialog', { name: 'Settings' })
const field = (): HTMLElement => within(dialog()).getByRole('button', { name: /^Show OpenVatra/ })
const alert = (): HTMLElement | null => within(dialog()).queryByRole('alert')

async function openSettings(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await screen.findByRole('dialog', { name: 'Settings' })
}

function record(): void {
  act(() => field().focus())
  fireEvent.click(field())
}

const ctrlAlt = { ctrlKey: true, altKey: true }
const ctrlAltSpace = { ...ctrlAlt, key: ' ', code: 'Space' }
const ctrlShiftK = { ctrlKey: true, shiftKey: true, key: 'K', code: 'KeyK' }

describe('Settings › General › Show OpenVatra', () => {
  it('records the keys that are pressed, and shows them', async () => {
    const { platform } = renderWithStore(<Shell />)
    await openSettings()
    expect(field()).toHaveTextContent('Set shortcut')
    expect(within(dialog()).getByText('Shows or hides the window from any app')).toBeInTheDocument()

    record()
    expect(within(dialog()).getByText('Shows or hides the window from any app')).toBeInTheDocument()
    fireEvent.keyDown(field(), { ...ctrlAlt, key: 'Alt', code: 'AltLeft' })
    expect(field()).toHaveTextContent('Ctrl+Alt+…')
    fireEvent.keyDown(field(), ctrlAltSpace)

    expect(platform.setSummonHotkey).toHaveBeenCalledExactlyOnceWith('Control+Alt+Space')
    await waitFor(() => expect(field()).toHaveTextContent('Ctrl+Alt+Space'))
    expect(alert()).toBeNull()
  })

  it('pauses the one in use only while it records, and takes the new one before that ends', async () => {
    const { platform } = renderWithStore(<Shell />, { summonHotkey: 'Alt+Shift+O' })
    await openSettings()
    expect(platform.pauseSummonHotkey).not.toHaveBeenCalled()

    record()
    expect(platform.pauseSummonHotkey.mock.calls).toEqual([[true]])
    fireEvent.keyDown(field(), ctrlShiftK)

    expect(platform.pauseSummonHotkey.mock.calls).toEqual([[true], [false]])
    expect(platform.setSummonHotkey.mock.invocationCallOrder.at(-1)).toBeLessThan(
      platform.pauseSummonHotkey.mock.invocationCallOrder[1]
    )
  })

  it('names a taken one and keeps the one before, until a free one is pressed', async () => {
    const { platform } = renderWithStore(<Shell />, { summonHotkey: 'Alt+Shift+O' })
    await openSettings()
    platform.setSummonHotkey.mockResolvedValueOnce(false)

    record()
    fireEvent.keyDown(field(), ctrlAltSpace)

    await waitFor(() => expect(alert()).toHaveTextContent('Ctrl+Alt+Space is already used by another app'))
    expect(field()).toHaveTextContent('Alt+Shift+O')

    record()
    fireEvent.keyDown(field(), ctrlShiftK)
    await waitFor(() => expect(field()).toHaveTextContent('Ctrl+Shift+K'))
    expect(alert()).toBeNull()
  })

  it.each([
    [{ ctrlKey: true, key: 'c', code: 'KeyC' }, 'Use two of Ctrl, Alt and Shift'],
    [{ altKey: true, key: ' ', code: 'Space' }, 'Windows uses Alt+Space'],
    [{ ctrlKey: true, shiftKey: true, key: 'N', code: 'KeyN' }, 'OpenVatra uses Ctrl+Shift+N itself'],
    [{ ...ctrlAlt, key: 'ș', code: 'KeyS' }, 'Ctrl+Alt+S types a character on this keyboard']
  ])('says why %j is refused, and goes on recording', async (keys, text) => {
    const { platform } = renderWithStore(<Shell />)
    await openSettings()

    record()
    // false: the press went no further than the field.
    expect(fireEvent.keyDown(field(), keys)).toBe(false)

    expect(alert()).toHaveTextContent(text)
    expect(field()).toHaveTextContent('Press the keys…')
    expect(platform.setSummonHotkey).not.toHaveBeenCalled()
  })

  it('says when only the modifiers arrive, as with a shortcut of another app', async () => {
    renderWithStore(<Shell />)
    await openSettings()

    record()
    fireEvent.keyDown(field(), { ...ctrlAlt, key: 'Alt', code: 'AltLeft' })
    fireEvent.keyUp(field(), { ctrlKey: true, key: 'Alt', code: 'AltLeft' })

    expect(alert()).toHaveTextContent('No key arrived. Another app may already use that shortcut.')
    expect(field()).toHaveTextContent('Press the keys…')
  })

  it('stops, and says so, when the other app takes the focus', async () => {
    const { platform } = renderWithStore(<Shell />)
    await openSettings()

    record()
    fireEvent.keyDown(field(), { ...ctrlAlt, key: 'Alt', code: 'AltLeft' })
    fireEvent.blur(field())

    expect(alert()).toHaveTextContent('No key arrived.')
    expect(field()).toHaveTextContent('Set shortcut')
    expect(platform.pauseSummonHotkey).toHaveBeenLastCalledWith(false)
  })

  it('Esc cancels without closing Settings', async () => {
    const { platform } = renderWithStore(<Shell />, { summonHotkey: 'Alt+Shift+O' })
    await openSettings()

    record()
    fireEvent.keyDown(field(), { key: 'Escape', code: 'Escape' })

    expect(dialog()).toBeInTheDocument()
    expect(field()).toHaveTextContent('Alt+Shift+O')
    expect(platform.pauseSummonHotkey).toHaveBeenLastCalledWith(false)
  })

  it('leaves Tab to the browser', async () => {
    renderWithStore(<Shell />)
    await openSettings()

    record()

    expect(fireEvent.keyDown(field(), { key: 'Tab', code: 'Tab' })).toBe(true)
  })

  it('ends the pause when Settings closes while it records', async () => {
    const { platform } = renderWithStore(<Shell />)
    await openSettings()

    record()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close settings' }))

    await waitFor(() => expect(platform.pauseSummonHotkey).toHaveBeenLastCalledWith(false))
  })

  it('turns it off', async () => {
    const { platform } = renderWithStore(<Shell />, { summonHotkey: 'Alt+Shift+O' })
    await openSettings()

    const turnOff = within(dialog()).getByRole('button', { name: 'Turn off the shortcut' })
    fireEvent.click(turnOff)

    // Beside the field in the same box, but its click records nothing.
    expect(platform.pauseSummonHotkey).not.toHaveBeenCalled()

    expect(platform.setSummonHotkey).toHaveBeenLastCalledWith(null)
    await waitFor(() => expect(field()).toHaveTextContent('Set shortcut'))
    expect(field()).toHaveFocus()
  })

  it('has nothing to turn off while it records or when nothing is set', async () => {
    renderWithStore(<Shell />, { summonHotkey: 'Alt+Shift+O' })
    await openSettings()
    const turnOff = (): HTMLElement | null =>
      within(dialog()).queryByRole('button', { name: 'Turn off the shortcut' })

    record()
    expect(turnOff()).toBeNull()
    fireEvent.keyDown(field(), { key: 'Escape', code: 'Escape' })
    fireEvent.click(turnOff() as HTMLElement)

    await waitFor(() => expect(field()).toHaveTextContent('Set shortcut'))
    expect(turnOff()).toBeNull()
  })

  it('says when the choice could not be saved', async () => {
    const { platform } = renderWithStore(<Shell />)
    await openSettings()
    platform.setSummonHotkey.mockRejectedValueOnce(new Error('disk full'))

    record()
    fireEvent.keyDown(field(), ctrlAltSpace)

    await waitFor(() => expect(alert()).toHaveTextContent("Couldn't save the setting. Try again."))
  })

  it('tries the saved one on opening, and says when another app has it', async () => {
    const { platform } = renderWithStore(<Shell />, { summonHotkey: 'Control+Alt+Space' })
    platform.setSummonHotkey.mockResolvedValue(false)

    await openSettings()

    await waitFor(() => expect(alert()).toHaveTextContent('Ctrl+Alt+Space is already used by another app'))
    expect(field()).toHaveTextContent('Ctrl+Alt+Space')
    expect(platform.setSummonHotkey).toHaveBeenCalledWith('Control+Alt+Space')
  })

  it('asks for nothing when nothing is saved', async () => {
    const { platform } = renderWithStore(<Shell />)

    await openSettings()

    expect(field()).toHaveTextContent('Set shortcut')
    expect(platform.setSummonHotkey).not.toHaveBeenCalled()
  })

  it('has no row on a host that cannot set one', async () => {
    renderWithStore(<Shell />, {}, { omit: ['setSummonHotkey'] })

    await openSettings()

    expect(within(dialog()).queryByText('Show OpenVatra')).not.toBeInTheDocument()
  })
})
