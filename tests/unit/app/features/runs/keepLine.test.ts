import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { keepLine } from '@app/features/runs/keepLine'

/** jsdom lays nothing out: each character's top is given by its own, and by whether the pills show. */
interface Layout {
  /** The answer's box. */
  text: { top: number; bottom: number }
  /** The top of a character with the pills hidden; with them shown it is 25px lower. */
  topOf(node: Node, at: number): number
}

let reads: string[]

function lay({ text, topOf }: Layout): { view: HTMLElement; answer: HTMLElement; entry: HTMLElement } {
  const view = document.getElementById('view')!
  const entry = document.querySelector<HTMLElement>('[data-entry]')!
  const answer = document.getElementById('text')!
  const seen = (): void => void reads.push(entry.style.getPropertyValue('content-visibility'))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    seen()
    return this === answer
      ? new DOMRect(0, text.top, 600, text.bottom - text.top)
      : new DOMRect(0, 0, 600, 400)
  })
  Range.prototype.getBoundingClientRect = function (this: Range): DOMRect {
    seen()
    const shift = answer.hasAttribute('data-no-pills') ? 0 : 25
    return new DOMRect(0, topOf(this.startContainer, this.startOffset) + shift, 8, 16)
  }
  return { view, answer, entry }
}

beforeEach(() => {
  reads = []
  document.body.innerHTML =
    '<div id="view"><div data-entry="seq:2"><div id="text">' +
    '<p>Above the view. Read now.</p><p><span class="katex">x+y</span> and more.</p>' +
    '</div></div></div>'
})

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  document.body.innerHTML = ''
})

const done = (entry: HTMLElement, answer: HTMLElement): void => {
  expect(reads[0]).toBe('visible')
  expect(entry.style.getPropertyValue('content-visibility')).toBe('')
  expect(answer.hasAttribute('data-no-pills')).toBe(false)
}

it('scrolls by as much as the pills moved the first line in view', () => {
  // "Read now." is the first text whose top is in the view.
  const { view, answer, entry } = lay({
    text: { top: -100, bottom: 500 },
    topOf: (node, at) => (node.textContent!.startsWith('Above') && at < 16 ? -50 : 20)
  })
  view.scrollTop = 900

  keepLine(view, answer)

  expect(view.scrollTop).toBe(925)
  expect(reads.length).toBeGreaterThan(0)
  done(entry, answer)
})

it.each([
  ['that starts at the view’s top', { top: 0, bottom: 500 }],
  ['that ends above it', { top: -500, bottom: -10 }]
])('leaves the scroll alone for a text %s', (_name, text) => {
  const { view, answer, entry } = lay({ text, topOf: () => 20 })
  view.scrollTop = 900

  keepLine(view, answer)

  expect(view.scrollTop).toBe(900)
  expect(reads.length).toBeGreaterThan(0)
  done(entry, answer)
})

it("doesn't take text in a formula for the line", () => {
  const measured: string[] = []
  const { view, answer } = lay({
    text: { top: -100, bottom: 500 },
    topOf: (node) => {
      measured.push(node.textContent!)
      return node.textContent!.startsWith('Above') ? -50 : 20
    }
  })

  keepLine(view, answer)

  expect(measured).toContain(' and more.')
  expect(measured).not.toContain('x+y')
})
