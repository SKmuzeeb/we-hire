import { useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Download, FileSpreadsheet, Loader2, Mail, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { candidatesFromRows, readCandidateFile, TEMPLATE_CSV } from './candidateSheet'

export interface CandidateEntry {
  name: string
  email: string
}

export const MAX_CANDIDATES = 50
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/

/** "priya.sharma_92@x.com" → "Priya Sharma": a starting name the recruiter can edit. */
export function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? ''
  const words = local.replace(/[0-9]+/g, ' ').split(/[._\-+\s]+/).filter(Boolean)
  return words.length ? words.map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase()).join(' ') : local
}

/**
 * Pull every candidate out of pasted text: one per line, or separated by commas / semicolons / spaces.
 * "Priya Sharma <priya@x.com>" keeps the name; a bare address gets a name from the address.
 */
export function parseCandidates(text: string): { found: CandidateEntry[]; invalid: string[] } {
  const found: CandidateEntry[] = []
  const invalid: string[] = []
  for (const part of text.split(/[\n,;]+/)) {
    // Either `Name <email>` (the name cannot contain "@") or a single word.
    for (const m of part.matchAll(/"?([^"<@]*?)"?\s*<\s*([^>]+?)\s*>|(\S+)/g)) {
      if (m[2] !== undefined) {
        const email = m[2].trim()
        if (EMAIL.test(email)) found.push({ name: m[1]!.trim() || nameFromEmail(email), email })
        else invalid.push(m[0].trim())
      } else if (m[3]) {
        if (EMAIL.test(m[3])) found.push({ name: nameFromEmail(m[3]), email: m[3] })
        else invalid.push(m[3])
      }
    }
  }
  return { found, invalid }
}

/** Add candidates, skipping addresses already in the list (case-insensitive) and anything past the limit. */
export function mergeCandidates(list: CandidateEntry[], add: CandidateEntry[]): CandidateEntry[] {
  const seen = new Set(list.map((c) => c.email.toLowerCase()))
  const out = [...list]
  for (const c of add) {
    if (out.length >= MAX_CANDIDATES) break
    if (seen.has(c.email.toLowerCase())) continue
    seen.add(c.email.toLowerCase())
    out.push(c)
  }
  return out
}

/**
 * Multi-email entry for scheduling: type or paste one or many addresses (Enter, comma or paste adds them),
 * each becomes an editable row with a name. Every candidate gets their own interview, link and questions.
 */
