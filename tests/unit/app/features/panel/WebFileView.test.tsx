import { act, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidePanel } from '@app/features/panel'
import { pageOpened } from '@app/features/panel/panelSlice'
import { maxTextBytes, webFileContent } from '@app/features/panel/webFileContent'
import { fakePdfjs } from '../../../fakePdfjs'
import { renderWithStore } from '../../../renderWithStore'

const pdf = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof fakePdfjs> }))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  get PDFWorker() {
    return pdf.current.module.PDFWorker
  },
  get TextLayer() {
    return pdf.current.module.TextLayer
  },
  getDocument: (params: unknown) => pdf.current.module.getDocument(params)
}))

const chat = 'c1'
const bytesOf = (content: string | number[]): ArrayBuffer =>
  new Uint8Array(typeof content === 'string' ? new TextEncoder().encode(content) : content).buffer

type Shown = ReturnType<typeof renderWithStore>

/** The panel with a page's tab whose address answered with this file. */
function show(name: string, content: string | number[]): Shown {
  const shown = renderWithStore(<SidePanel chat={chat} toggle={createRef()} />)
  shown.platform.browser.readFile.mockImplementation(async () => bytesOf(content))
  act(() => void shown.store.dispatch(pageOpened({ chat, url: `https://a.test/${name}` })))
  say(shown, name)
  return shown
}
const say = ({ platform }: Shown, name: string): void =>
  act(() =>
    platform.browser.emitState({
      tab: 1,
      url: `https://a.test/${name}`,
      title: name,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      failure: 'file'
    })
  )

beforeEach(() => {
  pdf.current = fakePdfjs()
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(624)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(1000)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a file from the web in the panel', () => {
  it('is drawn as pages when it is a PDF, whatever it is called', async () => {
    pdf.current.next([[{ str: 'A paper', hasEOL: false }], []])
    const { platform } = show('download', '%PDF-1.7 …')

    expect(await screen.findByRole('group', { name: 'Page 1 of 2' })).toBeInTheDocument()
    expect(await screen.findByText('A paper')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /download/ })).toBeInTheDocument()
    expect(platform.browser.readFile.mock.calls).toEqual([[1]])
    expect(platform.browser.place).not.toHaveBeenCalled()
  })

  it('is a table, or its source, by its name', async () => {
    const shown = show('prices.csv', 'Name,Price\nTea,3\n')
    expect(await screen.findByRole('cell', { name: 'Tea' })).toBeInTheDocument()

    shown.platform.browser.readFile.mockResolvedValue(bytesOf('<script>alert(1)</script>'))
    say(shown, 'page.html')
    expect(await screen.findByText(/alert/)).toBeInTheDocument()
    expect(screen.getByRole('tabpanel').querySelector('script')).toBeNull()
  })

  it('that is neither says so and can be opened in the browser', async () => {
    show('setup.exe', [0x4d, 0x5a, 0, 1])
    expect(await screen.findByRole('alert')).toHaveTextContent("This kind of file can't be shown here.")
    expect(screen.getByRole('button', { name: 'Open in your browser' })).toBeInTheDocument()
  })

  it('that is a locked PDF says so', async () => {
    pdf.current.next({ error: 'PasswordException' })
    show('locked.pdf', '%PDF-1.7')
    expect(await screen.findByRole('alert')).toHaveTextContent('This PDF is password-protected.')
  })
})

describe('what a file is', () => {
  it.each([
    ['a PDF with something in front', '\n\n%PDF-1.4', { kind: 'pdf' }],
    ['UTF-8', 'ceai și lămâie', { kind: 'text', text: 'ceai și lămâie' }],
    ['UTF-16', [0xff, 0xfe, 0x68, 0, 0x69, 0], { kind: 'text', text: 'hi' }],
    ['Windows-1252', [0x63, 0x61, 0x66, 0xe9], { kind: 'text', text: 'café' }],
    ['a program', [0x4d, 0x5a, 0, 1], { kind: 'other' }],
    ['nothing', '', { kind: 'text', text: '' }]
  ])('%s', (_name, content, expected) => {
    expect(webFileContent(bytesOf(content))).toEqual(expected)
  })

  it('a text over 5 MB is too large', () => {
    expect(webFileContent(bytesOf('a'.repeat(maxTextBytes + 1)))).toEqual({ kind: 'large' })
  })
})
