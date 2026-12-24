// @vitest-environment node
import { expect, it } from 'vitest'
import { createPopupTurn, type PopupTurn } from '../../../src/main/browser/popupTurn'

/** A turn with a clock the test moves. */
function setup(): { turn: PopupTurn; wait(ms: number): void } {
  let time = 5000
  return { turn: createPopupTurn(() => time), wait: (ms) => void (time += ms) }
}

/** How many of 20 tries get a window. */
const opened = (turn: PopupTurn): number =>
  Array.from({ length: 20 }, () => turn.take()).filter(Boolean).length

it('gives none without input', () => {
  expect(opened(setup().turn)).toBe(0)
})

it.each(['mouseDown', 'rawKeyDown', 'gestureTap'])('gives one for a %s', (type) => {
  const { turn } = setup()
  turn.input(type)
  expect(opened(turn)).toBe(1)
})

it.each(['mouseMove', 'mouseWheel', 'mouseUp', 'keyUp'])('gives none for a %s', (type) => {
  const { turn } = setup()
  turn.input(type)
  expect(opened(turn)).toBe(0)
})

it.each([
  [999, 1],
  [1001, 0]
])('after %i ms it gives %i', (ms, count) => {
  const { turn, wait } = setup()
  turn.input('mouseDown')
  wait(ms)
  expect(opened(turn)).toBe(count)
})

it('starts the second anew at the release of a press held for 5 s', () => {
  const { turn, wait } = setup()
  turn.input('mouseDown')
  wait(5000)
  expect(turn.take()).toBe(false)

  turn.input('mouseUp')
  wait(999)
  expect(opened(turn)).toBe(1)
})

it('does not renew a used turn at the release', () => {
  const { turn } = setup()
  turn.input('mouseDown')
  expect(turn.take()).toBe(true)

  turn.input('mouseUp')
  expect(opened(turn)).toBe(0)
})

it('does not renew an old turn at a release that has no press', () => {
  const { turn, wait } = setup()
  turn.input('mouseDown')
  turn.input('mouseUp')
  wait(5000)

  turn.input('mouseUp')
  expect(opened(turn)).toBe(0)
})
