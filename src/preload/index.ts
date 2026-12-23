// Runs in a sandbox before the UI loads. Its only job: hand the UI the API defined in src/shared/ipc.ts.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { isCoreState } from '../shared/core'
import { type Api, ipcChannels } from '../shared/ipc'
import type { Settings } from '../shared/settings'

/** Where a file the user picked is; '' for a File made by script, and for anything that is no File. */
function pathOf(file: File): string {
  try {
    return webUtils.getPathForFile(file)
  } catch {
    return ''
  }
}

const api: Api = {
  runtime: Object.freeze({
    platform: process.platform,
    versions: Object.freeze({
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    })
  }),
  // Thin wrappers: only these channels can be reached, and main validates whatever arrives on them.
  settings: Object.freeze({
    get: () => ipcRenderer.invoke(ipcChannels.settingsGet),
    update: (patch) => ipcRenderer.invoke(ipcChannels.settingsUpdate, patch),
    onChange: (callback) => {
      // Main is the only sender, as with get(): only a plain object gets through (no zod in the sandbox).
      const listener = (_event: IpcRendererEvent, settings: unknown): void => {
        if (typeof settings === 'object' && settings !== null && !Array.isArray(settings))
          callback(settings as Settings)
      }
      ipcRenderer.on(ipcChannels.settingsChanged, listener)
      return () => {
        ipcRenderer.removeListener(ipcChannels.settingsChanged, listener)
      }
    }
  }),
  files: Object.freeze({
    locations: () => ipcRenderer.invoke(ipcChannels.filesLocations),
    openFolder: (folder) => ipcRenderer.invoke(ipcChannels.filesOpenFolder, folder),
    pick: (target) => ipcRenderer.invoke(ipcChannels.filesPick, target),
    exportChat: (chatId) => ipcRenderer.invoke(ipcChannels.filesExportChat, chatId),
    // The page hands over the File, never a path, so it can only name a file the user gave it.
    linkSource: async (attachmentId, file, sha256) => {
      const path = pathOf(file)
      return path !== '' && ipcRenderer.invoke(ipcChannels.filesLinkSource, attachmentId, path, sha256)
    },
    openFile: () => ipcRenderer.invoke(ipcChannels.filesOpenFile),
    openInOwnApp: (id) => ipcRenderer.invoke(ipcChannels.filesOpenInOwnApp, id),
    showInFolder: (id) => ipcRenderer.invoke(ipcChannels.filesShowInFolder, id)
  }),
  appWindow: Object.freeze({
    minimize: () => ipcRenderer.invoke(ipcChannels.windowMinimize),
    toggleMaximize: () => ipcRenderer.invoke(ipcChannels.windowToggleMaximize),
    close: () => ipcRenderer.invoke(ipcChannels.windowClose),
    isMaximized: () => ipcRenderer.invoke(ipcChannels.windowIsMaximized),
    onMaximizedChange: (callback) => {
      // The UI gets only the boolean: handing it the IPC event would give it access to ipcRenderer's sender.
      const listener = (_event: IpcRendererEvent, maximized: unknown): void => {
        if (typeof maximized === 'boolean') callback(maximized)
      }
      ipcRenderer.on(ipcChannels.windowMaximizedChanged, listener)
      return () => {
        ipcRenderer.removeListener(ipcChannels.windowMaximizedChanged, listener)
      }
    },
    edit: (command) => ipcRenderer.invoke(ipcChannels.windowEdit, command)
  }),
  app: Object.freeze({
    quit: () => ipcRenderer.invoke(ipcChannels.appQuit),
    apiKey: (action) => ipcRenderer.invoke(ipcChannels.appApiKey, action)
  }),
  core: Object.freeze({
    getState: () => ipcRenderer.invoke(ipcChannels.coreGetState),
    onState: (callback) => {
      // Same pattern as onMaximizedChange: no IPC event reaches the UI, and a malformed value is dropped.
      const listener = (_event: IpcRendererEvent, state: unknown): void => {
        if (isCoreState(state)) callback(state)
      }
      ipcRenderer.on(ipcChannels.coreStateChanged, listener)
      return () => {
        ipcRenderer.removeListener(ipcChannels.coreStateChanged, listener)
      }
    },
    restart: () => ipcRenderer.invoke(ipcChannels.coreRestart),
    openLog: () => ipcRenderer.invoke(ipcChannels.coreOpenLog),
    openCoreLog: () => ipcRenderer.invoke(ipcChannels.coreOpenCoreLog)
  })
}

// contextBridge copies the object into the page's isolated world: the page can call it but can't reach
// anything behind it. There is deliberately no fallback without context isolation.
contextBridge.exposeInMainWorld('api', api)
