/** The text with its first letter as a capital: many of core's sentences start small. */
export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
