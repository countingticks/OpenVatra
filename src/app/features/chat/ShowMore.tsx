/** A row of a long list: draws more of it, or goes back to the first few. */
export function ShowMore({
  group,
  label,
  onPress,
  children
}: {
  /** The id of its group. */
  group: string
  /** The button's name, when it says more than the text. */
  label?: string
  onPress(button: HTMLButtonElement): void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <li data-slide={`more ${group}`}>
      <button
        type="button"
        data-more=""
        aria-label={label}
        onClick={(event) => onPress(event.currentTarget)}
        className="w-full rounded-sm py-1.5 pr-8 pl-6 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden"
      >
        {children}
      </button>
    </li>
  )
}
