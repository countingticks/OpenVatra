import { ComingSoon } from '@app/ui/ComingSoon'
import { Ember } from '@app/ui/Ember'

export function AutomationsScreen(): React.JSX.Element {
  return (
    <ComingSoon
      title="Automations"
      description="Tasks that run on their own, on your PC. Coming in a later version."
      art={<Ember state="idle" scale={3} lively asleep />}
    />
  )
}
