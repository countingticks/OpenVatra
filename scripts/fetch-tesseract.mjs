// Downloads the Tesseract release and language files pinned in resources/tesseract/tesseract.json into
// resources/tesseract/bin and tessdata, which the app ships. Only the build (and CI) runs this, never the installed
// app. Standard library only; 7-Zip unpacks the release, which is an installer and is never run.
//
//   npm run fetch:tesseract
/* eslint-disable @typescript-eslint/explicit-function-return-type -- a plain JS script */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { downloadVerified } from './downloadVerified.mjs'
import { packTessdata } from './packTessdata.mjs'

const scripts = dirname(fileURLToPath(import.meta.url))
const tesseractDir = join(scripts, '..', 'resources', 'tesseract')
const binDir = join(tesseractDir, 'bin')
const tessdataDir = join(tesseractDir, 'tessdata')
const pinFile = join(binDir, '.pin')
const manifest = readFileSync(join(tesseractDir, 'tesseract.exe.manifest'))
const manifestCopy = join(binDir, 'tesseract.exe.manifest')
const exe = join(binDir, 'tesseract.exe')

const pinBytes = readFileSync(join(tesseractDir, 'tesseract.json'))
const { version, asset, sha256, files, tessdata } = JSON.parse(pinBytes.toString('utf8'))
// The packer is part of the stamp: a change of it gives other language files.
const stamp = createHash('sha256')
  .update(pinBytes)
  .update(readFileSync(join(scripts, 'packTessdata.mjs')))
  .digest('hex')

// Windows remembers that a program had no manifest until the program's modification time changes, so a manifest
// put beside an exe that already ran is ignored without this.
const touchExe = () => utimesSync(exe, new Date(), new Date())

if (existsSync(pinFile) && readFileSync(pinFile, 'utf8').trim() === stamp) {
  if (!existsSync(manifestCopy) || !readFileSync(manifestCopy).equals(manifest)) {
    writeFileSync(manifestCopy, manifest)
    touchExe()
  }
  console.log(`Tesseract ${version} already in resources/tesseract`)
  process.exit(0)
}

// Before any download. The 7za.exe that npm packages bring can't read the installer's format.
const sevenZip =
  [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
    .filter(Boolean)
    .map((folder) => join(folder, '7-Zip', '7z.exe'))
    .find((path) => existsSync(path)) ?? (spawnSync('7z', { stdio: 'ignore' }).error ? undefined : '7z')
if (!sevenZip) {
  console.error('7-Zip is needed to unpack Tesseract. Install it: winget install 7zip.7zip')
  process.exit(1)
}

const url = `https://github.com/tesseract-ocr/tesseract/releases/download/${version}/${asset}`
console.log(`Downloading ${url}`)
const release = await downloadVerified(url, sha256)

rmSync(binDir, { recursive: true, force: true })
mkdirSync(binDir, { recursive: true })
// The manifest is in place before the exe is, so the exe is never there without it.
writeFileSync(manifestCopy, manifest)
const releasePath = join(tesseractDir, asset)
try {
  writeFileSync(releasePath, release)
  const result = spawnSync(sevenZip, ['x', releasePath, `-o${binDir}`, '-y', ...files], {
    stdio: ['ignore', 'ignore', 'inherit']
  })
  if (result.status !== 0) throw new Error('Could not unpack the Tesseract release')
} finally {
  rmSync(releasePath, { force: true })
}
// 7-Zip answers 0 when a name isn't in the archive.
const missing = files.filter((name) => !existsSync(join(binDir, name)))
if (missing.length) throw new Error(`Missing from the Tesseract release: ${missing.join(', ')}`)
touchExe()

rmSync(tessdataDir, { recursive: true, force: true })
mkdirSync(tessdataDir, { recursive: true })
const languages = Object.entries(tessdata.files)
console.log(`Downloading ${languages.length} language files`)
const source = `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${tessdata.commit}`
// The workers share the iterator, so each language is taken once.
const queue = languages.values()
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (const [name, language] of queue) {
      const file = `${name}.traineddata`
      const bytes = await downloadVerified(`${source}/${file}`, language.sha256)
      writeFileSync(join(tessdataDir, file), await packTessdata(name, bytes))
    }
  })
)

// Written last: a half-finished run leaves no .pin, so the next run starts over.
writeFileSync(pinFile, stamp)
console.log(`Tesseract ${version} ready in resources/tesseract`)
