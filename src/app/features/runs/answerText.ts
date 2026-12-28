// The words under and above an answer: its stats line, its thinking label, and what Copy takes.
import type { MessagePart, MessageStats, SearchProgress, WebSearch } from '@app/core/generated'

/** What the live answer says while it searches. */
export function searchProgressLine(search: { stage: SearchProgress['stage']; pages: number }): string {
  if (search.stage === 'queries') return 'Writing searches…'
  if (search.stage === 'searching') return 'Searching…'
  return `Reading ${search.pages} ${search.pages === 1 ? 'page' : 'pages'}…`
}

/** The addresses an answer that searched may link to: the pages its search found (none when it failed). */
export function sourceUrls(search: WebSearch): string[] {
  return search.sources.map((source) => source.url)
}

/** A source's site: its host without a leading "www."; a string that is not a URL comes back as given. */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Second-level names that, before a country's two letters, are part of the ending ("co.uk"). */
const secondLevel = new Set('ac co com edu go gov govt mil ne net nhs or org'.split(' '))

/** A site's name without what is around it: "en.wikipedia.org" is "wikipedia". An IP address or "localhost" comes back whole. */
export function shortSite(site: string): string {
  const host = site.replace(/\.$/, '')
  const labels = host.split('.')
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host) || labels.length < 2) return site
  const [second, last] = labels.slice(-2)
  const ending = last.length === 2 && secondLevel.has(second) ? 2 : 1
  return labels.at(-ending - 1) ?? host
}

/** A file's name without its last extension. */
export function shortFile(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(0, dot) : name
}

/** "38 tok/s · 412 in · 286 out · 7.5 s"; estimated counts get a "~", and no speed is left out. */
export function statsLine(stats: MessageStats): string {
  const count = (n: number): string => `${stats.exact ? '' : '~'}${n}`
  const speed = Math.round(stats.tokensPerSecond)
  return [
    ...(speed > 0 ? [`${speed} tok/s`] : []),
    `${count(stats.promptTokens)} in`,
    `${count(stats.answerTokens)} out`,
    `${(stats.durationMs / 1000).toFixed(1)} s`
  ].join(' · ')
}

/** "38 tok/s", or "" when the speed rounds to 0. */
export function speedText(stats: MessageStats): string {
  const speed = Math.round(stats.tokensPerSecond)
  return speed > 0 ? `${speed} tok/s` : ''
}

/** The thinking disclosure's label once the answer is done. */
export function thoughtLabel(reasoningMs: number | undefined): string {
  if (!reasoningMs) return 'Thoughts'
  return `Thought for ${Math.max(1, Math.round(reasoningMs / 1000))} s`
}

/** An answer's text, or its reasoning, in one piece. */
export function joined(parts: MessagePart[], kind: 'text' | 'reasoning'): string {
  return parts
    .filter((part) => part.kind === kind)
    .map((part) => part.text)
    .join('')
}

/** What Copy puts on the clipboard: the answer's text, never its reasoning. */
export function answerCopyText(parts: MessagePart[]): string {
  return joined(parts, 'text')
}
