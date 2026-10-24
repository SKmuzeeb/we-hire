import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scenarioSchema, type Scenario } from './types.ts'

/** Scenario files live in <repo>/scenarios. */
export const SCENARIO_DIR = fileURLToPath(new URL('../../../scenarios', import.meta.url))

export function loadScenarios(dir = SCENARIO_DIR): Scenario[] {
  return readdirSync(dir)
    .filter((f) => /^\d{2}-.+\.json$/.test(f))
    .sort()
    .map((f) => {
      const parsed = scenarioSchema.safeParse(JSON.parse(readFileSync(join(dir, f), 'utf8')))
      if (!parsed.success) throw new Error(`Invalid scenario ${f}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
      return parsed.data
    })
}
