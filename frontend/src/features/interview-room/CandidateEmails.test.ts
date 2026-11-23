import { describe, expect, it } from 'vitest'
import { mergeCandidates, nameFromEmail, parseCandidates } from './CandidateEmails'

describe('candidate email list', () => {
  it('reads one per line, commas, semicolons, spaces and "Name <email>"', () => {
    const r = parseCandidates('Priya Sharma <priya@x.com>; rahul.verma@x.com, a@b.io\n"Dev K" <dev@y.org>  z@q.in')
    expect(r.found).toEqual([
      { name: 'Priya Sharma', email: 'priya@x.com' },
      { name: 'Rahul Verma', email: 'rahul.verma@x.com' },
      { name: 'A', email: 'a@b.io' },
      { name: 'Dev K', email: 'dev@y.org' },
      { name: 'Z', email: 'z@q.in' },
    ])
    expect(r.invalid).toEqual([])
    expect(parseCandidates('hello, x@y').invalid).toEqual(['hello', 'x@y'])
  })

  it('makes a readable starting name from the address', () => {
    expect(nameFromEmail('priya.sharma_92@x.com')).toBe('Priya Sharma')
    expect(nameFromEmail('JOHN-doe@x.com')).toBe('John Doe')
  })

  it('skips duplicates (any case) and stops at the limit', () => {
    const one = [{ name: 'A', email: 'a@x.com' }]
    expect(mergeCandidates(one, [{ name: 'A2', email: 'A@X.com' }, { name: 'B', email: 'b@x.com' }]).map((c) => c.email)).toEqual(['a@x.com', 'b@x.com'])
    const many = Array.from({ length: 60 }, (_, i) => ({ name: `C${i}`, email: `c${i}@x.com` }))
    expect(mergeCandidates([], many)).toHaveLength(50)
  })
})
