// @vitest-environment node
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatExport } from '../../../src/main/core/chatExport'
import type { ConfigClient, LlamacppEntry } from '../../../src/main/core/configClient'
import { registerFilesIpc } from '../../../src/main/ipc/files'
import { createSenderCheck } from '../../../src/main/ipc/sender'
import type { AppWindow } from '../../../src/main/window'
import { ipcChannels } from '../../../src/shared/ipc'

const {
  handlers,
  openPath,
  showItemInFolder,
  access,
  mkdir,
  stat,
  writeFile,
  showSaveDialog,
  log,
  getLlamacpp,
  calls
} = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  openPath: vi.fn<(path: string) => Promise<string>>(),
  showItemInFolder: vi.fn<(path: string) => void>(),
  access: vi.fn<(path: string) => Promise<void>>(),
  log: { warn: vi.fn<(...args: unknown[]) => void>(), info: vi.fn<(...args: unknown[]) => void>() },
  mkdir: vi.fn<(path: string, options: { recursive: boolean }) => Promise<void>>(),
  stat: vi.fn<(path: string) => Promise<{ isDirectory(): boolean }>>(),
  getLlamacpp: vi.fn<ConfigClient['getLlamacpp']>(),
  writeFile: vi.fn<(path: string, text: string, encoding: string) => Promise<void>>(),
  showSaveDialog:
    vi.fn<
      (
        window: unknown,
        options: { defaultPath: string; filters: unknown[] }
      ) => Promise<{ canceled: boolean; filePath: string }>
    >(),
  calls: [] as string[]
}))
// Electron isn't there in a unit test, and electron-log needs it.
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) =>
      void handlers.set(channel, handler)
  },
  shell: { openPath, showItemInFolder },
  app: { getPath: () => 'C:\\Users\\ana\\Documents' },
  dialog: { showSaveDialog }
}))
vi.mock('fs/promises', () => ({ access, mkdir, stat, writeFile }))
vi.mock('../../../src/main/logger', () => ({ log }))
vi.mock('../../../src/main/window', () => ({ isE2eRun: () => false }))

const appUrl = 'file:///C:/OpenVatra/index.html'
const appFrame = { url: appUrl }
const appWindow = { window: {}, contents: { mainFrame: appFrame } } as unknown as AppWindow
const promptsFolder = 'C:\\Users\\ana\\data\\prompts'
const chats = {
  fileName: vi.fn<ChatExport['fileName']>(),
  read: vi.fn<ChatExport['read']>()
}

beforeEach(() => {
  handlers.clear()
  calls.length = 0
  openPath.mockReset().mockImplementation(async (path) => {
    calls.push(`open ${path}`)
    return ''
  })
  mkdir.mockReset().mockImplementation(async (path) => {
    calls.push(`make ${path}`)
  })
  registerFilesIpc(
    {
      locations: { settingsFile: 'C:\\Users\\ana\\settings.json', logsFolder: 'C:\\Users\\ana\\logs' },
      promptsFolder,
      config: { getLlamacpp } as unknown as ConfigClient,
      chats,
      sources: {} as never
    },
    createSenderCheck(appUrl, () => appWindow)
  )
})

const openFolder = async (folder: string): Promise<unknown> =>
  handlers.get(ipcChannels.filesOpenFolder)?.({ senderFrame: appFrame }, folder)

