import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { claimJob, enqueueJob } from '../../src/services/jobs.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

describe('job lanes (Simulation Lab isolation)', () => {
  it('the live worker never claims a simulation’s jobs, and a simulation never claims live jobs', async () => {
    const past = new Date(Date.now() - 1000)
    const sim = { ...t.ctx, jobLane: 'sim:test-run' }
    await enqueueJob(sim, { jobId: 'lane-test:sim', tenantId: 'tenant_acme', kind: 'outage_check', interviewId: null, runAt: past, payload: { n: 1, openedAtMs: 0 } })
    await enqueueJob(t.ctx, { jobId: 'lane-test:live', tenantId: 'tenant_acme', kind: 'outage_check', interviewId: null, runAt: past, payload: { n: 1, openedAtMs: 0 } })

    const live = await claimJob(t.ctx, ['outage_check'])
    expect(live?.jobId).toBe('lane-test:live')
    expect(await claimJob(t.ctx, ['outage_check'])).toBeNull()

    const simJob = await claimJob(sim, ['outage_check'])
    expect(simJob?.jobId).toBe('lane-test:sim')
    expect(simJob?.lane).toBe('sim:test-run')
  })
})
