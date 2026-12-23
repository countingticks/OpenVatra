import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { endGlide, startGlide } from '@app/features/panel/chatGlide'

/** A chat of 1,000 px with a 400 px column in its middle, and a panel that takes 300 of them. */
let section: HTMLElement
let sheet: HTMLElement
let column: HTMLElement
/** The column's room can be too narrow for it: then it gets narrower. */
let columnWidth: number
let slides: { keyframes: string[]; duration: number; cancel: ReturnType<typeof vi.fn>; finish: () => void }[]

beforeEach(() => {
  document.body.innerHTML =
    '<div><main><div data-glide=""></div></main><section style="width: 300px"><div></div></section></div>'
  section = document.querySelector('section')!
  sheet = section.querySelector('div')!
  column = document.querySelector('[data-glide]')!
  section.style.width = ''
  columnWidth = 400
  slides = []
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const room = 1000 - parseFloat(section.style.width || '300')
    const width = Math.min(columnWidth, room)
    return this === column ? new DOMRect((room - width) / 2, 0, width, 100) : new DOMRect()
  })
  sheet.getAnimations = () => [
    {
      transitionProperty: 'transform',
      effect: { getComputedTiming: () => ({ duration: 200 }), getTiming: () => ({ easing: 'ease-out' }) }
    } as unknown as Animation
  ]
  column.animate = ((frames: { transform: string[] }, { duration }: { duration: number }) => {
    let finish = (): void => undefined
    const finished = new Promise<void>((resolve) => (finish = resolve))
    const cancel = vi.fn()
    slides.push({ keyframes: frames.transform, duration, cancel, finish })
    return { finished, cancel }
  }) as unknown as HTMLElement['animate']
})

afterEach(() => {
  endGlide(section)
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

it('closing, gives the chat its room at once and moves the column from where it was', async () => {
  startGlide(section, sheet, false, 300)
  expect(section.style.width).toBe('0px')
  expect(slides).toMatchObject([{ keyframes: ['translateX(-150px)', 'translateX(0px)'], duration: 200 }])

  slides[0].finish()
  await vi.waitFor(() => expect(section.style.width).toBe(''))
  expect(section.style.transition).toBe('')
  expect(slides[0].cancel).toHaveBeenCalled()
})

it('opening, moves the column to its place beside the panel, and gives up the room at the end', async () => {
  startGlide(section, sheet, true, 300)
  expect(section.style.width).toBe('0px')
  expect(slides[0].keyframes).toEqual(['translateX(0px)', 'translateX(-150px)'])

  slides[0].finish()
  await vi.waitFor(() => expect(section.style.width).toBe(''))
})

it('leaves the opening to the width when the text would wrap anew', () => {
  columnWidth = 900
  startGlide(section, sheet, true, 300)
  expect(slides).toEqual([])
  expect(section.style.width).toBe('')
  expect(section.style.transition).toBe('')
})

it('does nothing when the panel has no slide', () => {
  sheet.getAnimations = () => []
  startGlide(section, sheet, false, 300)
  expect(slides).toEqual([])
  expect(section.style.width).toBe('')
})
