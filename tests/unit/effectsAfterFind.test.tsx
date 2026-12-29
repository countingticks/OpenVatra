// What tests/setup.ts adds to Testing Library's waits.
import { useEffect, useLayoutEffect, useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'

function busy(ms: number): void {
  const until = performance.now() + ms
  while (performance.now() < until);
}

/** Draws a button a moment after it was asked to, and listens to it from an effect on, as Base UI's menus do. */
function Late({ onReady }: { onReady(): void }): React.JSX.Element | null {
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setDrawn(true), 5)
    return () => clearTimeout(timer)
  }, [])
  // A busy PC, at the moment it matters: React puts the effects off after a slow draw, and what waited for the button is
  // told about it before their turn comes.
  useLayoutEffect(() => {
    if (!drawn) return
    busy(15)
    void (async () => {
      for (let i = 0; i < 100; i++) await null
      busy(5)
    })()
  }, [drawn])
  useEffect(() => {
    if (drawn) onReady()
  }, [drawn, onReady])
  return drawn ? <button type="button">Open</button> : null
}

it.each([
  ['findBy', () => screen.findByRole('button', { name: 'Open' })],
  ['waitFor', () => waitFor(() => screen.getByRole('button', { name: 'Open' }))]
])('what %s found has run its effects', async (_name, find) => {
  const missed: number[] = []
  for (let i = 0; i < 20; i++) {
    let ready = false
    const { unmount } = render(<Late onReady={() => (ready = true)} />)
    await find()
    if (!ready) missed.push(i)
    unmount()
  }
  expect(missed).toEqual([])
})
