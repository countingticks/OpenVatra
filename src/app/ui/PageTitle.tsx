/** A page's h1 in the greeting's type. */
export function PageTitle({
  ref,
  id,
  children
}: {
  ref?: React.Ref<HTMLHeadingElement>
  id?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <h1
      ref={ref}
      id={id}
      className="text-balance text-center font-serif text-[38px] leading-[1.2] font-[330] tracking-[-0.01em]"
    >
      {children}
    </h1>
  )
}
