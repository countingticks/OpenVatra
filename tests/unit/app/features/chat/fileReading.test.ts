import { createHash, webcrypto } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readForUpload, sizeError } from '@app/features/chat/fileReading'
import { fakePdfjs } from '../../../fakePdfjs'
import { useNodeUploads } from '../../../nodeUploads'

const pdfjs = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof fakePdfjs> }))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  get PDFWorker() {
    return pdfjs.current.module.PDFWorker
  },
  getDocument: (params: unknown) => pdfjs.current.module.getDocument(params)
}))

const MB = 1024 * 1024
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex')
const pdfFile = (): File => new File(['%PDF-1.4'], 'paper.pdf', { type: 'application/pdf' })
const recognize = vi.fn()

/** What was read; fails the test when the file was refused. */
async function read(...args: Parameters<typeof readForUpload>): Promise<{
  text: string
  source?: 'pdf'
  hash?: () => Promise<string>
}> {
  const result = await readForUpload(...args)
  if (typeof result === 'string') throw new Error(result)
  return { ...result, text: await result.blob.text() }
}

describe('sizeError', () => {
  it.each([
    ['notes.txt', 20 * MB, null],
    ['notes.txt', 20 * MB + 1, 'This file is too large to attach (at most 20 MB).'],
    ['paper.PDF', 100 * MB, null],
    ['paper.PDF', 100 * MB + 1, 'This PDF is too large to attach (at most 100 MB).']
  ])('%s of %i bytes', (name, size, expected) => {
    const file = new File(['x'], name)
    Object.defineProperty(file, 'size', { value: size })
    expect(sizeError(file)).toBe(expected)
  })
})

describe('readForUpload', () => {
  useNodeUploads()
  beforeEach(() => {
    // jsdom's crypto has no subtle.
    vi.stubGlobal('crypto', webcrypto)
    pdfjs.current = fakePdfjs()
    pdfjs.current.next([[{ str: 'first page of the paper, long enough', hasEOL: false }]])
  })

  it('gives a text file as it is, with the hash of its bytes', async () => {
    const file = new File(['hello'], 'notes.txt')

    const result = await readForUpload(file, { hashed: true, recognize })

    expect(result).toEqual({ blob: file, hash: expect.any(Function) })
    if (typeof result === 'string') return
    expect(result.blob).toBe(file)
    expect(await result.hash?.()).toBe(hashOf('hello'))
  })

  it("gives a PDF's text, and the hash of its bytes from before pdf.js took them", async () => {
    const { getDocument } = pdfjs.current.module
    let taken: ArrayBuffer | undefined
    pdfjs.current.module.getDocument = (params) => {
      // As pdf.js does: the buffer moves to the worker and nothing is left of it here.
      taken = (params as { data: Uint8Array<ArrayBuffer> }).data.buffer
      structuredClone(taken, { transfer: [taken] })
      return getDocument(params)
    }

    const { text, source, hash } = await read(pdfFile(), { hashed: true, recognize })

    expect(taken?.byteLength).toBe(0)
    expect(text).toBe('--- Page 1 ---\nfirst page of the paper, long enough')
    expect(source).toBe('pdf')
    expect(await hash?.()).toBe(hashOf('%PDF-1.4'))
  })

  it.each([
    ['a text file', (): File => new File(['hello'], 'notes.txt')],
    ['a PDF', pdfFile]
  ])('hashes nothing of %s when nobody asks for it', async (_, file) => {
    expect((await read(file(), { hashed: false, recognize })).hash).toBeUndefined()
  })

  it.each([
    ['a damaged PDF', 'InvalidPDFException' as const, "This file couldn't be read."],
    ['a protected PDF', 'PasswordException' as const, 'This PDF is password-protected.']
  ])('says why %s is refused', async (_, error, expected) => {
    pdfjs.current.next({ error })
    expect(await readForUpload(pdfFile(), { hashed: true, recognize })).toBe(expected)
  })

  it('gives nothing to upload when it was stopped after the last page', async () => {
    const stop = new AbortController()
    const { getDocument } = pdfjs.current.module
    pdfjs.current.module.getDocument = (params) => {
      const task = getDocument(params) as { destroy(): Promise<void> }
      return {
        ...task,
        // Closing the document comes after its last page.
        destroy: async () => {
          stop.abort()
          await task.destroy()
        }
      }
    }

    const result = await readForUpload(pdfFile(), { hashed: true, recognize, signal: stop.signal })

    expect(pdfjs.current.pagesRead).toEqual([[1]])
    expect(result).toBe('Stopped.')
  })
})
