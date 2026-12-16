import { describe, expect, it, vi } from 'vitest'
import { composeFrame, withEyes, type Frame } from '@app/ui/mascot/animation'
import { loadAnimation, type Clip } from '@app/ui/mascot/loadAnimation'
import { createPlayer, type Player } from '@app/ui/mascot/player'

/** The picture a frame stands for: 16×16 RGBA, `.` transparent. */
function picture(clip: Clip, frame: Frame): number[] {
  const { palette } = loadAnimation(clip)
  return frame.flatMap((row) =>
    [...row].flatMap((key) => {
      const color = palette[key]
      if (!color) return [0, 0, 0, 0]
      return [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)).concat(255)
    })
  )
}

const pixel = (player: Player, x: number, y: number): number[] => [
  ...player.pixels.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)
]

/** Blends until the picture is exact. */
function settle(player: Player): void {
  for (let i = 0; i < 500 && player.blend(50); i++);
  expect(player.blend(50)).toBe(false)
}

function ticks(player: Player, count: number): void {
  for (let i = 0; i < count; i++) player.tick()
}

/** The first pixel that is transparent in idle's frame 0 and a colour in frame 1. */
function appearingPixel(): { x: number; y: number; color: number[] } {
  const idle = loadAnimation('idle')
  const first = composeFrame(idle, 0)
  const second = composeFrame(idle, 1)
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if (first[y][x] === '.' && second[y][x] !== '.') {
        return { x, y, color: picture('idle', second).slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 3) }
      }
    }
  }
  throw new Error('idle frames 0 and 1 have no appearing pixel')
}

const eyes = (player: Player): number[] =>
  [9, 10, 11, 12].flatMap((y) => [...player.pixels.slice((y * 16 + 5) * 4, (y * 16 + 12) * 4)])

