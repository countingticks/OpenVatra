/**
 * A valid PDF 1.4 with one page per string, each showing its string in one Tj with the standard font Helvetica
 * (nothing embedded). Strings are ASCII without parentheses or backslashes.
 */
export function minimalPdf(pages: string[]): Buffer {
  const objects: string[] = []
  // 1 catalog, 2 page tree, 3 font; then each page is a pair: page object and its content stream.
  const pageIds = pages.map((_, i) => 4 + i * 2)
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  )
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach((text, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`
    )
    objects.push(streamOf(stream))
  })
  return pdfOf(objects)
}

/**
 * A page of text that asks for all a PDF can ask for: scripts when it opens, an XFA form, and links to a local server,
 * a folder and a program. The links lie over the lines of text that name them.
 */
export function hostilePdf(port: number): Buffer {
  const address = `http://127.0.0.1:${port}/`
  const script = `app.alert('script'); app.launchURL('${address}script', true);`
  const xfa = `<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form"><pageSet><pageArea><contentArea/><medium stock="a4"/></pageArea></pageSet><field name="name"><value><text>A form</text></value></field></subform></template></xdp:xdp>`
  const lines = ['a page that asks for more', 'a web link', 'a file link', 'a launch action']
  const text = lines.map((line, i) => `1 0 0 1 72 ${720 - i * 100} Tm (${line}) Tj`).join(' ')
  const link = (line: number, action: string): string =>
    `<< /Type /Annot /Subtype /Link /Border [0 0 1] /Rect [60 ${700 - line * 100} 400 ${750 - line * 100}] /A ${action} >>`
  return pdfOf([
    `<< /Type /Catalog /Pages 2 0 R /OpenAction 6 0 R /AcroForm << /Fields [] /XFA 7 0 R >> >>`,
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R /AA << /O 6 0 R >> /Annots [${[
      link(1, `<< /S /URI /URI (${address}) >>`),
      link(2, '<< /S /URI /URI (file:///C:/Windows/) >>'),
      link(3, '<< /S /Launch /F (C:/Windows/System32/calc.exe) >>')
    ].join(' ')}] >>`,
    streamOf(`BT /F1 12 Tf ${text} ET`),
    `<< /S /JavaScript /JS (${script}) >>`,
    streamOf(xfa)
  ])
}

/** One A4 page that is only this JPEG, of the given size in pixels, as a scanner makes it. */
export function scannedPdf(jpeg: Buffer, width: number, height: number): Buffer {
  const picture = `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n${jpeg.toString('latin1')}\nendstream`
  return pdfOf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>',
    picture,
    streamOf('q 595 0 0 842 0 0 cm /Im1 Do Q')
  ])
}

const streamOf = (content: string): string => `<< /Length ${content.length} >>\nstream\n${content}\nendstream`

/** The file with these objects, numbered from 1; the first is the catalog. */
function pdfOf(objects: string[]): Buffer {
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}