export function CandidateEmails({
  value,
  onChange,
  disabled,
  inputId = 'c-emails',
  people = 'candidates',
  templateName = 'hirenzo-candidates-template.csv',
}: {
  value: CandidateEntry[]
  onChange: (next: CandidateEntry[]) => void
  disabled?: boolean
  /** The text box's id (a page may have its own label for it). */
  inputId?: string
  /** Who is being added, for labels: "candidates", "teammates". */
  people?: string
  templateName?: string
}) {
  const [draft, setDraft] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  /** An Excel (.xlsx) or CSV list of candidates: Name + Email columns (or any column of email addresses). */
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setReading(true)
    setProblem(null)
    setNotice(null)
    try {
      const { found, skipped } = candidatesFromRows(await readCandidateFile(file))
      if (!found.length) {
        setProblem(`No email addresses found in ${file.name}. Put them in a column headed “Email” (and names under “Name”).`)
        return
      }
      const next = mergeCandidates(value, found)
      const added = next.length - value.length
      const left = found.length - added
      onChange(next)
      setNotice(
        `Added ${added} ${added === 1 ? people.replace(/s$/, '') : people} from ${file.name}` +
          (left > 0 ? (next.length >= MAX_CANDIDATES ? ` · ${left} not added (limit ${MAX_CANDIDATES} per batch)` : ` · ${left} already in the list`) : '') +
          (skipped ? ` · ${skipped} row${skipped === 1 ? '' : 's'} without a valid email skipped` : '') +
          '.',
      )
    } catch (err) {
      setProblem(err instanceof Error && /xlsx|CSV|5 MB/.test(err.message) ? err.message : `Could not read ${file.name}. Save it as .xlsx or .csv and try again.`)
    } finally {
      setReading(false)
    }
  }
  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: 'text/csv' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: templateName })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const add = (text: string) => {
    const { found, invalid } = parseCandidates(text)
    const next = mergeCandidates(value, found)
    onChange(next)
    const skipped = found.length - (next.length - value.length)
    setProblem(
      invalid.length
        ? `Not an email address: ${invalid.slice(0, 3).join(', ')}${invalid.length > 3 ? '…' : ''}`
        : skipped > 0
          ? next.length >= MAX_CANDIDATES
            ? `Up to ${MAX_CANDIDATES} ${people} at a time.`
            : `${skipped} already in the list.`
          : null,
    )
    // Keep what could not be read so it can be fixed.
    setDraft(invalid.join(', '))
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'Enter' || e.key === ',' || e.key === ';' || e.key === 'Tab') && draft.trim()) {
      e.preventDefault()
      add(draft)
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text')
    if (/[\n,;]|\s\S+@/.test(text)) {
      e.preventDefault()
      add(`${draft} ${text}`)
    }
  }

  return (
    <div className="space-y-2">
      <div className="space-y-2">
        <Input
          id={inputId}
          value={draft}
          disabled={disabled || value.length >= MAX_CANDIDATES}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
          onBlur={() => draft.trim() && add(draft)}
          placeholder={value.length ? 'Add another email…' : 'name@example.com, or paste a list'}
          aria-describedby={`${inputId}-hint`}
          aria-invalid={problem?.startsWith('Not') || undefined}
        />
        <input ref={fileInput} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" aria-label={`Upload an Excel or CSV list of ${people}`} onChange={(e) => void onFile(e)} />
        {/* Buttons on their own row, wrapping: they never push the field out of a narrow card. */}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={disabled || reading || value.length >= MAX_CANDIDATES} onClick={() => fileInput.current?.click()} title="Upload an Excel (.xlsx) or CSV file with Name and Email columns">
            {reading ? <Loader2 aria-hidden className="animate-spin" /> : <FileSpreadsheet aria-hidden />}
            Upload Excel / CSV
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={downloadTemplate} title="Download the sheet with the Name and Email headers, fill it in, then upload it">
            <Download aria-hidden />
            Download template
          </Button>
        </div>
      </div>
      {notice && !problem && (
        <p className="text-xs text-success" role="status">
          {notice}
        </p>
      )}
      <p id={`${inputId}-hint`} className={problem ? 'text-xs text-danger' : 'text-xs text-ink-muted'} role={problem ? 'alert' : undefined}>
        {problem ?? `Press Enter or comma to add, paste a list (“Name <email>” works), or upload an Excel / CSV sheet with Name and Email columns. Up to ${MAX_CANDIDATES}.`}
      </p>
      {value.length > 0 && (
        <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border" aria-label={people === 'candidates' ? 'Candidates to schedule' : `${people[0]!.toUpperCase()}${people.slice(1)} to add`}>
          {value.map((c, i) => (
            <li key={c.email} className="flex items-center gap-2 px-2.5 py-1.5">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary">
                <Mail aria-hidden className="size-3.5" />
              </span>
              <input
                aria-label={`Name for ${c.email}`}
                value={c.name}
                disabled={disabled}
                onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                className="w-28 min-w-0 shrink rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium text-ink hover:border-border focus:border-focus focus:outline-none sm:w-36"
              />
              <span className="min-w-0 flex-1 truncate text-xs text-ink-secondary">{c.email}</span>
              <button type="button" disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove ${c.email}`} className="rounded p-1 text-ink-muted hover:bg-surface-muted hover:text-danger">
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
