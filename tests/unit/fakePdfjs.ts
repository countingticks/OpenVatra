// Stands in for pdfjs-dist in unit tests: documents are lists of pages, each a list of text items.

/** One page = its text items as pdf.js gives them. */
export interface FakePdfItem {
  str: string
  hasEOL: boolean
}

export interface FakePdfjs {
  /** What the module mock exposes. */
  module: {
    getDocument(params: unknown): unknown
    GlobalWorkerOptions: { workerSrc: string }
    PDFWorker: new () => { destroy(): void }
  }
  /** The next getDocument opens these pages, or fails with an Error whose name is given. */
  next(pages: FakePdfItem[][] | { error: 'PasswordException' | 'InvalidPDFException' }): void
  /** Params of every getDocument call, documents destroyed so far, pages read (1-based) per document. */
  calls: unknown[]
  destroyed: number
  pagesRead: number[][]
  /** The next documents never open and never finish closing, as with a worker that is stuck. */
  stuck: boolean
  /** Workers ended so far. */
  workersEnded: number
}

export function fakePdfjs(): FakePdfjs {
  let upcoming: FakePdfItem[][] | { error: string } = []
  const fake: FakePdfjs = {
    calls: [],
    destroyed: 0,
    pagesRead: [],
    stuck: false,
    workersEnded: 0,
    next: (what) => {
      upcoming = what
    },
    module: {
      PDFWorker: class {
        destroy(): void {
          fake.workersEnded++
        }
      },
      GlobalWorkerOptions: { workerSrc: '' },
      getDocument(params) {
        fake.calls.push(params)
        const opening = upcoming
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
                  return { getTextContent: async () => ({ items: (opening as FakePdfItem[][])[n - 1] }) }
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
