/**
 * Deterministic ATS checks on resume text: what an applicant tracking system can
 * read (contact details, standard sections, dates, results) and which of a job's
 * skills the resume names. No model involved, so it is instant, repeatable and
 * still works when the AI provider is down.
 */

export type CheckStatus = 'pass' | 'warn' | 'fail'
export interface AtsCheck {
  id: string
  label: string
  status: CheckStatus
  detail: string
}
export interface AtsReport {
  /** 0–100: how readable and complete the resume is for an ATS. */
  score: number
  checks: AtsCheck[]
  wordCount: number
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
const PHONE = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,5}/
const YEAR = /\b(19[89]\d|20[0-4]\d)\b/g
const SECTIONS: { id: string; label: string; pattern: RegExp; points: number }[] = [
  { id: 'experience', label: 'Work experience section', pattern: /^\s*(work\s+|professional\s+)?(experience|employment|work\s+history|internships?)\b/im, points: 15 },
  { id: 'education', label: 'Education section', pattern: /^\s*(education|academic|qualifications?)\b/im, points: 10 },
  { id: 'skills', label: 'Skills section', pattern: /^\s*(technical\s+|key\s+|core\s+)?(skills|technologies|tech\s+stack|competencies|tools)\b/im, points: 10 },
]

export function extractEmail(text: string): string | null {
  return text.match(EMAIL)?.[0]?.toLowerCase() ?? null
}

export function extractPhone(text: string): string | null {
  for (const m of text.matchAll(new RegExp(PHONE, 'g'))) {
    const digits = m[0].replace(/\D/g, '')
    // A year range like "2019 2023" is not a phone number.
    if (digits.length >= 10 && digits.length <= 13) return m[0].trim()
  }
  return null
}

