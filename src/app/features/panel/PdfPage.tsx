import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { pageText } from '@app/lib/pdf'
import { canvasScale, drawTimeout } from './pdfLayout'
import { placeOnPage, type PagePassage } from './pdfPassage'

/** How a page is to be drawn. */
export interface PageJob {
  doc: PDFDocumentProxy
  /** The page's width in px. */
  width: number
  zoom: number
}

interface PageText {
  /** What pdf.js calls the scale (px per unit of the page), for a page 1px wide. */
  scale: number
  /** The page's text as it is stored, and an element for each of its items. */
  page: ReturnType<typeof pageText>
  elements: readonly HTMLElement[]
}

/** A rectangle on the page, in parts of its size, so it follows the zoom. */
interface Mark {
  left: number
  top: number
  width: number
  height: number
}

/** Where a stretch of the page's text is. */
function marksOf(
  frame: HTMLElement,
  { page, elements }: PageText,
  { from, to }: { from: number; to: number }
): Mark[] {
  const box = frame.getBoundingClientRect()
  const range = document.createRange()
  return page.itemsIn(from, to).flatMap((part) => {
    // TextLayer stops at 100,000 items.
    const text = elements[part.item]?.firstChild
    if (!text) return []
    range.setStart(text, part.from)
    range.setEnd(text, part.to)
    return Array.from(range.getClientRects(), (rect) => ({
      left: (rect.left - box.left) / box.width,
      top: (rect.top - box.top) / box.height,
      width: rect.width / box.width,
      height: rect.height / box.height
    }))
  })
}

const percent = (part: number): string => `${part * 100}%`

function free(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return
  canvas.remove()
  // Its memory goes now, not when the garbage is collected.
  canvas.width = 0
}

/**
 * One page, close enough to what is visible to be drawn: a canvas, and over it the page's text to select. It is drawn
 * when it gets a job. Until a new drawing is ready, the one before is stretched to the page's size.
 */
export const PdfPage = memo(function PdfPage({
  index,
  label,
  width,
  height,
  job,
  failed,
  passage,
  onSize,
  onEnd,
  onFound
}: {
  /** From 0. */
  index: number
  label: string
  width: number
  height: number
  /** Null while it isn't this page's turn. */
  job: PageJob | null
  /** The last job couldn't be done. */
  failed: boolean
  /** The part of the passage on this page, to mark. */
  passage: PagePassage | null
  /** The page was read; its height by its width. */
  onSize(index: number, ratio: number): void
  onEnd(index: number, job: PageJob, ok: boolean): void
  /** The passage was looked for: where it starts, as a part of the page's height, or null. */
  onFound(passage: PagePassage, top: number | null): void
}): React.JSX.Element {
  const frame = useRef<HTMLDivElement>(null)
  const canvases = useRef<HTMLDivElement>(null)
  const texts = useRef<HTMLDivElement>(null)
  const page = useRef<PDFPageProxy | null>(null)
  const texted = useRef<PDFDocumentProxy | null>(null)
  const [text, setText] = useState<PageText | null>(null)
  const [marks, setMarks] = useState<Mark[]>([])

  useEffect(() => {
    const host = canvases.current
    return () => {
      free(host?.querySelector('canvas'))
      page.current?.cleanup()
    }
  }, [])

  useEffect(() => {
    const host = canvases.current
    if (job === null || host === null) return
    const { doc } = job
    const canvas = document.createElement('canvas')
    canvas.className = 'block size-full'
    let cancel: (() => void) | undefined
    let drawn = false
    let over = false
    let timer: ReturnType<typeof setTimeout>

    const stop = (): void => {
      over = true
      clearTimeout(timer)
      cancel?.()
      if (!drawn) free(canvas)
    }
    const end = (): void => {
      if (over) return
      stop()
      if (!drawn) free(host.querySelector('canvas'))
      onEnd(index, job, drawn)
    }
    const late = (): void => {
      // pdf.js draws in animation frames, and a window that isn't visible has none.
      if (document.hidden) timer = setTimeout(late, drawTimeout)
      else end()
    }

    const draw = async (): Promise<void> => {
      const read = await doc.getPage(index + 1)
      if (over) return
      page.current = read
      const size = read.getViewport({ scale: 1 })
      const ratio = size.height / size.width
      onSize(index, ratio)
      const pixels = job.width * canvasScale(job.width, job.width * ratio, window.devicePixelRatio)
      const viewport = read.getViewport({ scale: pixels / size.width })
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      const drawing = read.render({ canvas, viewport })
      cancel = () => drawing.cancel()
      await drawing.promise
      if (over) return
      cancel = undefined
      drawn = true
      free(host.querySelector('canvas'))
      host.append(canvas)

      // It is laid out in the page's own units, so another size needs no new one, and what is selected stays.
      if (texted.current === doc) return
      const [{ TextLayer }, content] = await Promise.all([import('pdfjs-dist'), read.getTextContent()])
      if (over) return
      const container = document.createElement('div')
      container.className = 'pdf-text'
      const measured = read.getViewport({ scale: job.width / size.width })
      const layer = new TextLayer({ textContentSource: content, container, viewport: measured })
      cancel = () => layer.cancel()
      await layer.render()
      if (over) return
      cancel = undefined
      texts.current?.replaceChildren(container)
      texted.current = doc
      setText({
        scale: read.userUnit / size.width,
        page: pageText(content.items),
        elements: layer.textDivs
      })
    }

    timer = setTimeout(late, drawTimeout)
    draw()
      .catch((error: unknown) => {
        if (!over) console.error('Could not draw a page', error)
      })
      .finally(end)
    return () => {
      if (!over) stop()
    }
  }, [job, index, onSize, onEnd])

  // Once the text lies on the page, before it is painted.
  useLayoutEffect(() => {
    if (!frame.current || !text) return
    const place = passage && placeOnPage(text.page.text, passage)
    const next = place ? marksOf(frame.current, text, place) : []
    setMarks(next)
    if (passage) onFound(passage, next[0]?.top ?? null)
  }, [text, passage, onFound])

  return (
    <div
      ref={frame}
      role="group"
      aria-label={label}
      style={{ width, height, '--total-scale-factor': text ? text.scale * width : 1 } as React.CSSProperties}
      className="relative shrink-0 overflow-hidden bg-white"
    >
      <div ref={canvases} aria-hidden className="absolute inset-0" />
      {marks.length > 0 && (
        <div aria-hidden className="pdf-marks">
          {marks.map((mark, i) => (
            <mark
              key={i}
              style={{
                left: percent(mark.left),
                top: percent(mark.top),
                width: percent(mark.width),
                height: percent(mark.height)
              }}
            />
          ))}
        </div>
      )}
      <div ref={texts} />
      {failed && (
        <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-neutral-600">
          Couldn&apos;t draw this page.
        </p>
      )}
    </div>
  )
})
