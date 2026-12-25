/** Draws the pictures of `set`/pages and the scans of `set`/scans into `set`/drawn, those that aren't drawn yet or are newer than their drawing. */
export function drawScans(set: string, log: (line: string) => void): Promise<void>
