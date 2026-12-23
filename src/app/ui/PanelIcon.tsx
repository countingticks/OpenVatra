/** A window with a panel on one side; lucide's are too tall beside the title bar's other icons (design decision). */
export function PanelIcon({
  side,
  className
}: {
  side: 'left' | 'right'
  className?: string
}): React.JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect width="18" height="16" x="3" y="4" rx="3" />
      <path d={side === 'left' ? 'M8 8.5v7' : 'M16 8.5v7'} />
    </svg>
  )
}
