import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '@app/core/types'
import { installedOrder } from '@app/features/models/installedModels'

const model = (name: string, kind: ModelInfo['kind'], state: ModelInfo['state'] = 'stopped'): ModelInfo => ({
  id: `${name}.gguf`,
  state,
  busy: false,
  sizeBytes: 1,
  kind,
  context: null,
  maxContext: null,
  moe: false,
  name,
  quant: null,
  tags: [],
  memory: null
})

const order = (models: ModelInfo[]): string[] => installedOrder(models).map((entry) => entry.name)

describe('installedOrder', () => {
  it('puts the loaded chat model first, then chat, loaded embedding, embedding and unreadable files', () => {
    expect(
      order([
        model('broken.gguf', 'unreadable'),
        model('a-embed', 'embedding'),
        model('alpha', 'chat'),
        model('nomic', 'embedding', 'ready'),
        model('Qwen', 'chat', 'ready')
      ])
    ).toEqual(['Qwen', 'alpha', 'nomic', 'a-embed', 'broken.gguf'])
  })

  it('also puts a chat model that is loading first', () => {
    expect(order([model('alpha', 'chat'), model('Zeta', 'chat', 'loading')])).toEqual(['Zeta', 'alpha'])
  })

  it('counts a loading embedding model as loaded, and compares names without case', () => {
    expect(
      order([
        model('b-embed', 'embedding'),
        model('Beta', 'chat'),
        model('alpha', 'chat'),
        model('c', 'embedding', 'loading')
      ])
    ).toEqual(['alpha', 'Beta', 'c', 'b-embed'])
  })
})
