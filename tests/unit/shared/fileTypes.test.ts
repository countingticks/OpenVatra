// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { attachableExtensions, opensInOwnApp } from '../../../src/shared/fileTypes'

describe('attachableExtensions', () => {
  it('is the list core uses, in the same order', () => {
    const path = new URL('../../../core/internal/attachments/testdata/types.json', import.meta.url)
    const types = JSON.parse(readFileSync(path, 'utf-8')) as { attachable: string[] }
    expect(attachableExtensions).toEqual(types.attachable)
  })
})

describe('opensInOwnApp', () => {
  it.each([
    'report.pdf',
    'letter.docx',
    'book.xlsx',
    'slides.pptx',
    'novel.epub',
    'notes.txt',
    'README.md',
    'table.csv',
    'table.tsv',
    'main.log',
    'REPORT.PDF',
    'archive.bat.txt',
    'C:\\Users\\ana\\My files\\report.pdf'
  ])('allows %s', (name) => {
    expect(opensInOwnApp(name)).toBe(true)
  })

  it.each([
    'run.bat',
    'run.cmd',
    'run.ps1',
    'run.js',
    'run.py',
    'page.html',
    'report.lnk',
    'setup.exe',
    'book.xlsm',
    'slides.pptm',
    'report.pdf.bat',
    'report.pdf.',
    'report.pdf ',
    'README',
    'pdf',
    'C:\\notes.txt\\README',
    ''
  ])('refuses %j', (name) => {
    expect(opensInOwnApp(name)).toBe(false)
  })
})
