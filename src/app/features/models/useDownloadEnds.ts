import { useEffect, useMemo, useRef } from 'react'
import { useGetCatalogQuery } from '@app/core/generated'
import type { DownloadItem } from '@app/core/types'
import { useAppDispatch } from '@app/store/hooks'
import { settingsOpened } from '@app/store/uiSlice'
import { showMessage } from '@app/ui/messages'
import { parseCatalogView, type CatalogView } from './catalogView'
import { downloadName } from './downloadName'
import { isRunning } from './useDownloadsRunning'
import { useShowWelcome } from './useShowWelcome'
import { welcomeDownload } from './welcomeDownload'

/**
 * Says once how a download that ran in this window ended: ready, or why not. A pause or a cancel says nothing, and
 * neither does what the welcome page shows.
 */
export function useDownloadEnds(items: DownloadItem[] | undefined, connected: boolean): void {
  const dispatch = useAppDispatch()
  const showWelcome = useShowWelcome()
  const running = connected && (items?.some(isRunning) ?? false)
  // Only for the names, so only while there is something to name later.
  const { data } = useGetCatalogQuery(undefined, { skip: !running })
  const catalog = useMemo(() => parseCatalogView(data), [data])
  const lastCatalog = useRef<CatalogView | null>(null)
  /** The downloads seen running, each with whether it is to end without a word. */
  const seen = useRef(new Map<string, boolean>())

  useEffect(() => {
    if (catalog) lastCatalog.current = catalog
    if (!connected || !items) return

    // Marked while they run: core lists the new model before it marks its download done.
    const onPage = showWelcome ? [welcomeDownload(items)?.id, 'engine-cuda'] : []
    for (const item of items.filter(isRunning)) {
      seen.current.set(item.id, seen.current.get(item.id) === true || onPage.includes(item.id))
    }

    for (const [id, quiet] of seen.current) {
      const item = items.find((candidate) => candidate.id === id)
      if (item && isRunning(item)) continue
      seen.current.delete(id)
      if (!item || quiet) continue
      const name = downloadName(item, lastCatalog.current)
      if (item.state === 'done') showMessage({ text: `${name} is ready` })
      // Paused with a reason: the connection was lost. Without one, somebody or core's closing paused it.
      else if (item.state === 'error' || item.error) {
        showMessage({
          text: `${name} didn't download: ${item.error}`,
          error: true,
          action: { label: 'Show', run: () => dispatch(settingsOpened({ section: 'models' })) }
        })
      }
    }
  }, [items, connected, showWelcome, catalog, dispatch])
}
