// A Vite plugin with the files pdf.js reads while it opens a PDF: the character maps and standard fonts a PDF may
// leave out, and its JavaScript readers for JBIG2, fax and JPEG 2000 images (the CSP blocks the WebAssembly ones). They
// come from node_modules, under pdfjs/ beside index.html, so none of them is copied into the repo.
/* eslint-disable @typescript-eslint/explicit-function-return-type -- a plain JS script, its types are in pdfAssets.d.mts */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const folders = {
  cmaps: () => true,
  standard_fonts: () => true,
  wasm: (name) => name.endsWith('_nowasm_fallback.js') || /^LICENSE_(PDFJS_)?(JBIG2|OPENJPEG)$/.test(name)
}

/** The served address of each file, below the page's folder, and where the file is. */
function assetFiles() {
  const root = resolve('node_modules/pdfjs-dist')
  return new Map(
    Object.entries(folders).flatMap(([folder, wanted]) =>
      readdirSync(join(root, folder))
        .filter(wanted)
        .map((name) => [`pdfjs/${folder}/${name}`, join(root, folder, name)])
    )
  )
}

export function pdfAssets() {
  return {
    name: 'pdf-assets',
    generateBundle() {
      for (const [fileName, path] of assetFiles()) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(path) })
      }
    },
    configureServer(server) {
      const files = assetFiles()
      server.middlewares.use((request, response, next) => {
        // Vite adds a query to a script's address.
        const path = files.get((request.url ?? '').split('?')[0].slice(1))
        if (path === undefined) return next()
        // A script is refused without its type.
        response.setHeader(
          'Content-Type',
          path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'
        )
        response.end(readFileSync(path))
      })
    }
  }
}
