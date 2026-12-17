import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ChatOptions, ModelSampling, Thinking } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { AnswerOptions } from '@app/features/chat/AnswerOptions'
import { useChatOptions } from '@app/features/chat/useChatOptions'
import { ModelButton } from '@app/features/models'
import { coreWrites } from '../../../fakeCoreHttp'
import { renderWithStore } from '../../../renderWithStore'

const model = (id: string, thinking?: Thinking, sampling?: ModelSampling): ModelInfo => ({
  id,
  state: 'stopped',
  busy: false,
  sizeBytes: 1024 ** 3,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: id,
  quant: null,
  tags: [],
  memory: null,
  thinking,
  sampling
})

const defaults: ChatOptions = { thinking: true, effort: 'medium', preset: 'default', instructions: '' }

interface Setup {
  thinking?: Thinking
  sampling?: ModelSampling
  options?: ChatOptions
  chatId?: string | undefined
  model?: string | null
  storage?: Record<string, string>
  onCustom?: () => void
}

function Harness({
  chatId,
  model,
  onCustom = () => {}
}: {
  chatId: string | undefined
  model: string
  onCustom?: () => void
}): React.JSX.Element {
  return (
    <ModelButton
      model={model}
      onPick={async () => {}}
      options={<AnswerOptions chatId={chatId} model={model} onCustom={onCustom} />}
    />
  )
}

function show(setup: Setup = {}): ReturnType<typeof renderWithStore> {
  const chatId = 'chatId' in setup ? setup.chatId : 'c1'
  const rendered = renderWithStore(
    <Harness chatId={chatId} model={setup.model ?? 'm'} onCustom={setup.onCustom} />,
    {},
    { models: [model('m', setup.thinking, setup.sampling)], storage: setup.storage }
  )
  rendered.coreHttp.answer('/api/chats/c1', {
    seq: 0,
    chat: {
      id: 'c1',
      title: 'Hello',
      titleSource: 'auto',
      model: 'm',
      updatedAt: 0,
      ...(setup.options ? { options: setup.options } : {})
    }
  })
  rendered.coreHttp.respond('PATCH', '/api/chats/c1', () => ({ status: 200, body: { seq: 1, chat: {} } }))
  return rendered
}

const patches = (http: ReturnType<typeof renderWithStore>['coreHttp']): unknown[] =>
  coreWrites(http)
    .filter((write) => write.method === 'PATCH')
    .map((write) => write.body)

async function open(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: /^Model:/ }))
  return screen.findByRole('dialog', { name: 'Models service' })
}

/** Opens a submenu row and picks one of its radio items. */
async function pick(dialog: HTMLElement, row: string, item: RegExp | string): Promise<void> {
  fireEvent.click(await within(dialog).findByRole('button', { name: row }))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: item }))
}

const lmh = ['low', 'medium', 'high']
const toggle: Thinking = { mode: 'toggle', efforts: [] }
const sets: ModelSampling = { thinking: { temperature: 0.6 }, noThinking: { temperature: 0.7 } }

/** The Model defaults item of the open Style list. */
async function modelDefaultsItem(dialog: HTMLElement): Promise<HTMLElement> {
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Style: Model defaults' }))
  return screen.findByRole('menuitemradio', { name: /Model defaults/ })
}

