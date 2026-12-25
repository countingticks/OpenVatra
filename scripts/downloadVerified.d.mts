/** The file's bytes. Tries 3 times; throws when it can't be fetched or its SHA-256 differs. */
export function downloadVerified(
  url: string,
  sha256: string,
  options?: { fetch?: typeof fetch; timeoutMs?: number }
): Promise<Uint8Array>
