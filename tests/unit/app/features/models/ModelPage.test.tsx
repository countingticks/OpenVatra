import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ModelInfo } from '@app/core/types'
import { updateLlamacpp } from '@app/features/models/modelSettings'
import { coreWrites, fitQueries } from '../../../fakeCoreHttp'
import {
  choice,
  choose,
  chosen,
  modelWrites,
  nomic,
  openModelPage,
  openModels,
  putValues,
  qwen,
  ready,
  rowName
} from './openModelsSection'

/** Goes back to the list and opens another model's page. */
async function showPageOf(model: ModelInfo): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Back to Models' }))
  fireEvent.click(await screen.findByRole('button', { name: rowName(model) }))
  await screen.findByRole('group', { name: `Options for ${model.name}` })
}

describe('a model’s page', () => {
  describe('the page itself', () => {
    it('is headed by the model’s name and size, with "Loaded" for a ready one', async () => {
      const loaded: ModelInfo = { ...qwen, state: 'ready' }
      await openModelPage(loaded)

      expect(screen.getByRole('heading', { level: 2, name: 'Qwen3 8B' })).toHaveAttribute(
        'title',
        `Qwen3 8B\n${loaded.id}`
      )
      expect(screen.getByText('5.0 GB · Loaded')).toBeInTheDocument()
    })

    it('says "Failed to load" for a failed model, titled with its error', async () => {
      await openModelPage({ ...qwen, state: 'error', error: 'out of memory' })

      expect(screen.getByText('Failed to load')).toHaveAttribute('title', 'out of memory')
    })

    it('says "Not enough memory" in the title for a model that ran out of memory', async () => {
      const gpu = 'The GPU ran out of memory while loading. Try a smaller context or placement.'
      await openModelPage({ ...qwen, state: 'error', error: gpu })

      expect(screen.getByText('Not enough memory')).toHaveAttribute('title', gpu)
    })

    it('shows a failed model’s full error with Open log, which opens core’s log', async () => {
      const gpu = 'The GPU ran out of memory while loading. Try a smaller context or placement.'
      const rendered = await openModelPage({ ...qwen, state: 'error', error: gpu })

      expect(screen.getByText(gpu)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Open log' }))
      expect(rendered.platform.core.openCoreLog).toHaveBeenCalledOnce()
    })

    it('says when the log could not be opened', async () => {
      const rendered = await openModelPage({ ...qwen, state: 'error', error: 'out of memory' })
      rendered.platform.core.openCoreLog.mockRejectedValue(new Error('no'))

      fireEvent.click(screen.getByRole('button', { name: 'Open log' }))

      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open the log")
    })

    it('shows neither the error nor Open log for a ready model', async () => {
      // Only the state decides: an error left from an earlier load is not shown.
      await openModelPage({ ...qwen, state: 'ready', error: 'out of memory' })

      expect(screen.queryByText('out of memory')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Open log' })).toBeNull()
    })

    it('shows the error without Open log on a host that can’t open core’s log', async () => {
      const gpu = 'The GPU ran out of memory while loading. Try a smaller context or placement.'
      await openModelPage({ ...qwen, state: 'error', error: gpu }, {}, undefined, { omit: ['openCoreLog'] })

      expect(screen.getByText(gpu)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Open log' })).toBeNull()
    })

    it('gives Back the focus, and the row when it comes back', async () => {
      const { group } = await openModelPage(qwen)
      const back = screen.getByRole('button', { name: 'Back to Models' })
      expect(group).toBeInTheDocument()
      expect(back).toHaveFocus()

      fireEvent.click(back)

      expect(await screen.findByRole('button', { name: rowName(qwen) })).toHaveFocus()
      expect(screen.queryByRole('group', { name: /^Options for / })).not.toBeInTheDocument()
    })

    it('comes back to the page that holds the model, even after it moved', async () => {
      const many: ModelInfo[] = Array.from({ length: 7 }, (_, index) => ({
        ...qwen,
        id: `model-${index + 1}`,
        name: `Model ${index + 1}`
      }))
      const last = many[6] as ModelInfo
      const rendered = await openModels(chosen, { coreState: ready, models: many })
      fireEvent.click(await screen.findByRole('button', { name: 'Next page' }))
      fireEvent.click(screen.getByRole('button', { name: rowName(last) }))
      await screen.findByRole('group', { name: `Options for ${last.name}` })

      // Loaded meanwhile, it now leads the list.
      rendered.core.emitModels(many.map((model) => (model === last ? { ...model, state: 'ready' } : model)))
      await screen.findByText('5.0 GB · Loaded')
      fireEvent.click(screen.getByRole('button', { name: 'Back to Models' }))

      const row = await screen.findByRole('button', { name: 'Model 7, loaded. Settings' })
      expect(row).toHaveFocus()
      expect(screen.queryByRole('button', { name: rowName(many[5] as ModelInfo) })).not.toBeInTheDocument()
    })

    it('starts anew on Reset to defaults: Custom is gone and Auto shows', async () => {
      const { coreHttp, group } = await openModelPage({ ...qwen, context: choice(32768) })
      fireEvent.click(within(group).getByRole('combobox', { name: 'Context' }))
      await choose('Custom')
      expect(await within(group).findByLabelText('Context size in tokens')).toBeInTheDocument()
      fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
      await choose('CPU only')
      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      const reset = screen.getByRole('button', { name: 'Reset to defaults' })
      await waitFor(() => expect(reset).toBeEnabled())

      fireEvent.click(reset)

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(2))
      // The fields are new elements.
      const fresh = screen.getByRole('group', { name: 'Options for Qwen3 8B' })
      expect(within(fresh).getByRole('combobox', { name: 'Context' })).toHaveTextContent('Auto')
      expect(within(fresh).queryByLabelText('Context size in tokens')).not.toBeInTheDocument()
    })

    it('shows a model with no stored options too, and saves nothing by opening', async () => {
      const { coreHttp, group } = await openModelPage(qwen)

      expect(within(group).getByRole('combobox', { name: 'Context' })).toHaveTextContent('Auto')
      expect(putValues(coreHttp)).toEqual([])
    })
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

      const first = await openModelPage(idle, {}, [loaded, idle])
      expect(screen.queryByRole('button', { name: 'Unload' })).not.toBeInTheDocument()
      first.unmount()

      const second = await openModelPage(loaded, {}, [loaded, idle])
      fireEvent.click(screen.getByRole('button', { name: 'Unload' }))

      await waitFor(() =>
        expect(modelWrites(second.coreHttp)).toEqual([
          { method: 'POST', path: `/api/models/${loaded.id}/unload`, body: undefined }
        ])
      )
    })

    it('shows core’s message under the buttons when it refuses to unload', async () => {
      const loaded: ModelInfo = { ...qwen, state: 'ready' }
      const { coreHttp } = await openModelPage(loaded)
      coreHttp.respond('POST', `/api/models/${loaded.id}/unload`, () => ({
        status: 409,
        body: { error: 'model_busy', message: 'Qwen3 8B is answering a chat right now.' }
      }))

      fireEvent.click(screen.getByRole('button', { name: 'Unload' }))

      expect(await screen.findByText('Qwen3 8B is answering a chat right now.')).toHaveAttribute(
        'role',
        'alert'
      )
    })

    it('disables Reset to defaults without options', async () => {
      await openModelPage(qwen)

      expect(screen.getByRole('button', { name: 'Reset to defaults' })).toBeDisabled()
    })

    it('removes only this model’s key', async () => {
      const { coreHttp } = await openModelPage(qwen, {
        [qwen.id]: { args: '--jinja', context: 8192 },
        'nomic-embed': { args: '--other' }
      })

      fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }))

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ 'nomic-embed': { args: '--other' } })
    })
  })

  describe('when the model is gone', () => {
    it('goes back to the list after Remove it, with the other model’s row focused', async () => {
      const { coreHttp } = await openModelPage(qwen)
      coreHttp.respond('POST', `/api/models/${qwen.id}/remove`, () => {
        // The list is read again after the removal; it no longer holds the model.
        coreHttp.answer('/api/models', { models: [nomic] })
        return { status: 204 }
      })

      fireEvent.click(screen.getByRole('button', { name: 'Remove…' }))
      fireEvent.click(screen.getByRole('button', { name: 'Remove it' }))

      expect(await screen.findByRole('list', { name: 'Installed models' })).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: /^Options for / })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: rowName(nomic) })).toHaveFocus()
    })

    it('goes back to the list when a model.state event no longer holds it', async () => {
      const rendered = await openModelPage(qwen)

      rendered.core.emitModels([nomic])

      expect(await screen.findByRole('list', { name: 'Installed models' })).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: /^Options for / })).not.toBeInTheDocument()
    })

    it('stays open while core restarts and comes back with the same models', async () => {
      const rendered = await openModelPage(qwen)
      const open = (): HTMLElement => screen.getByRole('group', { name: `Options for ${qwen.name}` })

      rendered.core.emitState({ status: 'starting' })
      const settings = within(screen.getByRole('dialog', { name: 'Settings' }))
      await waitFor(() => expect(settings.queryByRole('status')).toBeNull())
      expect(open()).toBeInTheDocument()

      rendered.core.emitState(ready)
      await screen.findByRole('group', { name: `Options for ${qwen.name}` })
      expect(open()).toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 2, name: 'Qwen3 8B' })).toBeInTheDocument()
    })

    it('focuses Get more models when the only model is removed', async () => {
      const { coreHttp } = await openModelPage(qwen, {}, [qwen])
      coreHttp.respond('POST', `/api/models/${qwen.id}/remove`, () => {
        coreHttp.answer('/api/models', { models: [] })
        return { status: 204 }
      })

      fireEvent.click(screen.getByRole('button', { name: 'Remove…' }))
      fireEvent.click(screen.getByRole('button', { name: 'Remove it' }))

      expect(await screen.findByText('No models yet')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Get more models' })).toHaveFocus()
    })
  })

  describe('removing', () => {
    const removal = (id: string): { method: string; path: string; body: unknown } => ({
      method: 'POST',
      path: `/api/models/${id}/remove`,
      body: undefined
    })

    it('asks first, and posts only after Remove it', async () => {
      const { coreHttp } = await openModelPage(qwen)
      coreHttp.respond('POST', `/api/models/${qwen.id}/remove`, () => ({ status: 204 }))

      fireEvent.click(screen.getByRole('button', { name: 'Remove…' }))

      expect(screen.getByRole('alert')).toHaveTextContent('Are you sure you want to remove Qwen3 8B?')
      expect(coreWrites(coreHttp).filter((write) => write.path.endsWith('/remove'))).toEqual([])

      fireEvent.click(screen.getByRole('button', { name: 'Remove it' }))

      await waitFor(() =>
        expect(coreWrites(coreHttp).filter((write) => write.path.endsWith('/remove'))).toEqual([
          removal(qwen.id)
        ])
      )
    })

    it('posts nothing on Keep it, and gives the focus back to Remove…', async () => {
      const { coreHttp } = await openModelPage(qwen)
      const remove = screen.getByRole('button', { name: 'Remove…' })

      fireEvent.click(remove)
      fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(remove).toHaveFocus()
      expect(coreWrites(coreHttp).filter((write) => write.path.endsWith('/remove'))).toEqual([])
    })

    it('shows core’s message when a run is answering with the model', async () => {
      const { coreHttp } = await openModelPage(qwen)
      coreHttp.respond('POST', `/api/models/${qwen.id}/remove`, () => ({
        status: 409,
        body: { error: 'model_busy', message: 'Qwen3 8B is answering a chat right now.' }
      }))

      fireEvent.click(screen.getByRole('button', { name: 'Remove…' }))
      fireEvent.click(screen.getByRole('button', { name: 'Remove it' }))

      expect(await screen.findByText('Qwen3 8B is answering a chat right now.')).toHaveAttribute(
        'role',
        'alert'
      )
      expect(screen.queryByRole('button', { name: 'Remove it' })).not.toBeInTheDocument()
    })
  })

  describe('File name and Model name', () => {
    const nameBox = (group: HTMLElement): HTMLElement =>
      within(group).getByRole('textbox', { name: 'Model name' })

    it('shows the file name in full on hover, and the name in a box', async () => {
      const { group } = await openModelPage(qwen)

      expect(nameBox(group)).toHaveValue(qwen.name)
      expect(within(group).getByText(qwen.id)).toHaveAttribute('title', qwen.id)
    })

    it('saves a new name once on Enter, trimmed, and keeps the other options', async () => {
      const { coreHttp, group } = await openModelPage(qwen, { [qwen.id]: { args: '--jinja' } })
      nameBox(group).focus()
      fireEvent.change(nameBox(group), { target: { value: ' My coder ' } })
      expect(putValues(coreHttp)).toEqual([])
      fireEvent.keyDown(nameBox(group), { key: 'Enter' })

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { args: '--jinja', name: 'My coder' } })
    })

    it('saves nothing when left untouched, or emptied with no name of the user’s', async () => {
      const { coreHttp, group } = await openModelPage(qwen)
      fireEvent.blur(nameBox(group))
      fireEvent.change(nameBox(group), { target: { value: ' ' } })
      fireEvent.blur(nameBox(group))

      expect(nameBox(group)).toHaveValue(qwen.name)
      expect(putValues(coreHttp)).toEqual([])
    })

    it('goes back to the model’s own name when emptied', async () => {
      const renamed: ModelInfo = { ...qwen, name: 'My coder' }
      const { coreHttp, core } = await openModelPage(renamed, { [qwen.id]: { name: 'My coder' } })
      const box = screen.getByRole('textbox', { name: 'Model name' })
      fireEvent.change(box, { target: { value: '' } })
      fireEvent.blur(box)

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({})
      core.emitModels([qwen])
      await waitFor(() => expect(box).toHaveValue(qwen.name))
    })

    it('puts the name back on Escape', async () => {
      const { group } = await openModelPage(qwen)
      fireEvent.change(nameBox(group), { target: { value: 'x' } })
      fireEvent.keyDown(nameBox(group), { key: 'Escape' })

      expect(nameBox(group)).toHaveValue(qwen.name)
    })

    it('shows core’s message when it refuses the name', async () => {
      const { coreHttp, group } = await openModelPage(qwen)
      coreHttp.respond('PUT', '/api/config/provider.llamacpp', () => ({
        status: 400,
        body: { error: 'invalid_config', message: 'that name is refused' }
      }))
      fireEvent.change(nameBox(group), { target: { value: 'x' } })
      fireEvent.blur(nameBox(group))

      expect(await within(group).findByRole('alert')).toHaveTextContent('that name is refused')
      expect(nameBox(group)).toHaveValue('x')
    })
  })

  describe('Extra arguments', () => {
    it('saves when the box loses focus, keeping other models’ options', async () => {
      const { coreHttp, group } = await openModelPage(qwen, { 'nomic-embed': { args: '--jinja' } })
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
      const { coreHttp, group } = await openModelPage(qwen, {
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
      const { coreHttp, group } = await openModelPage(qwen)
      const args = within(group).getByLabelText('Extra arguments')

      fireEvent.change(args, { target: { value: text } })
      fireEvent.blur(args)

      expect(args).toHaveAttribute('aria-invalid', 'true')
      expect(within(group).getByRole('alert')).toHaveTextContent(message)
      expect(args).toHaveAccessibleDescription(message)
      expect(putValues(coreHttp)).toEqual([])
    })

    it('shows core’s message in the row when it refuses the save, and keeps the text', async () => {
      const { coreHttp, group } = await openModelPage(qwen)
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
      const { coreHttp, group } = await openModelPage(qwen, { [qwen.id]: { args: '--jinja' } })
      const args = within(group).getByLabelText('Extra arguments')
      expect(args).toHaveValue('--jinja')

      fireEvent.change(args, { target: { value: ' ' } })
      fireEvent.blur(args)

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({})
    })

    describe('when Settings closes on the box', () => {
      async function typed(
        text: string,
        options: Parameters<typeof openModelPage>[1] = {}
      ): Promise<Awaited<ReturnType<typeof openModelPage>> & { args: HTMLElement }> {
        const page = await openModelPage(qwen, options)
        const args = within(page.group).getByLabelText('Extra arguments')
        fireEvent.change(args, { target: { value: text } })
        return { ...page, args }
      }

      async function escape(args: HTMLElement): Promise<void> {
        fireEvent.keyDown(args, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      }

      it('saves what was typed, keeping other models’ options', async () => {
        const { coreHttp, args } = await typed('--temp 0.7', { 'nomic-embed': { args: '--jinja' } })

        await escape(args)

        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({
          'nomic-embed': { args: '--jinja' },
          [qwen.id]: { args: '--temp 0.7' }
        })
      })

      it('says why refused arguments were not saved', async () => {
        const { coreHttp, args } = await typed('--port 9000')

        await escape(args)

        expect(await screen.findByRole('alert')).toHaveTextContent(
          "Extra arguments weren't saved. --port is set by OpenVatra and can't be changed."
        )
        expect(putValues(coreHttp)).toEqual([])
      })

      it('says what core answered when it refuses the save', async () => {
        const { coreHttp, args } = await typed('--temp 0.7')
        coreHttp.respond('PUT', '/api/config/provider.llamacpp', () => ({
          status: 400,
          body: { error: 'invalid_config', message: 'those arguments are refused' }
        }))

        await escape(args)

        expect(await screen.findByRole('alert')).toHaveTextContent(
          "Extra arguments weren't saved: those arguments are refused"
        )
      })

      it('saves nothing more after the box was left', async () => {
        const { coreHttp, store, args } = await typed('--temp 0.7')

        fireEvent.blur(args)
        await escape(args)

        // Writes are queued: a second one of the box's would be before this one.
        await act(() => store.dispatch(updateLlamacpp({})))
        expect(putValues(coreHttp)).toHaveLength(2)
      })

      it('leaves Reset to defaults as the last write', async () => {
        const { coreHttp, store, args } = await typed('--temp 0.7')

        fireEvent.blur(args)
        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        const reset = screen.getByRole('button', { name: 'Reset to defaults' })
        await waitFor(() => expect(reset).toBeEnabled())
        fireEvent.click(reset)

        await act(() => store.dispatch(updateLlamacpp({})))
        expect(putValues(coreHttp)).toHaveLength(3)
        expect(putValues(coreHttp).at(-1)?.options).toEqual({})
      })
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
        const { coreHttp, group } = await openModelPage(sized)

        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
        expect(fitQueries(coreHttp)).toEqual([{ context: 'auto', placement: 'auto' }])

        await showPageOf(nomic)
        await screen.findByRole('group', { name: `Options for ${nomic.name}` })
        expect(fitQueries(coreHttp)).toHaveLength(1)
      })

      it('asks about a typed size once, 300 ms after the last keystroke', async () => {
        const { coreHttp, group } = await openModelPage(sized, { [qwen.id]: { context: 40000 } })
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
        const { coreHttp, group } = await openModelPage(sized)
        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))

        fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
        await choose('CPU only')

        await waitFor(() =>
          expect(fitQueries(coreHttp).at(-1)).toEqual({ context: 'auto', placement: 'cpu' })
        )
      })

      it('keeps the old text until the new answer arrives, then counts to it', async () => {
        const { coreHttp, group } = await openModelPage(sized)
        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
        coreHttp.fit = { ...coreHttp.fit, vramBytes: 6 * 1024 ** 3 }

        fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
        await choose('CPU only')

        expect(group).toHaveTextContent('4.0 of 12 GB')
        await waitFor(() => expect(group).toHaveTextContent('6.0 of 12 GB'))
      })

      it('says it can’t estimate when the request fails, titled with core’s message', async () => {
        const { coreHttp, group } = await openModelPage(sized)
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
        const { coreHttp, group } = await openModelPage(sized, { [qwen.id]: { context: 65536 } })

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
        const stored = await openModelPage(sized, { [qwen.id]: { context: 65536, kvCache: 'q8_0' } })
        await waitFor(() => expect(fitQueries(stored.coreHttp)).toHaveLength(3))
        expect(fitQueries(stored.coreHttp)).toEqual(
          expect.arrayContaining([
            { context: '65536', placement: 'auto', kvCache: 'q8_0' },
            { context: 'auto', placement: 'auto', kvCache: 'q8_0' },
            { context: '65536', placement: 'auto' }
          ])
        )
        stored.unmount()

        const auto = await openModelPage(sized)
        await waitFor(() => expect(auto.group).toHaveTextContent('4.0 of 12 GB'))
        expect(fitQueries(auto.coreHttp)).toHaveLength(1)
      })
    })

    it('shows Auto for both on a chat model, and neither on an embedding model', async () => {
      const { group } = await openModelPage(sized)

      expect(contextBox(group)).toHaveTextContent('Auto')
      expect(within(group).getByRole('combobox', { name: 'Placement' })).toHaveTextContent('Auto')
      expect(within(group).queryByLabelText('Context size in tokens')).not.toBeInTheDocument()

      await showPageOf(nomic)
      const embedding = screen.getByRole('group', { name: `Options for ${nomic.name}` })
      expect(within(embedding).queryByText('Context')).not.toBeInTheDocument()
      expect(within(embedding).queryByText('Placement')).not.toBeInTheDocument()
    })

    it('shows a stored preset by its name, and any other size as Custom with the number', async () => {
      const preset = await openModelPage(sized, { [qwen.id]: { context: 32768 } })
      expect(contextBox(preset.group)).toHaveTextContent('32k')
      expect(within(preset.group).queryByLabelText('Context size in tokens')).not.toBeInTheDocument()
      preset.unmount()

      const other = await openModelPage(sized, { [qwen.id]: { context: 40000 } })
      expect(contextBox(other.group)).toHaveTextContent('Custom')
      expect(within(other.group).getByLabelText('Context size in tokens')).toHaveValue('40000')
      expect(within(other.group).getByLabelText('Context size in tokens')).not.toHaveFocus()
    })

    it('saves a preset size at once', async () => {
      const { coreHttp, group } = await openModelPage(sized)

      fireEvent.click(contextBox(group))
      await choose('64k')

      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { context: 65536 } })
    })

    it("starts Custom focused and selected from the model's auto size, and saves nothing until Enter", async () => {
      const { coreHttp, group } = await openModelPage(sized)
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
      const { coreHttp, group } = await openModelPage(sized, { [qwen.id]: { context: 8192 } })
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
      const { group } = await openModelPage(sized, { [qwen.id]: { context: 8192 } })
      const input = within(group).getByLabelText('Context size in tokens')

      fireEvent.change(input, { target: { value: '8192k' } })

      expect(input).toHaveValue('8192')
    })

    describe("a model's maximum context", () => {
      const withMax = (maxContext: number | null): ModelInfo => ({ ...sized, maxContext })

      it('offers only the presets up to it, and describes Custom by it', async () => {
        const { group } = await openModelPage(withMax(40960))

        fireEvent.click(contextBox(group))
        await screen.findByRole('option', { name: 'Custom' })

        expect(optionNames()).toEqual(['Auto', '16k', '32k', 'Custom'])
        expect(screen.getByRole('option', { name: 'Custom' })).toHaveAccessibleDescription('up to 40k')
      })

      it('offers every size to 1M, and Custom with no description, when the maximum is unknown', async () => {
        const { group } = await openModelPage(withMax(null))

        fireEvent.click(contextBox(group))
        await screen.findByRole('option', { name: 'Custom' })

        expect(optionNames()).toEqual(['Auto', '16k', '32k', '64k', '128k', '256k', '1M', 'Custom'])
        expect(screen.getByRole('option', { name: 'Custom' })).toHaveAccessibleDescription('')
      })

      it('a custom size past it becomes the maximum', async () => {
        const { coreHttp, group } = await openModelPage(withMax(40960))
        fireEvent.click(contextBox(group))
        await choose('Custom')
        const input = await within(group).findByLabelText('Context size in tokens')

        fireEvent.change(input, { target: { value: '99999' } })
        expect(input).toHaveValue('40960')
        expect(within(group).getByRole('alert')).toHaveTextContent('At most 40,960')
        fireEvent.keyDown(input, { key: 'Enter' })

        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { context: 40960 } })
        expect(within(group).queryByRole('alert')).not.toBeInTheDocument()
      })

      it('shows a stored size above it as Custom at the maximum, without saving', async () => {
        const { coreHttp, group } = await openModelPage(withMax(40960), { [qwen.id]: { context: 100000 } })

        expect(contextBox(group)).toHaveTextContent('Custom')
        const input = within(group).getByLabelText('Context size in tokens')
        expect(input).toHaveValue('40960')
        fireEvent.keyDown(input, { key: 'Enter' })
        expect(putValues(coreHttp)).toEqual([])
      })

      it('shows a stored size above it as the preset at the maximum, and Auto still clears it', async () => {
        const { coreHttp, group } = await openModelPage(withMax(65536), { [qwen.id]: { context: 100000 } })

        expect(contextBox(group)).toHaveTextContent('64k')
        expect(within(group).queryByLabelText('Context size in tokens')).not.toBeInTheDocument()
        expect(putValues(coreHttp)).toEqual([])
        fireEvent.click(contextBox(group))
        await choose('Auto')
        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({})
      })

      it('reads a stored maximum as 128k', async () => {
        const { group } = await openModelPage(withMax(131072), { [qwen.id]: { context: 131072 } })

        expect(contextBox(group)).toHaveTextContent('128k')
      })

      it('offers Auto alone under 2048', async () => {
        const { coreHttp, group } = await openModelPage(withMax(1024), { [qwen.id]: { context: 4096 } })

        fireEvent.click(contextBox(group))
        await screen.findByRole('option', { name: 'Auto' })

        expect(optionNames()).toEqual(['Auto'])
        expect(putValues(coreHttp)).toEqual([])
      })

      it('starts Custom from the auto size held at the maximum', async () => {
        const small: ModelInfo = { ...withMax(8192), context: choice(16384) }
        const { group } = await openModelPage(small)
        await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
        fireEvent.click(contextBox(group))
        await choose('Custom')

        expect(await within(group).findByLabelText('Context size in tokens')).toHaveValue('8192')
      })
    })

    it('Auto drops the size and keeps the arguments', async () => {
      const { coreHttp, group } = await openModelPage(sized, {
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
        const { group } = await openModelPage(sized)

        expect(faster(group)).toBeChecked()
        expect(faster(group)).toHaveAccessibleDescription('Guesses ahead and checks')

        await showPageOf(nomic)
        const embedding = screen.getByRole('group', { name: `Options for ${nomic.name}` })
        expect(within(embedding).queryByRole('switch', { name: 'Faster answers' })).not.toBeInTheDocument()
      })

      it('off saves speculative off', async () => {
        const { coreHttp, group } = await openModelPage(sized)

        fireEvent.click(faster(group))

        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({ [qwen.id]: { speculative: 'off' } })
      })

      it('on again removes the key and keeps the other options', async () => {
        const kept = await openModelPage(sized, { [qwen.id]: { args: '--jinja', speculative: 'off' } })
        expect(faster(kept.group)).not.toBeChecked()
        fireEvent.click(faster(kept.group))
        await waitFor(() => expect(putValues(kept.coreHttp)).toHaveLength(1))
        expect(putValues(kept.coreHttp)[0]?.options).toEqual({ [qwen.id]: { args: '--jinja' } })
        kept.unmount()

        const only = await openModelPage(sized, { [qwen.id]: { speculative: 'off' } })
        fireEvent.click(faster(only.group))
        await waitFor(() => expect(putValues(only.coreHttp)).toHaveLength(1))
        expect(putValues(only.coreHttp)[0]?.options).toEqual({})
      })

      it('shows a stored off, and Reset to defaults removes it', async () => {
        const { coreHttp, group } = await openModelPage(sized, { [qwen.id]: { speculative: 'off' } })
        expect(faster(group)).not.toBeChecked()

        fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }))

        await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
        expect(putValues(coreHttp)[0]?.options).toEqual({})
      })

      it('says it was turned off because it was slower on this PC', async () => {
        const turnedOff: ModelInfo = { ...qwen, context: { ...choice(32768), speculativeOff: true } }
        const { group } = await openModelPage(turnedOff)

        expect(faster(group)).toBeChecked()
        expect(faster(group)).toHaveAccessibleDescription('Off: slower on this PC')
      })

      it('keeps the usual hint when off is stored', async () => {
        const turnedOff: ModelInfo = { ...qwen, context: { ...choice(32768), speculativeOff: true } }
        const { group } = await openModelPage(turnedOff, { [qwen.id]: { speculative: 'off' } })

        expect(faster(group)).not.toBeChecked()
        expect(faster(group)).toHaveAccessibleDescription('Guesses ahead and checks')
      })
    })

    it('offers experts on the CPU to a mixture-of-experts model and layers to the others', async () => {
      const plain = await openModelPage(sized)
      fireEvent.click(within(plain.group).getByRole('combobox', { name: 'Placement' }))
      await screen.findByRole('option', { name: 'CPU only' })
      expect(optionNames()).toEqual(['Auto', 'All on the GPU', 'Some layers on the GPU', 'CPU only'])
      plain.unmount()

      const moe = await openModelPage({ ...sized, moe: true })
      fireEvent.click(within(moe.group).getByRole('combobox', { name: 'Placement' }))
      await screen.findByRole('option', { name: 'Experts on the CPU' })
      expect(optionNames()).toEqual(['Auto', 'All on the GPU', 'Experts on the CPU', 'CPU only'])
      moe.unmount()

      const stored = await openModelPage({ ...sized, moe: true }, { [qwen.id]: { placement: 'layers' } })
      fireEvent.click(within(stored.group).getByRole('combobox', { name: 'Placement' }))
      expect(await screen.findByRole('option', { name: 'Some layers on the GPU' })).toBeInTheDocument()
    })

    it('saves a placement, and Auto removes it', async () => {
      const { coreHttp, group } = await openModelPage(sized)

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
      const { group } = await openModelPage(sized)

      expect(cacheBox(group)).toHaveTextContent('Auto')

      await showPageOf(nomic)
      const embedding = screen.getByRole('group', { name: `Options for ${nomic.name}` })
      expect(within(embedding).queryByText('KV cache')).not.toBeInTheDocument()
    })

    /** Makes core answer with another cache from now on, and asks again by changing the placement. */
    async function answerWithCache(
      rendered: Awaited<ReturnType<typeof openModelPage>>,
      types: [string, string]
    ): Promise<void> {
      rendered.coreHttp.fit = { ...rendered.coreHttp.fit, cacheK: types[0], cacheV: types[1] }
      fireEvent.click(within(rendered.group).getByRole('combobox', { name: 'Placement' }))
      await choose('CPU only')
      await waitFor(() => expect(fitQueries(rendered.coreHttp).at(-1)?.placement).toBe('cpu'))
    }

    it('describes Auto by the cache it picks', async () => {
      const rendered = await openModelPage(sized)
      await answerWithCache(rendered, ['q8_0', 'q8_0'])

      fireEvent.click(cacheBox(rendered.group))
      const auto = await screen.findByRole('option', { name: 'Auto' })
      await waitFor(() => expect(auto).toHaveAccessibleDescription('Half'))
    })

    it('saves Half and asks core about it, and Auto removes the key and asks nothing new', async () => {
      const { coreHttp, group } = await openModelPage(sized, { [qwen.id]: { args: '--jinja' } })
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
      const { group } = await openModelPage(sized, { [qwen.id]: { kvCache: 'q4_0' } })

      expect(cacheBox(group)).toHaveTextContent('Quarter')
    })

    it('says the extra arguments set the cache when core answers with another type', async () => {
      const rendered = await openModelPage(sized, { [qwen.id]: { kvCache: 'f16' } })
      await answerWithCache(rendered, ['q8_0', 'q8_0'])

      expect(
        await within(rendered.group).findByText('Your extra arguments set the cache')
      ).toBeInTheDocument()
    })

    it('sends one fit query for one open form', async () => {
      const { coreHttp, group } = await openModelPage(sized)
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
      const none = await openModelPage({ ...qwen, context: choice(32768) })
      expect(within(none.group).queryByText('Thinking budget')).not.toBeInTheDocument()
      none.unmount()

      const off = await openModelPage(thinker('none'))
      expect(within(off.group).queryByText('Thinking budget')).not.toBeInTheDocument()
      off.unmount()

      const toggle = await openModelPage(thinker('toggle'))
      expect(budgetBox(toggle.group)).toBeInTheDocument()
      toggle.unmount()

      const always = await openModelPage(thinker('always'))
      expect(budgetBox(always.group)).toHaveTextContent('Unlimited')
    })

    it('saves 4k, and Unlimited removes the key', async () => {
      const { coreHttp, group } = await openModelPage(thinker('toggle'))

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
      const { coreHttp, group } = await openModelPage(thinker('toggle'))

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
      const { coreHttp, group } = await openModelPage(thinker('toggle'))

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
      const { group } = await openModelPage(thinker('toggle'), { [qwen.id]: { thinkingBudget: 3000 } })

      expect(budgetBox(group)).toHaveTextContent('Custom')
      expect(within(group).getByLabelText('Thinking budget in tokens')).toHaveValue('3000')
    })

    it('sends no new fit query when it changes', async () => {
      const { coreHttp, group } = await openModelPage(thinker('toggle'))
      await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
      const before = fitQueries(coreHttp).length

      fireEvent.click(budgetBox(group))
      await choose('16k')
      await waitFor(() => expect(putValues(coreHttp)).toHaveLength(1))
      await waitFor(() => expect(budgetBox(group)).toHaveTextContent('16k'))

      expect(fitQueries(coreHttp)).toHaveLength(before)
    })
  })

  describe('what the memory line asks about', () => {
    const sized: ModelInfo = { ...qwen, context: choice(32768) }

    it('asks about Auto again once Auto is picked after a typed size was saved', async () => {
      const { coreHttp, group } = await openModelPage(sized)
      coreHttp.respond('GET', `/api/models/${qwen.id}/fit`, (request) => ({
        body: {
          ...coreHttp.fit,
          vramBytes:
            new URL(request.url).searchParams.get('context') === '5000' ? 5 * 1024 ** 3 : 4 * 1024 ** 3
        }
      }))
      fireEvent.click(within(group).getByRole('combobox', { name: 'Context' }))
      await choose('Custom')
      const input = await within(group).findByLabelText('Context size in tokens')
      fireEvent.change(input, { target: { value: '5000' } })
      fireEvent.keyDown(input, { key: 'Enter' })
      await waitFor(() => expect(group).toHaveTextContent('5.0 of 12 GB'))

      fireEvent.click(within(group).getByRole('combobox', { name: 'Context' }))
      await choose('Auto')

      await waitFor(() => expect(group).toHaveTextContent('4.0 of 12 GB'))
    })

    it('shows no "extra arguments" hint while the answer to a new cache is on its way', async () => {
      const rendered = await openModelPage(sized, { [qwen.id]: { kvCache: 'q8_0' } })
      const { coreHttp, group } = rendered
      coreHttp.fit = { ...coreHttp.fit, cacheK: 'q8_0', cacheV: 'q8_0' }
      fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
      await choose('CPU only')
      await waitFor(() => expect(fitQueries(coreHttp).at(-1)?.placement).toBe('cpu'))

      // The second answer is held back.
      const real = coreHttp.fetch
      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => (release = resolve))
      let asked = false
      vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input instanceof Request ? input.url : input).includes('kvCache=q4_0'))
          return real(input, init)
        asked = true
        return held.then(() => real(input, init))
      })
      fireEvent.click(within(group).getByRole('combobox', { name: 'KV cache' }))
      await choose('Quarter')
      await waitFor(() => expect(asked).toBe(true))

      expect(screen.queryByText('Your extra arguments set the cache')).not.toBeInTheDocument()
      coreHttp.fit = { ...coreHttp.fit, cacheK: 'q4_0', cacheV: 'q4_0' }
      release()
    })

    it('leaves Auto’s size out when its request fails', async () => {
      const { coreHttp, group } = await openModelPage(sized, { [qwen.id]: { context: 65536 } })
      await waitFor(() => expect(fitQueries(coreHttp)).toHaveLength(2))
      coreHttp.respond('GET', `/api/models/${qwen.id}/fit`, (request) =>
        new URL(request.url).searchParams.get('context') === 'auto'
          ? { status: 500, body: { error: 'internal', message: 'no answer' } }
          : { body: coreHttp.fit }
      )

      fireEvent.click(within(group).getByRole('combobox', { name: 'Placement' }))
      await choose('CPU only')
      await waitFor(() => expect(fitQueries(coreHttp).at(-1)?.placement).toBe('cpu'))

      fireEvent.click(within(group).getByRole('combobox', { name: 'Context' }))
      const auto = await screen.findByRole('option', { name: 'Auto' })
      await waitFor(() => expect(auto).toHaveAccessibleDescription(''))
    })
  })
})
