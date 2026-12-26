import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '@app/core/types'
import { coreWrites } from '../../../fakeCoreHttp'
import { choice, chosen, nomic, openModels, qwen, ready } from './openModelsSection'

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

  it('shows a row’s tags, 32k for a chat model with a context choice, and its size; the name and the file id are in title', async () => {
    const sized: ModelInfo = { ...qwen, tags: ['Code', 'MoE'], context: choice(32768) }
    await openModels(chosen, { coreState: ready, models: [sized, nomic] })

    const list = await screen.findByRole('list', { name: 'Installed models' })
    // getByTitle reads the line break between them as a space.
    const name = within(list).getByTitle(`${sized.name} ${sized.id}`)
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

  describe('unreadable files', () => {
    const removal = (id: string): { method: string; path: string; body: unknown } => ({
      method: 'POST',
      path: `/api/models/${id}/remove`,
      body: undefined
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
        'Are you sure you want to remove broken.gguf?'
      )
      fireEvent.click(within(list).getByRole('button', { name: 'Remove it' }))

      await waitFor(() =>
        expect(coreWrites(coreHttp).filter((write) => write.path.endsWith('/remove'))).toEqual([
          removal('broken.gguf')
        ])
      )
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

    it('says "Not enough memory" for a model that ran out of memory', async () => {
      const gpu = 'The GPU ran out of memory while loading. Try a smaller context or placement.'
      await openModels(chosen, {
        coreState: ready,
        models: [{ ...qwen, state: 'error', error: gpu }]
      })

      expect(await screen.findByText('Not enough memory')).toHaveAttribute('title', gpu)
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
