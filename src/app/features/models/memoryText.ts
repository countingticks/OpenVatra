import type { Choice } from '@app/core/generated'
import { oneDecimal, wholeGigabytes } from './modelText'

export interface ModelMemoryView {
  /** The text in order; a number is bytes, shown in GB with one decimal and counting to its value. */
  parts: readonly (string | number)[]
  /** The same in words, for assistive technology and the too-big tooltip. */
  said: string
  /** " · ~43 tok/s", " · 43 tok/s" when measured, '' when left out. */
  speed: string
  tooBig: boolean
  /** What the line draws; null = no line (no graphics card). */
  lineBytes: number | null
}

function speedOf(choice: Choice): string {
  if (choice.fit === 'tooBig' || choice.fit === 'unknown' || choice.tokensPerSecond <= 0) return ''
  const rate = Math.max(1, Math.round(choice.tokensPerSecond))
  return ` · ${choice.source === 'measured' ? '' : '~'}${rate} tok/s`
}

/** What a model's chosen options cost in memory, in the words and amounts the memory line shows. */
export function modelMemory(
  choice: Choice,
  gpuTotalBytes: number | null,
  ramTotalBytes: number
): ModelMemoryView {
  const card = gpuTotalBytes !== null && gpuTotalBytes > 0 ? gpuTotalBytes : null
  const gpuGb = card === null ? 0 : wholeGigabytes(card)
  const ramGb = wholeGigabytes(ramTotalBytes)
  const speed = speedOf(choice)
  const view = (
    parts: readonly (string | number)[],
    said: string,
    line: number,
    tooBig = false
  ): ModelMemoryView => ({ parts, said, speed, tooBig, lineBytes: card === null ? null : line })

  if (choice.fit === 'unknown') return view(["Can't be estimated"], "Can't be estimated", 0)

  if (choice.fit === 'tooBig') {
    // The pool that is fuller against its total is the one that doesn't fit.
    const vramFill = card === null ? -1 : choice.vramBytes / card
    const ramFill = ramTotalBytes > 0 ? choice.ramBytes / ramTotalBytes : 0
    const inVram = vramFill > ramFill
    const bytes = inVram ? choice.vramBytes : choice.ramBytes
    const total = inVram ? (card ?? 0) : ramTotalBytes
    const said =
      bytes > total
        ? `Needs ${oneDecimal(bytes)} GB of memory, more than this PC has`
        : `Needs ${oneDecimal(bytes)} GB of memory, more than is available now`
    const parts = inVram ? ['needs ', bytes, ` of ${gpuGb} GB`] : ['needs ', bytes, ` of ${ramGb} GB RAM`]
    return { parts, said, speed: '', tooBig: true, lineBytes: card }
  }

  if (choice.placement === 'cpu' || card === null || choice.vramBytes === 0) {
    return view(
      [choice.ramBytes, ` of ${ramGb} GB RAM`],
      `${oneDecimal(choice.ramBytes)} GB of ${ramGb} GB of RAM`,
      0
    )
  }

  if (choice.fit === 'fits') {
    return view(
      [choice.vramBytes, ` of ${gpuGb} GB`],
      `${oneDecimal(choice.vramBytes)} GB of ${gpuGb} GB of graphics memory`,
      choice.vramBytes
    )
  }

  return view(
    [choice.vramBytes, ` of ${gpuGb} GB + `, choice.ramBytes, ' GB RAM'],
    `${oneDecimal(choice.vramBytes)} GB of ${gpuGb} GB of graphics memory, ${oneDecimal(choice.ramBytes)} GB of RAM`,
    choice.vramBytes
  )
}
