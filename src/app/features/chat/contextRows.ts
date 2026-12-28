import type { ContextUse } from '@app/core/generated'
import { estimateTokens, type LiveAnswer } from '@app/features/runs'

export interface ContextRow {
  key:
    'system' | 'instructions' | 'summary' | 'messages' | 'files' | 'images' | 'search' | 'passages' | 'free'
  label: string // "System prompt", "Messages (12)"
  tokens: number
  estimated: boolean // tokens is an estimate or holds one
}

/** The popover's rows, in order: the system prompt, the messages and the free space always, the others above 0. */
export function contextRows({ used, size, parts, estimated }: ContextUse): ContextRow[] {
  const row = (key: Exclude<ContextRow['key'], 'free'>, label: string, tokens = 0): ContextRow => ({
    key,
    label,
    tokens,
    estimated: estimated.includes(key)
  })
  const rows = [
    row('system', 'System prompt', parts.system),
    row('instructions', 'Your instructions', parts.instructions),
    row('summary', 'Summary of earlier messages', parts.summary),
    row('messages', `Messages (${parts.messageCount})`, parts.messages),
    row('files', 'Attached files', parts.files),
    row('images', 'Images', parts.images),
    row('search', 'Web search results', parts.search),
    row('passages', 'Passages from files and chat', parts.passages)
  ]
  return [
    ...rows.filter(({ key, tokens }) => tokens > 0 || key === 'system' || key === 'messages'),
    { key: 'free', label: 'Free', tokens: Math.max(0, size - used), estimated: estimated.includes('used') }
  ]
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
