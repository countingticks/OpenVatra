import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MessageRegion } from '@app/ui/MessageRegion'
import { showMessage } from '@app/ui/messages'

const seconds = (count: number): void => act(() => void vi.advanceTimersByTime(count * 1000))
const say = (message: Parameters<typeof showMessage>[0]): void => act(() => showMessage(message))
const texts = (): (string | null)[] =>
  Array.from(screen.getByRole('status', { name: 'Messages' }).querySelectorAll('p')).map(
    (text) => text.textContent
  )
const messageOf = (text: string): HTMLElement => screen.getByText(text).parentElement as HTMLElement

beforeEach(() => {
  vi.useFakeTimers()
  render(<MessageRegion expanded={false} />)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('messages', () => {
  it.each([
    ['a message', { text: 'Done' }, 5],
    ['an error', { text: 'Done', error: true }, 10]
  ])('%s goes after its time and the fade', (_, message, shown) => {
    say(message)
    seconds(shown - 0.001)
    expect(messageOf('Done')).not.toHaveAttribute('inert')

    seconds(0.001)
    expect(messageOf('Done')).toHaveAttribute('inert')
    seconds(0.099)
    expect(texts()).toEqual(['Done'])
    seconds(0.001)
    expect(texts()).toEqual([])
  })

  it('a fourth takes the place of the oldest', () => {
    for (const text of ['one', 'two', 'three', 'four']) say({ text })
    seconds(0.1)
    expect(texts()).toEqual(['two', 'three', 'four'])
  })

  it('with the mouse on one, a fourth is added and nothing goes; then the newest three are left', () => {
    for (const text of ['one', 'two', 'three']) say({ text })
    const one = messageOf('one')
    fireEvent.mouseEnter(one)
    say({ text: 'four' })
    seconds(20)
    expect(texts()).toEqual(['one', 'two', 'three', 'four'])

    fireEvent.mouseLeave(one)
    seconds(0.1)
    expect(texts()).toEqual(['two', 'three', 'four'])
  })

  it('held at 4 s of 5, it goes 1 s after it is let go', () => {
    say({ text: 'Done' })
    seconds(4)
    fireEvent.mouseEnter(messageOf('Done'))
    seconds(60)
    fireEvent.mouseLeave(messageOf('Done'))
    seconds(0.999)
    expect(messageOf('Done')).not.toHaveAttribute('inert')
    seconds(0.101)
    expect(texts()).toEqual([])
  })

  it('its time stops while the window is hidden, and goes on after', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    say({ text: 'Done' })
    seconds(4)
    hidden.mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
    seconds(60)
    expect(texts()).toEqual(['Done'])

    hidden.mockReturnValue(false)
    fireEvent(document, new Event('visibilitychange'))
    seconds(0.999)
    expect(messageOf('Done')).not.toHaveAttribute('inert')
    seconds(0.101)
    expect(texts()).toEqual([])
  })

  it('the same text again is one message, last, with the new action and its whole time', () => {
    const [first, second] = [vi.fn(), vi.fn()]
    say({ text: 'Saved', action: { label: 'Show', run: first } })
    say({ text: 'Other' })
    seconds(4)
    say({ text: 'Saved', action: { label: 'Show', run: second } })
    expect(texts()).toEqual(['Other', 'Saved'])

    seconds(4.9)
    expect(texts()).toEqual(['Saved'])
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
  })

  it('two texts about the same thing are one message, in its row, with its time anew', () => {
    say({ text: 'Zoom 110%', about: 'zoom' })
    const row = messageOf('Zoom 110%')
    seconds(4)
    say({ text: 'Zoom 125%', about: 'zoom' })
    expect(texts()).toEqual(['Zoom 125%'])
    expect(messageOf('Zoom 125%')).toBe(row)

    seconds(4.9)
    expect(texts()).toEqual(['Zoom 125%'])
    seconds(0.2)
    expect(texts()).toEqual([])
  })

  it('is read out by a screen reader, an error at once, and can be closed', () => {
    expect(screen.getByRole('status', { name: 'Messages' })).toHaveAttribute('aria-live', 'polite')
    say({ text: 'Done' })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close message' }))
    seconds(0.1)

    say({ text: "Couldn't copy", error: true })
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't copy")
    expect(texts()).toEqual(["Couldn't copy"])
  })
})
