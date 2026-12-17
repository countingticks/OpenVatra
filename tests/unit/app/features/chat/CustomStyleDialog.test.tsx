import { useState } from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ChatOptions, ModelSampling, Thinking } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { CustomStyleDialog } from '@app/features/chat/CustomStyleDialog'
import { coreWrites } from '../../../fakeCoreHttp'
import { renderWithStore } from '../../../renderWithStore'

const defaults: ChatOptions = { thinking: true, effort: 'medium', preset: 'default', instructions: '' }

function Harness({ chatId }: { chatId: string | undefined }): React.JSX.Element {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button onClick={() => setOpen(true)}>Reopen</button>
      <CustomStyleDialog chatId={chatId} model="m" open={open} onOpenChange={setOpen} />
    </>
  )
}

const model = (thinking?: Thinking, sampling?: ModelSampling): ModelInfo => ({
  id: 'm',
  state: 'stopped',
  busy: false,
  sizeBytes: 1024 ** 3,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: 'm',
  quant: null,
  tags: [],
  memory: null,
  thinking,
  sampling
})

const toggle: Thinking = { mode: 'toggle', efforts: [] }
const qwen: ModelSampling = {
  thinking: { temperature: 0.6, topK: 20, topP: 0.95, minP: 0 },
  noThinking: { temperature: 0.7 }
}

function show(
  options: ChatOptions = defaults,
  chatId: string | null = 'c1',
  models: ModelInfo[] = [model()]
): ReturnType<typeof renderWithStore> {
  const rendered = renderWithStore(<Harness chatId={chatId ?? undefined} />, {}, { models })
  rendered.coreHttp.answer('/api/chats/c1', {
    seq: 0,
    chat: { id: 'c1', title: 'Hello', titleSource: 'auto', model: 'm', updatedAt: 0, options }
  })
  rendered.coreHttp.respond('PATCH', '/api/chats/c1', () => ({ status: 200, body: { seq: 1, chat: {} } }))
  return rendered
}

const patches = (http: ReturnType<typeof renderWithStore>['coreHttp']): unknown[] =>
  coreWrites(http)
    .filter((write) => write.method === 'PATCH')
    .map((write) => write.body)

// The thumbs mount a moment after the dialog does.
async function dialog(): Promise<HTMLElement> {
  const box = await screen.findByRole('dialog', { name: 'Custom style' })
  await screen.findByRole('slider', { name: 'Temperature' })
  return box
}
const slider = (name: string): HTMLElement => screen.getByRole('slider', { name })
const click = (name: string): boolean => fireEvent.click(screen.getByRole('button', { name }))
const gone = async (): Promise<void> => {
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Custom style' })).not.toBeInTheDocument())
}

