// Gear on the page: one canvas per gear, in the element that moves with Ember while it is worn and behind Ember after it
// left. The pixels are put on the canvas only when the gear's cover changed; the pose is a transform on every frame.
import { inkColors } from './effects'
import type { Gear } from './gears'

export interface GearView {
  /** Makes the page show exactly these, as they are now. */
  draw(gears: readonly Gear[]): void
}

interface Shown {
  canvas: HTMLCanvasElement
  version: number
  worn: boolean | null
  left: string
  top: string
  transform: string
}

export function createGearView(options: { mover: HTMLElement; home: HTMLElement }): GearView {
  const { mover, home } = options
  const shown = new Map<Gear, Shown>()
  const mine = new Set<Element>()

  function make(gear: Gear): Shown {
    const { picture, base } = gear
    const canvas = document.createElement('canvas')
    canvas.width = picture.width
    canvas.height = picture.height
    canvas.setAttribute('aria-hidden', 'true')
    mine.add(canvas)
    const { style } = canvas
    style.position = 'absolute'
    style.width = `${picture.width * base.unit}px`
    style.height = `${picture.height * base.unit}px`
    style.maxWidth = 'none'
    style.imageRendering = 'pixelated'
    style.pointerEvents = 'none'
    style.transformOrigin = `${base.pivotX}px ${base.pivotY}px`
    return { canvas, version: -1, worn: null, left: '', top: '', transform: '' }
  }

  /** Worn: around Ember's canvas, behind it unless `front`. Left: in the home, behind everything that moves. */
  function place(gear: Gear, entry: Shown): void {
    if (entry.worn === gear.worn) return
    entry.worn = gear.worn
    const { canvas } = entry
    if (!gear.worn) {
      home.insertBefore(canvas, mover)
      return
    }
    const ember = Array.from(mover.children).find((child) => !mine.has(child))
    if (!ember) mover.append(canvas)
    else if (gear.front) ember.after(canvas)
    else mover.insertBefore(canvas, ember)
  }

  function paint(gear: Gear, entry: Shown): void {
    entry.version = gear.version
    const context = entry.canvas.getContext('2d')
    if (!context) return
    const { width, height, pixels } = gear.picture
    const image = context.createImageData(width, height)
    for (let i = 0; i < pixels.length; i++) {
      const ink = pixels[i]
      if (!ink) continue
      const [r, g, b] = inkColors[ink]
      image.data[i * 4] = r
      image.data[i * 4 + 1] = g
      image.data[i * 4 + 2] = b
      image.data[i * 4 + 3] = Math.round(255 * gear.cover[i])
    }
    context.putImageData(image, 0, 0)
  }

  return {
    draw(gears) {
      for (const [gear, entry] of shown) {
        if (gears.includes(gear)) continue
        entry.canvas.remove()
        mine.delete(entry.canvas)
        shown.delete(gear)
      }
      for (const gear of gears) {
        let entry = shown.get(gear)
        if (!entry) {
          entry = make(gear)
          shown.set(gear, entry)
        }
        place(gear, entry)
        const { style } = entry.canvas
        const left = `${gear.base.left}px`
        const top = `${gear.base.top}px`
        if (entry.left !== left) style.left = entry.left = left
        if (entry.top !== top) style.top = entry.top = top
        const transform = `translate(${gear.x.toFixed(2)}px, ${gear.y.toFixed(2)}px) rotate(${gear.r.toFixed(2)}deg) scale(${gear.sx.toFixed(3)}, ${gear.sy.toFixed(3)})`
        if (entry.transform !== transform) style.transform = entry.transform = transform
        if (entry.version !== gear.version) paint(gear, entry)
      }
    }
  }
}
