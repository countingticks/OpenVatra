import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { pageImage } from '@app/features/chat/pageImage'
import { fakePdfjs } from '../../../fakePdfjs'

let pdfjs: ReturnType<typeof fakePdfjs>
let colours: number[]
const jpeg = new Blob(['jpeg'])

async function page(ratio = 1.5): Promise<PDFPageProxy> {
  pdfjs.next([[]], { 1: ratio })
  const task = pdfjs.module.getDocument({}) as { promise: Promise<PDFDocumentProxy> }
  const made = await (await task.promise).getPage(1)
  vi.spyOn(made, 'cleanup')
  return made
}

beforeEach(() => {
  pdfjs = fakePdfjs()
  colours = [0, 0, 0, 255, 255, 255, 255, 255]
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        getImageData: () => ({ data: new Uint8ClampedArray(colours) })
      }) as unknown as ReturnType<HTMLCanvasElement['getContext']>
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(jpeg))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('pageImage', () => {
  it.each([
    ['200 dpi', 1.5, { width: 278, height: 417 }],
    ['a long side of 4,096 px', 50, { width: 82, height: 4096 }]
  ])('draws at %s for printing and gives a JPEG', async (_, ratio, size) => {
    const made = await page(ratio)
    expect(await pageImage(made)).toBe(jpeg)
    expect(pdfjs.drawings[0]).toMatchObject({ size, intent: 'print' })
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.92)
    expect(pdfjs.drawings[0].canvas.width).toBe(0)
    expect(made.cleanup).toHaveBeenCalled()
  })

  it('gives null for a page of one colour', async () => {
    colours = [255, 255, 255, 255, 255, 255, 255, 255]
    const made = await page()
    expect(await pageImage(made)).toBeNull()
    expect(pdfjs.drawings[0].canvas.width).toBe(0)
    expect(made.cleanup).toHaveBeenCalled()
  })

  it('cancels the drawing when aborted', async () => {
    pdfjs.byHand = true
    const made = await page()
    const stop = new AbortController()
    const drawing = pageImage(made, stop.signal)
    stop.abort()
    await expect(drawing).rejects.toThrow()
    expect(pdfjs.drawings[0].state).toBe('cancelled')
    expect(pdfjs.drawings[0].canvas.width).toBe(0)
    expect(made.cleanup).toHaveBeenCalled()
  })

  it('cancels a drawing that takes 20 s', async () => {
    pdfjs.byHand = true
    const made = await page()
    vi.useFakeTimers()
    const failed = expect(pageImage(made)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(20_000)
    await failed
    expect(pdfjs.drawings[0].state).toBe('cancelled')
    expect(pdfjs.drawings[0].canvas.width).toBe(0)
  })
})
