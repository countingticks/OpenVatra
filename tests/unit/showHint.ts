import { act, fireEvent, waitFor } from '@testing-library/react'

/** Hover a trigger the way a pointer does and wait for its tooltip (the open delay is real time). */
export async function showHint(trigger: HTMLElement): Promise<HTMLElement> {
  // The tooltip listens from an effect on. A trigger found the moment it was drawn may not have it yet, and this is the
  // only hover it gets.
  await act(async () => {})
  hoverTrigger(trigger)
  return waitFor(
    () => {
      const hint = hintShown()
      if (!hint) throw new Error('no hint shown')
      return hint
    },
    // CI runners under load have taken over 2s for the open delay to pass.
    { timeout: 5000 }
  )
}

export function hoverTrigger(trigger: HTMLElement): void {
  fireEvent.pointerEnter(trigger)
  fireEvent.mouseEnter(trigger)
  fireEvent.mouseMove(trigger)
}

export function hintShown(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-hint]')
}
