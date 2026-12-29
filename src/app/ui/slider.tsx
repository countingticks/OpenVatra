import { useState } from 'react'
import { Slider as SliderPrimitive } from '@base-ui/react/slider'
import { cn } from '@app/lib/utils'

/** A horizontal slider with one thumb. `quiet` takes the colour out, for a value the user has not set. */
export function Slider({
  className,
  value,
  min = 0,
  max = 100,
  step = 1,
  label,
  valueText,
  quiet = false,
  onValueChange,
  onValueCommitted,
  ...props
}: Omit<SliderPrimitive.Root.Props<number>, 'defaultValue' | 'orientation' | 'thumbAlignment'> & {
  value: number
  label: string
  valueText?: string
  quiet?: boolean
}): React.JSX.Element {
  // The thumb glides to a value set by a click, a key or the caller. Dragged, it must stay under the pointer, unless
  // the steps are so far apart that it would jump from one to the next.
  const [dragged, setDragged] = useState(false)
  const coarse = (max - min) / step <= 20
  const glide = coarse || !dragged

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      // The thumb's centre travels between points half a thumb inside the ends, so it never sticks out: the control is
      // that much narrower, and the track, the fill and the area that takes a click reach back over the padding.
      // thumbAlignment="edge" does the same but hides the thumb until it is measured, which a test never does.
      className={cn('w-full px-1.5', className)}
      thumbAlignment="center"
      value={value}
      min={min}
      max={max}
      step={step}
      {...props}
      onValueChange={(next, details) => {
        setDragged(details.reason === 'drag')
        onValueChange?.(next, details)
      }}
      onValueCommitted={(next, details) => {
        setDragged(false)
        onValueCommitted?.(next, details)
      }}
    >
      <SliderPrimitive.Control className="relative flex h-4 w-full cursor-pointer touch-none items-center select-none before:absolute before:-inset-x-1.5 before:inset-y-0 data-disabled:opacity-50">
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="relative h-1 w-full before:absolute before:-inset-x-1.5 before:inset-y-0 before:rounded-full before:bg-border"
        >
          <SliderPrimitive.Indicator
            data-slot="slider-range"
            className={cn(
              'h-full before:absolute before:inset-y-0 before:right-0 before:-left-1.5 before:rounded-l-full before:transition-colors before:duration-200 before:ease-out',
              quiet ? 'before:bg-subtle/40' : 'before:bg-primary',
              glide && 'transition-[width] duration-200 ease-out'
            )}
          />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          data-slot="slider-thumb"
          getAriaLabel={() => label}
          getAriaValueText={valueText === undefined ? undefined : () => valueText}
          className={cn(
            'block size-3 rounded-full border bg-white ring-ring/50 duration-200 ease-out select-none after:absolute after:-inset-2 hover:ring-3 active:ring-3 has-focus-visible:border-ring has-focus-visible:ring-3',
            quiet ? 'border-subtle' : 'border-primary',
            glide ? 'transition-[left,border-color,box-shadow]' : 'transition-[border-color,box-shadow]'
          )}
        />
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}