/** The candidate's name is usually the first short line with only letters. */
export function guessName(text: string): string | null {
  for (const raw of text.split('\n').slice(0, 8)) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (/^[A-Za-z][A-Za-z .'-]{2,48}$/.test(line) && line.split(' ').length <= 5 && !/\b(resume|curriculum|vitae|cv|profile)\b/i.test(line)) return line
  }
  return null
}

export function analyseAts(text: string): AtsReport {
  const words = text.split(/\s+/).filter(Boolean).length
  const checks: AtsCheck[] = []
  let score = 0
  const add = (c: AtsCheck, points: number, got: number) => {
    checks.push(c)
    score += Math.round(points * got)
  }

  if (words < 80) {
    add({ id: 'readable', label: 'Text can be read', status: 'fail', detail: 'Almost no text could be read. The PDF is probably a scanned image or uses text as pictures; most ATS will see it as empty. Export it from Word or Google Docs as a text PDF.' }, 15, 0)
  } else add({ id: 'readable', label: 'Text can be read', status: 'pass', detail: `${words} words read from the PDF.` }, 15, 1)

  const email = extractEmail(text)
  add({ id: 'email', label: 'Email address', status: email ? 'pass' : 'fail', detail: email ? 'Found.' : 'No email address found. Recruiters cannot contact the candidate.' }, 10, email ? 1 : 0)
  const phone = extractPhone(text)
  add({ id: 'phone', label: 'Phone number', status: phone ? 'pass' : 'warn', detail: phone ? 'Found.' : 'No phone number found.' }, 5, phone ? 1 : 0)

  for (const s of SECTIONS) {
    const ok = s.pattern.test(text)
    add({ id: s.id, label: s.label, status: ok ? 'pass' : s.id === 'experience' ? 'fail' : 'warn', detail: ok ? 'Found with a standard heading.' : `No standard "${s.label.replace(' section', '')}" heading. ATS look for common headings to split the resume into fields.` }, s.points, ok ? 1 : 0)
  }

  const years = new Set(text.match(YEAR) ?? [])
  add(
    { id: 'dates', label: 'Dates for roles and education', status: years.size >= 2 ? 'pass' : 'warn', detail: years.size >= 2 ? 'Dates found.' : 'Few or no dates. Add start and end dates (e.g. "Jan 2022 – Present").' },
    10,
    years.size >= 2 ? 1 : years.size === 1 ? 0.5 : 0,
  )

  const bullets = text.split('\n').filter((l) => /^\s*([-•●▪◦*–]|\d+\.)\s+\S/.test(l))
  const measured = text.split('\n').filter((l) => /\d+\s*(%|percent|x\b|k\b|lakh|crore|users|customers|ms\b|hours|days)|₹|\$\s?\d/i.test(l)).length
  add({ id: 'results', label: 'Measurable results', status: measured >= 3 ? 'pass' : measured >= 1 ? 'warn' : 'fail', detail: measured >= 3 ? `${measured} lines show numbers or impact.` : 'Add numbers to achievements (e.g. "cut load time by 40%", "served 50k users").' }, 10, Math.min(1, measured / 3))
  add({ id: 'bullets', label: 'Bullet points', status: bullets.length >= 4 ? 'pass' : 'warn', detail: bullets.length >= 4 ? 'Easy to scan.' : 'Use bullet points for responsibilities and results; long paragraphs are hard to scan.' }, 5, bullets.length >= 4 ? 1 : bullets.length / 4)

  const lengthOk = words >= 250 && words <= 1200
  add(
    { id: 'length', label: 'Length', status: lengthOk ? 'pass' : 'warn', detail: lengthOk ? 'A good length (1–2 pages).' : words < 250 ? 'Short: add detail about projects, roles and results.' : 'Long: keep it to 1–2 pages of the most relevant work.' },
    10,
    lengthOk ? 1 : 0.4,
  )

  return { score: Math.max(0, Math.min(100, score)), checks, wordCount: words }
}

// ---- skill matching against a job's required skills

const ALIASES: Record<string, string[]> = {
  javascript: ['js', 'ecmascript'],
  typescript: ['ts'],
  'node.js': ['node', 'nodejs', 'node js'],
  react: ['react.js', 'reactjs'],
  'next.js': ['nextjs', 'next'],
  'vue.js': ['vue', 'vuejs'],
  kubernetes: ['k8s'],
  postgresql: ['postgres', 'psql'],
  mongodb: ['mongo'],
  'amazon web services': ['aws'],
  aws: ['amazon web services'],
  'google cloud': ['gcp'],
  gcp: ['google cloud'],
  'machine learning': ['ml'],
  'artificial intelligence': ['ai'],
  'ci/cd': ['ci cd', 'continuous integration', 'github actions', 'jenkins'],
  'rest apis': ['rest', 'restful', 'rest api'],
  'rest api': ['rest', 'restful', 'rest apis'],
  golang: ['go'],
  'c#': ['csharp', '.net'],
  'c++': ['cpp'],
}

const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9+#./ ]+/g, ' ').replace(/\s+/g, ' ')} `

function mentions(haystack: string, term: string): boolean {
  const t = term.toLowerCase().trim()
  if (!t) return false
  // Whole-word match ("Go" must not match "Google"); dots and symbols are kept so "Node.js" and "C#" work.
  const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^a-z0-9+#])${escaped}($|[^a-z0-9+#])`).test(haystack)
}

/** Which of the job's skills the resume names (including common aliases and multi-word skills). */
export function matchSkills(text: string, skills: string[]): { matched: string[]; missing: string[] } {
  const hay = norm(text)
  const matched: string[] = []
  const missing: string[] = []
  for (const skill of skills) {
    const key = skill.toLowerCase().trim()
    const variants = [key, ...(ALIASES[key] ?? [])]
    // "Testing & Accessibility" counts when every meaningful word appears.
    const words = key.split(/[^a-z0-9+#.]+/).filter((w) => w.length > 2 && !['and', 'with', 'the'].includes(w))
    const hit = variants.some((v) => mentions(hay, norm(v).trim())) || (words.length > 1 && words.every((w) => mentions(hay, w)))
    ;(hit ? matched : missing).push(skill)
  }
  return { matched, missing }
}

export type FitTier = 'best' | 'moderate' | 'not_fit'
export const tierFor = (score: number): FitTier => (score >= 75 ? 'best' : score >= 50 ? 'moderate' : 'not_fit')

/**
 * Overall match for a job (0–100). The AI's judgement of demonstrated experience
 * weighs most; the skill match keeps it grounded; ATS readability matters a little.
 * Without the AI (provider down), skill match and readability decide alone.
 */
export function matchScore(parts: { fitScore: number | null; keywordScore: number; atsScore: number }): number {
  const s = parts.fitScore === null ? 0.65 * parts.keywordScore + 0.35 * parts.atsScore : 0.5 * parts.fitScore + 0.35 * parts.keywordScore + 0.15 * parts.atsScore
  return Math.round(Math.max(0, Math.min(100, s)))
}