describe('CustomStyleDialog', () => {
  it('shows the default numbers of a chat with no sampling, with nothing to reset', async () => {
    show()
    const box = await dialog()

    expect(within(box).getAllByRole('slider')).toHaveLength(6)
    for (const text of ['0.80', '0.95', '0.05', '40', '1.00', 'No limit']) {
      expect(within(box).getByText(text)).toBeInTheDocument()
    }
    expect(slider('Temperature')).toHaveAttribute('aria-valuetext', '0.80, default')
    for (const reset of within(box).getAllByRole('button', { name: /^Reset (?!all)/ })) {
      expect(reset).toBeDisabled()
    }
    expect(within(box).getByRole('button', { name: 'Reset all' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('saves a moved slider as the custom preset, keeping the other options, and closes', async () => {
    const { coreHttp } = show({ ...defaults, effort: 'high', instructions: 'Be brief' })
    await dialog()

    fireEvent.change(slider('Temperature'), { target: { value: '0.4' } })
    expect(slider('Temperature')).toHaveAttribute('aria-valuetext', '0.40')
    expect(await screen.findByText('0.40')).toBeInTheDocument()
    click('Save')

    await waitFor(() =>
      expect(patches(coreHttp)).toEqual([
        {
          options: {
            ...defaults,
            effort: 'high',
            instructions: 'Be brief',
            preset: 'custom',
            sampling: { temperature: 0.4 }
          }
        }
      ])
    )
    await gone()
  })

  it('leaves out a slider that was reset', async () => {
    const { coreHttp } = show({ ...defaults, preset: 'custom', sampling: { temperature: 0.4, topK: 10 } })
    await dialog()

    fireEvent.click(await screen.findByRole('button', { name: 'Reset Temperature' }))
    click('Save')

    await waitFor(() =>
      expect(patches(coreHttp)).toEqual([
        { options: { ...defaults, preset: 'custom', sampling: { topK: 10 } } }
      ])
    )
  })

  it('saves no sampling when nothing is set, and Reset all unsets everything', async () => {
    const { coreHttp } = show({ ...defaults, preset: 'custom', sampling: { temperature: 0.4, seed: 7 } })
    await dialog()

    click('Reset all')
    expect(screen.getByRole('textbox', { name: 'Seed' })).toHaveValue('')
    click('Save')

    await waitFor(() => expect(patches(coreHttp)).toEqual([{ options: { ...defaults, preset: 'custom' } }]))
  })

  it('is not set any more when a slider is moved back to its default, and saves nothing for it', async () => {
    const { coreHttp } = show()
    await dialog()
    const reset = screen.getByRole('button', { name: 'Reset Temperature' })

    fireEvent.change(slider('Temperature'), { target: { value: '0.4' } })
    expect(reset).toBeEnabled()
    fireEvent.change(slider('Temperature'), { target: { value: '0.8' } })

    expect(reset).toBeDisabled()
    expect(slider('Temperature')).toHaveAttribute('aria-valuetext', '0.80, default')
    click('Save')
    await waitFor(() => expect(patches(coreHttp)).toEqual([{ options: { ...defaults, preset: 'custom' } }]))
  })

  it("starts every slider from the model's defaults, with nothing to reset", async () => {
    show(defaults, 'c1', [model(toggle, qwen)])
    const box = await dialog()

    await waitFor(() => expect(slider('Temperature')).toHaveAttribute('aria-valuetext', '0.60, default'))
    for (const text of ['0.60', '20', '0.95', '0.00', '1.00']) {
      expect(await within(box).findByText(text)).toBeInTheDocument()
    }
    for (const reset of within(box).getAllByRole('button', { name: /^Reset (?!all)/ })) {
      expect(reset).toBeDisabled()
    }
  })

  it("is unset again when moved back to the model's temperature, and saves no temperature", async () => {
    const { coreHttp } = show(defaults, 'c1', [model(toggle, qwen)])
    await dialog()
    await waitFor(() => expect(slider('Temperature')).toHaveAttribute('aria-valuetext', '0.60, default'))
    const reset = screen.getByRole('button', { name: 'Reset Temperature' })

    fireEvent.change(slider('Temperature'), { target: { value: '0.7' } })
    expect(reset).toBeEnabled()
    fireEvent.change(slider('Temperature'), { target: { value: '0.6' } })

    expect(reset).toBeDisabled()
    click('Save')
    await waitFor(() => expect(patches(coreHttp)).toEqual([{ options: { ...defaults, preset: 'custom' } }]))
  })

  it("starts from the model's NoThinking set when the chat has Thinking off", async () => {
    show({ ...defaults, thinking: false }, 'c1', [model(toggle, qwen)])
    await dialog()

    await waitFor(() => expect(slider('Temperature')).toHaveAttribute('aria-valuetext', '0.70, default'))
    expect(await screen.findByText('0.70')).toBeInTheDocument()
  })

  it('keeps the focus in the row after its Reset', async () => {
    show({ ...defaults, preset: 'custom', sampling: { temperature: 0.4, seed: 7 } })
    await dialog()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reset Seed' })).toBeEnabled())

    click('Reset Temperature')
    expect(slider('Temperature')).toHaveFocus()
    click('Reset Seed')
    expect(screen.getByRole('textbox', { name: 'Seed' })).toHaveFocus()
    expect(screen.getByRole('textbox', { name: 'Seed' })).toHaveValue('')
  })

  it('sets Longest answer in doublings, with no limit at the end', async () => {
    const { coreHttp } = show()
    await dialog()

    fireEvent.change(slider('Longest answer'), { target: { value: '8' } })
    expect(screen.getByText('No limit')).toBeInTheDocument()
    fireEvent.change(slider('Longest answer'), { target: { value: '4' } })
    expect(await screen.findByText('4,096 tokens')).toBeInTheDocument()
    expect(slider('Longest answer')).toHaveAttribute('aria-valuetext', '4,096 tokens')
    click('Save')

    await waitFor(() =>
      expect(patches(coreHttp)).toEqual([
        { options: { ...defaults, preset: 'custom', sampling: { maxTokens: 4096 } } }
      ])
    )
  })

  it('keeps a saved Longest answer that is between two stops', async () => {
    const sampling = { maxTokens: 3000 }
    const { coreHttp } = show({ ...defaults, preset: 'custom', sampling })
    await dialog()

    expect(await screen.findByText('3,000 tokens')).toBeInTheDocument()
    fireEvent.change(slider('Top K'), { target: { value: '10' } })
    click('Save')

    await waitFor(() =>
      expect(patches(coreHttp)).toEqual([
        { options: { ...defaults, preset: 'custom', sampling: { topK: 10, maxTokens: 3000 } } }
      ])
    )
  })

  it('takes only a whole number in range as the Seed', async () => {
    show()
    await dialog()
    const box = screen.getByRole('textbox', { name: 'Seed' })

    fireEvent.change(box, { target: { value: '4294967295' } })
    for (const value of ['4294967296', '-1', '1.5', 'abc']) fireEvent.change(box, { target: { value } })

    expect(box).toHaveValue('4294967295')
  })

  it('sends a Seed of 0 as 0', async () => {
    const { coreHttp } = show()
    await dialog()

    fireEvent.change(screen.getByRole('textbox', { name: 'Seed' }), { target: { value: '0' } })
    click('Save')

    await waitFor(() =>
      expect(patches(coreHttp)).toEqual([
        { options: { ...defaults, preset: 'custom', sampling: { seed: 0 } } }
      ])
    )
  })

  it('discards on Cancel and starts from the stored values when reopened', async () => {
    const { coreHttp } = show({ ...defaults, preset: 'custom', sampling: { topK: 10 } })
    await dialog()

    fireEvent.change(slider('Top K'), { target: { value: '99' } })
    click('Cancel')
    await gone()
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))

    await dialog()
    expect(slider('Top K')).toHaveValue('10')
    expect(patches(coreHttp)).toEqual([])
  })

  it('stays open with an alert when core refuses the save', async () => {
    const { coreHttp } = show()
    coreHttp.respond('PATCH', '/api/chats/c1', () => ({
      status: 400,
      body: { error: 'invalid_options', message: 'no' }
    }))
    await dialog()

    click('Save')

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save. Try again.")
    expect(screen.getByRole('dialog', { name: 'Custom style' })).toBeInTheDocument()

    coreHttp.respond('PATCH', '/api/chats/c1', () => ({ status: 200, body: { seq: 1, chat: {} } }))
    click('Save')

    await gone()
  })

  it('keeps a new chat in storage and sends nothing', async () => {
    const { coreHttp, platform } = show(defaults, null)
    await dialog()

    fireEvent.change(slider('Top P'), { target: { value: '0.9' } })
    click('Save')

    await gone()
    expect(JSON.parse(platform.storage.values.get('chat.options:new') ?? 'null')).toMatchObject({
      preset: 'custom',
      sampling: { topP: 0.9 }
    })
    expect(coreWrites(coreHttp)).toEqual([])
  })
})
