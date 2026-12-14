import { useState } from 'react'
import { Collapsible } from '@base-ui/react/collapsible'

/** Unfolds its content by height and fade; folded, the content is not in the page. */
export function Fold({ open, children }: { open: boolean; children: React.ReactNode }): React.JSX.Element {
  // While it closes the panel still shows what it had when open, so the caller may pass null once `open` is false.
  const [kept, setKept] = useState(children)
  if (open && kept !== children) setKept(children)

  return (
    <Collapsible.Root open={open}>
      <Collapsible.Panel
        inert={!open}
        className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-200 ease-out data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0"
      >
        {open ? children : kept}
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}
