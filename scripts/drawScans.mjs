// Draws the scans of the text recognition set as the app draws them, for `npm run eval:ocr`: a PDF's pages with pdf.js, a
// picture as large as the app would draw it from a PDF. It writes only below <set>/drawn.
/* eslint-disable @typescript-eslint/explicit-function-return-type -- a plain JS script, its types are in drawScans.d.mts */
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, join } from 'node:path'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

// As src/app/features/chat/pageImage.ts draws; a picture is made as large as an A4 page at this resolution.
const PDF_SCALE = 200 / 72
const PDF_MAX_SIDE = 4096
const PDF_PAGES = 5 // one group of the app
const PICTURE_MAX_SIDE = 2339
const JPEG_QUALITY = 92
const PICTURES = ['.jpg', '.jpeg', '.png']

const pdfjsFolder = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const assets = (folder) => `${join(pdfjsFolder, folder).replaceAll('\\', '/')}/`

/** The entries of a folder, by name; a folder that isn't there has none. */
async function entries(folder) {
  try {
    const found = await readdir(folder, { withFileTypes: true })
    return found.sort((a, b) => a.name.localeCompare(b.name))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

/** The files to draw, with the address of each below the set without its ending. */
async function findScans(set, log) {
  const scans = []
  for (const entry of await entries(join(set, 'pages'))) {
    const ending = extname(entry.name)
    if (entry.isFile() && !entry.name.startsWith('.') && ending.toLowerCase() === '.jpg') {
      scans.push({
        file: `pages/${entry.name}`,
        base: `pages/${entry.name.slice(0, -ending.length)}`
      })
    }
  }
  // depth 0 is scans itself, 1 a language, 2 a kind.
  const walk = async (folder, depth) => {
    for (const entry of await entries(join(set, folder))) {
      const file = `${folder}/${entry.name}`
      const ending = extname(entry.name)
      if (entry.name.startsWith('.')) continue
      if (entry.isDirectory()) {
        if (depth < 2) await walk(file, depth + 1)
        else log(`${file}: left out, a scan lies at most two folders below scans`)
      } else if (ending.toLowerCase() === '.txt') {
        continue
      } else if (depth === 0) {
        log(`${file}: left out, put it into a folder of its language`)
      } else if (![...PICTURES, '.pdf'].includes(ending.toLowerCase())) {
        log(`${file}: not a scan the tool reads, save it as JPEG, PNG or PDF`)
      } else {
        scans.push({
          file,
          base: file.slice(0, -ending.length),
          pdf: ending.toLowerCase() === '.pdf'
        })
      }
    }
  }
  await walk('scans', 0)
  return scans
}

async function withPdf(path, use) {
  const task = getDocument({
    data: new Uint8Array(await readFile(path)),
    cMapUrl: assets('cmaps'),
    standardFontDataUrl: assets('standard_fonts'),
    wasmUrl: assets('wasm'),
    verbosity: 0
  })
  try {
    return await use(await task.promise)
  } finally {
    await task.destroy()
  }
}

/** A page as a JPEG, or null when it is all one colour. */
async function drawPdfPage(doc, number) {
  const page = await doc.getPage(number)
  const { width, height } = page.getViewport({ scale: 1 })
  const scale = Math.min(PDF_SCALE, PDF_MAX_SIDE / Math.max(width, height))
  const viewport = page.getViewport({ scale })
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height))
  await page.render({ canvas, viewport, intent: 'print' }).promise
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  const pixels = new Uint32Array(data.buffer)
  page.cleanup()
  if (pixels.every((pixel) => pixel === pixels[0])) return null
  return canvas.encode('jpeg', JPEG_QUALITY)
}

async function drawPicture(path) {
  const image = await loadImage(await readFile(path))
  const scale = Math.min(1, PICTURE_MAX_SIDE / Math.max(image.width, image.height))
  const canvas = createCanvas(Math.round(image.width * scale), Math.round(image.height * scale))
  const context = canvas.getContext('2d')
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.encode('jpeg', JPEG_QUALITY)
}

async function write(path, jpeg) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.tmp`, jpeg)
  await rename(`${path}.tmp`, path)
}

/** Whether the drawing is missing or older than its scan. */
async function isStale(scan, drawing) {
  const drawn = await stat(drawing).catch(() => null)
  return !drawn || (await stat(scan)).mtimeMs > drawn.mtimeMs
}

/** Deletes the .jpg files below folder that no scan gives any more. */
async function deleteOthers(folder, kept, below = '') {
  for (const entry of await entries(join(folder, below))) {
    const name = below ? `${below}/${entry.name}` : entry.name
    if (entry.isDirectory()) await deleteOthers(folder, kept, name)
    else if (entry.isFile() && /\.jpg$/i.test(name) && !kept.has(name.toLowerCase())) {
      await rm(join(folder, name))
    }
  }
}

export async function drawScans(set, log) {
  const scans = await findScans(set, log)

  // All names first, so that two scans with the same page stop the run before anything is drawn.
  const givenBy = new Map()
  const claim = (name, file) => {
    const key = name.toLowerCase()
    const other = givenBy.get(key)
    if (other) throw new Error(`${other} and ${file} would give the same page: rename one of them`)
    givenBy.set(key, file)
  }
  for (const scan of scans) {
    if (!scan.pdf) {
      claim(`${scan.base}.jpg`, scan.file)
      continue
    }
    try {
      scan.pages = await withPdf(join(set, scan.file), (doc) => doc.numPages)
    } catch (error) {
      log(`${scan.file}: can't be opened: ${error.message}`)
      scan.broken = true
      continue
    }
    for (let n = 1; n <= Math.min(scan.pages, PDF_PAGES); n++) {
      claim(`${scan.base}-${n}.jpg`, scan.file)
    }
  }

  const drawn = join(set, 'drawn')
  const kept = new Set()
  const draw = async (scan, name, make) => {
    const target = join(drawn, name)
    if (await isStale(join(set, scan.file), target)) {
      const jpeg = await make()
      if (!jpeg) return false
      await write(target, jpeg)
    }
    kept.add(name.toLowerCase())
    return true
  }
  for (const scan of scans) {
    if (scan.broken) {
      // The scan is still there, so what was drawn from it before stays.
      for (let n = 1; n <= PDF_PAGES; n++) kept.add(`${scan.base}-${n}.jpg`.toLowerCase())
      continue
    }
    try {
      if (!scan.pdf) {
        await draw(scan, `${scan.base}.jpg`, () => drawPicture(join(set, scan.file)))
        continue
      }
      const count = Math.min(scan.pages, PDF_PAGES)
      if (scan.pages > count) {
        log(`${scan.file}: only the first ${count} pages, ${scan.pages - count} left out`)
      }
      await withPdf(join(set, scan.file), async (doc) => {
        for (let n = 1; n <= count; n++) {
          if (!(await draw(scan, `${scan.base}-${n}.jpg`, () => drawPdfPage(doc, n)))) {
            log(`${scan.file}: page ${n} is of one colour and isn't drawn`)
          }
        }
      })
    } catch (error) {
      log(`${scan.file}: can't be drawn: ${error.message}`)
      kept.add(`${scan.base}.jpg`.toLowerCase())
      for (let n = 1; n <= PDF_PAGES; n++) kept.add(`${scan.base}-${n}.jpg`.toLowerCase())
    }
  }
  await deleteOthers(drawn, kept)
}
