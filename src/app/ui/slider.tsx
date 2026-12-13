import { useState } from 'react'
import { Slider as SliderPrimitive } from '@base-ui/react/slider'
import { cn } from '@app/lib/utils'

function Slider({
  className,
  defaultValue,
  value,
  min = 0,
  max = 100,
  label,
  valueText,
  onValueChange,
  onValueCommitted,
  ...props
}: SliderPrimitive.Root.Props & { label?: string; valueText?: string }): React.JSX.Element {
  const _values = Array.isArray(value) ? value : Array.isArray(defaultValue) ? defaultValue : [min, max]

  // The thumb glides to a value set by a click, a key or the caller. Dragged, it must stay under the pointer, unless
  // the steps are so far apart that it would jump from one to the next.
  const [dragged, setDragged] = useState(false)
  const coarse = (max - min) / (props.step ?? 1) <= 20
  const glide = coarse || !dragged

  return (
    <SliderPrimitive.Root
      className={cn('data-horizontal:w-full data-vertical:h-full', className)}
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      thumbAlignment="edge"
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
      <SliderPrimitive.Control className="relative flex w-full touch-none items-center select-none data-disabled:opacity-50 data-vertical:h-full data-vertical:min-h-40 data-vertical:w-auto data-vertical:flex-col">
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="relative grow overflow-hidden rounded-full bg-muted select-none data-horizontal:h-1 data-horizontal:w-full data-vertical:h-full data-vertical:w-1"
        >
          <SliderPrimitive.Indicator
            data-slot="slider-range"
            className={cn(
              'bg-primary select-none data-horizontal:h-full data-vertical:w-full',
              glide && 'transition-[width,height] duration-200 ease-out'
            )}
          />
        </SliderPrimitive.Track>
        {Array.from({ length: _values.length }, (_, index) => (
          <SliderPrimitive.Thumb
            data-slot="slider-thumb"
            key={index}
            getAriaLabel={label === undefined ? undefined : () => label}
            getAriaValueText={valueText === undefined ? undefined : () => valueText}
            className={cn(
              'relative block size-3 shrink-0 rounded-full border border-ring bg-white ring-ring/50 duration-200 ease-out select-none after:absolute after:-inset-2 hover:ring-3 focus-visible:ring-3 focus-visible:outline-hidden active:ring-3 disabled:pointer-events-none disabled:opacity-50',
              glide ? 'transition-[left,bottom,box-shadow]' : 'transition-[box-shadow]'
            )}
          />
        ))}
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}

export { Slider }
