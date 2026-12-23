// The chat's part in the side panel's slide. The panel is moved by the compositor, so what resizes with the page's own
// frames trails behind it: the chat's scrollbar stood off the panel's edge. So while the panel slides, the chat keeps the
// layout it has without the panel, and the compositor moves what is in it (`data-glide`) to and from its place beside it.

import { keepingPlace } from '@app/ui/keepingPlace'

/** What of the chat moves when its width changes: its column, the message box, the scrollbar. */
const gliding = '[data-glide]'

interface Glide {
  /** Each element with how far it moves for the panel's room, in px. */
  shifts: Map<HTMLElement, number>
  animations: Animation[]
}

const glides = new WeakMap<HTMLElement, Glide>()

const offsetNow = (element: HTMLElement): number =>
  new DOMMatrixReadOnly(getComputedStyle(element).transform).m41

/**
 * Starts it as `section`, the panel's column, was told to make or give up `width` px of room for its `sheet`. In a narrow
 * window the chat's text wraps anew: closing, it does so at once, under the panel that leaves; opening, the column eases
 * its width as ever, as the panel lies over what trails behind.
 */
export function startGlide(section: HTMLElement, sheet: HTMLElement, opening: boolean, width: number): void {
  // Not in jsdom.
  if (typeof sheet.getAnimations !== 'function') return
  // Asking also starts the transitions, from where everything is now.
  const slide = sheet
    .getAnimations()
    .find((animation) => (animation as Partial<CSSTransition>).transitionProperty === 'transform')
  const timing = slide?.effect?.getComputedTiming()
  const easing = slide?.effect?.getTiming().easing
  const running = glides.get(section)
  if (!timing) return endGlide(section)

  const conversation = section.parentElement?.querySelector<HTMLElement>('[role="log"]') ?? null
  const shifts =
    running?.shifts ??
    keepingPlace(conversation, () => (opening ? shiftsTo(section, width) : shiftsFrom(section)))
  if (shifts === null) return
  const from = new Map(
    Array.from(shifts, ([element, shift]) => [element, running ? offsetNow(element) : opening ? 0 : shift])
  )
  running?.animations.forEach((animation) => animation.cancel())
  const animations = Array.from(shifts, ([element, shift]) =>
    element.animate(
      { transform: [`translateX(${from.get(element)}px)`, `translateX(${opening ? shift : 0}px)`] },
      { duration: Number(timing.duration), easing, fill: 'both' }
    )
  )
  const glide = { shifts, animations }
  glides.set(section, glide)
  void Promise.all(animations.map(({ finished }) => finished)).then(
    () => {
      if (glides.get(section) === glide) endGlide(section)
    },
    // Cancelled: another took over, or it was ended.
    () => undefined
  )
}

/** Gives the chat its real width; everything is where it was moved to. */
export function endGlide(section: HTMLElement): void {
  const glide = glides.get(section)
  if (!glide) return
  glides.delete(section)
  section.style.width = ''
  glide.animations.forEach((animation) => animation.cancel())
  // Read, so that the width is there before it can ease again.
  void section.offsetWidth
  section.style.transition = ''
}

const elementsBeside = (section: HTMLElement): HTMLElement[] =>
  Array.from(section.parentElement?.querySelectorAll<HTMLElement>(gliding) ?? [])

const rectsOf = (elements: readonly HTMLElement[]): DOMRect[] =>
  elements.map((element) => element.getBoundingClientRect())

/** Closing: gives the chat all the room, and says how far each element was from its place there. */
function shiftsFrom(section: HTMLElement): Map<HTMLElement, number> {
  const elements = elementsBeside(section)
  const beside = rectsOf(elements)
  section.style.transition = 'none'
  section.style.width = '0px'
  const alone = rectsOf(elements)
  return new Map(elements.map((element, at) => [element, beside[at].left - alone[at].left]))
}

/**
 * Opening: keeps all the room for the chat, and says how far each element has to go. Null, with nothing changed, if the
 * panel makes one narrower.
 */
function shiftsTo(section: HTMLElement, width: number): Map<HTMLElement, number> | null {
  const elements = elementsBeside(section)
  const now = getComputedStyle(section).width
  section.style.transition = 'none'
  section.style.width = `${width}px`
  const beside = rectsOf(elements)
  section.style.width = '0px'
  const alone = rectsOf(elements)
  if (elements.every((_, at) => Math.abs(beside[at].width - alone[at].width) < 1)) {
    return new Map(elements.map((element, at) => [element, beside[at].left - alone[at].left]))
  }
  // From where it is, it eases again.
  section.style.width = now
  void section.offsetWidth
  section.style.transition = ''
  section.style.width = ''
  return null
}
