import { describe, expect, it } from 'vitest'
import { originalPath } from '../../src/vercel.ts'

describe('Vercel path rebuilding', () => {
  it('restores the API path from the route parameter or the /api prefix', () => {
    expect(originalPath('/api?__path=/interviews&page=2')).toBe('/interviews?page=2')
    expect(originalPath('/api?__path=')).toBe('/')
    expect(originalPath('/api/auth/login')).toBe('/auth/login')
    expect(originalPath('/api')).toBe('/')
    expect(originalPath('/api/reports/r1?mode=cached')).toBe('/reports/r1?mode=cached')
  })
})
