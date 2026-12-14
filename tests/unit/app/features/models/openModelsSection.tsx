// Shared by the Settings → Models tests: the app with Settings open on Models, and the model and request fixtures.
import { act, fireEvent, screen, within } from '@testing-library/react'
import { Shell } from '@app/shell/Shell'
import type { LlamaCppSettings, LlamaServerSettings } from '@app/core/generated'
import { settingsOpened } from '@app/store/uiSlice'
import type { CoreState } from '@shared/core'
import type { ModelInfo } from '@app/core/types'
import { coreWrites, type FakeCoreHttp } from '../../../fakeCoreHttp'
import { exampleConnection, renderWithStore } from '../../../renderWithStore'

export const ready: CoreState = { status: 'ready', port: 1234, version: '1', connection: exampleConnection }

/** The two window flags that sit beside core's models section in a test's arguments. */
export type Preferences = Partial<LlamaCppSettings> & {
  engineSettings?: Partial<LlamaServerSettings>
  showAdvanced?: boolean
}

export const chosen: Preferences = {
  engineSettings: { path: 'C:\\llama\\llama-server.exe' },
  modelsDir: 'D:\\models',
  showAdvanced: true
}

export const qwen: ModelInfo = {
  id: 'Qwen3-8B-Q4_K_M',
  state: 'stopped',
  busy: false,
  sizeBytes: 5 * 1024 ** 3,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: 'Qwen3 8B',
  quant: null,
  tags: [],
  memory: null
}

export const nomic: ModelInfo = {
  id: 'nomic-embed',
  state: 'ready',
  busy: false,
  sizeBytes: 140 * 1024 ** 2,
  kind: 'embedding',
  context: null,
  maxContext: null,
  moe: false,
  name: 'nomic-embed',
  quant: null,
  tags: [],
  memory: null
}

export type Rendered = ReturnType<typeof renderWithStore>

/** The value each PUT of the provider section carried, in order. */
export const putValues = (http: FakeCoreHttp): LlamaCppSettings[] =>
  coreWrites(http)
    .filter((write) => write.method === 'PUT' && write.path === '/api/config/provider.llamacpp')
    .map((write) => (write.body as { value: LlamaCppSettings }).value)

/**
 * Renders the app with Settings open on Models. The window's preferences go to the saved settings, the rest is
 * core's models section.
 */
export async function openModels(
  models: Preferences = chosen,
  options: NonNullable<Parameters<typeof renderWithStore>[2]> = {}
): Promise<Rendered & { section: HTMLElement }> {
  const { showAdvanced, engineSettings, ...core } = models
  const rendered = renderWithStore(
    <Shell />,
    showAdvanced === undefined ? {} : { showAdvancedModels: showAdvanced },
    { llamacppSettings: core, engineSettings, ...options }
  )
  act(() => {
    rendered.store.dispatch(settingsOpened({ section: 'models' }))
  })
  const section = await screen.findByRole('region', { name: 'Models' })
  // With core connected the section waits for its values: its first row shows once they are in.
  if ((options.coreState ?? ready).status === 'ready') {
    await within(section).findByRole('combobox', { name: 'Unload idle models' })
  }
  return { ...rendered, section }
}

/** A model's context choice, as core reports it on the model. */
export const choice = (context: number): NonNullable<ModelInfo['context']> => ({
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
export const rowName = (model: ModelInfo): string => `${model.name}, ${stateWords[model.state]}. Settings`

/** The writes that are about models, not the GPU card's refresh of the hardware numbers. */
export const modelWrites = (http: FakeCoreHttp): { method: string; path: string; body: unknown }[] =>
  coreWrites(http).filter((write) => write.path !== '/api/hardware/refresh')

/** Picks an option of the open menu; Base UI selects on the pointer's release, not on a bare click. */
export async function choose(name: string): Promise<void> {
  const option = await screen.findByRole('option', { name })
  fireEvent.pointerDown(option)
  fireEvent.mouseDown(option)
  fireEvent.pointerUp(option)
  fireEvent.mouseUp(option)
  fireEvent.click(option)
}

/** Opens the page of one model from its row and waits for core's answers the form starts from. */
export async function openModelPage(
  model: ModelInfo,
  options: LlamaCppSettings['options'] = {},
  models: ModelInfo[] = [model, nomic],
  extra: NonNullable<Parameters<typeof renderWithStore>[2]> = {}
): Promise<Rendered & { group: HTMLElement }> {
  const rendered = await openModels({ ...chosen, options }, { coreState: ready, models, ...extra })
  // The arguments box starts from what core has, so wait for core's answer (its folder shows) first.
  await screen.findByText('D:\\models')
  fireEvent.click(await screen.findByRole('button', { name: rowName(model) }))
  return { ...rendered, group: await screen.findByRole('group', { name: `Options for ${model.name}` }) }
}
