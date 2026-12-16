import { useState } from 'react'
import type { TextPart } from '@app/ui/freshText'

/** Words that just came out. The delay is the age they mount at: in a new element, their fade goes on where it was. */
function FreshWords({ age, children }: { age: number; children: string }): React.JSX.Element {
  const [delay] = useState(() => `${-Math.round(age)}ms`)
  return (
    <span data-fresh style={{ animationDelay: delay }}>
      {children}
    </span>
  )
}

/**
 * A text with its fresh words in spans that fade in. It keys them itself: react-markdown numbers the children it is
 * given, so when an older piece goes, the next would take over its element and its running animation.
 */
export function FreshParts({ parts }: { parts: readonly TextPart[] }): React.JSX.Element {
  return (
    <>
      {parts.map((part) =>
        typeof part === 'string' ? (
          part
        ) : (
          <FreshWords key={part.from} age={part.age}>
            {part.text}
          </FreshWords>
        )
      )}
    </>
  )
}
