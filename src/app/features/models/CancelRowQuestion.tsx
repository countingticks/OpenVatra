import { formatSize } from './modelText'
import { RowQuestion } from './RowQuestion'
import type { CancelQuestion } from './useCancelQuestion'

/** "Delete it or keep it?" under the row of a download; nothing while it isn't asked. */
export function CancelRowQuestion({
  question,
  cancelButton
}: {
  question: CancelQuestion
  /** Gets the focus back on Keep it. */
  cancelButton: React.RefObject<HTMLButtonElement | null>
}): React.JSX.Element | null {
  if (question.bytes === null) return null
  return (
    <RowQuestion
      yes="Delete it"
      no="Keep it"
      onYes={question.confirm}
      onNo={() => {
        question.keep()
        cancelButton.current?.focus()
      }}
    >
      <p className="min-w-0">Cancel and delete the {formatSize(question.bytes)} already downloaded?</p>
    </RowQuestion>
  )
}
