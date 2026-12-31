// Where the panel floating over the content is (the closed sidebar, hovered): the shell fills it in, and what stands
// under it (Ember) reads it. A context like commands.tsx, for the same reason: the chat may not import the shell.
import { createContext, useContext } from 'react'

export interface FloatingPanel {
  /** `docked`: open beside the content, over nothing. */
  phase: 'floating' | 'docked' | null
  /** Its right edge now, in window px. */
  edge(): number
}

const none: FloatingPanel = { phase: null, edge: () => 0 }

const FloatingPanelContext = createContext<FloatingPanel>(none)

export function FloatingPanelProvider({
  value,
  children
}: {
  value: FloatingPanel
  children: React.ReactNode
}): React.JSX.Element {
  return <FloatingPanelContext.Provider value={value}>{children}</FloatingPanelContext.Provider>
}

/** `phase: null` without a provider. */
export function useFloatingPanel(): FloatingPanel {
  return useContext(FloatingPanelContext)
}
