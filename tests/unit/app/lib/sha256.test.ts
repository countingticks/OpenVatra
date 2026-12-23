// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { sha256 } from '@app/lib/sha256'

describe('sha256', () => {
  it.each([
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855']
  ])('hashes %j', async (text, hash) => {
    expect(await sha256(new TextEncoder().encode(text).buffer)).toBe(hash)
  })
})
