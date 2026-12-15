import { vi } from 'vitest'

interface Drawn {
  pixels: string
  draws: number
}

/** Makes canvases drawable in jsdom until vi.restoreAllMocks(). */
export function fakeCanvas(): {
  /** What was last put on the canvas, as text to compare; '' before the first time. */
  pixels(canvas: HTMLCanvasElement): string
  /** How often something was put on it. */
  draws(canvas: HTMLCanvasElement): number
} {
  const drawn = new WeakMap<HTMLCanvasElement, Drawn>()
  const contexts = new WeakMap<HTMLCanvasElement, unknown>()
  const of = (canvas: HTMLCanvasElement): Drawn => {
    let entry = drawn.get(canvas)
    if (!entry) {
      entry = { pixels: '', draws: 0 }
      drawn.set(canvas, entry)
    }
    return entry
  }

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    let context = contexts.get(this)
    if (!context) {
      context = {
        // jsdom has no ImageData.
        createImageData: (width: number, height: number) => ({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4)
        }),
        putImageData: (image: { data: Uint8ClampedArray }) => {
          const entry = of(this)
          entry.pixels = image.data.join(',')
          entry.draws += 1
        },
        // What the particles' canvas uses; nothing there is read back.
        clearRect: () => {},
        fillRect: () => {},
        globalAlpha: 1,
        fillStyle: ''
      }
      contexts.set(this, context)
    }
    return context as CanvasRenderingContext2D
  } as unknown as typeof HTMLCanvasElement.prototype.getContext)

  return {
    pixels: (canvas) => of(canvas).pixels,
    draws: (canvas) => of(canvas).draws
  }
}
