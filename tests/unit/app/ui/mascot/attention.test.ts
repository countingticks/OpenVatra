import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lookToward, watchUser, type Attention } from '@app/ui/mascot/attention'

// The eyes' centre is (124, 531.68).
const box = new DOMRect(100, 500, 48, 48)

describe('lookToward', () => {
  it.each([
    ['close by', { x: 124, y: 540 }, [0, 0]],
    ['far right', { x: 624, y: 532 }, [1, 0]],
    ['far above', { x: 124, y: 100 }, [0, -1]],
    ['down and right', { x: 424, y: 831 }, [1, 1]]
  ])('%s', (_name, point, look) => {
    expect(lookToward(box, point)).toEqual(look)
  })
})

describe('watchUser', () => {
  let watcher: Attention
  let activity: () => void

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] })
    activity = vi.fn()
    watcher = watchUser(activity)
  })

  afterEach(() => {
    watcher.stop()
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  const move = (x: number, y: number): boolean =>
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y }))

  it('looks straight ahead before the first move, then at the mouse', () => {
    expect(watcher.look(box)).toEqual([0, 0])

    move(624, 532)

    expect(watcher.look(box)).toEqual([1, 0])
  })

  it('looks straight ahead again when the mouse leaves the page', () => {
    move(624, 532)

    document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))

    expect(watcher.look(box)).toEqual([0, 0])
  })

  it('counts a move and a key as activity, and a move to the same place as none', () => {
    move(5, 5)
    move(10, 10)
    move(10, 10)
    expect(activity).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(activity).toHaveBeenCalledTimes(2)
  })

  it('takes the first move as where the mouse rests: looked at, not activity', () => {
    vi.advanceTimersByTime(5000)

    move(624, 532)

    expect(activity).not.toHaveBeenCalled()
    expect(watcher.idleMs()).toBe(5000)
    expect(watcher.look(box)).toEqual([1, 0])
  })

  it('counts the first move after the mouse came back to the page as activity', () => {
    move(624, 532)
    document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))

    move(624, 532)

    expect(activity).toHaveBeenCalledTimes(1)
  })

  it('counts the idle time from the last activity, or from rested', () => {
    move(5, 5)
    vi.advanceTimersByTime(5000)
    expect(watcher.idleMs()).toBe(5000)

    move(10, 10)
    vi.advanceTimersByTime(3000)
    expect(watcher.idleMs()).toBe(3000)

    watcher.rested()
    expect(watcher.idleMs()).toBe(0)
  })

  it('follows the text cursor for 1500 ms after typing, then the mouse', () => {
    const field = document.createElement('textarea')
    document.body.append(field)
    field.value = 'hello'
    move(624, 532)
    expect(watcher.look(box)).toEqual([1, 0])

    // jsdom has no layout: the field is 0 wide at the page's corner, far above the box.
    field.dispatchEvent(new Event('input', { bubbles: true }))
    vi.advanceTimersByTime(1499)
    expect(watcher.look(box)).toEqual([0, -1])

    vi.advanceTimersByTime(1)
    expect(watcher.look(box)).toEqual([1, 0])
  })

  it('ignores typing in a field that has left the page', () => {
    const field = document.createElement('textarea')
    document.body.append(field)
    move(624, 532)
    field.dispatchEvent(new Event('input', { bubbles: true }))

    field.remove()

    expect(watcher.look(box)).toEqual([1, 0])
  })
})