describe('AnswerOptions', () => {
  it('shows the temperature of the model defaults in the Style list, following the Thinking switch', async () => {
    show({ thinking: toggle, sampling: sets, options: defaults })
    const dialog = await open()
    const toggleSwitch = await within(dialog).findByRole('switch', { name: 'Thinking' })
    await waitFor(() => expect(toggleSwitch).toBeChecked())
    expect(within(dialog).getByRole('button', { name: 'Style: Model defaults' })).not.toHaveTextContent(
      'temp'
    )

    expect(await modelDefaultsItem(dialog)).toHaveTextContent('temp 0.6')
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  })

  it('changes the note to the NoThinking temperature when Thinking is switched off', async () => {
    // A new chat keeps its options in storage, which updates the render at once; a saved chat waits for core.
    show({ chatId: undefined, thinking: toggle, sampling: sets })
    const dialog = await open()
    const toggleSwitch = await within(dialog).findByRole('switch', { name: 'Thinking' })
    await waitFor(() => expect(toggleSwitch).toBeChecked())
    expect(await modelDefaultsItem(dialog)).toHaveTextContent('temp 0.6')
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menuitemradio')).toBeNull())

    // Escape may have closed the whole popover; the options are kept, so reopening shows the same switch.
    const again = screen.queryByRole('dialog', { name: 'Models service' }) ?? (await open())
    fireEvent.click(await within(again).findByRole('switch', { name: 'Thinking' }))

    await waitFor(() => expect(within(again).getByRole('switch', { name: 'Thinking' })).not.toBeChecked())
    expect(await modelDefaultsItem(again)).toHaveTextContent('temp 0.7')
  })

  it('shows no temp note when the model has no temperature', async () => {
    show({ thinking: toggle, sampling: { thinking: {}, noThinking: {} }, options: defaults })
    const dialog = await open()

    expect(await modelDefaultsItem(dialog)).not.toHaveTextContent('temp')
  })

  it('shows a temperature of 1 as temp 1', async () => {
    show({
      thinking: toggle,
      sampling: { thinking: { temperature: 1 }, noThinking: {} },
      options: defaults
    })
    const dialog = await open()

    expect(await modelDefaultsItem(dialog)).toHaveTextContent('temp 1')
  })

  it('turns Thinking off for a toggle model with the full set', async () => {
    const { coreHttp } = show({ thinking: { mode: 'toggle', efforts: [] }, options: defaults })
    const dialog = await open()

    const toggle = await within(dialog).findByRole('switch', { name: 'Thinking' })
    await waitFor(() => expect(toggle).toBeChecked())
    fireEvent.click(toggle)

    await waitFor(() => expect(patches(coreHttp)).toEqual([{ options: { ...defaults, thinking: false } }]))
  })

  it('shows an always-thinking model as Always, without a switch', async () => {
    show({ thinking: { mode: 'always', efforts: [] } })
    const dialog = await open()

    expect(await within(dialog).findByText('Always')).toBeInTheDocument()
    expect(within(dialog).queryByRole('switch')).not.toBeInTheDocument()
  })

  it.each([
    ['a model without thinking', { thinking: { mode: 'none', efforts: [] } as Thinking }],
    ['an unknown model', { model: 'gone' }]
  ])('shows no Thinking row and no Effort for %s', async (_name, setup: Setup) => {
    show(setup)
    const dialog = await open()

    expect(await within(dialog).findByRole('button', { name: 'Style: Model defaults' })).toBeInTheDocument()
    expect(within(dialog).queryByText('Thinking')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /^Effort/ })).not.toBeInTheDocument()
  })

  it('has no instructions field', async () => {
    show({ options: defaults })
    const dialog = await open()

    await within(dialog).findByRole('button', { name: 'Style: Model defaults' })
    expect(within(dialog).queryByText('Instructions for this chat')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('shows Effort for a model that has it and patches a pick, keeping the instructions', async () => {
    const options = { ...defaults, instructions: 'Be brief' }
    const { coreHttp } = show({ thinking: { mode: 'toggle', efforts: lmh }, options })
    const dialog = await open()

    expect(await within(dialog).findByRole('button', { name: 'Effort: Medium' })).toBeInTheDocument()
    await pick(dialog, 'Effort: Medium', 'High')

    await waitFor(() => expect(patches(coreHttp)).toEqual([{ options: { ...options, effort: 'high' } }]))
  })

  it('shows the picked effort on its row', async () => {
    show({ thinking: { mode: 'toggle', efforts: lmh }, options: { ...defaults, effort: 'high' } })
    const dialog = await open()

    expect(await within(dialog).findByRole('button', { name: 'Effort: High' })).toHaveTextContent('High')
  })

  it("lists only the model's levels and shows the one it answers with", async () => {
    const { coreHttp } = show({
      thinking: { mode: 'always', efforts: ['low', 'medium', 'xhigh'] },
      options: { ...defaults, effort: 'high' }
    })
    const dialog = await open()

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Effort: Extra high' }))
    const levels = await screen.findAllByRole('menuitemradio')
    expect(levels.map((level) => level.textContent)).toEqual(['Low', 'Medium', 'Extra high'])
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Medium' }))

    await waitFor(() => expect(patches(coreHttp)).toEqual([{ options: { ...defaults, effort: 'medium' } }]))
  })

  it('hides Effort while Thinking is off', async () => {
    show({
      thinking: { mode: 'toggle', efforts: lmh },
      options: { ...defaults, thinking: false }
    })
    const dialog = await open()

    await waitFor(() => expect(within(dialog).getByRole('switch', { name: 'Thinking' })).not.toBeChecked())
    expect(within(dialog).queryByRole('button', { name: /^Effort/ })).not.toBeInTheDocument()
  })

  it('patches the Style', async () => {
    const { coreHttp } = show({ options: defaults })
    const dialog = await open()
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Style: Model defaults' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Creative/ }))

    await waitFor(() => expect(patches(coreHttp)).toEqual([{ options: { ...defaults, preset: 'creative' } }]))
  })

  it('shows a message when core refuses the change', async () => {
    const { coreHttp } = show({ options: defaults })
    coreHttp.respond('PATCH', '/api/chats/c1', () => ({
      status: 400,
      body: { error: 'invalid_options', message: 'no' }
    }))
    const dialog = await open()

    await pick(dialog, 'Style: Model defaults', /Precise/)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't save. Try again.")
  })

  it.each([
    ['default', 'Style: Model defaults'],
    ['custom', 'Style: Custom']
  ] as const)('calls onCustom from Custom and patches nothing when the preset is %s', async (preset, row) => {
    const onCustom = vi.fn()
    const { coreHttp } = show({ options: { ...defaults, preset }, onCustom })
    const dialog = await open()

    await pick(dialog, row, /Custom/)

    expect(onCustom).toHaveBeenCalledTimes(1)
    expect(patches(coreHttp)).toEqual([])
    await waitFor(() => expect(screen.queryByRole('menuitemradio', { name: /Custom/ })).toBeNull())
  })

  it('picking Precise on a custom chat keeps the sampling', async () => {
    const sampling = { temperature: 0.4 }
    const { coreHttp } = show({ options: { ...defaults, preset: 'custom', sampling } })
    const dialog = await open()

    await pick(dialog, 'Style: Custom', /Precise/)

    await waitFor(() =>
      expect(patches(coreHttp)).toEqual([{ options: { ...defaults, preset: 'precise', sampling } }])
    )
  })

  it('keeps a new chat’s change in storage and sends no request', async () => {
    const { coreHttp, platform } = show({ chatId: undefined })
    const dialog = await open()

    await pick(dialog, 'Style: Model defaults', /Precise/)

    await waitFor(() =>
      expect(JSON.parse(platform.storage.values.get('chat.options:new') ?? 'null')).toEqual({
        ...defaults,
        preset: 'precise',
        search: true
      })
    )
    expect(coreWrites(coreHttp)).toEqual([])
  })
})

function PresetReader(): React.JSX.Element {
  return <p>Preset: {useChatOptions(undefined).options.preset}</p>
}

describe('useChatOptions on a new chat', () => {
  it('shows a change made through one component in another', async () => {
    renderWithStore(
      <>
        <PresetReader />
        <Harness chatId={undefined} model="m" />
      </>,
      {},
      { models: [model('m')] }
    )
    expect(await screen.findByText('Preset: default')).toBeInTheDocument()

    const dialog = await open()
    await pick(dialog, 'Style: Model defaults', /Precise/)

    expect(await screen.findByText('Preset: precise')).toBeInTheDocument()
  })
})
