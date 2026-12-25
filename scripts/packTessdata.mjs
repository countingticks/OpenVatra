// Repacks a Tesseract language file as a tar.zst of its parts, which Tesseract opens as it is
// (TessdataManager::LoadArchiveFile), at about half the size. Standard library only.
/* eslint-disable @typescript-eslint/explicit-function-return-type -- a plain JS script, its types are in packTessdata.d.mts */
import { promisify } from 'node:util'
import { constants, zstdCompress } from 'node:zlib'

// Tesseract's TessdataType, in its order: a part's name is given by its position.
const parts = [
  'config',
  'unicharset',
  'unicharambigs',
  'inttemp',
  'pffmtable',
  'normproto',
  'punc-dawg',
  'word-dawg',
  'number-dawg',
  'freq-dawg',
  'fixed-length-dawgs',
  'cube-unicharset',
  'cube-word-dawg',
  'shapetable',
  'bigram-dawg',
  'unambig-dawg',
  'params-model',
  'lstm',
  'lstm-punc-dawg',
  'lstm-word-dawg',
  'lstm-number-dawg',
  'lstm-unicharset',
  'lstm-recoder',
  'version'
]
const block = 512

/** The language file as a tar.zst of its parts. Throws when the file isn't one. */
export async function packTessdata(name, file) {
  const entries = readParts(name, Buffer.from(file.buffer, file.byteOffset, file.byteLength))
  const tar = Buffer.concat([
    ...entries.flatMap(({ part, data }) => [
      header(`${name}.${part}`, data.length),
      data,
      Buffer.alloc((block - (data.length % block)) % block)
    ]),
    Buffer.alloc(2 * block)
  ])
  return promisify(zstdCompress)(tar, { params: { [constants.ZSTD_c_compressionLevel]: 19 } })
}

/** An int32 count, that many int64 offsets (-1: not there), then the parts. */
function readParts(name, file) {
  const invalid = () => new Error(`Not a Tesseract language file: ${name}`)
  if (file.length < 4) throw invalid()
  const count = file.readInt32LE(0)
  const start = 4 + 8 * count
  if (count < 0 || count > parts.length || start > file.length) throw invalid()

  const offsets = Array.from({ length: count }, (_, i) => Number(file.readBigInt64LE(4 + 8 * i)))
  if (offsets.some((offset) => offset !== -1 && (offset < start || offset > file.length))) {
    throw invalid()
  }
  return offsets.flatMap((offset, i) => {
    if (offset === -1) return []
    // Parts needn't be stored in the order of their positions.
    const end = Math.min(file.length, ...offsets.filter((other) => other > offset))
    return [{ part: parts[i], data: file.subarray(offset, end) }]
  })
}

/** A plain ustar header. Owner and time are 0, so the same input gives the same bytes. */
function header(path, size) {
  const head = Buffer.alloc(block)
  const octal = (value, digits) => value.toString(8).padStart(digits, '0')
  head.write(path, 0)
  head.write(octal(0o644, 7), 100)
  head.write(octal(0, 7), 108)
  head.write(octal(0, 7), 116)
  head.write(octal(size, 11), 124)
  head.write(octal(0, 11), 136)
  head.write('0', 156)
  head.write('ustar\u000000', 257)
  // The checksum is the sum of the header's bytes with its own field read as spaces.
  head.fill(' ', 148, 156)
  const sum = head.reduce((total, byte) => total + byte, 0)
  head.write(`${octal(sum, 6)}\u0000 `, 148)
  return head
}
