import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LlamaCppSettings } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { coreWrites, fitQueries } from '../../../fakeCoreHttp'
import { renderWithStore } from '../../../renderWithStore'
import { Shell } from '@app/shell/Shell'
import { settingsOpened } from '@app/store/uiSlice'
import { chosen, nomic, openModels, putValues, qwen, ready } from './openModelsSection'

type Rendered = Awaited<ReturnType<typeof openModels>>

const choice = (context: number): NonNullable<ModelInfo['context']> => ({
  context,
  capped: false,
  fit: 'fits',
  placement: 'gpu',
  ramBytes: 0,
  vramBytes: 1,
  tokensPerSecond: 0,
  source: 'estimate'
})

const stateWords: Record<ModelInfo['state'], string> = {
  ready: 'loaded',
  loading: 'loading',
  error: 'failed',
  stopped: 'not loaded'
}

/** A model row's accessible name. */
const rowName = (model: ModelInfo): string => `${model.name}, ${stateWords[model.state]}. Settings`

/** The writes that are about models, not the GPU card's refresh of the hardware numbers. */
const modelWrites = (rendered: Rendered): { method: string; path: string; body: unknown }[] =>
  coreWrites(rendered.coreHttp).filter((write) => write.path !== '/api/hardware/refresh')

/** Opens the options of one model and waits for core's answers the form starts from. */
async function openOptionsOf(
  model: ModelInfo,
  options: LlamaCppSettings['options'] = {},
  models: ModelInfo[] = [model, nomic],
  extra: NonNullable<Parameters<typeof renderWithStore>[2]> = {}
): Promise<Rendered & { group: HTMLElement }> {
  const rendered = await openModels({ ...chosen, options }, { coreState: ready, models, ...extra })
  // The arguments box starts from what core has, so wait for core's answer (its folder shows) first.
  await screen.findByText('D:\\models')
  const toggle = await screen.findByRole('button', { name: rowName(model) })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  return { ...rendered, group: screen.getByRole('group', { name: `Options for ${model.name}` }) }
}

/** Picks an option of the open menu; Base UI selects on the pointer's release, not on a bare click. */
async function choose(name: string): Promise<void> {
  const option = await screen.findByRole('option', { name })
  fireEvent.pointerDown(option)
  fireEvent.mouseDown(option)
  fireEvent.pointerUp(option)
  fireEvent.mouseUp(option)
  fireEvent.click(option)
}

