import { useCallback, useEffect, useMemo } from 'react'
import { parseCatalogView, type CatalogView } from './catalogView'
import type { DownloadItem, HardwareReport } from '@app/core/types'
import { selectConnection } from '@app/core/connectionSlice'
import { coreApi } from '@app/core/coreApi'
import { useGetCatalogQuery, useGetHardwareQuery, useListDownloadsQuery } from '@app/core/generated'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'

const noDownloads: DownloadItem[] = []

interface SetupInfo {
  hardware: HardwareReport | null
  catalog: CatalogView | null
  downloads: DownloadItem[]
  /** Asks core for the catalog again (after a removal; finished downloads trigger it by themselves). */
  refreshCatalog: () => void
  /** The hardware or the catalog couldn't be read, and there is nothing older to show. */
  failed: boolean
  /** Asks core for both again. */
  retry: () => void
}

/**
 * What the welcome card needs: the PC's hardware, the catalog, and the live download queue. Null until answered.
 * All three come from core. While core restarts the last hardware and catalog answers stay on screen (RTK Query
 * keeps `data` through a failed refetch); the new connection reads them again.
 */
export function useSetup(): SetupInfo {
  const dispatch = useAppDispatch()
  const connection = useAppSelector(selectConnection)
  const { data: queue } = useListDownloadsQuery(undefined, { skip: connection === null })
  const { data: hardware, isError: hardwareError, refetch: refetchHardware } = useGetHardwareQuery()
  const { data: catalogAnswer, isError: catalogError } = useGetCatalogQuery()
  const downloads = connection === null ? noDownloads : (queue?.items ?? noDownloads)
  const catalog = useMemo(() => parseCatalogView(catalogAnswer), [catalogAnswer])

  const refreshCatalog = useCallback(() => {
    dispatch(coreApi.util.invalidateTags(['catalog']))
  }, [dispatch])

  // A download that finishes turns an entry into "installed", so the catalog has to be read again.
  const finished = downloads
    .filter((download) => download.state === 'done')
    .map((download) => download.id)
    .join()
  useEffect(() => {
    if (finished) refreshCatalog()
  }, [finished, refreshCatalog])

  const retry = useCallback(() => {
    void refetchHardware()
    refreshCatalog()
  }, [refetchHardware, refreshCatalog])

  // A request under way isn't an error, so a retry reads as loading; an older answer is kept over a newer failure.
  const failed =
    connection !== null &&
    ((hardware === undefined && hardwareError) ||
      (catalogAnswer === undefined && catalogError) ||
      (catalogAnswer !== undefined && catalog === null))

  return { hardware: hardware ?? null, catalog, downloads, refreshCatalog, failed, retry }
}
