import type { DownloadItem } from '@app/core/types'
import type { CatalogView } from './catalogView'

/** "Faster engine", a catalog name, `repo · quant` for a Hugging Face id (`hf:<repo>:<quant>`), else what the queue calls it. */
export function downloadName(item: DownloadItem, catalog: CatalogView | null): string {
  if (item.id === 'engine-cuda') return 'Faster engine'
  const entry = catalog?.entries.find((candidate) => candidate.id === item.id)
  if (entry) return entry.name
  if (item.id.startsWith('hf:')) {
    const last = item.id.lastIndexOf(':')
    const repo = item.id.slice(3, last)
    const quant = item.id.slice(last + 1)
    if (last > 2 && repo && quant) return `${repo} · ${quant}`
  }
  return item.name || item.id
}
