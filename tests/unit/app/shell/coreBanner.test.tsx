import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Shell } from '@app/shell/Shell'
import type { CoreState } from '@shared/core'
import { exampleConnection, renderWithStore } from '../../renderWithStore'

const ready: CoreState = { status: 'ready', port: 53121, version: '0.4.0', connection: exampleConnection }
const starting: CoreState = { status: 'starting' }
const problem: CoreState = { status: 'problem', reason: 'core exited (code 1) before it was ready' }
const sentence = 'Core exited (code 1) before it was ready'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

const line = (): HTMLElement => screen.getByRole('status', { name: 'Core' })
const button = (name: string): HTMLElement | null => within(line()).queryByRole('button', { name })

async function show(
  coreState: CoreState,
  omit: ('restart' | 'openLog')[] = []
): Promise<ReturnType<typeof renderWithStore>> {
  const shown = renderWithStore(<Shell />, {}, { coreState, omit })
  await pass(0)
  return shown
}

describe('the line while core is away', () => {
  it('comes after 3 s of core starting, and not before', async () => {
    await show(starting)

    await pass(2900)
    expect(line()).toBeEmptyDOMElement()
    await pass(100)

    expect(line()).toHaveTextContent('Starting…')
    expect(within(line()).getByTitle('Starting…')).toBeInTheDocument()
    expect(within(line()).queryByRole('button')).not.toBeInTheDocument()
  })

  it('says Reconnecting… when the events stop with core still ready, and goes with the next hello', async () => {
    const shown = await show(ready)
    await pass(5000)
    expect(line()).toBeEmptyDOMElement()
    let down = true
    const reach = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (down && url.includes('/api/events')) return new Response(null, { status: 503 })
      return reach(input, init)
    })

    act(() => shown.coreHttp.endStreams())
    await pass(2900)
    expect(line()).toBeEmptyDOMElement()
    await pass(100)
    expect(line()).toHaveTextContent('Reconnecting…')

    down = false
    // The longest wait between two tries.
    await pass(5000)
    expect(shown.coreHttp.openStreams()).toBe(1)
    expect(line()).toBeEmptyDOMElement()
  })

  it("shows core's problem after 3 s, with Open log and Restart", async () => {
    const shown = await show(problem)

    await pass(2900)
    expect(line()).toBeEmptyDOMElement()
    await pass(100)

    expect(within(line()).getByTitle(sentence)).toHaveTextContent(sentence)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(button('Open log')!)
    fireEvent.click(button('Restart')!)
    expect(shown.core.openLog).toHaveBeenCalledOnce()
    expect(shown.core.restart).toHaveBeenCalledOnce()
  })

  it('has no buttons on a host without them', async () => {
    await show(problem, ['restart', 'openLog'])

    await pass(3000)

    expect(line()).toHaveTextContent(sentence)
    expect(within(line()).queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows nothing when core is back within 3 s of a problem', async () => {
    const shown = await show(problem)
    await pass(1000)
    shown.core.emitState(starting)
    await pass(1000)
    expect(line()).toBeEmptyDOMElement()

    shown.core.emitState(ready)
    await pass(10_000)

    expect(line()).toBeEmptyDOMElement()
  })

  it('counts the 3 s from the start when a problem turns into starting', async () => {
    const shown = await show(problem)
    await pass(2000)
    shown.core.emitState(starting)
    await pass(1000)

    expect(line()).toHaveTextContent('Starting…')
  })

  it('names a problem only once it lasts: main starts a crashed core again a second after it', async () => {
    const shown = await show(starting)
    await pass(6000)
    shown.core.emitState(problem)
    await pass(1000)
    expect(line()).toHaveTextContent('Starting…')
    shown.core.emitState(starting)
    await pass(1000)

    shown.core.emitState(problem)
    await pass(2900)
    expect(line()).toHaveTextContent('Starting…')
    await pass(100)

    expect(line()).toHaveTextContent(sentence)
  })

  it.each([
    ['restart', 'Restart', "Couldn't restart core"],
    ['openLog', 'Open log', "Couldn't open the log"]
  ] as const)('says so when %s fails', async (action, name, failure) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const shown = await show(problem)
    shown.core[action].mockRejectedValue(new Error('no'))
    await pass(3000)

    fireEvent.click(button(name)!)
    await pass(0)

    expect(screen.getByRole('status', { name: 'Messages' })).toHaveTextContent(failure)
  })
})
