import type { PDFPageProxy } from 'pdfjs-dist'

const DPI_SCALE = 200 / 72
const MAX_SIDE = 4096
const DRAW_TIMEOUT = 20_000
const JPEG_QUALITY = 0.92

function isOneColour(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No canvas to read the page from')
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  const pixels = new Uint32Array(data.buffer)
  return pixels.every((pixel) => pixel === pixels[0])
}

const toJpeg = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The page couldn't be encoded"))),
      'image/jpeg',
      JPEG_QUALITY
    )
  })

/** A page as a JPEG to read text from, or null when it is all one colour. Rejects when it can't be drawn. */
export async function pageImage(page: PDFPageProxy, signal?: AbortSignal): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  try {
    signal?.throwIfAborted()
    const { width, height } = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(DPI_SCALE, MAX_SIDE / Math.max(width, height)) })
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    // 'print': the default waits for animation frames, which a minimised window doesn't have.
    const task = page.render({ canvas, viewport, intent: 'print' })
    const cancel = (): void => task.cancel()
    const timer = setTimeout(cancel, DRAW_TIMEOUT)
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      await task.promise
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
    return isOneColour(canvas) ? null : await toJpeg(canvas)
  } finally {
    canvas.width = 0
    page.cleanup()
  }
}
