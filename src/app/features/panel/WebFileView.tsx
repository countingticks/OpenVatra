import { useEffect, useState } from 'react'
import { usePlatform } from '@app/platform/usePlatform'
import { pageInUrl } from './fileKind'
import { FileText } from './FileText'
import type { KeptScroll } from './FileView'
import { PageMessage } from './PageMessage'
import type { PanelPage, PanelTab } from './panelSlice'
import { PdfPages } from './PdfPages'
import { useOpenPdf, type PdfProblem } from './useOpenPdf'
import type { SourceBytes } from './useSourceBytes'
import { webFileContent, type WebFileContent } from './webFileContent'

type Loaded =
  Exclude<WebFileContent, { kind: 'pdf' }> | { kind: 'pdf'; bytes: SourceBytes } | { kind: 'failed' }

const notPdf: SourceBytes = { status: 'loading' }

const reasons: Record<PdfProblem | 'large', string> = {
  locked: 'This PDF is password-protected.',
  failed: "Couldn't load this file.",
  large: 'This file is too large to show here.'
}

/** An address without its fragment, written the way main writes one. */
function fileOf(address: string): string {
  if (!URL.canParse(address)) return address
  const url = new URL(address)
  url.hash = ''
  return url.href
}

/** The file a web page's address answered with: a PDF as its pages, a text the way its kind is read. */
export function WebFileView({
  tab,
  page,
  scrolls,
  sliding
}: {
  tab: PanelTab
  page: PanelPage
  /** By tab id. */
  scrolls: React.RefObject<Map<number, KeptScroll>>
  /** The panel is on its way in or out. */
  sliding: boolean
}): React.JSX.Element {
  const { browser } = usePlatform()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const { id } = tab

  useEffect(() => {
    let left = false
    const load = async (): Promise<Loaded> => {
      if (!browser) return { kind: 'failed' }
      const data = await browser.readFile(id)
      const content = webFileContent(data)
      return content.kind === 'pdf' ? { kind: 'pdf', bytes: { status: 'ok', data } } : content
    }
    load()
      .catch((error: unknown): Loaded => {
        if (!left) console.error('Could not load a file from the web', error)
        return { kind: 'failed' }
      })
      .then((next) => {
        if (!left) setLoaded(next)
      })
    return () => {
      left = true
    }
  }, [browser, id])

  const opened = useOpenPdf(loaded?.kind === 'pdf' ? loaded.bytes : notPdf)

  if (loaded?.kind === 'other') return <PageMessage tab={tab} page={page} />
  if (loaded?.kind === 'failed' || loaded?.kind === 'large')
    return <PageMessage tab={tab} page={page} reason={reasons[loaded.kind]} />
  if (loaded?.kind === 'text')
    return <FileText tab={tab} name={page.title} text={loaded.text} scrolls={scrolls} sliding={sliding} />
  if (!opened) return <p className="p-4.5 text-muted-foreground">Loading…</p>
  if ('problem' in opened) return <PageMessage tab={tab} page={page} reason={reasons[opened.problem]} />
  return (
    <PdfPages
      doc={opened.pdf.doc}
      ratio={opened.ratio}
      paused={sliding}
      zoom={tab.zoom}
      text={null}
      place={null}
      // The address asked for is ahead of main's while a second page of the file is opened. After a redirect or a link
      // in the tab only main's is this file's; a redirect keeps the fragment.
      page={pageInUrl(fileOf(page.opened) === fileOf(page.url) ? page.opened : page.url)}
      asked={tab.asked}
      tabId={tab.id}
      scrolls={scrolls}
    />
  )
}
