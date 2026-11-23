import { nameFromEmail, type CandidateEntry } from './CandidateEmails'

/**
 * Candidates from a spreadsheet (Excel .xlsx or .csv): a header row with an "Email" column (and "Name", or
 * "First name" + "Last name") is used when present; otherwise every row's first email address is taken, with the
 * first other text cell in that row as the name. Rows without a valid email are counted as skipped.
 */
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/
const text = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v)).trim()

export function candidatesFromRows(rows: unknown[][]): { found: CandidateEntry[]; skipped: number } {
  const cells = rows.map((r) => (Array.isArray(r) ? r.map(text) : [])).filter((r) => r.some(Boolean))
  const found: CandidateEntry[] = []
  let skipped = 0
  const headerAt = cells.slice(0, 5).findIndex((r) => r.some((c) => /^e-?mail(\s*(id|address))?$/i.test(c)))
  if (headerAt >= 0) {
    const head = cells[headerAt]!.map((c) => c.toLowerCase())
    const col = (re: RegExp) => head.findIndex((c) => re.test(c))
    const emailCol = col(/^e-?mail(\s*(id|address))?$/)
    const nameCol = col(/^(full\s*name|name|candidate(\s*name)?|student(\s*name)?)$/)
    const firstCol = col(/^first\s*name$/)
    const lastCol = col(/^(last\s*name|surname)$/)
    for (const r of cells.slice(headerAt + 1)) {
      const email = (r[emailCol] ?? '').replace(/^mailto:/i, '')
      if (!EMAIL.test(email)) {
        skipped++
        continue
      }
      const name = nameCol >= 0 ? (r[nameCol] ?? '') : [firstCol >= 0 ? r[firstCol] : '', lastCol >= 0 ? r[lastCol] : ''].filter(Boolean).join(' ')
      found.push({ name: name || nameFromEmail(email), email })
    }
    return { found, skipped }
  }
  for (const r of cells) {
    const email = r.find((c) => EMAIL.test(c.replace(/^mailto:/i, '')))?.replace(/^mailto:/i, '')
    if (!email) {
      skipped++
      continue
    }
    const name = r.find((c) => c && !c.includes('@') && !/^[\d\s+()-]+$/.test(c))
    found.push({ name: name || nameFromEmail(email), email })
  }
  return { found, skipped }
}

/** Minimal CSV reader: commas or semicolons, quoted fields with "" escapes, CRLF or LF. */
export function parseCsv(input: string): string[][] {
  const src = input.replace(/^﻿/, '')
  const delimiter = (src.split(/\r?\n/)[0] ?? '').split(';').length > (src.split(/\r?\n/)[0] ?? '').split(',').length ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** File text via FileReader (works in every browser, also where File.text() is missing). */
const readText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result ?? ''))
    r.onerror = () => reject(r.error ?? new Error('read failed'))
    r.readAsText(file)
  })

/** Read the first sheet of an .xlsx, or a .csv, into rows. The Excel reader loads only when a file is picked. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024
export const MAX_ROWS = 5000

export async function readCandidateFile(file: File): Promise<unknown[][]> {
  const name = file.name.toLowerCase()
  if (file.size > MAX_FILE_BYTES) throw new Error('That file is over 5 MB. Keep just the Name and Email columns (xlsx or CSV) and try again.')
  return (await readRows(file, name)).slice(0, MAX_ROWS)
}

async function readRows(file: File, name: string): Promise<unknown[][]> {
  if (name.endsWith('.csv') || file.type === 'text/csv') return parseCsv(await readText(file))
  if (name.endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser')
    return (await readSheet(file)) as unknown[][]
  }
  throw new Error('Use an Excel (.xlsx) or CSV file. Old .xls files: open in Excel and “Save as” .xlsx.')
}

/** The sheet recruiters download, fill in and upload: the Name / Email headers the reader looks for, two example rows. The BOM makes Excel read it as UTF-8. */
export const TEMPLATE_CSV = '﻿Name,Email\nPriya Sharma,priya.sharma@example.com\nRahul Verma,rahul.verma@example.com\n'
