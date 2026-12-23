// How the panel's row of tabs scrolls sideways, in px. `at`: how far it is scrolled, `all`: the width of all tabs, `seen`:
// the width there is for them. Pure.

/** Short enough to show how much there is, long enough to grab. */
const leastThumb = 24

/** The line under the tabs, which is also its scrollbar; null: everything fits (a pixel is rounding). */
export function thumbOf(at: number, all: number, seen: number): { width: number; left: number } | null {
  if (all <= seen + 1) return null
  const width = Math.max(leastThumb, (seen * seen) / all)
  return { width, left: (at / (all - seen)) * (seen - width) }
}

/** Where a turn of the wheel leads from `goal`: 48 px a notch, less than half a tab, so a turn never skips one. */
export function wheelGoal(goal: number, deltaY: number, all: number, seen: number): number {
  const by = Math.sign(deltaY) * Math.min(Math.abs(deltaY), 100) * 0.48
  return Math.max(0, Math.min(all - seen, goal + by))
}
