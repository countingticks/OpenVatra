import { useState } from 'react'

const carriesFiles = (event: React.DragEvent): boolean => event.dataTransfer.types.includes('Files')

/** Its children, with a frame over them while files are dragged there. */
export function DropFrame({
  label,
  onDrop,
  className,
  ref,
  children
}: {
  label: string
  onDrop(files: File[]): void
  /** Of the root, which has to be positioned: the frame covers it. */
  className: string
  ref?: React.Ref<HTMLDivElement>
  children: React.ReactNode
}): React.JSX.Element {
  const [dropping, setDropping] = useState(false)

  function dragOver(event: React.DragEvent): void {
    if (!carriesFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDropping(true)
  }

  return (
    <div
      ref={ref}
      className={className}
      onDragEnter={dragOver}
      onDragOver={dragOver}
      onDragLeave={(event) => {
        if (!carriesFiles(event)) return
        // Where the pointer went, not a count of enters and leaves: an element removed under it never says it was left.
        const to = event.relatedTarget
        if (to instanceof Node && event.currentTarget.contains(to)) return
        setDropping(false)
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        setDropping(false)
        onDrop(Array.from(event.dataTransfer.files))
      }}
    >
      {children}
      {dropping && (
        // Inset from the edges so no side is clipped by the window or the sidebar: one even, solid outline.
        <div className="pointer-events-none absolute inset-0 z-20 bg-background/80 p-3">
          <div className="grid size-full place-items-center rounded-xl border-2 border-ring text-sm font-medium">
            {label}
          </div>
        </div>
      )}
    </div>
  )
}
