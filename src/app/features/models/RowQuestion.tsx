import { Button } from '@app/ui/button'

/** A question under a row, with the yes that destroys or forces and the no. */
export function RowQuestion({
  children,
  yes,
  no,
  busy,
  onYes,
  onNo
}: {
  children: React.ReactNode
  yes: string
  no: string
  busy?: boolean
  onYes: () => void
  onNo: () => void
}): React.JSX.Element {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-4 rounded-md bg-muted/50 p-3 text-sm select-none"
    >
      {children}
      <div className="flex shrink-0 gap-2">
        <Button variant="destructive" size="sm" disabled={busy} onClick={onYes}>
          {yes}
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={onNo}>
          {no}
        </Button>
      </div>
    </div>
  )
}
