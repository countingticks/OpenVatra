import { describe, expect, it } from 'vitest'
import { pickGreeting } from '@app/features/chat/greetings'

const minute = 60_000
const week = 7 * 24 * 60 * minute

/** `random` that answers from a fixed list, then keeps the last value. */
function values(...list: number[]): () => number {
  let next = 0
  return () => list[Math.min(next++, list.length - 1)]
}

function greet(
  now: Date,
  options: Partial<{
    lastChatAt: number | null | undefined
    online: boolean
    previous: string | null
    random: () => number
  }> = {}
): string {
  return pickGreeting({
    now,
    lastChatAt: now.getTime() - 60 * minute,
    online: true,
    previous: null,
    random: values(0),
    ...options
  })
}

// 2026-12-14 is a Monday.
const monday = (h: number, min = 0): Date => new Date(2026, 11, 14, h, min)
const wednesday = (h: number, min = 0): Date => new Date(2026, 11, 16, h, min)
const friday = (h: number, min = 0): Date => new Date(2026, 11, 18, h, min)
const saturday = (h: number, min = 0): Date => new Date(2026, 11, 19, h, min)

describe('pickGreeting', () => {
  it('lets the first chat win over New Year and being offline', () => {
    const line = greet(new Date(2027, 0, 1, 10), {
      lastChatAt: null,
      online: false,
      random: values(0.1, 0.99)
    })
    expect(['Welcome to the hearth', 'Pull up a chair']).toContain(line)
  })

  it('counts 7 days exactly as away, and one minute less as not', () => {
    const now = wednesday(10)
    const away = ['Good to see you again', "It's been a while", 'The embers kept']
    expect(away).toContain(greet(now, { lastChatAt: now.getTime() - week }))
    expect(greet(now, { lastChatAt: now.getTime() - week + minute })).toBe('Good morning')
  })

  it('does not match the recent chat when the chat list is not known', () => {
    expect(greet(wednesday(10), { lastChatAt: undefined, random: values(0.1, 0) })).toBe('Good morning')
  })

  it.each([
    [4, 59, 'Quiet hours'],
    [5, 0, 'Up before the sun?'],
    [7, 59, 'Up before the sun?'],
    [8, 0, 'Coffee first?'],
    [11, 59, 'Coffee first?'],
    [12, 0, 'Ready when you are'],
    [17, 59, 'Ready when you are'],
    [18, 0, 'Evening by the fire'],
    [22, 59, 'Evening by the fire'],
    [23, 0, 'Quiet hours']
  ])('picks the hour row at %i:%i', (hour, min, last) => {
    expect(greet(wednesday(hour, min), { random: values(0.99) })).toBe(last)
  })

  it.each([
    ['Monday at 5:00', monday(5), 'New week, fresh fire'],
    ['Monday at 11:59', monday(11, 59), 'New week, fresh fire'],
    ['Monday at 12:00', monday(12), 'Good afternoon'],
    ['Friday at 12:00', friday(12), 'Almost the weekend'],
    ['Friday at 11:59', friday(11, 59), 'Good morning'],
    ['Saturday at 8:00', saturday(8), 'No rush today'],
    ['Saturday at 22:59', saturday(22, 59), 'No rush today'],
    ['Saturday at 7:59', saturday(7, 59), 'Good morning'],
    ['Saturday at 23:00', saturday(23), 'Still up?'],
    ['31 December', new Date(2026, 11, 31, 10), 'Good morning'],
    ['2 January', new Date(2026, 0, 2, 10), 'Good morning']
  ])('%s: the special row only where it applies', (_name, now, line) => {
    expect(greet(now, { random: values(0.1, 0, 0) })).toBe(line)
  })

  it('always greets the New Year on 1 January, whatever else applies', () => {
    // A Friday afternoon, offline, right after another chat.
    const now = new Date(2027, 0, 1, 14)
    for (const random of [0, 0.49, 0.5, 0.99]) {
      const line = greet(now, { lastChatAt: now.getTime() - minute, online: false, random: values(random) })
      expect(['Happy New Year', 'New year, new fire']).toContain(line)
    }
    expect(greet(now, { previous: 'Happy New Year' })).toBe('New year, new fire')
  })

  it('lets a long absence win over New Year', () => {
    const now = new Date(2027, 0, 1, 10)
    expect(greet(now, { lastChatAt: now.getTime() - week })).toBe('Good to see you again')
  })

  it('counts 9 min 59 s as just now and 10 min as not', () => {
    const now = wednesday(10)
    expect(greet(now, { lastChatAt: now.getTime() - 10 * minute + 1000, random: values(0.1, 0, 0) })).toBe(
      'What next?'
    )
    expect(greet(now, { lastChatAt: now.getTime() - 10 * minute, random: values(0.1, 0, 0) })).toBe(
      'Good morning'
    )
  })

  it('takes a special row below 0.5 and the hour row from 0.5', () => {
    const now = monday(9)
    expect(greet(now, { online: false, random: values(0.49, 0, 0) })).toBe('No internet, no problem')
    expect(greet(now, { online: false, random: values(0.5, 0.5) })).toBe("What's on today?")
  })

  it('picks evenly among the special rows that apply', () => {
    const now = monday(9)
    expect(greet(now, { online: false, random: values(0.1, 0, 0) })).toBe('No internet, no problem')
    expect(greet(now, { online: false, random: values(0.1, 0.99, 0) })).toBe('New week, fresh fire')
  })

  it.each([
    ['5:00', wednesday(5)],
    ['8:00', wednesday(8)]
  ])('never repeats "Good morning" from %s', (_name, now) => {
    for (const random of [0, 0.34, 0.5, 0.67, 0.99]) {
      expect(greet(now, { previous: 'Good morning', random: values(random) })).not.toBe('Good morning')
    }
  })
})
