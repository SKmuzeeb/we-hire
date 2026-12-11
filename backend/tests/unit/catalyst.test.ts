import { describe, expect, it } from 'vitest'
import { splitUrl, WEBSITE_PREFIX } from '../../src/api/website.ts'
import { loadConfig } from '../../src/config/env.ts'

describe('Zoho Catalyst AppSail hosting', () => {
  it('sends /api/* to the API unchanged and everything else to the website', () => {
    expect(splitUrl('/api/health')).toBe('/health')
    expect(splitUrl('/api/interviews?page=2')).toBe('/interviews?page=2')
    expect(splitUrl('/api')).toBe('/')
    expect(splitUrl('/interviews/int_1')).toBe(`${WEBSITE_PREFIX}/interviews/int_1`)
    expect(splitUrl('/apifoo')).toBe(`${WEBSITE_PREFIX}/apifoo`)
    expect(splitUrl('/')).toBe(`${WEBSITE_PREFIX}/`)
  })

  it('listens on the Catalyst port on all interfaces', () => {
    const base = { MONGODB_URI: 'mongodb://localhost:27017', AUTH_SECRET: 'x'.repeat(40), EMAIL_PROVIDER: 'log', HOST: '127.0.0.1', PORT: '8080' }
    expect(loadConfig(base)).toMatchObject({ PORT: 8080, HOST: '127.0.0.1' })
    expect(loadConfig({ ...base, X_ZOHO_CATALYST_LISTEN_PORT: '9000' })).toMatchObject({ PORT: 9000, HOST: '0.0.0.0' })
  })
})