describe('the installed list', () => {
  it('lists chat models, then embedding models, each by name, with no Load, Unload pill or description', async () => {
    const alpha: ModelInfo = { ...qwen, id: 'zzz-file', name: 'alpha model' }
    await openModels(chosen, { coreState: ready, models: [nomic, qwen, alpha] })

    await screen.findByRole('list', { name: 'Installed models' })
    expect(
      within(screen.getByRole('list', { name: 'Installed models' }))
        .getAllByRole('button', { name: /Settings$/ })
        .map((button) => button.getAttribute('aria-label'))
    ).toEqual([
      'alpha model, not loaded. Settings',
      'Qwen3 8B, not loaded. Settings',
      'nomic-embed, loaded. Settings'
    ])
    expect(screen.queryByRole('button', { name: /^(Load|Unload)/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/^(Loaded|Not loaded)$/)).not.toBeInTheDocument()
  })

  it('shows a row’s tags, 32k for a chat model with a context choice, and its size; the file id is in title', async () => {
    const sized: ModelInfo = { ...qwen, tags: ['Code', 'MoE'], context: choice(32768) }
    await openModels(chosen, { coreState: ready, models: [sized, nomic] })

    const list = await screen.findByRole('list', { name: 'Installed models' })
    const name = within(list).getByTitle(sized.id)
    const row = name.closest('li') as HTMLElement
    expect(name).toHaveTextContent('Qwen3 8B')
    expect(within(row).getByText('Code')).toBeInTheDocument()
    expect(within(row).getByText('MoE')).toBeInTheDocument()
    expect(within(row).getByTitle('Loads with 32,768 tokens of context')).toHaveTextContent('32k')
    expect(within(row).getByText('5.0 GB')).toBeInTheDocument()
    // The embedding model has no context choice to show.
    expect(within(list).getAllByTitle(/^Loads with/)).toHaveLength(1)
  })

  it('names the model’s state in its row', async () => {
    await openModels(chosen, { coreState: ready, models: [{ ...qwen, state: 'ready' }] })

    expect(await screen.findByRole('button', { name: 'Qwen3 8B, loaded. Settings' })).toBeInTheDocument()
  })

  it('keeps one model’s options open at a time', async () => {
    await openModels(chosen, { coreState: ready, models: [qwen, nomic] })
    const first = await screen.findByRole('button', { name: rowName(qwen) })
    const second = screen.getByRole('button', { name: rowName(nomic) })

    fireEvent.click(first)
    fireEvent.click(second)

    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(second).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByRole('group', { name: /^Options for / })).toHaveLength(1)
  })

  describe('the memory line', () => {
    const open = async (answer: Partial<NonNullable<ModelInfo['context']>>): Promise<HTMLElement> => {
      const rendered = await openModels(chosen, { coreState: ready, models: [qwen, nomic] })
      rendered.coreHttp.fit = { ...rendered.coreHttp.fit, ...answer }
      await screen.findByText('D:\\models')
      fireEvent.click(await screen.findByRole('button', { name: rowName(qwen) }))
      return screen.getByRole('group', { name: `Options for ${qwen.name}` })
    }

    it('shows what a slower fit on the CPU takes from RAM, with no word for the fit', async () => {
      const group = await open({ fit: 'slower', placement: 'cpu', ramBytes: 6 * 1024 ** 3 })

      await waitFor(() => expect(group).toHaveTextContent('6.0 of 32 GB RAM'))
      expect(within(group).queryByText(/^(Fits|Slower|Too big)$/)).not.toBeInTheDocument()
    })

    it('says an unknown fit plainly, with no word for the fit', async () => {
      const group = await open({ fit: 'unknown' })

      await waitFor(() => expect(group).toHaveTextContent("Can't be estimated"))
      expect(within(group).queryByText(/^(Fits|Slower|Too big)$/)).not.toBeInTheDocument()
    })

    it('shows a model too big for the card in red, with the amount against the card', async () => {
      const group = await open({ fit: 'tooBig', vramBytes: 18 * 1024 ** 3, ramBytes: 2 * 1024 ** 3 })

      const text = await within(group).findByText(/^needs 18\.0 of 12 GB$/)
      expect(text).toHaveClass('text-destructive')
      expect(within(group).queryByText(/^(Fits|Slower|Too big)$/)).not.toBeInTheDocument()
    })
  })

  describe('Unload and Reset to defaults', () => {
    it('shows Unload only for a ready model, and posts it', async () => {
      const loaded: ModelInfo = { ...qwen, state: 'ready' }
      const idle: ModelInfo = { ...qwen, id: 'idle-file', name: 'Idle model' }
      const rendered = await openModels(chosen, { coreState: ready, models: [loaded, idle] })

      fireEvent.click(await screen.findByRole('button', { name: rowName(idle) }))
      expect(screen.queryByRole('button', { name: 'Unload' })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: rowName(loaded) }))
      fireEvent.click(await screen.findByRole('button', { name: 'Unload' }))

      await waitFor(() =>
        expect(modelWrites(rendered)).toEqual([
          { method: 'POST', path: `/api/models/${loaded.id}/unload`, body: undefined }
        ])
      )
    })

    it('disables Reset to defaults without options', async () => {
      const { group } = await openOptionsOf(qwen)

      expect(within(group).getByRole('button', { name: 'Reset to defaults' })).toBeDisabled()
    })

    it('removes only this model’s key', async () => {
      const { coreHttp, group } = await openOptionsOf(qwen, {
        [qwen.id]: { args: '--jinja', context: 8192 },
        'nomic-embed': { args: '--other' }
      })

      fireEvent.click(within(group).getByRole('button', { name: 'Reset to defaults' }))

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ 'nomic-embed': { args: '--other' } })
    })
  })

  it('opens with every row closed when Settings opens on Models', async () => {
    const rendered = renderWithStore(
      <Shell />,
      {},
      { llamacppSettings: chosen, coreState: ready, models: [qwen, nomic] }
    )
    act(() => {
      rendered.store.dispatch(settingsOpened({ section: 'models' }))
    })

    expect(await screen.findByRole('list', { name: 'Installed models' })).toBeVisible()
    expect(screen.queryByRole('group', { name: /^Options for / })).not.toBeInTheDocument()
  })

  describe('removing', () => {
    const removal = (id: string): { method: string; path: string; body: unknown } => ({
      method: 'POST',
      path: `/api/models/${id}/remove`,
      body: undefined
    })

    it('asks first, with the size and the Recycle Bin, and posts only after Remove it', async () => {
      const { coreHttp, group } = await openOptionsOf(qwen)
      coreHttp.respond('POST', `/api/models/${qwen.id}/remove`, () => ({ status: 204 }))

      fireEvent.click(within(group).getByRole('button', { name: 'Remove model…' }))

      expect(within(group).getByRole('alert')).toHaveTextContent(
        'Remove Qwen3 8B? This frees about 5.0 GB. It goes to the Recycle Bin.'
      )
      expect(coreWrites(coreHttp).filter((write) => write.path.endsWith('/remove'))).toEqual([])

      fireEvent.click(within(group).getByRole('button', { name: 'Remove it' }))

      await waitFor(() =>
        expect(coreWrites(coreHttp).filter((write) => write.path.endsWith('/remove'))).toEqual([
          removal(qwen.id)
        ])
      )
    })

    it('posts nothing on Keep it, and gives the focus back to Remove model…', async () => {
      const { coreHttp, group } = await openOptionsOf(qwen)
      const remove = within(group).getByRole('button', { name: 'Remove model…' })

      fireEvent.click(remove)
      fireEvent.click(within(group).getByRole('button', { name: 'Keep it' }))

      expect(within(group).queryByRole('alert')).not.toBeInTheDocument()
      expect(remove).toHaveFocus()
      expect(coreWrites(coreHttp).filter((write) => write.path.endsWith('/remove'))).toEqual([])
    })

    it('shows core’s message when a run is answering with the model', async () => {
      const { coreHttp, group } = await openOptionsOf(qwen)
      coreHttp.respond('POST', `/api/models/${qwen.id}/remove`, () => ({
        status: 409,
        body: { error: 'model_busy', message: 'Qwen3 8B is answering a chat right now.' }
      }))

      fireEvent.click(within(group).getByRole('button', { name: 'Remove model…' }))
      fireEvent.click(within(group).getByRole('button', { name: 'Remove it' }))

      expect(await screen.findByText('Qwen3 8B is answering a chat right now.')).toHaveAttribute(
        'role',
        'alert'
      )
      expect(screen.queryByRole('button', { name: 'Remove it' })).not.toBeInTheDocument()
    })

    it('lists an unreadable file with its reason and no options, and removes it', async () => {
      const junk: ModelInfo = {
        ...qwen,
        id: 'broken.gguf',
        name: 'broken.gguf',
        kind: 'unreadable',
        error: 'not a GGUF file',
        sizeBytes: 10 * 1024 ** 2
      }
      const { coreHttp } = await openModels(chosen, { coreState: ready, models: [qwen, junk] })
      coreHttp.respond('POST', '/api/models/broken.gguf/remove', () => ({ status: 204 }))
      const list = await screen.findByRole('list', { name: 'Installed models' })

      expect(within(list).getByText('not a GGUF file')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^broken.gguf, .*Settings$/ })).not.toBeInTheDocument()

      fireEvent.click(within(list).getByRole('button', { name: 'Remove…' }))
      expect(within(list).getByRole('alert')).toHaveTextContent(
        'Remove broken.gguf? This frees about 10 MB. It goes to the Recycle Bin.'
      )
      fireEvent.click(within(list).getByRole('button', { name: 'Remove it' }))

      await waitFor(() =>
        expect(coreWrites(coreHttp).filter((write) => write.path.endsWith('/remove'))).toEqual([
          removal('broken.gguf')
        ])
      )
    })
  })

  describe('Extra arguments', () => {
    it('saves when the box loses focus, keeping other models’ options', async () => {
      const { coreHttp, group } = await openOptionsOf(qwen, { 'nomic-embed': { args: '--jinja' } })
      const args = within(group).getByLabelText('Extra arguments')

      fireEvent.change(args, { target: { value: '  --temp 0.7 --alias "my qwen"\n' } })
      expect(putValues(coreHttp)).toEqual([])
      fireEvent.blur(args)

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({
        'nomic-embed': { args: '--jinja' },
        [qwen.id]: { args: '--temp 0.7 --alias "my qwen"' }
      })
    })

    it('keeps the stored context and placement when the arguments change', async () => {
      const { coreHttp, group } = await openOptionsOf(qwen, {
        [qwen.id]: { args: '--jinja', context: 8192, placement: 'cpu' }
      })
      const args = within(group).getByLabelText('Extra arguments')

      fireEvent.change(args, { target: { value: '--temp 0.7' } })
      fireEvent.blur(args)

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({
        [qwen.id]: { args: '--temp 0.7', context: 8192, placement: 'cpu' }
      })
    })

    it.each([
      [
        'a flag OpenVatra sets itself',
        '--temp 0.7 --port 9000',
        "--port is set by OpenVatra and can't be changed."
      ],
      ['the size and placement flags', '-ngl 20', "-ngl is set by OpenVatra and can't be changed."]
    ])('refuses %s, and saves nothing', async (_case, text, message) => {
      const { coreHttp, group } = await openOptionsOf(qwen)
      const args = within(group).getByLabelText('Extra arguments')

      fireEvent.change(args, { target: { value: text } })
      fireEvent.blur(args)

      expect(args).toHaveAttribute('aria-invalid', 'true')
      expect(within(group).getByRole('alert')).toHaveTextContent(message)
      expect(args).toHaveAccessibleDescription(message)
      expect(putValues(coreHttp)).toEqual([])
    })

    it('shows core’s message in the row when it refuses the save, and keeps the text', async () => {
      const { coreHttp, group } = await openOptionsOf(qwen)
      const args = within(group).getByLabelText('Extra arguments')
      coreHttp.respond('PUT', '/api/config/provider.llamacpp', () => ({
        status: 400,
        body: { error: 'invalid_config', message: 'those arguments are refused' }
      }))

      fireEvent.change(args, { target: { value: '--temp 0.7' } })
      fireEvent.blur(args)

      expect(await within(group).findByRole('alert')).toHaveTextContent('those arguments are refused')
      expect(args).toHaveValue('--temp 0.7')
      fireEvent.change(args, { target: { value: '--temp 0.8' } })
      expect(within(group).queryByRole('alert')).not.toBeInTheDocument()
    })

    it('drops the model’s entry when the box is emptied', async () => {
      const { coreHttp, group } = await openOptionsOf(qwen, { [qwen.id]: { args: '--jinja' } })
      const args = within(group).getByLabelText('Extra arguments')
      expect(args).toHaveValue('--jinja')

      fireEvent.change(args, { target: { value: ' ' } })
      fireEvent.blur(args)

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({})
    })
  })

  describe('context size and placement', () => {
    const sized: ModelInfo = { ...qwen, context: choice(32768) }
    const contextBox = (group: HTMLElement): HTMLElement =>
      within(group).getByRole('combobox', { name: 'Context' })
    const optionNames = (): (string | null)[] =>
      within(screen.getByRole('listbox'))
        .getAllByRole('option')
        .map((option) => option.querySelector('span')?.textContent ?? null)

    describe('the memory line', () => {
      it('asks core about Auto and shows the answer, and asks nothing for an embedding model', async () => {
        const { coreHttp, group } = await openOptionsOf(sized)

        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
        expect(fitQueries(coreHttp)).toEqual([{ context: 'auto', placement: 'auto' }])

        fireEvent.click(screen.getByRole('button', { name: rowName(nomic) }))
        await screen.findByRole('group', { name: `Options for ${nomic.name}` })
        expect(fitQueries(coreHttp)).toHaveLength(1)
      })

      it('asks about a typed size once, 300 ms after the last keystroke', async () => {
        const { coreHttp, group } = await openOptionsOf(sized, { [qwen.id]: { context: 40000 } })
        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
        const input = within(group).getByLabelText('Context size in tokens')
        const before = fitQueries(coreHttp).length

        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        try {
          fireEvent.change(input, { target: { value: '6553' } })
          act(() => void vi.advanceTimersByTime(200))
          fireEvent.change(input, { target: { value: '65536' } })
          act(() => void vi.advanceTimersByTime(299))
          expect(fitQueries(coreHttp)).toHaveLength(before)
          act(() => void vi.advanceTimersByTime(1))
        } finally {
          vi.useRealTimers()
        }

        await waitFor(() => expect(fitQueries(coreHttp)).toHaveLength(before + 1))
        expect(fitQueries(coreHttp).at(-1)).toEqual({ context: '65536', placement: 'auto' })
      })

      it('asks at once when the placement changes', async () => {
        const { coreHttp, group } = await openOptionsOf(sized)
        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))

        fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
        await choose('CPU only')

        await waitFor(() =>
          expect(fitQueries(coreHttp).at(-1)).toEqual({ context: 'auto', placement: 'cpu' })
        )
      })

      it('keeps the old text until the new answer arrives, then counts to it', async () => {
        const { coreHttp, group } = await openOptionsOf(sized)
        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
        coreHttp.fit = { ...coreHttp.fit, vramBytes: 6 * 1024 ** 3 }

        fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
        await choose('CPU only')

        expect(group).toHaveTextContent('4.0 of 12 GB')
        await waitFor(() => expect(group).toHaveTextContent('6.0 of 12 GB'))
      })

      it('says it can’t estimate when the request fails, titled with core’s message', async () => {
        const { coreHttp, group } = await openOptionsOf(sized)
        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
        coreHttp.respond('GET', `/api/models/${qwen.id}/fit`, () => ({
          status: 500,
          body: { error: 'internal', message: 'no answer' }
        }))

        fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
        await choose('CPU only')

        expect(await within(group).findByTitle('no answer')).toHaveTextContent("Can't be estimated")
      })

      it('asks for Auto’s size too when a size is stored, and describes Auto by it', async () => {
        const { coreHttp, group } = await openOptionsOf(sized, { [qwen.id]: { context: 65536 } })

        await waitFor(() => expect(fitQueries(coreHttp)).toHaveLength(2))
        expect(fitQueries(coreHttp)).toEqual(
          expect.arrayContaining([
            { context: '65536', placement: 'auto' },
            { context: 'auto', placement: 'auto' }
          ])
        )
        fireEvent.click(contextBox(group))
        expect(await screen.findByRole('option', { name: 'Auto' })).toHaveAccessibleDescription('32k')
      })

      it('asks three questions with a size and a cache stored, and one with both on Auto', async () => {
        const stored = await openOptionsOf(sized, { [qwen.id]: { context: 65536, kvCache: 'q8_0' } })
        await waitFor(() => expect(fitQueries(stored.coreHttp)).toHaveLength(3))
        expect(fitQueries(stored.coreHttp)).toEqual(
          expect.arrayContaining([
            { context: '65536', placement: 'auto', kvCache: 'q8_0' },
            { context: 'auto', placement: 'auto', kvCache: 'q8_0' },
            { context: '65536', placement: 'auto' }
          ])
        )
        stored.unmount()

        const auto = await openOptionsOf(sized)
        await waitFor(() => expect(auto.group).toHaveTextContent('4.0 of 12 GB'))
        expect(fitQueries(auto.coreHttp)).toHaveLength(1)
      })
    })

    it('shows Auto for both on a chat model, and neither on an embedding model', async () => {
      const { group } = await openOptionsOf(sized)

      expect(contextBox(group)).toHaveTextContent('Auto')
      expect(within(group).getByRole('combobox', { name: 'Placement' })).toHaveTextContent('Auto')
      expect(within(group).queryByLabelText('Context size in tokens')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: rowName(nomic) }))
      const embedding = screen.getByRole('group', { name: `Options for ${nomic.name}` })
      expect(within(embedding).queryByText('Context')).not.toBeInTheDocument()
      expect(within(embedding).queryByText('Placement')).not.toBeInTheDocument()
    })

    it('shows a stored preset by its name, and any other size as Custom with the number', async () => {
      const preset = await openOptionsOf(sized, { [qwen.id]: { context: 32768 } })
      expect(contextBox(preset.group)).toHaveTextContent('32k')
      expect(within(preset.group).queryByLabelText('Context size in tokens')).not.toBeInTheDocument()
      preset.unmount()

      const other = await openOptionsOf(sized, { [qwen.id]: { context: 40000 } })
      expect(contextBox(other.group)).toHaveTextContent('Custom')
      expect(within(other.group).getByLabelText('Context size in tokens')).toHaveValue('40000')
      expect(within(other.group).getByLabelText('Context size in tokens')).not.toHaveFocus()
    })

    it('saves a preset size at once', async () => {
      const { coreHttp, group } = await openOptionsOf(sized)

      fireEvent.click(contextBox(group))
      await choose('64k')

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { context: 65536 } })
    })

    it("starts Custom focused and selected from the model's auto size, and saves nothing until Enter", async () => {
      const { coreHttp, group } = await openOptionsOf(sized)
      await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))

      fireEvent.click(contextBox(group))
      await choose('Custom')

      const input = (await within(group).findByLabelText('Context size in tokens')) as HTMLInputElement
      expect(input).toHaveValue('32768')
      expect(input).toHaveFocus()
      expect(input.selectionStart).toBe(0)
      expect(input.selectionEnd).toBe(5)
      expect(putValues(coreHttp)).toEqual([])
      fireEvent.change(input, { target: { value: '131072' } })
      expect(putValues(coreHttp)).toEqual([])
      fireEvent.keyDown(input, { key: 'Enter' })

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { context: 131072 } })
    })

    it('explains a size below the least in the row, saves nothing, and Escape puts the stored size back', async () => {
      const { coreHttp, group } = await openOptionsOf(sized, { [qwen.id]: { context: 8192 } })
      const input = within(group).getByLabelText('Context size in tokens')

      fireEvent.change(input, { target: { value: '1000' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(within(group).getByRole('alert')).toHaveTextContent('At least 2,048')
      expect(input).toHaveAccessibleDescription('At least 2,048')
      expect(putValues(coreHttp)).toEqual([])

      fireEvent.keyDown(input, { key: 'Escape' })
      expect(input).toHaveValue('8192')
      expect(input).not.toHaveAttribute('aria-invalid')
      expect(within(group).queryByRole('alert')).not.toBeInTheDocument()
    })

    it('refuses letters in the box', async () => {
      const { group } = await openOptionsOf(sized, { [qwen.id]: { context: 8192 } })
      const input = within(group).getByLabelText('Context size in tokens')

      fireEvent.change(input, { target: { value: '8192k' } })

      expect(input).toHaveValue('8192')
    })

    describe("a model's maximum context", () => {
      const withMax = (maxContext: number | null): ModelInfo => ({ ...sized, maxContext })

      it('offers only the presets up to it, and describes Custom by it', async () => {
        const { group } = await openOptionsOf(withMax(40960))

        fireEvent.click(contextBox(group))
        await screen.findByRole('option', { name: 'Custom' })

        expect(optionNames()).toEqual(['Auto', '16k', '32k', 'Custom'])
        expect(screen.getByRole('option', { name: 'Custom' })).toHaveAccessibleDescription('up to 40k')
      })

      it('offers every size to 1M, and Custom with no description, when the maximum is unknown', async () => {
        const { group } = await openOptionsOf(withMax(null))

        fireEvent.click(contextBox(group))
        await screen.findByRole('option', { name: 'Custom' })

        expect(optionNames()).toEqual(['Auto', '16k', '32k', '64k', '128k', '256k', '1M', 'Custom'])
        expect(screen.getByRole('option', { name: 'Custom' })).toHaveAccessibleDescription('')
      })

      it('a custom size past it becomes the maximum', async () => {
        const { coreHttp, group } = await openOptionsOf(withMax(40960))
        fireEvent.click(contextBox(group))
        await choose('Custom')
        const input = await within(group).findByLabelText('Context size in tokens')

        fireEvent.change(input, { target: { value: '99999' } })
        expect(input).toHaveValue('40960')
        fireEvent.keyDown(input, { key: 'Enter' })

        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { context: 40960 } })
      })

      it('shows a stored size above it as Custom at the maximum, without saving', async () => {
        const { coreHttp, group } = await openOptionsOf(withMax(40960), { [qwen.id]: { context: 100000 } })

        expect(contextBox(group)).toHaveTextContent('Custom')
        const input = within(group).getByLabelText('Context size in tokens')
        expect(input).toHaveValue('40960')
        fireEvent.keyDown(input, { key: 'Enter' })
        expect(putValues(coreHttp)).toEqual([])
      })

      it('shows a stored size above it as the preset at the maximum, and Auto still clears it', async () => {
        const { coreHttp, group } = await openOptionsOf(withMax(65536), { [qwen.id]: { context: 100000 } })

        expect(contextBox(group)).toHaveTextContent('64k')
        expect(within(group).queryByLabelText('Context size in tokens')).not.toBeInTheDocument()
        expect(putValues(coreHttp)).toEqual([])
        fireEvent.click(contextBox(group))
        await choose('Auto')
        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({})
      })

      it('reads a stored maximum as 128k', async () => {
        const { group } = await openOptionsOf(withMax(131072), { [qwen.id]: { context: 131072 } })

        expect(contextBox(group)).toHaveTextContent('128k')
      })

      it('offers Auto alone under 2048', async () => {
        const { coreHttp, group } = await openOptionsOf(withMax(1024), { [qwen.id]: { context: 4096 } })

        fireEvent.click(contextBox(group))
        await screen.findByRole('option', { name: 'Auto' })

        expect(optionNames()).toEqual(['Auto'])
        expect(putValues(coreHttp)).toEqual([])
      })

      it('starts Custom from the auto size held at the maximum', async () => {
        const small: ModelInfo = { ...withMax(8192), context: choice(16384) }
        const { group } = await openOptionsOf(small)
        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
        fireEvent.click(contextBox(group))
        await choose('Custom')

        expect(await within(group).findByLabelText('Context size in tokens')).toHaveValue('8192')
      })
    })

    it('Auto drops the size and keeps the arguments', async () => {
      const { coreHttp, group } = await openOptionsOf(sized, {
        [qwen.id]: { args: '--jinja', context: 8192 }
      })

      fireEvent.click(contextBox(group))
      await choose('Auto')

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { args: '--jinja' } })
    })

    describe('Faster answers', () => {
      const faster = (group: HTMLElement): HTMLElement =>
        within(group).getByRole('switch', { name: 'Faster answers' })

      it('is on by default with its hint on a chat model, and not there for an embedding model', async () => {
        const { group } = await openOptionsOf(sized)

        expect(faster(group)).toBeChecked()
        expect(faster(group)).toHaveAccessibleDescription('Guesses ahead and checks')

        fireEvent.click(screen.getByRole('button', { name: rowName(nomic) }))
        const embedding = screen.getByRole('group', { name: `Options for ${nomic.name}` })
        expect(within(embedding).queryByRole('switch', { name: 'Faster answers' })).not.toBeInTheDocument()
      })

      it('off saves speculative off', async () => {
        const { coreHttp, group } = await openOptionsOf(sized)

        fireEvent.click(faster(group))

        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { speculative: 'off' } })
      })

      it('on again removes the key and keeps the other options', async () => {
        const kept = await openOptionsOf(sized, { [qwen.id]: { args: '--jinja', speculative: 'off' } })
        expect(faster(kept.group)).not.toBeChecked()
        fireEvent.click(faster(kept.group))
        await waitFor(() => expect(putValues(kept.coreHttp)).toHaveLength(1))
        expect(putValues(kept.coreHttp)[0]?.options).toEqual({ [qwen.id]: { args: '--jinja' } })
        kept.unmount()

        const only = await openOptionsOf(sized, { [qwen.id]: { speculative: 'off' } })
        fireEvent.click(faster(only.group))
        await waitFor(() => expect(putValues(only.coreHttp)).toHaveLength(1))
        expect(putValues(only.coreHttp)[0]?.options).toEqual({})
      })

      it('shows a stored off, and Reset to defaults removes it', async () => {
        const { coreHttp, group } = await openOptionsOf(sized, { [qwen.id]: { speculative: 'off' } })
        expect(faster(group)).not.toBeChecked()

        fireEvent.click(within(group).getByRole('button', { name: 'Reset to defaults' }))

        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({})
      })

      it('says it was turned off because it was slower on this PC', async () => {
        const turnedOff: ModelInfo = { ...qwen, context: { ...choice(32768), speculativeOff: true } }
        const { group } = await openOptionsOf(turnedOff)

        expect(faster(group)).toBeChecked()
        expect(faster(group)).toHaveAccessibleDescription('Off: slower on this PC')
      })

      it('keeps the usual hint when off is stored', async () => {
        const turnedOff: ModelInfo = { ...qwen, context: { ...choice(32768), speculativeOff: true } }
        const { group } = await openOptionsOf(turnedOff, { [qwen.id]: { speculative: 'off' } })

        expect(faster(group)).not.toBeChecked()
        expect(faster(group)).toHaveAccessibleDescription('Guesses ahead and checks')
      })
    })

    it('offers experts on the CPU to a mixture-of-experts model and layers to the others', async () => {
      const plain = await openOptionsOf(sized)
      fireEvent.click(within(plain.group).getByRole('combobox', { name: 'Placement' }))
      await screen.findByRole('option', { name: 'CPU only' })
      expect(optionNames()).toEqual(['Auto', 'All on the GPU', 'Some layers on the GPU', 'CPU only'])
      plain.unmount()

      const moe = await openOptionsOf({ ...sized, moe: true })
      fireEvent.click(within(moe.group).getByRole('combobox', { name: 'Placement' }))
      await screen.findByRole('option', { name: 'Experts on the CPU' })
      expect(optionNames()).toEqual(['Auto', 'All on the GPU', 'Experts on the CPU', 'CPU only'])
      moe.unmount()

      const stored = await openOptionsOf({ ...sized, moe: true }, { [qwen.id]: { placement: 'layers' } })
      fireEvent.click(within(stored.group).getByRole('combobox', { name: 'Placement' }))
      expect(await screen.findByRole('option', { name: 'Some layers on the GPU' })).toBeInTheDocument()
    })

    it('saves a placement, and Auto removes it', async () => {
      const { coreHttp, group } = await openOptionsOf(sized)

      fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
      await choose('CPU only')
      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { placement: 'cpu' } })

      await waitFor(() =>
        expect(within(group).getByRole('combobox', { name: 'Placement' })).toHaveTextContent('CPU only')
      )
      fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
      await choose('Auto')
      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(2))
      expect(putValues(coreHttp)[1]?.options).toEqual({})
    })
  })

  describe('KV cache', () => {
    const sized: ModelInfo = { ...qwen, context: choice(32768) }
    const cacheBox = (group: HTMLElement): HTMLElement =>
      within(group).getByRole('combobox', { name: 'KV cache' })

    it('shows Auto on a chat model, and nothing on an embedding model', async () => {
      const { group } = await openOptionsOf(sized)

      expect(cacheBox(group)).toHaveTextContent('Auto')

      fireEvent.click(screen.getByRole('button', { name: rowName(nomic) }))
      const embedding = screen.getByRole('group', { name: `Options for ${nomic.name}` })
      expect(within(embedding).queryByText('KV cache')).not.toBeInTheDocument()
    })

    /** Makes core answer with another cache from now on, and asks again by changing the placement. */
    async function answerWithCache(
      rendered: Awaited<ReturnType<typeof openOptionsOf>>,
      types: [string, string]
    ): Promise<void> {
      rendered.coreHttp.fit = { ...rendered.coreHttp.fit, cacheK: types[0], cacheV: types[1] }
      fireEvent.click(within(rendered.group).getByRole('combobox', { name: 'Placement' }))
      await choose('CPU only')
      await waitFor(() => expect(fitQueries(rendered.coreHttp).at(-1)?.placement).toBe('cpu'))
    }

    it('describes Auto by the cache it picks', async () => {
      const rendered = await openOptionsOf(sized)
      await answerWithCache(rendered, ['q8_0', 'q8_0'])

      fireEvent.click(cacheBox(rendered.group))
      const auto = await screen.findByRole('option', { name: 'Auto' })
      await waitFor(() => expect(auto).toHaveAccessibleDescription('Half'))
    })

    it('saves Half and asks core about it, and Auto removes the key and asks nothing new', async () => {
      const { coreHttp, group } = await openOptionsOf(sized, { [qwen.id]: { args: '--jinja' } })
      await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))

      fireEvent.click(cacheBox(group))
      await choose('Half')

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { args: '--jinja', kvCache: 'q8_0' } })
      await waitFor(() => expect(fitQueries(coreHttp).at(-1)?.kvCache).toBe('q8_0'))

      await waitFor(() => expect(cacheBox(group)).toHaveTextContent('Half'))
      fireEvent.click(cacheBox(group))
      await choose('Auto')

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(2))
      expect(putValues(coreHttp)[1]?.options).toEqual({ [qwen.id]: { args: '--jinja' } })
      await waitFor(() => expect(cacheBox(group)).toHaveTextContent('Auto'))
      // Core's first answer (no kvCache) is still cached: Auto's note and the way back to Auto both use it.
      expect(fitQueries(coreHttp).filter((query) => query.kvCache === undefined)).toHaveLength(1)
      expect(group).not.toHaveTextContent('Your extra arguments set the cache')
    })

    it('shows a stored q4_0 as Quarter', async () => {
      const { group } = await openOptionsOf(sized, { [qwen.id]: { kvCache: 'q4_0' } })

      expect(cacheBox(group)).toHaveTextContent('Quarter')
    })

    it('says the extra arguments set the cache when core answers with another type', async () => {
      const rendered = await openOptionsOf(sized, { [qwen.id]: { kvCache: 'f16' } })
      await answerWithCache(rendered, ['q8_0', 'q8_0'])

      expect(
        await within(rendered.group).findByText('Your extra arguments set the cache')
      ).toBeInTheDocument()
    })

    it('sends one fit query for one open form', async () => {
      const { coreHttp, group } = await openOptionsOf(sized)
      await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))

      expect(fitQueries(coreHttp)).toHaveLength(1)
    })
  })

  describe('Thinking budget', () => {
    const thinker = (mode: 'none' | 'toggle' | 'always'): ModelInfo => ({
      ...qwen,
      context: choice(32768),
      thinking: { mode, efforts: [] }
    })
    const budgetBox = (group: HTMLElement): HTMLElement =>
      within(group).getByRole('combobox', { name: 'Thinking budget' })

    it('shows for a model that thinks, and not for one that does not', async () => {
      const none = await openOptionsOf({ ...qwen, context: choice(32768) })
      expect(within(none.group).queryByText('Thinking budget')).not.toBeInTheDocument()
      none.unmount()

      const off = await openOptionsOf(thinker('none'))
      expect(within(off.group).queryByText('Thinking budget')).not.toBeInTheDocument()
      off.unmount()

      const toggle = await openOptionsOf(thinker('toggle'))
      expect(budgetBox(toggle.group)).toBeInTheDocument()
      toggle.unmount()

      const always = await openOptionsOf(thinker('always'))
      expect(budgetBox(always.group)).toHaveTextContent('Unlimited')
    })

    it('saves 4k, and Unlimited removes the key', async () => {
      const { coreHttp, group } = await openOptionsOf(thinker('toggle'))

      fireEvent.click(budgetBox(group))
      await choose('4k')
      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { thinkingBudget: 4096 } })

      await waitFor(() => expect(budgetBox(group)).toHaveTextContent('4k'))
      fireEvent.click(budgetBox(group))
      await choose('Unlimited')
      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(2))
      expect(putValues(coreHttp)[1]?.options).toEqual({})
    })

    it('saves 0 from Custom on Enter, and nothing before', async () => {
      const { coreHttp, group } = await openOptionsOf(thinker('toggle'))

      fireEvent.click(budgetBox(group))
      await choose('Custom')
      const input = await within(group).findByLabelText('Thinking budget in tokens')
      expect(input).toHaveValue('2048')
      fireEvent.change(input, { target: { value: '0' } })
      expect(putValues(coreHttp)).toEqual([])
      fireEvent.keyDown(input, { key: 'Enter' })

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { thinkingBudget: 0 } })
    })

    it('40000 becomes 32768 and is saved', async () => {
      const { coreHttp, group } = await openOptionsOf(thinker('toggle'))

      fireEvent.click(budgetBox(group))
      await choose('Custom')
      const input = await within(group).findByLabelText('Thinking budget in tokens')
      fireEvent.change(input, { target: { value: '40000' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      expect(input).toHaveValue('32768')
      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { thinkingBudget: 32768 } })
    })

    it('shows a stored number that is no preset as Custom with that number', async () => {
      const { group } = await openOptionsOf(thinker('toggle'), { [qwen.id]: { thinkingBudget: 3000 } })

      expect(budgetBox(group)).toHaveTextContent('Custom')
      expect(within(group).getByLabelText('Thinking budget in tokens')).toHaveValue('3000')
    })

    it('keeps one Context and one Thinking budget field after the options close and open again', async () => {
      const { group } = await openOptionsOf(thinker('toggle'))
      const toggle = screen.getByRole('button', { name: rowName(qwen) })

      for (let click = 0; click < 4; click++) fireEvent.click(toggle)

      expect(within(group).getAllByRole('combobox', { name: 'Context' })).toHaveLength(1)
      expect(within(group).getAllByRole('combobox', { name: 'Thinking budget' })).toHaveLength(1)
    })

    it('sends no new fit query when it changes', async () => {
      const { coreHttp, group } = await openOptionsOf(thinker('toggle'))
      await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
      const before = fitQueries(coreHttp).length

      fireEvent.click(budgetBox(group))
      await choose('16k')
      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      await waitFor(() => expect(budgetBox(group)).toHaveTextContent('16k'))

      expect(fitQueries(coreHttp)).toHaveLength(before)
    })
  })

  describe('pages', () => {
    const many = (count: number): ModelInfo[] =>
      Array.from({ length: count }, (_, index) => ({
        ...qwen,
        id: `model-${index + 1}`,
        name: `Model ${index + 1}`
      }))
    const names = (): (string | null)[] =>
      within(screen.getByRole('list', { name: 'Installed models' }))
        .getAllByRole('button', { name: /Settings$/ })
        .map((button) => button.getAttribute('aria-label')?.split(',')[0] ?? null)

    it('shows five of seven, then the last two', async () => {
      await openModels(chosen, { coreState: ready, models: many(7) })
      const pages = await screen.findByRole('navigation', { name: 'Pages' })

      expect(names()).toEqual(['Model 1', 'Model 2', 'Model 3', 'Model 4', 'Model 5'])
      expect(within(pages).getByText('1–5 of 7')).toBeInTheDocument()

      fireEvent.click(within(pages).getByRole('button', { name: 'Next page' }))

      expect(names()).toEqual(['Model 6', 'Model 7'])
      expect(within(pages).getByText('6–7 of 7')).toBeInTheDocument()
    })

    it('shows no pager for five models', async () => {
      await openModels(chosen, { coreState: ready, models: many(5) })

      await screen.findByRole('list', { name: 'Installed models' })
      expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument()
    })

    it('is still on page 2 after Get more models and Back', async () => {
      await openModels(chosen, { coreState: ready, models: many(7) })
      fireEvent.click(await screen.findByRole('button', { name: 'Next page' }))

      fireEvent.click(screen.getByRole('button', { name: 'Get more models' }))
      await screen.findByRole('searchbox', { name: 'Search Hugging Face' })
      fireEvent.click(screen.getByRole('button', { name: 'Back to Models' }))

      await screen.findByRole('list', { name: 'Installed models' })
      expect(names()).toEqual(['Model 6', 'Model 7'])
    })

    it('shows a model that failed to load with its error as a title', async () => {
      await openModels(chosen, {
        coreState: ready,
        models: [{ ...qwen, state: 'error', error: 'out of memory' }]
      })

      expect(await screen.findByText('Failed to load')).toHaveAttribute('title', 'out of memory')
    })
  })

  describe('empty states', () => {
    it('says the service is starting', async () => {
      await openModels(chosen, { coreState: { status: 'starting' } })

      expect(screen.getByText('Starting the models service…')).toHaveAttribute('role', 'status')
    })

    it('shows the service problem instead of the list', async () => {
      await openModels({}, { coreState: { status: 'problem', reason: 'core exited (code 1)' } })

      expect(
        await screen.findByText('The models service has a problem: core exited (code 1)')
      ).toHaveAttribute('role', 'alert')
    })

    it('says when the folder has no models', async () => {
      await openModels(chosen, { coreState: ready })

      expect(await screen.findByText('No models yet')).toHaveAttribute('role', 'status')
    })
  })
})
