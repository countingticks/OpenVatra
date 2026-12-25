/** The language file as a tar.zst of its parts, which Tesseract opens as it is. Throws when the file isn't one. */
export function packTessdata(name: string, file: Uint8Array): Promise<Uint8Array>
