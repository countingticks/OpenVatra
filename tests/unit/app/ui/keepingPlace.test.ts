import { afterEach, expect, it, vi } from 'vitest'
import { keepingPlace } from '@app/ui/keepingPlace'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

it('keeps what is at the top of the view there when what is above it gets another height', () => {
  document.body.innerHTML = '<div id="view"><p id="above"></p><p id="read"></p></div>'
  const view = document.getElementById('view')!
  view.scrollTop = 900
  let above = 1000
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.id === 'view') return new DOMRect(0, 0, 600, 400)
    if (this.id === 'above') return new DOMRect(0, -view.scrollTop - 100, 600, above)
    return new DOMRect(0, above - view.scrollTop - 100, 600, 300)
  })
  const read = document.getElementById('read')!
  const before = read.getBoundingClientRect().top

  expect(keepingPlace(view, () => ((above = 700), 'result'))).toBe('result')

  expect(view.scrollTop).toBe(600)
  expect(read.getBoundingClientRect().top).toBe(before)
})

it('makes the change without a scroller too', () => {
  expect(keepingPlace(null, () => 1)).toBe(1)
})
