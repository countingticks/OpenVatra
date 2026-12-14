import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Choice } from '@app/core/generated'
import { ModelMemory } from '@app/features/models/ModelMemory'
import { exampleConnection, exampleHardware, renderWithStore } from '../../../renderWithStore'

const gib = 1024 ** 3
const ready = { status: 'ready', port: 1234, version: '1', connection: exampleConnection } as const

const fits: Choice = {
  capped: false,
  context: 32768,
  fit: 'fits',
  placement: 'gpu',
  ramBytes: gib,
  source: 'estimate',
  tokensPerSecond: 43.4,
  vramBytes: 8 * gib
}

describe('ModelMemory', () => {
  it('shows the amount and says it in words for assistive technology', async () => {
    const { container } = renderWithStore(
      <ModelMemory choice={fits} problem={undefined} />,
      {},
      { coreState: ready }
    )

    await waitFor(() => expect(container).toHaveTextContent('8.0 of 12 GB · ~43 tok/s'))
    expect(screen.getByText('8.0 GB of 12 GB of graphics memory · ~43 tok/s')).toHaveAttribute(
      'aria-live',
      'polite'
    )
  })

  it('shows a failed request as "Can\'t be estimated", titled with the reason', async () => {
    renderWithStore(
      <ModelMemory choice={fits} problem="The models service is not running" />,
      {},
      { coreState: ready }
    )

    expect(await screen.findByTitle('The models service is not running')).toHaveTextContent(
      "Can't be estimated"
    )
  })

  it('draws no line without a graphics card', async () => {
    const { container } = renderWithStore(
      <ModelMemory choice={fits} problem={undefined} />,
      {},
      { coreState: ready, setup: { hardware: { ...exampleHardware, gpu: null } } }
    )

    await waitFor(() => expect(container).toHaveTextContent('1.0 of 32 GB RAM'))
    expect(container.querySelector('.h-1')).toBeNull()
  })
})
