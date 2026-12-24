import { shownAddress } from '@shared/webAddress'
import type { PanelPage, PanelTab } from './panelSlice'

/** The tab's element id: its content is labelled by it. */
export const tabId = (key: string): string => `side-panel-tab-${key}`

/** The host of an address, with its port; '' for none. */
export function pageHost(url: string): string {
  return URL.canParse(url) ? new URL(url).host : ''
}

const withoutScheme = (url: string): string => shownAddress(url).replace(/^https?:\/\//, '')

/** Chromium gives a page without a title its address as one, often without `http://`; main may have cut it short. */
function isAddress(title: string, url: string): boolean {
  const address = /^https?:\/\//i.test(title) ? title : `http://${title}`
  return URL.canParse(address) && withoutScheme(url).startsWith(withoutScheme(address))
}

function pageName({ title, url, opened }: PanelPage): string {
  if (title !== '' && !isAddress(title, url)) return title
  return pageHost(url) || pageHost(opened) || 'New tab'
}

export const tabName = ({ file, page }: PanelTab): string => file?.name ?? (page ? pageName(page) : 'New tab')
