// Measures text recognition on real scans: draws the set's scans as the app does, then runs core/cmd/ocreval on it.
//
//   npm run eval:ocr                  read the checked pages and print the errors
//   npm run eval:ocr -- --draft       write a first text for each page that has none
//   npm run eval:ocr -- --set <dir>   another set than private/eval/ocr
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { drawScans } from './drawScans.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

let options
try {
  options = parseArgs({
    options: { set: { type: 'string' }, draft: { type: 'boolean', default: false } }
  }).values
} catch (error) {
  console.error(`${error.message}\nusage: npm run eval:ocr -- [--set <dir>] [--draft]`)
  process.exit(2)
}
const set = options.set ? resolve(options.set) : join(root, 'private', 'eval', 'ocr')

if (!existsSync(join(set, 'scans'))) {
  console.log(
    `Put your scans (PDF, JPEG, PNG) into ${join(set, 'scans', '<language>')}, e.g. scans/ro or scans/en.\n` +
      'npm run eval:ocr -- --draft then writes their texts for you to correct.'
  )
  if (!existsSync(join(set, 'set.json'))) process.exit(1)
}

try {
  await drawScans(set, (line) => console.log(line))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const args = ['run', '-C', 'core', './cmd/ocreval', '--set', set]
if (options.draft) args.push('--draft')
const { status, error } = spawnSync('go', args, { cwd: root, stdio: 'inherit' })
if (error) console.error(error.message)
process.exit(status ?? 1)