describe('createPlayer', () => {
  it('starts on idle’s first frame, already whole', () => {
    const player = createPlayer('idle')

    expect([...player.pixels]).toEqual(picture('idle', composeFrame(loadAnimation('idle'), 0)))
    expect(player.blend(16)).toBe(false)
  })

  it('fades a new pixel in over about 38 ms steps, in the palette’s colour', () => {
    const { x, y, color } = appearingPixel()
    const player = createPlayer('idle')
    player.tick()

    player.blend(50)
    player.blend(50)

    const [r, g, b, a] = pixel(player, x, y)
    expect(a).toBeGreaterThanOrEqual(159)
    expect(a).toBeLessThanOrEqual(163)
    expect(Math.abs(r - color[0])).toBeLessThanOrEqual(2)
    expect(Math.abs(g - color[1])).toBeLessThanOrEqual(2)
    expect(Math.abs(b - color[2])).toBeLessThanOrEqual(2)
  })

  it('blends faster once the 380 ms after a change have passed', () => {
    const { x, y } = appearingPixel()
    const player = createPlayer('idle')
    for (let i = 0; i < 8; i++) player.blend(50)
    player.tick()

    player.blend(38)

    expect(Math.abs(pixel(player, x, y)[3] - 161)).toBeLessThanOrEqual(2)
  })

  it('goes on blending until the exact frame, then says it has nothing to draw', () => {
    const player = createPlayer('idle')
    player.tick()

    expect(player.blend(50)).toBe(true)
    settle(player)

    expect([...player.pixels]).toEqual(picture('idle', composeFrame(loadAnimation('idle'), 1)))
  })

  it('plays success once, then hands over to idle and tells the listener once', () => {
    const player = createPlayer('success')
    const listener = vi.fn()
    player.subscribe(listener)

    ticks(player, 19)
    expect(player.clip).toBe('success')
    expect(player.oneShot).toBe(true)
    expect(listener).not.toHaveBeenCalled()

    player.tick()
    expect(player.clip).toBe('idle')
    expect(player.oneShot).toBe(false)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('plays ready for a loading prompt at 100%, then idle, and does not replay it', () => {
    const player = createPlayer('loading', 0.5)

    player.show('loading', 1)
    expect(player.clip).toBe('ready')

    ticks(player, 3)
    expect(player.clip).toBe('ready')
    player.tick()
    expect(player.clip).toBe('idle')

    player.show('loading', 1)
    expect(player.clip).toBe('idle')
  })

  it('starts fast asleep when asked, and a later show of idle plays idle', () => {
    const sleeping = loadAnimation('sleeping')
    const player = createPlayer('idle', undefined, { asleep: true })

    expect(player.clip).toBe('sleeping')
    expect([...player.pixels]).toEqual(picture('sleeping', composeFrame(sleeping, sleeping.intro.length)))

    player.show('idle')

    expect(player.clip).toBe('idle')
  })

  describe('the burst between loading and the answer', () => {
    it.each(['thinking', 'streaming'] as const)('plays ready for 4 ticks, then %s', (state) => {
      const player = createPlayer('loading')

      player.show(state)
      expect(player.clip).toBe('ready')
      ticks(player, 3)
      expect(player.clip).toBe('ready')
      player.tick()

      expect(player.clip).toBe(state)
    })

    it('ends on the last state asked for while the burst plays', () => {
      const player = createPlayer('loading', 0.4)

      player.show('thinking')
      player.show('streaming')
      expect(player.clip).toBe('ready')
      ticks(player, 4)

      expect(player.clip).toBe('streaming')
    })

    it.each(['idle', 'error'] as const)('goes from loading to %s at once', (state) => {
      const player = createPlayer('loading')

      player.show(state)

      expect(player.clip).toBe(state)
    })

    it('goes from loading with progress to thinking with the burst, too', () => {
      const player = createPlayer('loading', 0.5)

      player.show('thinking')

      expect(player.clip).toBe('ready')
    })

    it('has no burst when nothing may move', () => {
      const player = createPlayer('loading', undefined, { still: true })

      player.show('thinking')

      expect(player.clip).toBe('thinking')
    })

    it('does not restart when the progress shows up', () => {
      const player = createPlayer('loading')
      ticks(player, 5)
      player.show('loading', 0.3)
      ticks(player, 1)
      settle(player)
      const same = createPlayer('loading', 0.3)
      ticks(same, 6)
      settle(same)
      const restarted = createPlayer('loading', 0.3)
      ticks(restarted, 1)
      settle(restarted)

      expect([...player.pixels]).toEqual([...same.pixels])
      expect([...player.pixels]).not.toEqual([...restarted.pixels])
    })

    it('plays the other clips at once while ready plays', () => {
      const player = createPlayer('loading')
      player.show('thinking')

      player.show('error')

      expect(player.clip).toBe('error')
    })
  })

  describe('lookAt', () => {
    const ink = loadAnimation('idle').palette.K
    const dark = (player: Player, x: number): boolean =>
      [10, 11].every(
        (y) =>
          pixel(player, x, y).join() ===
          [1, 3, 5]
            .map((at) => parseInt(ink.slice(at, at + 2), 16))
            .concat(255)
            .join()
      )

    it('moves the open eyes one pixel on idle', () => {
      const player = createPlayer('idle', undefined, { random: () => 0.9999 })

      player.lookAt([1, 0])
      player.tick()
      settle(player)

      expect([6, 10].map((x) => dark(player, x))).toEqual([false, false])
      expect([7, 11].map((x) => dark(player, x))).toEqual([true, true])
    })

    it('changes nothing on thinking', () => {
      const looking = createPlayer('thinking')
      const ahead = createPlayer('thinking')

      looking.lookAt([1, 0])
      ticks(looking, 2)
      ticks(ahead, 2)
      settle(looking)
      settle(ahead)

      expect([...looking.pixels]).toEqual([...ahead.pixels])
    })
  })

  describe('cheer', () => {
    it('plays success over idle and returns to idle after 20 ticks', () => {
      const player = createPlayer('idle')
      const listener = vi.fn()
      player.subscribe(listener)

      player.cheer()
      expect(player.clip).toBe('success')
      expect(listener).toHaveBeenCalledTimes(1)
      ticks(player, 19)
      expect(player.clip).toBe('success')
      player.tick()

      expect(player.clip).toBe('idle')
    })

    it('does not restart when asked twice', () => {
      const player = createPlayer('idle')
      player.cheer()
      ticks(player, 10)

      player.cheer()
      ticks(player, 10)

      expect(player.clip).toBe('idle')
    })

    it('keeps success when idle is asked for from error, then returns to idle', () => {
      const player = createPlayer('error')
      player.cheer()

      player.show('idle')
      expect(player.clip).toBe('success')
      ticks(player, 20)

      expect(player.clip).toBe('idle')
    })

    it('plays another state at once', () => {
      const player = createPlayer('idle')
      player.cheer()

      player.show('thinking')

      expect(player.clip).toBe('thinking')
    })

    it('holds the happy picture for its 2 s when nothing may move', () => {
      const player = createPlayer('idle', undefined, { still: true })

      player.cheer()
      expect([...player.pixels]).toEqual(picture('success', composeFrame(loadAnimation('success'), 0)))
      ticks(player, 19)
      expect(player.clip).toBe('success')
      player.tick()

      expect(player.clip).toBe('idle')
    })
  })

  it('keeps the tick when only the progress changes, and lights more of the line', () => {
    const loading = loadAnimation('loading')
    const row = loading.progress?.row ?? 15
    // Lit embers are brighter than unlit ones.
    const lit = (player: Player): number =>
      [...Array(16).keys()].reduce(
        (sum, x) =>
          sum +
          pixel(player, x, row)
            .slice(0, 3)
            .reduce((a, b) => a + b, 0),
        0
      )
    const player = createPlayer('loading', 0.1)
    ticks(player, 3)
    settle(player)
    const before = lit(player)

    player.show('loading', 0.9)
    settle(player)

    expect(lit(player)).toBeGreaterThan(before)
    expect([...player.pixels]).toEqual(picture('loading', composeFrame(loading, 3, { progress: 0.9 })))
  })

  it('blinks: with the earliest random the eyes close at tick 60 and are open again at 63', () => {
    const player = createPlayer('idle', undefined, { random: () => 0 })
    ticks(player, 59)
    settle(player)
    const open = eyes(player)

    player.tick()
    settle(player)
    expect(eyes(player)).not.toEqual(open)

    ticks(player, 3)
    settle(player)
    expect(eyes(player)).toEqual(open)
  })

  describe('when nothing may move', () => {
    it('shows a state’s frame at once, never moves with ticks, but still takes progress', () => {
      const player = createPlayer('idle', undefined, { still: true })
      const first = [...player.pixels]

      ticks(player, 100)
      expect([...player.pixels]).toEqual(first)
      expect(player.blend(50)).toBe(false)

      player.show('error')
      expect([...player.pixels]).toEqual(picture('error', composeFrame(loadAnimation('error'), 10)))

      player.show('loading', 0.1)
      const low = [...player.pixels]
      player.show('loading', 0.9)
      expect([...player.pixels]).not.toEqual(low)
    })

    it('still hands a one-shot over after its length', () => {
      const player = createPlayer('success', undefined, { still: true })

      ticks(player, 19)
      expect(player.clip).toBe('success')
      player.tick()

      expect(player.clip).toBe('idle')
      expect([...player.pixels]).toEqual(picture('idle', composeFrame(loadAnimation('idle'), 0)))
    })

    it('goes on from the clip’s start when movement is allowed again', () => {
      const player = createPlayer('success', undefined, { still: true })
      ticks(player, 5)

      player.setStill(false)
      ticks(player, 19)

      expect(player.clip).toBe('success')
    })
  })
})

describe('setFace', () => {
  const whole = { shut: false, lean: 0, gone: 0, rise: 1 } as const
  const alpha = (player: Player, rows: number[]): number[] =>
    rows.flatMap((y) => Array.from({ length: 16 }, (_, x) => pixel(player, x, y)[3]))

  it('blends to an empty picture when everything is gone', () => {
    const player = createPlayer('idle', undefined, { random: () => 0.9999 })

    player.setFace({ ...whole, gone: 1.01 })
    settle(player)

    expect(alpha(player, [...Array(16).keys()]).every((a) => a === 0)).toBe(true)
  })

  it('shows nothing in the upper rows while it is only half lit', () => {
    const player = createPlayer('idle', undefined, { random: () => 0.9999 })

    player.setFace({ ...whole, rise: 0.5 })
    settle(player)

    expect(alpha(player, [0, 1, 2, 3, 4, 5, 6, 7]).every((a) => a === 0)).toBe(true)
    expect(alpha(player, [8, 9, 10, 11, 12, 13, 14, 15]).some((a) => a > 0)).toBe(true)
  })

  it('shuts the eyes like the middle of the blink', () => {
    const player = createPlayer('idle', undefined, { random: () => 0.9999 })
    const idle = loadAnimation('idle')
    const shut = withEyes(composeFrame(idle, 0), idle.blink?.steps[1] ?? [])
    const expected = [9, 10, 11, 12].flatMap((y) =>
      picture('idle', shut).slice((y * 16 + 5) * 4, (y * 16 + 12) * 4)
    )

    player.setFace({ ...whole, shut: true })
    settle(player)

    expect(eyes(player)).toEqual(expected)
  })

  it('changes nothing when the same face is set again', () => {
    const player = createPlayer('idle', undefined, { random: () => 0.9999 })
    player.setFace({ ...whole, lean: 1 })
    settle(player)

    player.setFace({ ...whole, lean: 1 })

    expect(player.blend(50)).toBe(false)
  })
})
