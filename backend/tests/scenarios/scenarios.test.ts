import { describe, expect, it } from 'vitest'
import { loadScenarios } from '../../src/simulator/catalog.ts'
import { runScenario } from '../../src/simulator/runner.ts'
import { createTestApp } from '../helpers/testApp.ts'

/**
 * One automated test per brief scenario (1–30). Each runs its scenario file
 * through the real ingest → apply → jobs → evaluation pipeline on a fresh
 * database and checks every expectation written in the file.
 */
const scenarios = loadScenarios()

describe('brief scenarios', () => {
  it('has all 30 scenario files', () => {
    expect(scenarios.map((s) => s.number)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1))
  })

  for (const s of scenarios) {
    it(`scenario ${String(s.number).padStart(2, '0')}: ${s.title} [${s.proves.join(', ')}]`, async () => {
      const t = await createTestApp()
      try {
        const run = await runScenario(t.ctx, s, { reconnect: () => t.reconnect() })
        const failed = run.assertions.filter((a) => !a.pass)
        expect(failed, `failed assertions:\n${JSON.stringify(failed, null, 2)}\nnotes: ${run.notes.join(' | ')}`).toEqual([])
        expect(run.assertions.length).toBeGreaterThan(0)
      } finally {
        await t.close()
      }
    }, s.interviews.some((i) => i.count > 1) ? 600_000 : 180_000)
  }
})
