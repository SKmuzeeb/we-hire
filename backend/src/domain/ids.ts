import { createHash, randomUUID } from 'node:crypto'

/** Prefixed random identifier, e.g. `int_3f2a…`. Matches the `^[A-Za-z0-9_-]{1,64}$` id pattern. */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Normalise text before hashing so whitespace-only differences are not "conflicts". */
export function normalizeText(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim()
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
