import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PromptName } from '@app/features/runs/PromptName'

const text = 'Five **points**'
const label = "/summary, show the prompt's text"

function show(): HTMLElement {
  render(<PromptName typed="/Summary" prompt={{ name: 'summary', text }} />)
  return screen.getByRole('button', { name: label })
}

const dialog = (): Promise<HTMLElement> => screen.findByRole('dialog', { name: '/summary' })

describe('PromptName', () => {
  afterEach(() => document.getSelection()?.removeAllRanges())

  it('is a button that says what it shows', () => {
    const name = show()

    expect(name).toHaveAccessibleName(label)
    expect(name).toHaveTextContent('/Summary')
    expect(name).toHaveAttribute('tabindex', '0')
  })

  it('opens the text as it is written on a click, focused, and Esc gives the focus back', async () => {
    const name = show()

    fireEvent.click(name, { detail: 1 })

    const written = within(await dialog()).getByText(text)
    await waitFor(() => expect(written).toHaveFocus())

    fireEvent.keyDown(written, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(name).toHaveFocus())
  })

  it.each(['Enter', ' '])('opens on the %j key', async (key) => {
    const name = show()
    name.focus()

    fireEvent.keyDown(name, { key })
    fireEvent.keyUp(name, { key })

    expect(await dialog()).toHaveTextContent(text)
  })

  it('does not open on a click that leaves text selected, but does on Enter', async () => {
    const name = show()
    const range = document.createRange()
    range.selectNodeContents(name)
    document.getSelection()!.addRange(range)

    fireEvent.click(name, { detail: 1 })

    expect(name).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.keyDown(name, { key: 'Enter' })

    expect(await dialog()).toBeInTheDocument()
  })
})
