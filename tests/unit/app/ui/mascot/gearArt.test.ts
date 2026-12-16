import { describe, expect, it } from 'vitest'
import { pictureOf, type GearName } from '@app/ui/mascot/gearArt'

describe('pictureOf', () => {
  it.each<[GearName, number, number, number]>([
    ['chute', 26, 20, 206],
    ['balloon', 24, 36, 416],
    ['basket', 14, 5, 68],
    ['rocket', 11, 20, 147],
    ['board', 18, 4, 26],
    ['plane', 26, 10, 104],
    ['match', 4, 16, 36]
  ])('%s is %i×%i with %i filled pixels', (name, width, height, filled) => {
    const picture = pictureOf(name)

    expect(picture.width).toBe(width)
    expect(picture.height).toBe(height)
    expect(picture.pixels).toHaveLength(width * height)
    expect(picture.pixels.filter((pixel) => pixel !== null)).toHaveLength(filled)
  })

  it('is the same object every time', () => {
    expect(pictureOf('chute')).toBe(pictureOf('chute'))
  })
})
