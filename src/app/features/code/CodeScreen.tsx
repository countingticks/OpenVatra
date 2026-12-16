import { ComingSoon } from '@app/ui/ComingSoon'
import { Ember } from '@app/ui/Ember'

export function CodeScreen(): React.JSX.Element {
  return (
    <ComingSoon
      title="Code"
      description="A coding agent for your projects. Coming in a later version."
      art={<Ember state="idle" scale={3} lively asleep />}
    />
  )
}
