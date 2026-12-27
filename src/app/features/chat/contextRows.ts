import type { ContextUse } from '@app/core/generated'
import { estimateTokens, type LiveAnswer } from '@app/features/runs'

export interface ContextRow {
  key: 'system' | 'messages' | 'search' | 'files' | 'free'
  label: string // "System prompt", "Messages (12)", "Web search results", "Attached files", "Free"
  tokens: number
  estimated: boolean // tokens is an estimate or holds one
}

/**
 * The popover's rows, in order; search and files only when above 0 (decision 7). Messages is what is left of `used`
 * after the other parts (decision 11): `used` follows the run events, the parts only come with a snapshot.
 */
export function contextRows({ used, size, parts, estimated }: ContextUse): ContextRow[] {
  const is = (name: string): boolean => estimated.includes(name)
  const rows: ContextRow[] = [
    { key: 'system', label: 'System prompt', tokens: parts.system, estimated: is('system') },
    {
      key: 'messages',
      label: `Messages (${parts.messageCount})`,
      tokens: Math.max(0, used - parts.system - parts.search - parts.files),
      estimated: is('messages')
    }
  ]
  if (parts.search > 0)
    rows.push({ key: 'search', label: 'Web search results', tokens: parts.search, estimated: is('search') })
  if (parts.files > 0)
    rows.push({ key: 'files', label: 'Attached files', tokens: parts.files, estimated: is('files') })
  rows.push({ key: 'free', label: 'Free', tokens: Math.max(0, size - used), estimated: is('used') })
  return rows
}

/** The context with a streaming answer's text and reasoning added: the server's count, or an estimate (decision 10). */
export function withLive(context: ContextUse, live: LiveAnswer | undefined): ContextUse {
  if (!live || !(live.text || live.reasoning)) return context
  const { tokens } = live
  const n = tokens ? tokens.answer + tokens.thinking : estimateTokens(live.text + live.reasoning)
  return {
    ...context,
    used: context.used + n,
    parts: { ...context.parts, messages: context.parts.messages + n },
    estimated: tokens ? context.estimated : [...new Set([...context.estimated, 'used', 'messages'])]
  }
}
