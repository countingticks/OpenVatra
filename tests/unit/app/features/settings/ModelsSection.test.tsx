import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { coreApi } from '@app/core/coreApi'
import type { LlamaServerSettings } from '@app/core/generated'
import { defaultEngineSettings, defaultLlamacppSettings } from '@app/features/models/modelSettings'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { settingsOpened } from '@app/store/uiSlice'
import { coreWrites, type FakeCoreHttp } from '../../../fakeCoreHttp'
import {
  chosen,
  nomic,
  openModels,
  putValues,
  qwen,
  ready,
  rowName,
  type Preferences
} from '../models/openModelsSection'
import { renderWithStore } from '../../../renderWithStore'

/** Settings on Models with Advanced already open, unless the test's preferences say otherwise. */
const openAdvanced = (
  models: Preferences = {},
  options: Parameters<typeof openModels>[1] = {}
): ReturnType<typeof openModels> => openModels({ showAdvanced: true, ...models }, options)

/** The value each PUT of the engine section carried, in order. */
const enginePutValues = (http: FakeCoreHttp): LlamaServerSettings[] =>
  coreWrites(http)
    .filter((write) => write.method === 'PUT' && write.path === '/api/config/engine.llamaserver')
    .map((write) => (write.body as { value: LlamaServerSettings }).value)

/** Plays core's config.changed for the provider section at this rev. */
const configChanged = (http: FakeCoreHttp, rev: number): void =>
  act(() => {
    http.push({
      data: {
        seq: rev,
        time: 1,
        stream: 'system',
        type: 'config.changed',
        v: 1,
        data: { section: 'provider.llamacpp', rev }
      }
    })
  })

/** A catalog with one model the user has and one to get. */
const catalog = {
  diskFreeBytes: null,
  recommended: null,
  entries: [
    {
      id: 'small-3b',
      name: 'Small 3B',
      summary: 's',
      tags: [],
      licence: 'Apache-2.0',
      sizeBytes: 2 * 1024 ** 3,
      needsGB: 3,
      rank: 1,
      fit: 'fits' as const,
      installed: true,
      diskShortBytes: 0
    },
    {
      id: 'big-9b',
      name: 'Big 9B',
      summary: 's',
      tags: [],
      licence: 'Apache-2.0',
      sizeBytes: 6 * 1024 ** 3,
      needsGB: 8,
      rank: 2,
      fit: 'fits' as const,
      installed: false,
      diskShortBytes: 0
    }
  ]
}

