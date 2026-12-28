import type { ContextUse } from '@app/core/generated'
import { estimateTokens, type LiveAnswer } from '@app/features/runs'

export interface ContextRow {
  key:
    | 'system'
    | 'instructions'
    | 'summary'
    | 'messages'
    | 'thinking'
    | 'files'
    | 'images'
    | 'search'
    | 'passages'
    | 'kept'
    | 'free'
  label: string // "System prompt", "Messages (12)"
  tokens: number
  estimated: boolean // tokens is an estimate or holds one
}

/** A context as the popover shows it, with the answer being written in it. */
export interface ContextView {
  used: number
  estimated: boolean // used is an estimate or holds one
  nearlyFull: boolean // used has reached summariseAt
  rows: ContextRow[]
}

/**
 * The rows in order, which add up to the size, or to used when that is over it: the system prompt, the messages and
 * the free space always, the others above 0. The answer's tokens are the server's count, or an estimate (decision 10).
 */
export function contextView(
  context: ContextUse,
  live?: Pick<LiveAnswer, 'text' | 'reasoning' | 'tokens'>
): ContextView {
  const { size, parts, answerRoom = 0, summariseAt } = context
  const answer = live && (live.text || live.reasoning) ? live : undefined
  const text = answer ? (answer.tokens?.answer ?? estimateTokens(answer.text)) : 0
  const thinking = answer ? (answer.tokens?.thinking ?? estimateTokens(answer.reasoning)) : 0
  const written = text + thinking
  const estimatedAnswer = answer !== undefined && !answer.tokens
  // An answer that only thinks isn't a message: core never sends one without text.
  const hasText = !!answer?.text

  const used = context.used + written
  const estimatedUsed = context.estimated.includes('used')
  const estimated = estimatedUsed || estimatedAnswer

  const left = size - context.used - written
  const roomLeft = answerRoom - written
  const kept = Math.max(0, Math.min(roomLeft, left))

  const row = (key: ContextRow['key'], label: string, tokens = 0, marked = false): ContextRow => ({
    key,
    label,
    tokens,
    estimated: marked || context.estimated.includes(key)
  })
  const rows = [
    row('system', 'System prompt', parts.system),
    row('instructions', 'Your instructions', parts.instructions),
    row('summary', 'Summary of earlier messages', parts.summary),
    row(
      'messages',
      `Messages (${parts.messageCount + (hasText ? 1 : 0)})`,
      parts.messages + text,
      estimatedAnswer && hasText
    ),
    row('thinking', 'Thinking', thinking, estimatedAnswer),
    row('files', 'Attached files', parts.files),
    row('images', 'Images', parts.images),
    row('search', 'Web search results', parts.search),
    row('passages', 'Passages from files and chat', parts.passages),
    // An estimate once it rests on one: the answer's tokens, or the used that cuts it.
    row('kept', 'Kept for the answer', kept, estimatedAnswer || (left < roomLeft && estimatedUsed))
  ]

  return {
    used,
    estimated,
    nearlyFull: !!summariseAt && used >= summariseAt,
    rows: [
      ...rows.filter(({ key, tokens }) => tokens > 0 || key === 'system' || key === 'messages'),
      row('free', 'Free', Math.max(0, left - kept), estimated)
    ]
  }
}
