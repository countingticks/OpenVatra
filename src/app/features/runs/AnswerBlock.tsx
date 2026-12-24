import type { ReactNode } from 'react'
import type { FreshText } from '@app/ui/freshText'
import { Markdown } from '@app/ui/Markdown'
import { LinkedText, type LinkedAnswer } from './LinkedText'
import { ThinkingDisclosure } from './ThinkingDisclosure'

/** One answer as the reader sees it: its thinking (when there was some), its text, and what goes under it. */
export function AnswerBlock({
  text,
  reasoning,
  thinkingLabel,
  quotable = false,
  live = false,
  thinking = false,
  fresh,
  links,
  linked,
  children
}: {
  text: string
  reasoning: string
  thinkingLabel: string
  /** The text can be quoted from a selection (a finished answer; the live one cannot). */
  quotable?: boolean
  /** The text is still growing: render it in memoized chunks. Never set together with `quotable`. */
  live?: boolean
  /** The model is still thinking. Not the same as an empty `text`, which trails what the model wrote. */
  thinking?: boolean
  /** What just came out of a live `text`, to fade in. */
  fresh?: readonly FreshText[]
  /** The answer searched: only these addresses are links in its text, so a made-up one can't be clicked. */
  links?: readonly string[]
  /** The stretches of its text that are close to an attached file or a web page; read only with `quotable`. */
  linked?: LinkedAnswer
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div className="group text-[15px] leading-[1.65]">
      {reasoning !== '' && <ThinkingDisclosure label={thinkingLabel} reasoning={reasoning} live={thinking} />}
      {text !== '' &&
        (quotable ? (
          <div data-quote data-find>
            {linked ? (
              <LinkedText text={text} sources={links} linked={linked} />
            ) : (
              <Markdown text={text} links={links} />
            )}
          </div>
        ) : (
          <Markdown text={text} live={live} fresh={fresh} links={links} />
        ))}
      {children}
    </div>
  )
}
