import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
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
  estimated: [],
  answerRoom: 4096,
  summariseAt: 23757
}

/** context with another size of its messages, so that its parts add up to used. */
const using = (used: number): ContextUse => {
  const system = Math.min(used, 900)
  return { ...context, used, parts: { ...context.parts, system, messages: used - system } }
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
    [23756, '72%'],
    [23757, '72%, nearly full'],
    [40000, '100%, nearly full']
  ])('hints its button with the share in use: %i of 32,768 tokens', async (used, share) => {
    renderWithStore(<ContextPopover context={using(used)} />)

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
      'Kept for the answer',
      '4,096',
      'Free',
      '25,532'
    ])
      expect(within(dialog).getByText(text)).toBeInTheDocument()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Context usage' })).not.toBeInTheDocument()
    )
  })

  it.each([
    ['exact', [], '', '', '8%'],
    ['estimated', ['used', 'messages'], '≈about ', 'about ', 'about 8%'],
    ['estimated and nearly full', ['used', 'messages'], '≈about ', 'about ', 'about 91%, nearly full']
  ])(
    'writes the header, the rows, the label and the hint for %s',
    async (_case, estimated, sign, about, share) => {
      const used = share.endsWith('nearly full') ? 30000 : 2900
      const kept = Math.min(4096, 32768 - used)
      const free = (32768 - used - kept).toLocaleString('en-US')
      const shown = used.toLocaleString('en-US')
      renderWithStore(<ContextPopover context={{ ...using(used), estimated }} />)
      const button = screen.getByRole('button', {
        name: `Context: ${about}${shown} of 32,768 tokens used. Show details`
      })
      expect((await showHint(button)).textContent).toBe(`Context usage: ${share}`)

      fireEvent.click(button)
      const dialog = await screen.findByRole('dialog', { name: 'Context usage' })

      const heading = within(dialog).getByRole('heading', { level: 2, name: 'Context' })
      expect(heading.nextElementSibling?.textContent).toBe(`${sign}${shown} of 32,768 tokens`)
      const rows = within(dialog)
        .getAllByRole('listitem')
        .map((row) => row.textContent)
      expect(rows).toEqual([
        'System prompt900',
        `Messages (6)${sign}${(used - 900).toLocaleString('en-US')}`,
        // Cut to what is left of an estimated total, the room holds that estimate.
        `Kept for the answer${kept < 4096 ? sign : ''}${kept.toLocaleString('en-US')}`,
        `Free${sign}${free}`
      ])
      // Only the word is read: the sign is hidden from a screen reader.
      for (const mark of within(dialog).queryAllByText('≈'))
        expect(mark).toHaveAttribute('aria-hidden', 'true')
    }
  )

  it.each([
    ['a plain chat', context, 4, 4],
    ['no messages yet', using(900), 3, 4],
    ['a full context', using(32768), 2, 3],
    [
      'a chat with every part',
      {
        ...context,
        used: 3690,
        parts: {
          ...context.parts,
          instructions: 50,
          summary: 60,
          files: 70,
          images: 80,
          search: 90,
          passages: 200
        }
      },
      10,
      10
    ]
  ])('draws the bar with one part per row that has tokens, for %s', async (_case, value, parts, rows) => {
    renderWithStore(<ContextPopover context={value} />)
    fireEvent.click(screen.getByRole('button', { name: /^Context: / }))
    const dialog = await screen.findByRole('dialog', { name: 'Context usage' })

    const bar = within(dialog).getByRole('heading', { level: 2, name: 'Context' }).parentElement
      ?.nextElementSibling
    expect(bar?.children).toHaveLength(parts)
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(rows)
  })

  const open = async (): Promise<HTMLElement> => {
    fireEvent.click(screen.getByRole('button', { name: /^Context: / }))
    return screen.findByRole('dialog', { name: 'Context usage' })
  }

  /** The popover with numbers that change under it, as its host's do. */
  const changing = (): ((props: ComponentProps<typeof ContextPopover>) => void) => {
    let set: (props: ComponentProps<typeof ContextPopover>) => void = () => {}
    function Host(): React.JSX.Element {
      const [props, setProps] = useState<ComponentProps<typeof ContextPopover>>({ context })
      set = setProps
      return <ContextPopover {...props} />
    }
    renderWithStore(<Host />)
    return (props) => act(() => set(props))
  }

  it('says under the rows where summarising starts, and nothing without that point', async () => {
    const update = changing()
    const dialog = await open()

    expect(within(dialog).getByText('Summarising starts at 23,757 tokens')).toBeInTheDocument()

    update({ context: { ...context, summariseAt: undefined } })

    expect(dialog).toBeInTheDocument()
    expect(within(dialog).queryByText(/Summarising starts/)).not.toBeInTheDocument()
  })

  it('draws the room kept for the answer as a row and a hatched part of the bar', async () => {
    renderWithStore(<ContextPopover context={context} />)
    const dialog = await open()

    const rows = within(dialog).getAllByRole('listitem')
    expect(rows[2]).toHaveTextContent('Kept for the answer4,096')
    const bar = within(dialog).getByRole('heading', { level: 2, name: 'Context' }).parentElement
      ?.nextElementSibling
    // The hatching is the point, and only the class tells it in jsdom.
    expect(bar?.children[2]?.className).toContain('repeating-linear-gradient')
    expect((bar?.children[2] as HTMLElement).style.flexGrow).toBe('4096')
  })

  it('stays open while its numbers change, with a live answer and another size', async () => {
    const update = changing()
    const dialog = await open()
    const system = within(dialog).getAllByRole('listitem')[0]

    const live = {
      text: 'hi',
      reasoning: 'hm',
      n: 1,
      reasoningAt: null,
      tokens: { answer: 10, thinking: 20 }
    }
    update({ context, live })

    expect(dialog).toHaveTextContent('3,170 of 32,768 tokens')
    expect(dialog).toHaveTextContent('Thinking20')

    update({ context: { ...context, size: 16384 } })

    expect(dialog).toBeInTheDocument()

    expect(dialog).toHaveTextContent('3,140 of 16,384 tokens')
    expect(dialog).not.toHaveTextContent('Thinking')
    expect(within(dialog).getAllByRole('listitem')[0]).toBe(system)
  })
})
