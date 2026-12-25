import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { WebSearchSettings } from '@app/features/settings/WebSearchSettings'
import { coreWrites } from '../../../fakeCoreHttp'
import { exampleConnection, renderWithStore } from '../../../renderWithStore'

const ready = { status: 'ready', port: 53121, version: '1', connection: exampleConnection } as const
const path = '/api/config/search'

type Shown = ReturnType<typeof renderWithStore>

async function show(blockedDomains: string[] = []): Promise<{ http: Shown['coreHttp']; box: HTMLElement }> {
  const { coreHttp } = renderWithStore(<WebSearchSettings />, {}, { coreState: ready })
  coreHttp.setConfig('search', {
    rev: 4,
    value: { provider: 'duckduckgo', searxngUrl: null, blockedDomains }
  })
  return { http: coreHttp, box: await screen.findByRole('textbox', { name: 'Blocked sites' }) }
}

const puts = (http: Shown['coreHttp']): unknown[] =>
  coreWrites(http)
    .filter((write) => write.method === 'PUT' && write.path === path)
    .map((write) => write.body)

const saved = (blockedDomains: string[]): unknown[] => [
  { rev: 4, value: { provider: 'duckduckgo', searxngUrl: null, blockedDomains } }
]

/** Types into the box and leaves it. */
function enter(box: HTMLElement, value: string): void {
  fireEvent.focus(box)
  fireEvent.change(box, { target: { value } })
  fireEvent.blur(box)
}

describe('BlockedSites', () => {
  it('shows the saved sites one per line', async () => {
    const { box } = await show(['a.com', 'b.com'])

    expect(box).toHaveValue('a.com\nb.com')
  })

  it('saves what was typed as site names without repeats, in the order typed', async () => {
    const { http, box } = await show()

    enter(box, 'https://www.a.com/x\nB.com, a.com')

    await waitFor(() => expect(box).toHaveValue('a.com\nb.com'))
    expect(puts(http)).toEqual(saved(['a.com', 'b.com']))
  })

  it('writes nothing when it is left without a change', async () => {
    const { http, box } = await show(['a.com'])

    fireEvent.focus(box)
    fireEvent.blur(box)

    // Writes are queued: one for the leave above would be before this one.
    enter(box, 'b.com')
    await waitFor(() => expect(box).toHaveValue('b.com'))
    expect(puts(http)).toEqual(saved(['b.com']))
  })

  it('names the first entry that is no site, until the next change', async () => {
    const { http, box } = await show()

    enter(box, 'a.com, printer')

    expect(screen.getByRole('alert')).toHaveTextContent(
      '"printer" isn\'t a site. Enter one like example.com.'
    )
    expect(box).toHaveValue('a.com, printer')
    expect(puts(http)).toEqual([])

    fireEvent.change(box, { target: { value: 'a.com, printer.lan' } })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('takes no more than 200 sites', async () => {
    const { http, box } = await show()

    enter(box, Array.from({ length: 201 }, (_, i) => `s${i}.com`).join('\n'))

    expect(screen.getByRole('alert')).toHaveTextContent('Block at most 200 sites.')
    expect(puts(http)).toEqual([])
  })

  it('saves an empty list when the box is emptied', async () => {
    const { http, box } = await show(['a.com'])

    enter(box, '')

    await waitFor(() => expect(puts(http)).toEqual(saved([])))
  })

  it('shows a message when the write fails and keeps the text', async () => {
    const { http, box } = await show()
    http.respond('PUT', path, () => ({ status: 500, body: { error: 'internal', message: 'boom' } }))

    enter(box, 'A.com')

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save. Try again.")
    expect(box).toHaveValue('A.com')
  })
})