describe('opening a folder', () => {
  it('makes the prompts folder, then opens it', async () => {
    await openFolder('prompts')

    expect(mkdir).toHaveBeenCalledWith(promptsFolder, { recursive: true })
    expect(calls).toEqual([`make ${promptsFolder}`, `open ${promptsFolder}`])
  })

  it('opens the logs folder without making it', async () => {
    await openFolder('logs')

    expect(calls).toEqual(['open C:\\Users\\ana\\logs'])
  })

  it('says the folder could not be opened when it cannot be made', async () => {
    mkdir.mockRejectedValue(new Error('EPERM'))

    await expect(openFolder('prompts')).rejects.toThrow('The folder could not be opened')

    expect(openPath).not.toHaveBeenCalled()
  })

  describe('the models folder', () => {
    const path = 'E:\\my models'
    const entry = (modelsDir: string | null): LlamacppEntry =>
      ({ rev: 1, value: { modelsDir, options: {} }, effective: { modelsDir: path } }) as LlamacppEntry
    const directory = (yes: boolean): void => {
      stat.mockResolvedValue({ isDirectory: () => yes })
    }
    const fsError = (code: string): Error =>
      Object.assign(new Error(`${code}: cannot open '${path}'`), { code })

    beforeEach(() => {
      getLlamacpp.mockReset().mockResolvedValue(entry(path))
      stat.mockReset()
      directory(true)
      log.warn.mockReset()
    })

    it('makes the default one when none is chosen, then opens it', async () => {
      getLlamacpp.mockResolvedValue(entry(null))

      await openFolder('models')

      expect(mkdir).toHaveBeenCalledWith(path, { recursive: true })
      expect(calls).toEqual([`make ${path}`, `open ${path}`])
    })

    it('opens a chosen folder without making it', async () => {
      await openFolder('models')

      expect(mkdir).not.toHaveBeenCalled()
      expect(calls).toEqual([`open ${path}`])
    })

    it('neither makes nor opens a chosen folder that is missing', async () => {
      stat.mockRejectedValue(fsError('ENOENT'))

      await expect(openFolder('models')).rejects.toThrow('The folder could not be opened')

      expect(mkdir).not.toHaveBeenCalled()
      expect(openPath).not.toHaveBeenCalled()
      expect(log.warn.mock.calls).toEqual([['Could not open the models folder: ENOENT']])
    })

    it('does not open a chosen path that is a file', async () => {
      directory(false)

      await expect(openFolder('models')).rejects.toThrow('The folder could not be opened')

      expect(openPath).not.toHaveBeenCalled()
    })

    it.each([
      ['core cannot be read', () => getLlamacpp.mockRejectedValue(new Error('core is gone'))],
      [
        'the folder cannot be made',
        () => {
          getLlamacpp.mockResolvedValue(entry(null))
          mkdir.mockRejectedValue(fsError('EPERM'))
        }
      ],
      ['Windows cannot open it', () => openPath.mockResolvedValue(`Failed to open ${path}`)]
    ])('says it could not be opened when %s, and logs no path', async (_, fail) => {
      fail()

      await expect(openFolder('models')).rejects.toThrow(/^The folder could not be opened$/)

      expect(log.warn).toHaveBeenCalledTimes(1)
      expect(String(log.warn.mock.calls.flat())).not.toContain(path)
    })
  })
})

