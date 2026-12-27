// Dragging a project up or down by its heading. While it is held a small copy follows the pointer and a line shows where
// it would go, always between projects; the list itself changes only at the drop.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** A drag starts after the pointer moved this far (px); less is a click, which folds. */
const dragAfter = 4
/** This near the list's upper or lower edge the list scrolls, faster the nearer. */
const edge = 32
// It starts further right than the line, which stays in sight beside it.
const copyClass =
  'pointer-events-none absolute right-0 left-8 z-10 flex h-7 items-center rounded-sm bg-sidebar-accent px-2.5 text-[13px] font-medium text-sidebar-accent-foreground opacity-95 shadow-md'
const lineClass = 'pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary'

function part(className: string): HTMLElement {
  const element = document.createElement('div')
  element.className = className
  element.ariaHidden = 'true'
  return element
}

/**
 * Gives the list's onPointerDown. `isProject`: whether a group can be dragged, and another dropped beside it. `onDrop`:
 * the project goes before the other one, or last when that is null.
 */
export function useProjectDrag(
  ref: RefObject<HTMLElement | null>,
  isProject: (id: string) => boolean,
  onDrop: (id: string, before: string | null) => void
): (event: React.PointerEvent) => void {
  const latest = useRef({ isProject, onDrop })
  useLayoutEffect(() => {
    latest.current = { isProject, onDrop }
  })
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  return (event) => {
    const list = ref.current
    if (!list || event.button !== 0 || event.pointerType === 'touch' || !(event.target instanceof Element))
      return
    const heading = event.target.closest<HTMLElement>('[data-heading]')
    const id = heading?.dataset.heading
    if (!heading || id === undefined || !latest.current.isProject(id)) return
    // Its own buttons and the field of a rename keep the pointer to themselves.
    if (event.target.closest('input, [data-actions], button:not([aria-expanded])')) return
    stop.current?.()

    const { pointerId, clientY: startY } = event
    const grip = startY - heading.getBoundingClientRect().top
    let y = startY
    let copy: HTMLElement | null = null
    let line: HTMLElement | null = null
    let frame = 0
    let before: string | null | undefined

    const groups = (): HTMLElement[] =>
      Array.from(list.querySelectorAll<HTMLElement>('[data-group]')).filter((group) =>
        latest.current.isProject(group.dataset.group!)
      )

    /** Puts the copy at the pointer, and the line at the nearest gap between projects. */
    function follow(): void {
      if (!copy || !line) return
      const view = list!.getBoundingClientRect()
      const own = (clientY: number): number => clientY - view.top + list!.scrollTop
      const highest = Math.max(view.top, Math.min(view.bottom - copy.offsetHeight, y - grip))
      copy.style.top = `${own(highest)}px`

      const all = groups()
      const gaps = all.map((group, i) => {
        const { top } = group.getBoundingClientRect()
        // Half way to the group above; the first has none of its own.
        return { at: i === 0 ? top - 2 : top - 5, before: group.dataset.group! as string | null }
      })
      if (all.length > 0) gaps.push({ at: all.at(-1)!.getBoundingClientRect().bottom + 3, before: null })
      const from = all.findIndex((group) => group.dataset.group === id)
      if (from === -1) return
      const to = gaps.reduce(
        (best, gap, i) => (Math.abs(gap.at - y) < Math.abs(gaps[best].at - y) ? i : best),
        0
      )
      // The gaps on both sides of it are its own place.
      before = to === from || to === from + 1 ? undefined : gaps[to].before
      line.hidden = before === undefined
      line.style.top = `${Math.max(0, own(gaps[to].at))}px`
    }

    function scroll(): void {
      frame = requestAnimationFrame(scroll)
      const view = list!.getBoundingClientRect()
      const over = y < view.top + edge ? y - view.top - edge : Math.max(0, y - view.bottom + edge)
      if (over === 0) return
      const was = list!.scrollTop
      list!.scrollTop += Math.max(-edge, Math.min(edge, over)) / 3
      if (list!.scrollTop !== was) follow()
    }

    function onMove(move: PointerEvent): void {
      if (move.pointerId !== pointerId) return
      y = move.clientY
      if (!copy) {
        if (Math.abs(y - startY) < dragAfter) return
        copy = part(copyClass)
        const name = document.createElement('span')
        name.className = 'min-w-0 fade-cut'
        name.textContent = heading!.querySelector('[title]')?.getAttribute('title') ?? ''
        copy.append(name)
        line = part(lineClass)
        list!.append(line, copy)
        list!.style.cursor = 'grabbing'
        const group = heading!.closest<HTMLElement>('[data-group]')
        if (group) group.style.opacity = '0.45'
        // The click that ends the drag then isn't the heading's, which would fold it.
        list!.setPointerCapture(pointerId)
        frame = requestAnimationFrame(scroll)
      }
      follow()
    }

    function end(): void {
      stop.current = null
      cancelAnimationFrame(frame)
      copy?.remove()
      line?.remove()
      list!.style.cursor = ''
      const group = heading!.closest<HTMLElement>('[data-group]')
      if (group) group.style.opacity = ''
      if (list!.hasPointerCapture?.(pointerId)) list!.releasePointerCapture(pointerId)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('blur', end)
      window.removeEventListener('keydown', onKey, true)
    }

    function onUp(up: PointerEvent): void {
      if (up.pointerId !== pointerId) return
      const place = copy ? before : undefined
      end()
      if (place !== undefined) latest.current.onDrop(id!, place)
    }

    function onKey(key: KeyboardEvent): void {
      if (key.key !== 'Escape' || !copy) return
      key.preventDefault()
      key.stopPropagation()
      end()
      // The button is still down: letting it go now is no click on the heading.
      const swallow = (click: MouseEvent): void => click.stopPropagation()
      window.addEventListener('click', swallow, { capture: true, once: true })
      window.addEventListener('pointerdown', () => window.removeEventListener('click', swallow, true), {
        capture: true,
        once: true
      })
    }

    stop.current = end
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', end)
    window.addEventListener('keydown', onKey, true)
  }
}
