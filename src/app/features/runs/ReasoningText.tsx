import { FreshParts } from '@app/ui/FreshParts'
import { cutFresh } from '@app/ui/freshText'
import { useEvenText } from './useEvenText'

/** The text of an open thinking section; what it gains while `live` fades in. */
export function ReasoningText({ text, live }: { text: string; live: boolean }): React.JSX.Element {
  // Whole: each opening starts with all there is, so no old word fades again.
  const { text: shown, fresh } = useEvenText(text, !live, true)
  const parts = cutFresh(shown, 0, fresh)
  return parts === null ? <>{shown}</> : <FreshParts parts={parts} />
}
