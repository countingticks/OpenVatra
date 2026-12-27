import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ContextUse } from '@app/core/generated'
import { ContextPopover } from '@app/features/chat/ContextPopover'
import { renderWithStore } from '../../../renderWithStore'
import { showHint } from '../../../showHint'

const context: ContextUse = {
  rev: 0,
  used: 3140,
  size: 32768,
  parts: { system: 900, messages: 2240, messageCount: 6, search: 0, files: 0 },
  estimated: []
}

describe('ContextPopover', () => {
  it.each([
    ['no context', null],
    ['a size of 0', { ...context, size: 0 }]
  ])('renders nothing for %s', (_case, value) => {
    const { container } = renderWithStore(<ContextPopover context={value} />)

    expect(container).toBeEmptyDOMElement()
  })

  it.each([
    [0, '0%'],
    [1, '1%'],
    [3140, '9%'],
    [26214, '79%'],
    [26215, '80%, nearly full'],
    [32767, '99%, nearly full'],
    [40000, '100%, nearly full']
  ])('hints its button with the share in use: %i of 32,768 tokens', async (used, share) => {
    renderWithStore(<ContextPopover context={{ ...context, used }} />)

    const button = screen.getByRole('button', { name: /^Context: / })
    expect((await showHint(button)).textContent).toBe(`Context usage: ${share}`)
    // The colour is the point here, and only the class tells it in jsdom.
    expect(button.querySelector('.stroke-destructive') !== null).toBe(share.endsWith('nearly full'))
  })

  it('names the use on its button, opens a dialog with the parts, and closes with Esc', async () => {
    renderWithStore(<ContextPopover context={context} />)
    const button = screen.getByRole('button', { name: 'Context: 3,140 of 32,768 tokens used. Show details' })
    expect(button.textContent).toBe('')

    fireEvent.click(button)
    const dialog = await screen.findByRole('dialog', { name: 'Context usage' })

    expect(within(dialog).getByRole('heading', { level: 2, name: 'Context' })).toBeInTheDocument()
    for (const text of [
      '3,140 of 32,768 tokens',
      'System prompt',
      '900',
      'Messages (6)',
      '2,240',
      'Free',
      '29,628'
    ])
      expect(within(dialog).getByText(text)).toBeInTheDocument()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Context usage' })).not.toBeInTheDocument()
    )
  })

  it.each([
    ['the file context', context, 3],
    ['no messages yet', { ...context, used: 900 }, 2],
    ['a full context', { ...context, used: 32768 }, 2]
  ])('draws the bar with one part per row that has tokens, for %s', async (_case, value, parts) => {
    renderWithStore(<ContextPopover context={value} />)
    fireEvent.click(screen.getByRole('button', { name: /^Context: / }))
    const dialog = await screen.findByRole('dialog', { name: 'Context usage' })

    const bar = within(dialog).getByRole('heading', { level: 2, name: 'Context' }).parentElement
      ?.nextElementSibling
    expect(bar?.children).toHaveLength(parts)
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(3)
  })
})
