// Text fades in under the title row and out above the composer, where Ember sits.
const page = (percent: number): string => `color-mix(in srgb, var(--background) ${percent}%, transparent)`
const fadeTop = `linear-gradient(to bottom, ${page(100)}, ${page(0)})`
const fadeBottom = `linear-gradient(to top, ${page(100)} 10px, ${page(92)} 22px, ${page(65)} 42px, ${page(0)} 65px)`

/**
 * The conversation fades out at its top and bottom: the page's colour laid over it. Not a mask, which would draw all of it
 * again for every step of the sidebar's and the side panel's slide.
 */
export function ChatFades(): React.JSX.Element {
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-11"
        style={{ background: fadeTop }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[65px]"
        style={{ background: fadeBottom }}
      />
    </>
  )
}
