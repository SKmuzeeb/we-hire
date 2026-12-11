import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerWebsite, splitUrl } from './website.js'

describe('website SEO host handling', () => {
  let directory: string
  let app: ReturnType<typeof Fastify>

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'hirenzo-website-test-'))
    await writeFile(
      join(directory, 'index.html'),
      '<!doctype html><html><head><meta name="robots" content="index, follow" /><link rel="canonical" href="https://hirenzo.hiretarget.in/" /></head><body>HIRENZO</body></html>',
    )
    app = Fastify({ logger: false })
    registerWebsite(app, directory)
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
    await rm(directory, { recursive: true, force: true })
  })

  it('keeps canonical production pages indexable', async () => {
    const response = await app.inject({
      url: splitUrl('/index.html'),
      headers: { host: 'hirenzo.hiretarget.in' },
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['x-robots-tag']).toBeUndefined()
    expect(response.body).toContain('canonical" href="https://hirenzo.hiretarget.in/"')
  })

  it('marks Catalyst aliases noindex while letting crawlers read the directive', async () => {
    const host = 'vivaxai-50047470751.development.catalystappsail.in'
    const page = await app.inject({ url: splitUrl('/index.html'), headers: { host } })
    const robots = await app.inject({ url: splitUrl('/robots.txt'), headers: { host } })

    expect(page.headers['x-robots-tag']).toBe('noindex, nofollow')
    expect(page.body).toContain('<meta name="robots" content="noindex, nofollow" />')
    expect(page.body).not.toContain('name="robots" content="index, follow"')
    expect(robots.body).toContain('Allow: /')
    expect(robots.body).not.toMatch(/Disallow: \/\s*$/m)
    expect(robots.body).toContain('Sitemap: https://hirenzo.hiretarget.in/sitemap.xml')
  })

  it('redirects the www alias to the production host preserving path and query', async () => {
    const response = await app.inject({
      url: splitUrl('/jobs?source=search'),
      headers: { host: 'www.hirenzo.hiretarget.in' },
    })

    expect(response.statusCode).toBe(301)
    expect(response.headers.location).toBe('https://hirenzo.hiretarget.in/jobs?source=search')
  })
})