describe('exporting a chat', () => {
  const chatId = '00000000-0000-0000-0000-000000000001'
  const exportChat = async (): Promise<unknown> =>
    handlers.get(ipcChannels.filesExportChat)?.({ senderFrame: appFrame, sender: appWindow.contents }, chatId)
  const saveAs = (filePath: string): void => {
    showSaveDialog.mockImplementation(async () => {
      calls.push('dialog')
      return { canceled: false, filePath }
    })
  }

  beforeEach(() => {
    writeFile.mockReset()
    showSaveDialog.mockReset()
    saveAs('C:\\out\\Trip.md')
    chats.fileName.mockReset().mockResolvedValue('Trip.md')
    chats.read.mockReset().mockImplementation(async (_, format) => {
      calls.push(`read ${format}`)
      return `the ${format}`
    })
  })

  it('offers Markdown, then JSON, on a name that ends in .md', async () => {
    await exportChat()

    expect(showSaveDialog.mock.calls[0]?.[1]).toMatchObject({
      defaultPath: join('C:\\Users\\ana\\Documents', 'Trip.md'),
      filters: [
        { name: 'Markdown', extensions: ['md'] },
        { name: 'JSON', extensions: ['json'] }
      ]
    })
  })

  it.each([
    ['C:\\out\\Trip.md', 'md'],
    ['C:\\out\\Trip.json', 'json'],
    ['C:\\out\\CHAT.JSON', 'json'],
    ['C:\\out\\Trip.MD', 'md'],
    ['C:\\out\\Trip.txt', 'md'],
    ['C:\\out\\Trip', 'md'],
    ['C:\\out.json\\Trip', 'md']
  ])('saves %s as %s, read from core after the dialog', async (path, format) => {
    saveAs(path)

    expect(await exportChat()).toBe(true)

    expect(calls).toEqual(['dialog', `read ${format}`])
    expect(writeFile).toHaveBeenCalledWith(path, `the ${format}`, 'utf8')
  })

  it('reads and writes nothing when the user cancels', async () => {
    showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' })

    expect(await exportChat()).toBe(false)

    expect(chats.read).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it("rejects with core's message, before the dialog or after it", async () => {
    chats.read.mockRejectedValue(new Error('core is gone'))
    await expect(exportChat()).rejects.toThrow('core is gone')

    chats.fileName.mockRejectedValue(new Error('no such chat'))
    showSaveDialog.mockClear()
    await expect(exportChat()).rejects.toThrow('no such chat')
    expect(showSaveDialog).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('says the file could not be saved when writing fails', async () => {
    writeFile.mockRejectedValue(new Error('EPERM'))

    await expect(exportChat()).rejects.toThrow('The file could not be saved')
  })

  describe('showing the last export', () => {
    const showExport = async (...args: unknown[]): Promise<unknown> =>
      handlers.get(ipcChannels.filesShowExport)?.({ senderFrame: appFrame }, ...args)

    beforeEach(() => {
      showItemInFolder.mockReset()
      access.mockReset().mockResolvedValue(undefined)
      log.warn.mockReset()
      log.info.mockReset()
    })

    it('shows the file saved last, whatever the window sends along', async () => {
      await exportChat()
      saveAs('C:\\out\\Second.md')
      await exportChat()

      await showExport('C:\\Windows\\win.ini')

      expect(showItemInFolder.mock.calls).toEqual([['C:\\out\\Second.md']])
    })

    it('still shows the one before after a cancelled and after a failed export', async () => {
      await exportChat()

      showSaveDialog.mockResolvedValueOnce({ canceled: true, filePath: 'C:\\out\\Other.md' })
      expect(await exportChat()).toBe(false)
      await showExport()

      saveAs('C:\\out\\Other.md')
      writeFile.mockRejectedValueOnce(new Error('EPERM'))
      await expect(exportChat()).rejects.toThrow('The file could not be saved')
      await showExport()

      expect(showItemInFolder.mock.calls).toEqual([['C:\\out\\Trip.md'], ['C:\\out\\Trip.md']])
    })

    it('has nothing to show before the first export', async () => {
      await expect(showExport()).rejects.toThrow('There is nothing to show')

      expect(showItemInFolder).not.toHaveBeenCalled()
    })

    it('says that the file is gone, without its path', async () => {
      await exportChat()
      access.mockRejectedValue(new Error("ENOENT: no such file or directory, access 'C:\\out\\Trip.md'"))

      await expect(showExport()).rejects.toThrow(/^The saved file isn't there anymore$/)

      expect(showItemInFolder).not.toHaveBeenCalled()
    })

    it('refuses another sender', async () => {
      await exportChat()

      await expect(
        (async () =>
          handlers.get(ipcChannels.filesShowExport)?.({ senderFrame: { url: 'https://example.com/' } }))()
      ).rejects.toThrow()

      expect(showItemInFolder).not.toHaveBeenCalled()
    })

    it('never logs the path', async () => {
      await exportChat()
      await showExport()
      writeFile.mockRejectedValueOnce(
        Object.assign(new Error("EPERM, open 'C:\\out\\Trip.md'"), { code: 'EPERM' })
      )
      await expect(exportChat()).rejects.toThrow('The file could not be saved')
      access.mockRejectedValue(new Error("ENOENT, access 'C:\\out\\Trip.md'"))
      await expect(showExport()).rejects.toThrow()

      expect(log.warn.mock.calls).toEqual([['Could not save the chat export', 'EPERM']])
      expect(log.info).not.toHaveBeenCalled()
    })
  })
})
