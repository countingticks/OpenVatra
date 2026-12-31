import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Shell } from '@app/shell/Shell'
import type { ModelInfo } from '@app/core/types'
import type { Hint } from '@app/ui/Hint'
import { renderWithStore } from '../../renderWithStore'

/** With a chat model the chat has its side panel; without one the welcome page is shown. */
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

/** The labels of the hints rendered since the last reset: nearly every control of the window has one. */
const rendered: string[] = []

vi.mock('@app/ui/Hint', async (original) => {
  const actual = await original<{ Hint: typeof Hint }>()
  return {
    ...actual,
    Hint: (props: React.ComponentProps<typeof Hint>) => {
      rendered.push(String(props.label))
      return <actual.Hint {...props} />
    }
  }
})

// Rendering the whole window with them makes the one frame in which they open or close a long one.
describe('what renders when a panel opens or closes', () => {
  beforeEach(async () => {
    renderWithStore(<Shell />, {}, { models: [tiny] })
    // What core answers at startup renders the chats and the message box again.
    await screen.findByText(/^(No chats yet|Chats couldn.t be loaded)$/)
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
    rendered.length = 0
  })

  it("only the sidebar's own button, when the sidebar opens or closes", () => {
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar' }))

    expect(new Set(rendered)).toEqual(new Set(['Open sidebar']))
  })

  it("nothing of the sidebar or the window's buttons, when the sidebar's width changes", () => {
    const edge = screen.getByRole('separator', { name: 'Resize sidebar' })

    fireEvent.keyDown(edge, { key: 'ArrowRight' })

    expect(edge).toHaveAttribute('aria-valuenow', '240')
    for (const label of ['New chat', 'Settings', 'Minimize', 'Back']) expect(rendered).not.toContain(label)
  })

  it("nothing of the sidebar or the window's buttons, when the side panel opens or closes", () => {
    fireEvent.click(screen.getByRole('button', { name: 'Side panel' }))

    expect(rendered).toContain('Close side panel')
    for (const label of ['Settings', 'New chat', 'Minimize', 'Back']) expect(rendered).not.toContain(label)
  })
})
