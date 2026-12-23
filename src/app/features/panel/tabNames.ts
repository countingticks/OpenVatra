import type { PanelTab } from './panelSlice'

/** The tab's element id: its content is labelled by it. */
export const tabId = (key: string): string => `side-panel-tab-${key}`

export const tabName = (tab: PanelTab): string => tab.file?.name ?? 'New tab'
