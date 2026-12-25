// Stands in for pdfjs-dist in unit tests: documents are lists of pages, each a list of text items.

/** One page = its text items as pdf.js gives them. */
export interface FakePdfItem {
  str: string
  hasEOL: boolean
}

/** One render of a page. */
export interface FakeDrawing {
  /** From 1. */
  page: number
  canvas: HTMLCanvasElement
  /** The canvas's size when the drawing began. */
  size: { width: number; height: number }
  intent?: string
  state: 'drawing' | 'done' | 'cancelled'
  finish(): void
}

export interface FakePdfjs {
  /** What the module mock exposes. */
  module: {
    getDocument(params: unknown): unknown
    GlobalWorkerOptions: { workerSrc: string }
    PDFWorker: new () => { destroy(): void }
    TextLayer: new (params: FakeLayerParams) => object
  }
  /**
   * The next getDocument opens these pages, or fails with an Error whose name is given. A page is 100 units wide and,
   * by its number, `ratios` as high; 1.5 where it says nothing.
   */
  next(
    pages: FakePdfItem[][] | { error: 'PasswordException' | 'InvalidPDFException' },
    ratios?: Partial<Record<number, number>>
  ): void
  /** Params of every getDocument call, documents destroyed so far, pages read (1-based) per document. */
  calls: unknown[]
  destroyed: number
  pagesRead: number[][]
  /** The next documents never open and never finish closing, as with a worker that is stuck. */
  stuck: boolean
  /** Workers ended so far. */
  workersEnded: number
  /** Every render so far; it is done at once, unless `byHand`: then by its finish(). */
  drawings: FakeDrawing[]
  byHand: boolean
}

interface FakeLayerParams {
  textContentSource: { items: FakePdfItem[] }
  container: HTMLElement
}

/** The page's text as elements, one per item. */
class FakeTextLayer {
  readonly textDivs: HTMLElement[] = []
  constructor(private readonly params: FakeLayerParams) {}
  async render(): Promise<void> {
    for (const { str } of this.params.textContentSource.items) {
      const span = document.createElement('span')
      span.textContent = str
      this.textDivs.push(span)
      this.params.container.append(span)
    }
  }
  cancel(): void {
    this.textDivs.length = 0
  }
}

export function fakePdfjs(): FakePdfjs {
  let upcoming: FakePdfItem[][] | { error: string } = []
  let upcomingRatios: Partial<Record<number, number>> = {}

  const render = (
    page: number,
    { canvas, intent }: { canvas: HTMLCanvasElement; intent?: string }
  ): { promise: Promise<void>; cancel(): void } => {
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const drawing: FakeDrawing = {
      page,
      canvas,
      size: { width: canvas.width, height: canvas.height },
      intent,
      state: 'drawing',
      finish: () => {
        drawing.state = 'done'
        resolve()
      }
    }
    fake.drawings.push(drawing)
    if (!fake.byHand) drawing.finish()
    return {
      promise,
      cancel: () => {
        if (drawing.state !== 'drawing') return
        drawing.state = 'cancelled'
        reject(new Error('Rendering cancelled'))
      }
    }
  }

  const fake: FakePdfjs = {
    calls: [],
    destroyed: 0,
    pagesRead: [],
    stuck: false,
    workersEnded: 0,
    drawings: [],
    byHand: false,
    next: (what, ratios = {}) => {
      upcoming = what
      upcomingRatios = ratios
    },
    module: {
      PDFWorker: class {
        destroy(): void {
          fake.workersEnded++
        }
      },
      TextLayer: FakeTextLayer,
      GlobalWorkerOptions: { workerSrc: '' },
      getDocument(params) {
        fake.calls.push(params)
        const opening = upcoming
        const ratios = upcomingRatios
        const read: number[] = []
        fake.pagesRead.push(read)
        if (fake.stuck) {
          const never = new Promise<never>(() => undefined)
          return {
            promise: never,
            destroy: () => {
              fake.destroyed++
              return never
            }
          }
        }
        const promise =
          'error' in opening && !Array.isArray(opening)
            ? Promise.reject(Object.assign(new Error(opening.error), { name: opening.error }))
            : Promise.resolve({
                numPages: (opening as FakePdfItem[][]).length,
                getPage: async (n: number) => {
                  read.push(n)
                  return {
                    userUnit: 1,
                    getViewport: ({ scale }: { scale: number }) => ({
                      width: 100 * scale,
                      height: 100 * (ratios[n] ?? 1.5) * scale
                    }),
                    render: (params: { canvas: HTMLCanvasElement; intent?: string }) => render(n, params),
                    cleanup: () => true,
                    getTextContent: async () => ({ items: (opening as FakePdfItem[][])[n - 1] })
                  }
                }
              })
        // The test may never await a failing promise itself.
        promise.catch(() => undefined)
        return {
          promise,
          destroy: async () => {
            fake.destroyed++
          }
        }
      }
    }
  }
  return fake
}