describe('Settings → Models', () => {
  describe('on a host without some members', () => {
    it('has no Change… or Use my own… without files', async () => {
      await openAdvanced({}, { coreState: ready, omit: ['files'] })

      expect(screen.queryByRole('button', { name: 'Change…' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Use my own…' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Open the models folder' })).toBeNull()
    })

    it('has no Restart or Open log without restart and openLog', async () => {
      await openAdvanced({}, { coreState: ready, omit: ['restart', 'openLog'] })

      expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Open log' })).toBeNull()
    })
  })

  describe('paths', () => {
    it("shows both of core's paths, or the default folder when none is chosen", async () => {
      await openAdvanced({ engineSettings: { path: 'C:\\llama\\llama-server.exe' } }, { coreState: ready })

      expect(await screen.findByText('C:\\llama\\llama-server.exe')).toBeInTheDocument()
      expect(screen.getByText('C:\\Users\\me\\OpenVatra\\Models')).toBeInTheDocument()
    })

    it("shows core's models folder", async () => {
      await openAdvanced({ modelsDir: 'D:\\models' }, { coreState: ready })

      expect(await screen.findByText('D:\\models')).toBeInTheDocument()
    })

    it('shows the bundled build when no llama-server is chosen, with no "Use bundled" button', async () => {
      await openAdvanced({ engineSettings: { path: null } })

      expect(await screen.findByText('Bundled (b12078, Vulkan)')).toBeInTheDocument()
      expect(screen.queryByText('Using the bundled build')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Browse for llama-server.exe' })).toHaveTextContent(
        'Use my own…'
      )
      expect(screen.queryByRole('button', { name: 'Use bundled' })).not.toBeInTheDocument()
    })

    it('leaves the tag out of the bundled label when core has none', async () => {
      const { store } = await openAdvanced(
        { engineSettings: { path: null } },
        { coreState: ready, engines: { tag: null } }
      )

      // "Bundled (Vulkan)" is also what shows before core answers, so wait for the answer first.
      await waitFor(() =>
        expect(coreApi.endpoints.getEngines.select()(store.getState()).data?.bundled.tag).toBeNull()
      )
      expect(screen.getByText('Bundled (Vulkan)')).toBeInTheDocument()
    })

    it('"Use bundled" asks core to forget the custom path, and shows the bundled build again', async () => {
      const { coreHttp } = await openAdvanced(
        { engineSettings: { path: 'C:\\llama\\llama-server.exe' } },
        { coreState: ready }
      )

      fireEvent.click(await screen.findByRole('button', { name: 'Use bundled' }))

      expect(await screen.findByText('Bundled (b12078, Vulkan)')).toBeInTheDocument()
      expect(enginePutValues(coreHttp)).toEqual([{ ...defaultEngineSettings, path: null }])
      expect(putValues(coreHttp)).toEqual([])
      expect(screen.queryByRole('button', { name: 'Use bundled' })).not.toBeInTheDocument()
    })

    it("shows core's message when it refuses a change", async () => {
      const { coreHttp } = await openAdvanced(
        { engineSettings: { path: 'C:\\llama\\llama-server.exe' } },
        { coreState: ready }
      )
      coreHttp.respond('PUT', '/api/config/engine.llamaserver', () => ({
        status: 400,
        body: { error: 'invalid_config', message: 'path must be absolute' }
      }))

      fireEvent.click(await screen.findByRole('button', { name: 'Use bundled' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('path must be absolute')
      // The refusal takes the hint's place; the custom path is still set, so the way back is still offered.
      expect(screen.getByRole('button', { name: 'Use bundled' })).toBeInTheDocument()
    })

    it('Browse… asks main to pick, and shows the folder core then reports', async () => {
      const { coreHttp, pick } = await openAdvanced({}, { coreState: ready })
      await waitFor(() => expect(coreHttp.openStreams()).toBe(1))
      pick.mockResolvedValueOnce(true)

      fireEvent.click(screen.getByRole('button', { name: 'Browse for Models folder' }))
      expect(pick).toHaveBeenCalledWith('modelsDir')
      coreHttp.setConfig('provider.llamacpp', {
        rev: 2,
        value: { ...defaultLlamacppSettings, modelsDir: 'E:\\gguf' }
      })
      configChanged(coreHttp, 2)

      expect(await screen.findByText('E:\\gguf')).toBeInTheDocument()
    })

    it('shows no alert when the path was saved', async () => {
      const { pick } = await openAdvanced({}, { coreState: ready })
      pick.mockResolvedValueOnce(true)

      fireEvent.click(screen.getByRole('button', { name: 'Browse for Models folder' }))

      await waitFor(() => expect(pick).toHaveBeenCalledWith('modelsDir'))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('changes nothing when the dialog is cancelled, and says so when saving fails', async () => {
      const { pick } = await openAdvanced({}, { coreState: { status: 'starting' } })

      fireEvent.click(screen.getByRole('button', { name: 'Browse for llama-server.exe' }))
      await waitFor(() => expect(pick).toHaveBeenCalledWith('llamaServer'))
      expect(screen.getByText(/OpenVatra.Models folder/)).toBeInTheDocument()

      pick.mockRejectedValueOnce(new Error('disk full'))
      fireEvent.click(screen.getByRole('button', { name: 'Browse for llama-server.exe' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('That path could not be saved.')
    })

    it('opens the models folder, and says so when it cannot until the next press', async () => {
      const { openFolder } = await openAdvanced({}, { coreState: ready })
      openFolder.mockRejectedValueOnce(new Error('gone'))
      const open = screen.getByRole('button', { name: 'Open the models folder' })

      fireEvent.click(open)

      expect(openFolder).toHaveBeenCalledWith('models')
      expect(await screen.findByRole('alert')).toHaveTextContent('That folder could not be opened.')

      fireEvent.click(open)

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(openFolder).toHaveBeenCalledTimes(2)
    })

    it('"Use default" asks core to forget the chosen folder, and the focus moves to Open folder', async () => {
      const { coreHttp } = await openAdvanced({ modelsDir: 'D:\\models' }, { coreState: ready })

      fireEvent.click(await screen.findByRole('button', { name: 'Use default' }))

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Open the models folder' })).toHaveFocus()
      )
      expect(putValues(coreHttp)).toEqual([{ ...defaultLlamacppSettings, modelsDir: null }])
      expect(screen.queryByRole('button', { name: 'Use default' })).not.toBeInTheDocument()
    })

    it.each([
      ['says the models stay where they were', [qwen], 1],
      ['says nothing about models when none was installed', [], 0]
    ])('after "Use default" %s', async (_, models, times) => {
      await openAdvanced({ modelsDir: 'D:\\models' }, { coreState: ready, models })
      if (models.length > 0) await screen.findByRole('button', { name: rowName(qwen) })

      fireEvent.click(await screen.findByRole('button', { name: 'Use default' }))

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Open the models folder' })).toHaveFocus()
      )
      expect(screen.queryAllByText('Your models stay in the old folder. Nothing was moved.')).toHaveLength(
        times
      )
    })

    it('has no "Use default" while no folder is chosen', async () => {
      await openAdvanced({}, { coreState: ready })

      expect(screen.queryByRole('button', { name: 'Use default' })).not.toBeInTheDocument()
    })

    it('shows core\'s message when it refuses "Use default", and keeps the button', async () => {
      const { coreHttp } = await openAdvanced({ modelsDir: 'D:\\models' }, { coreState: ready })
      coreHttp.respond('PUT', '/api/config/provider.llamacpp', () => ({
        status: 400,
        body: { error: 'invalid_config', message: 'modelsDir cannot change now' }
      }))

      fireEvent.click(await screen.findByRole('button', { name: 'Use default' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('modelsDir cannot change now')
      expect(screen.getByRole('button', { name: 'Use default' })).toBeInTheDocument()
    })
  })

  describe('the pages and Advanced', () => {
    it('opens Get more models from the Installed heading and comes back', async () => {
      await openModels(
        { showAdvanced: false },
        { coreState: ready, models: [qwen, nomic], setup: { catalog } }
      )
      const installed = await screen.findByRole('region', { name: 'Installed' })
      expect(screen.queryByRole('tab')).not.toBeInTheDocument()
      expect(screen.getByRole('list', { name: 'Installed models' })).toBeInTheDocument()

      fireEvent.click(within(installed).getByRole('button', { name: 'Get more models' }))

      expect(await screen.findByRole('heading', { level: 2, name: 'Get more models' })).toBeInTheDocument()
      expect(await screen.findByText('Big 9B')).toBeInTheDocument()
      expect(screen.getByRole('searchbox', { name: 'Search Hugging Face' })).toHaveFocus()
      expect(screen.queryByRole('list', { name: 'Installed models' })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Back to Models' }))

      expect(await screen.findByRole('list', { name: 'Installed models' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Get more models' })).toHaveFocus()
    })

    it("returns to the list from the nav's Models button and keeps the focus there", async () => {
      await openModels({ showAdvanced: false }, { coreState: ready, models: [qwen], setup: { catalog } })
      fireEvent.click(await screen.findByRole('button', { name: 'Get more models' }))
      await screen.findByRole('searchbox', { name: 'Search Hugging Face' })

      const nav = within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('button', {
        name: 'Models'
      })
      nav.focus()
      fireEvent.click(nav)

      expect(await screen.findByRole('list', { name: 'Installed models' })).toBeInTheDocument()
      expect(nav).toHaveFocus()
    })

    it("keeps the list's scroll position", async () => {
      await openModels({ showAdvanced: false }, { coreState: ready, models: [qwen], setup: { catalog } })
      const body = screen.getByRole('region', { name: 'Settings body' })
      body.scrollTop = 120
      fireEvent.scroll(body)

      fireEvent.click(await screen.findByRole('button', { name: 'Get more models' }))
      await screen.findByRole('searchbox', { name: 'Search Hugging Face' })
      expect(body.scrollTop).toBe(0)

      fireEvent.click(screen.getByRole('button', { name: 'Back to Models' }))
      await screen.findByRole('list', { name: 'Installed models' })
      expect(body.scrollTop).toBe(120)
    })

    it("keeps the list's scroll position through a model's page too", async () => {
      await openModels({ showAdvanced: false }, { coreState: ready, models: [qwen], setup: { catalog } })
      const body = screen.getByRole('region', { name: 'Settings body' })
      body.scrollTop = 120
      fireEvent.scroll(body)

      fireEvent.click(await screen.findByRole('button', { name: /^Qwen3 8B, .*Settings$/ }))
      await screen.findByRole('group', { name: 'Options for Qwen3 8B' })
      expect(body.scrollTop).toBe(0)

      fireEvent.click(screen.getByRole('button', { name: 'Back to Models' }))
      await screen.findByRole('list', { name: 'Installed models' })
      expect(body.scrollTop).toBe(120)
    })

    it('keeps Advanced shut by default, opens it on click, and saves that', async () => {
      const { saveSettings } = await openModels(
        { showAdvanced: false },
        { coreState: ready, models: [qwen, nomic] }
      )
      const advanced = screen.getByRole('button', { name: 'Advanced' })
      expect(advanced).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('button', { name: 'Browse for llama-server.exe' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Restart' })).not.toBeInTheDocument()

      fireEvent.click(advanced)

      await waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ showAdvancedModels: true }))
      expect(advanced).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('button', { name: 'Browse for llama-server.exe' })).toBeInTheDocument()
      expect(await screen.findByRole('combobox', { name: 'Embedding model' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Open log' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Restart' })).toBeInTheDocument()
    })

    it('shows the memory line at once when it comes back from Get more models, without measuring again', async () => {
      const { coreHttp } = await openModels(
        { showAdvanced: false },
        { coreState: ready, models: [qwen], setup: { catalog } }
      )
      const refreshes = (): number =>
        coreWrites(coreHttp).filter((write) => write.path === '/api/hardware/refresh').length
      const line = async (): Promise<HTMLElement> => screen.findByRole('img', { name: /^Model / })
      await waitFor(() =>
        expect(screen.getByRole('img', { name: /^Model / }).closest('.invisible')).toBeNull()
      )
      await waitFor(() => expect(refreshes()).toBe(1))

      fireEvent.click(screen.getByRole('button', { name: 'Get more models' }))
      await screen.findByRole('searchbox', { name: 'Search Hugging Face' })
      fireEvent.click(screen.getByRole('button', { name: 'Back to Models' }))

      expect((await line()).closest('.invisible')).toBeNull()
      expect(refreshes()).toBe(1)
    })

    it('leaves the search alone when Settings opens right on Get more models', async () => {
      const { store } = renderWithStore(<Shell />, {}, { coreState: ready, models: [qwen] })

      act(() => {
        store.dispatch(settingsOpened({ section: 'models', page: 'more' }))
      })

      const search = (): HTMLElement => screen.getByRole('searchbox', { name: 'Search Hugging Face' })
      await screen.findByRole('searchbox', { name: 'Search Hugging Face' })
      // The page takes the focus, if it does, in an effect, and the dialog's scroll area draws it a second time:
      // the field is asked for again once that has run.
      await act(async () => {})
      expect(search()).not.toHaveFocus()
    })

    it('has no "Show advanced" switch', async () => {
      await openModels({ showAdvanced: false }, { coreState: ready, models: [qwen] })

      expect(screen.queryByRole('switch', { name: 'Show advanced' })).not.toBeInTheDocument()
    })
  })

  it('puts Graphics card first, then Installed, Storage and the Advanced button', async () => {
    await openModels({ ...chosen, showAdvanced: false }, { coreState: ready })
    const gpu = screen.getByRole('group', { name: 'Graphics card' })
    const installed = screen.getByRole('region', { name: 'Installed' })
    const storage = screen.getByRole('region', { name: 'Storage' })
    const advanced = screen.getByRole('button', { name: 'Advanced' })
    const before = (a: Element, b: Element): boolean =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

    expect(before(gpu, installed)).toBe(true)
    expect(before(installed, storage)).toBe(true)
    expect(before(storage, advanced)).toBe(true)
  })

  /** Picks an option of the open dropdown; Base UI selects on the pointer's release, not on a bare click. */
  async function choose(name: string): Promise<void> {
    const option = await screen.findByRole('option', { name })
    fireEvent.pointerDown(option)
    fireEvent.mouseDown(option)
    fireEvent.pointerUp(option)
    fireEvent.mouseUp(option)
    fireEvent.click(option)
  }

  it('saves "Unload idle models" in core, with Never as null', async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    const unload = screen.getByRole('combobox', { name: 'Unload idle models' })
    expect(unload).toHaveTextContent('After 15 min')

    fireEvent.click(unload)
    await choose('After 1 hour')
    await waitFor(() => expect(unload).toHaveTextContent('After 1 hour'))
    fireEvent.click(unload)
    await choose('Never')

    await waitFor(() => expect(unload).toHaveTextContent('Never'))
    expect(putValues(coreHttp).map((value) => value.idleUnloadMinutes)).toEqual([60, null])
    expect(enginePutValues(coreHttp)).toEqual([])
  })

  describe('empty and problem states', () => {
    it('restarts the service and opens the log', async () => {
      const { core, section } = await openAdvanced()

      fireEvent.click(within(section).getByRole('button', { name: 'Restart' }))
      fireEvent.click(within(section).getByRole('button', { name: 'Open log' }))

      expect(core.restart).toHaveBeenCalledOnce()
      expect(core.openLog).toHaveBeenCalledOnce()
    })

    it.each([
      ['Restart', 'restart', "Couldn't restart core"],
      ['Open log', 'openLog', "Couldn't open the log"]
    ] as const)('says when %s failed', async (name, call, text) => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { core, section } = await openAdvanced()
      core[call].mockRejectedValue(new Error('no'))

      fireEvent.click(within(section).getByRole('button', { name }))

      expect(await screen.findByRole('alert')).toHaveTextContent(text)
      logged.mockRestore()
    })
  })

  describe('the embedding model', () => {
    it('offers Auto, then the embedding models, and saves the choice', async () => {
      const second: ModelInfo = { ...nomic, id: 'qwen3-embedding' }
      const { coreHttp } = await openAdvanced(chosen, { coreState: ready, models: [qwen, nomic, second] })
      const select = await screen.findByRole('combobox', { name: 'Embedding model' })
      expect(select).toHaveTextContent('Auto')
      fireEvent.click(select)
      expect(
        (await screen.findAllByRole('option')).map(
          (option) => option.getAttribute('aria-labelledby') && option.textContent
        )
      ).toEqual(['Auto', 'nomic-embed', 'qwen3-embedding'])
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      await choose('qwen3-embedding')
      await waitFor(() => expect(select).toHaveTextContent('qwen3-embedding'))
      fireEvent.click(select)
      await choose('Auto')

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(2))
      expect(putValues(coreHttp).map((value) => value.embeddingModel)).toEqual(['qwen3-embedding', null])
    })

    it('says None installed, with no dropdown, when there is no embedding model', async () => {
      await openAdvanced(chosen, { coreState: ready, models: [qwen] })

      expect(await screen.findByText('None installed')).toBeInTheDocument()
      expect(screen.queryByRole('combobox', { name: 'Embedding model' })).not.toBeInTheDocument()
    })

    it('warns about a chat model chosen for embeddings and resets it', async () => {
      const { coreHttp } = await openAdvanced(
        { ...chosen, embeddingModel: qwen.id },
        { coreState: ready, models: [qwen, nomic] }
      )
      const select = await screen.findByRole('combobox', { name: 'Embedding model' })
      const alert = await screen.findByRole('alert')

      expect(alert).toHaveTextContent(`${qwen.id} is a chat model, so Auto is used`)
      expect(select).toHaveTextContent('Auto')

      fireEvent.click(screen.getByRole('button', { name: 'Reset' }))

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.embeddingModel).toBeNull()
    })

    it('also warns when the chosen model is gone', async () => {
      await openAdvanced({ ...chosen, embeddingModel: 'deleted' }, { coreState: ready, models: [nomic] })

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "deleted isn't an available embedding model, so Auto is used"
      )
    })
  })
})

describe('VRAM to keep free', () => {
  const boxName = 'VRAM to keep free in MB'

  it('shows 384 with nothing stored, and a stored 2048', async () => {
    const empty = await openAdvanced(chosen, { coreState: ready })
    expect(await screen.findByRole('textbox', { name: boxName })).toHaveValue('384')
    empty.unmount()

    await openAdvanced({ ...chosen, vramHeadroomMiB: 2048 }, { coreState: ready })
    expect(await screen.findByRole('textbox', { name: boxName })).toHaveValue('2048')
  })

  it('saves a number and keeps the other fields, 384 as null and 0 as 0', async () => {
    const { coreHttp } = await openAdvanced({ ...chosen, idleUnloadMinutes: 60 }, { coreState: ready })
    const input = await screen.findByRole('textbox', { name: boxName })

    fireEvent.change(input, { target: { value: '1024' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
    expect(putValues(coreHttp)[0]).toMatchObject({ vramHeadroomMiB: 1024, idleUnloadMinutes: 60 })
    await waitFor(() => expect(screen.getByRole('textbox', { name: boxName })).toHaveValue('1024'))

    const again = screen.getByRole('textbox', { name: boxName })
    fireEvent.change(again, { target: { value: '384' } })
    fireEvent.keyDown(again, { key: 'Enter' })
    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(2))
    expect(putValues(coreHttp)[1]?.vramHeadroomMiB).toBeNull()
    await waitFor(() => expect(screen.getByRole('textbox', { name: boxName })).toHaveValue('384'))

    const last = screen.getByRole('textbox', { name: boxName })
    fireEvent.change(last, { target: { value: '0' } })
    fireEvent.keyDown(last, { key: 'Enter' })
    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(3))
    expect(putValues(coreHttp)[2]?.vramHeadroomMiB).toBe(0)
  })

  it('9000 becomes 8192 and is saved', async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    const input = await screen.findByRole('textbox', { name: boxName })

    fireEvent.change(input, { target: { value: '9000' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(input).toHaveValue('8192')
    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
    expect(putValues(coreHttp)[0]).toMatchObject({ vramHeadroomMiB: 8192 })
  })

  it("shows core's message when it refuses the save", async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    const input = await screen.findByRole('textbox', { name: boxName })
    coreHttp.respond('PUT', '/api/config/provider.llamacpp', () => ({
      status: 400,
      body: { error: 'invalid_config', message: 'vramHeadroomMiB is too large' }
    }))

    fireEvent.change(input, { target: { value: '4096' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent('vramHeadroomMiB is too large')
  })

  it('is not there while Advanced is shut', async () => {
    await openModels({ ...chosen, showAdvanced: false }, { coreState: ready })

    expect(screen.queryByRole('textbox', { name: boxName })).not.toBeInTheDocument()
  })
})

describe('Chat cache on disk', () => {
  const switchName = 'Chat cache on disk'
  const sizeName = 'Chat cache size in GB'

  it('is off with nothing stored, its hint says Experimental, and there is no size box', async () => {
    await openAdvanced(chosen, { coreState: ready })

    const toggle = await screen.findByRole('switch', { name: switchName })
    expect(toggle).not.toBeChecked()
    expect(toggle).toHaveAccessibleDescription(/Experimental/)
    expect(screen.queryByRole('textbox', { name: sizeName })).not.toBeInTheDocument()
  })

  it('switching it on saves kvDisk and shows the size box with 8, switching it off saves false and hides the box', async () => {
    const { coreHttp } = await openAdvanced({ ...chosen, idleUnloadMinutes: 60 }, { coreState: ready })

    fireEvent.click(await screen.findByRole('switch', { name: switchName }))

    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
    expect(putValues(coreHttp)[0]).toMatchObject({ kvDisk: true, idleUnloadMinutes: 60 })
    expect(await screen.findByRole('textbox', { name: sizeName })).toHaveValue('8')

    fireEvent.click(screen.getByRole('switch', { name: switchName }))

    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(2))
    expect(putValues(coreHttp)[1]).toMatchObject({ kvDisk: false })
    await waitFor(() => expect(screen.queryByRole('textbox', { name: sizeName })).not.toBeInTheDocument())
  })

  it('with a stored 20 shows 20, saves 16 as 16 and 8 as null', async () => {
    const { coreHttp } = await openAdvanced({ ...chosen, kvDisk: true, kvDiskGiB: 20 }, { coreState: ready })
    const input = await screen.findByRole('textbox', { name: sizeName })
    expect(input).toHaveValue('20')

    fireEvent.change(input, { target: { value: '16' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
    expect(putValues(coreHttp)[0]).toMatchObject({ kvDiskGiB: 16 })
    await waitFor(() => expect(screen.getByRole('textbox', { name: sizeName })).toHaveValue('16'))

    const again = screen.getByRole('textbox', { name: sizeName })
    fireEvent.change(again, { target: { value: '8' } })
    fireEvent.keyDown(again, { key: 'Enter' })
    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(2))
    expect(putValues(coreHttp)[1]?.kvDiskGiB).toBeNull()
  })

  it('100 becomes 64 and is saved', async () => {
    const { coreHttp } = await openAdvanced({ ...chosen, kvDisk: true }, { coreState: ready })
    const input = await screen.findByRole('textbox', { name: sizeName })

    fireEvent.change(input, { target: { value: '100' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(input).toHaveValue('64')
    await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
    expect(putValues(coreHttp)[0]).toMatchObject({ kvDiskGiB: 64 })
  })

  it("shows core's message in the size row when it refuses the size", async () => {
    const { coreHttp } = await openAdvanced({ ...chosen, kvDisk: true, kvDiskGiB: 20 }, { coreState: ready })
    const input = await screen.findByRole('textbox', { name: sizeName })
    coreHttp.respond('PUT', '/api/config/provider.llamacpp', () => ({
      status: 400,
      body: { error: 'invalid_config', message: 'kvDiskGiB must be between 1 and 64' }
    }))

    fireEvent.change(input, { target: { value: '30' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    const message = 'kvDiskGiB must be between 1 and 64'
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    // The message takes the size row's hint place; the switch row keeps its own hint.
    expect(screen.getByRole('switch', { name: switchName })).toHaveAccessibleDescription(/Experimental/)
    expect(screen.queryByText('The oldest go first')).not.toBeInTheDocument()
  })

  it("shows core's message in the switch row when it refuses the switch", async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    const toggle = await screen.findByRole('switch', { name: switchName })
    coreHttp.respond('PUT', '/api/config/provider.llamacpp', () => ({
      status: 400,
      body: { error: 'invalid_config', message: 'kvDisk cannot be turned on here' }
    }))

    fireEvent.click(toggle)

    expect(await screen.findByRole('alert')).toHaveTextContent('kvDisk cannot be turned on here')
    expect(toggle).toHaveAccessibleDescription('kvDisk cannot be turned on here')
    expect(toggle).not.toBeChecked()
  })

  it('drops a size refusal when the switch is turned off and on again', async () => {
    await openAdvanced({ ...chosen, kvDisk: true }, { coreState: ready })
    const input = await screen.findByRole('textbox', { name: sizeName })

    fireEvent.change(input, { target: { value: '0' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('At least 1')

    fireEvent.click(screen.getByRole('switch', { name: switchName }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: sizeName })).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('switch', { name: switchName }))

    expect(await screen.findByRole('textbox', { name: sizeName })).toHaveValue('8')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('opening before core answered', () => {
  it('shows no values until core answered, then the saved ones at once', async () => {
    let release = (): void => {}
    const opened = new Promise<void>((resolve) => {
      release = resolve
    })
    const rendered = renderWithStore(
      <Shell />,
      {},
      // Core connects only after the fetch is held: until then nothing is asked.
      { coreState: { status: 'starting' }, llamacppSettings: { idleUnloadMinutes: 60 } }
    )
    const original = rendered.coreHttp.fetch
    vi.stubGlobal('fetch', (async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).pathname === '/api/config/provider.llamacpp') await opened
      return original(input, init)
    }) as typeof fetch)
    act(() => {
      rendered.store.dispatch(settingsOpened({ section: 'models' }))
    })
    await screen.findByRole('dialog', { name: 'Settings' })
    rendered.core.emitState(ready)
    await waitFor(() => expect(screen.queryByText('Starting the models service…')).not.toBeInTheDocument())

    expect(screen.queryByRole('combobox', { name: 'Unload idle models' })).not.toBeInTheDocument()
    release()

    expect(await screen.findByRole('combobox', { name: 'Unload idle models' })).toHaveTextContent(
      'After 1 hour'
    )
  })
})

describe('Hugging Face token', () => {
  const label = 'Hugging Face token'
  const hfWrites = (http: FakeCoreHttp): { method: string; path: string; body: unknown }[] =>
    coreWrites(http).filter((write) => write.path === '/api/hf/token')

  /** Types a token and presses Save, as a user with no token saved does. */
  async function saveToken(http: FakeCoreHttp): Promise<void> {
    fireEvent.change(await screen.findByLabelText(label), { target: { value: 'hf_x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(hfWrites(http).length).toBeGreaterThan(0))
  }

  it('saves a typed token, then shows it saved with Replace and Remove and no input', async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    const input = await screen.findByLabelText(label)
    const save = screen.getByRole('button', { name: 'Save' })

    expect(save).toBeDisabled()
    fireEvent.change(input, { target: { value: 'hf_x' } })
    expect(save).toBeEnabled()
    fireEvent.click(save)

    expect(await screen.findByText('Token saved')).toBeInTheDocument()
    expect(hfWrites(coreHttp)).toEqual([{ method: 'PUT', path: '/api/hf/token', body: { token: 'hf_x' } }])
    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument()
  })

  it('saves on Enter in the input', async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    const input = await screen.findByLabelText(label)

    fireEvent.change(input, { target: { value: 'hf_x' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByText('Token saved')).toBeInTheDocument()
    expect(hfWrites(coreHttp)).toEqual([{ method: 'PUT', path: '/api/hf/token', body: { token: 'hf_x' } }])
  })

  it('removes a saved token and brings the input back', async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    await saveToken(coreHttp)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))

    expect(await screen.findByLabelText(label)).toBeInTheDocument()
    expect(hfWrites(coreHttp).map((write) => write.method)).toEqual(['PUT', 'DELETE'])
  })

  it('shows the input with Cancel on Replace, and Cancel sends nothing', async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    await saveToken(coreHttp)
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }))

    expect(await screen.findByLabelText(label)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    expect(hfWrites(coreHttp)).toHaveLength(1)
  })

  it("shows core's message for a refused token and keeps the typed text", async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    coreHttp.respond('PUT', '/api/hf/token', () => ({
      status: 400,
      body: { error: 'invalid_key', message: 'The token must be 1 to 200 printable characters.' }
    }))
    const input = await screen.findByLabelText(label)
    fireEvent.change(input, { target: { value: 'hf_x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The token must be 1 to 200 printable characters.'
    )
    expect(input).toHaveValue('hf_x')
  })

  it('says it could not save on any other failure', async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    coreHttp.respond('PUT', '/api/hf/token', () => ({ status: 500, body: { error: 'internal' } }))
    const input = await screen.findByLabelText(label)
    fireEvent.change(input, { target: { value: 'hf_x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save the token. Try again.")
    expect(input).toHaveValue('hf_x')
  })
})

describe('Suggested models', () => {
  const catalogPuts = (http: FakeCoreHttp): unknown[] =>
    coreWrites(http)
      .filter((write) => write.method === 'PUT' && write.path === '/api/config/catalog')
      .map((write) => (write.body as { value: unknown }).value)

  it('saves the daily check switch', async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })

    fireEvent.click(await screen.findByRole('switch', { name: 'Update suggestions automatically' }))

    await waitFor(() => expect(catalogPuts(coreHttp)).toEqual([{ autoRefresh: true }]))
  })

  it.each([
    [{ updated: true, version: 2 }, 'New suggestions are in Get more models.'],
    [{ updated: false, version: 1 }, 'You have the newest suggestions.']
  ])('Check now with %j says "%s"', async (answer, text) => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    coreHttp.respond('POST', '/api/catalog/refresh', () => ({ body: answer }))

    fireEvent.click(await screen.findByRole('button', { name: 'Check now' }))

    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(coreWrites(coreHttp).map((write) => `${write.method} ${write.path}`)).toContain(
      'POST /api/catalog/refresh'
    )
  })

  it("shows core's message when the new list can't be used", async () => {
    const { coreHttp } = await openAdvanced(chosen, { coreState: ready })
    coreHttp.respond('POST', '/api/catalog/refresh', () => ({
      status: 502,
      body: {
        error: 'catalog_bad_signature',
        message: "The new suggestions list isn't signed by OpenVatra, so it wasn't used."
      }
    }))

    fireEvent.click(await screen.findByRole('button', { name: 'Check now' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "The new suggestions list isn't signed by OpenVatra, so it wasn't used."
    )
  })
})
