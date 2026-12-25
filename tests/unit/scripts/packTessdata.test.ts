// @vitest-environment node
import { zstdDecompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { packTessdata } from '../../../scripts/packTessdata.mjs'

const lstm = Buffer.alloc(700, 'L')
const unicharset = Buffer.from('the unicharset')
const version = Buffer.alloc(512, 'V')

/** A language file with 24 offsets and three parts, the one at position 17 stored last. */
function languageFile(): Buffer {
  const header = Buffer.alloc(4 + 8 * 24, 0xff)
  header.writeInt32LE(24, 0)
  let offset = header.length
  for (const [position, data] of [
    [21, unicharset],
    [23, version],
    [17, lstm]
  ] as const) {
    header.writeBigInt64LE(BigInt(offset), 4 + 8 * position)
    offset += data.length
  }
  return Buffer.concat([header, unicharset, version, lstm])
}

/** The entries of a tar, read by the sizes in its headers. */
function untar(tar: Buffer): [string, Buffer][] {
  const entries: [string, Buffer][] = []
  for (let at = 0; tar[at] !== 0;) {
    const name = tar.toString('utf8', at, at + 100).replace(/\0+$/, '')
    const size = parseInt(tar.toString('utf8', at + 124, at + 135), 8)
    entries.push([name, tar.subarray(at + 512, at + 512 + size)])
    at += 512 + Math.ceil(size / 512) * 512
  }
  return entries
}

describe('packTessdata', () => {
  it('packs each part under its name, padded to whole blocks', async () => {
    const tar = zstdDecompressSync(await packTessdata('abc', languageFile()))

    expect(untar(tar)).toEqual([
      ['abc.lstm', lstm],
      ['abc.lstm-unicharset', unicharset],
      ['abc.version', version]
    ])
    // Headers 3 × 512, data 1024 + 512 + 512, end 2 × 512.
    expect(tar.length).toBe(9 * 512)
  })

  it('gives the same bytes for the same input', async () => {
    const first = await packTessdata('abc', languageFile())
    const second = await packTessdata('abc', languageFile())

    expect(second).toEqual(first)
  })

  const tooMany = Buffer.alloc(4 + 8 * 1000, 0xff)
  tooMany.writeInt32LE(1000, 0)

  it.each([
    ['is cut short', languageFile().subarray(0, 300)],
    ['has 1,000 parts', tooMany]
  ])('refuses a file that %s', async (_, file) => {
    await expect(packTessdata('abc', file)).rejects.toThrow('Not a Tesseract language file: abc')
  })
})
