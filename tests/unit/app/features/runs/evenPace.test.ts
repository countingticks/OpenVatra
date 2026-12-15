import { describe, expect, it } from 'vitest'
import { startPace, stepPace, type Pace } from '@app/features/runs/evenPace'

const frameMs = 16

/** The pace after each 16 ms step of `ms`, the text as `textAt` gives it at that time. */
function run(ms: number, textAt: (time: number) => string, from: Pace = startPace): Pace[] {
  const steps: Pace[] = []
  let pace = from
  for (let time = frameMs; time <= ms; time += frameMs) {
    pace = stepPace(pace, textAt(time), frameMs, null)
    steps.push(pace)
  }
  return steps
}

/** What each step that let something out let out. */
function pieces(steps: Pace[], from = 0): string[] {
  let shown = from
  const out: string[] = []
  for (const step of steps) {
    if (step.shown > shown) out.push(step.text.slice(shown, step.shown))
    shown = step.shown
  }
  return out
}

const last = (steps: Pace[]): Pace => steps[steps.length - 1]

describe('stepPace', () => {
  it('lets words that came at once out one by one, within 300 ms', () => {
    expect(pieces(run(300, () => 'one two three '))).toEqual(['one ', 'two ', 'three '])
  })

  it('holds a word without an end until the text is quiet or the answer ended', () => {
    expect(last(run(100, () => 'Hello')).shown).toBe(0)
    expect(last(run(336, () => 'Hello')).shown).toBe(5)
    expect(stepPace(startPace, 'Hello', frameMs, 300).shown).toBe(5)
  })

  it('evens out lumps: never more than 3 words in one step', () => {
    const text = 'seven c '.repeat(50)
    const steps = run(1400, (time) => text.slice(0, 56 * (1 + Math.floor(time / 140))))

    const settled = steps.slice(Math.ceil(500 / frameMs))
    const words = pieces(settled, settled[0].shown).map((piece) => piece.trim().split(/\s+/).length)
    expect(words.length).toBeGreaterThan(5)
    expect(Math.max(...words)).toBeLessThanOrEqual(3)
  })

  it('lets the rest out evenly over the time left', () => {
    const start = last(run(400, () => 'short one '))
    const text = 'short one ' + 'word '.repeat(200)

    const shownAt = (ms: number): number => {
      let pace = start
      for (let time = 0; time < ms; time += 10) pace = stepPace(pace, text, 10, 300 - time)
      return pace.shown
    }

    expect((shownAt(150) - 10) / 1000).toBeGreaterThanOrEqual(0.45)
    expect((shownAt(150) - 10) / 1000).toBeLessThanOrEqual(0.55)
    expect(shownAt(300)).toBe(text.length)
  })

  it('takes each character of a script without spaces as a word', () => {
    expect(pieces(run(600, () => '你好世界'))).toEqual(['你', '好', '世', '界'])
  })

  it('does not wait for the end of a long run, and never cuts an emoji in two', () => {
    const address = 'https://example.com/'.padEnd(60, 'a')
    expect(last(run(100, () => address)).shown).toBeGreaterThan(0)

    const emoji = '😀'.repeat(40)
    const cuts = run(1000, () => emoji).map((step) => step.shown)
    expect(new Set(cuts).size).toBeGreaterThan(5)
    expect(cuts.filter((cut) => cut % 2 !== 0)).toEqual([])
  })

  it('shows a long first text at once, with nothing fresh', () => {
    const long = stepPace(startPace, 'x'.repeat(201), frameMs, null)
    expect(long).toMatchObject({ shown: 201, fresh: [] })

    expect(stepPace(startPace, 'x'.repeat(200), frameMs, null).shown).toBeLessThan(200)
  })

  it('stays within a text that was replaced by a shorter one, with nothing fresh', () => {
    const before = last(run(300, () => 'one two three '))

    const after = stepPace(before, 'one 2', frameMs, null)

    expect(after.shown).toBeLessThanOrEqual(5)
    expect(after.at).toBeLessThanOrEqual(5)
    expect(after.fresh).toEqual([])
  })

  it('drops a piece once it has faded in', () => {
    const out = stepPace(startPace, 'one ', frameMs, null)
    expect(out.fresh).toEqual([{ from: 0, to: 4, age: 0 }])

    const fading = stepPace(out, 'one ', 449, null)
    expect(fading.fresh).toEqual([{ from: 0, to: 4, age: 449 }])
    expect(stepPace(fading, 'one ', 1, null).fresh).toEqual([])
  })
})
