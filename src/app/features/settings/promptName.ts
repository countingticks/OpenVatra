/** A prompt's name as far as it can be corrected while it is typed; core refuses whatever else is wrong. */
export function typedName(text: string): string {
  return text
    .replace(/^\s+/, '')
    .replace(/-*\s[\s-]*/g, '-')
    .toLowerCase()
}

/** The name without the hyphens at its end, which stay while a word may still follow. */
export function savedName(text: string): string {
  return text.replace(/-+$/, '')
}
