import { connectDatabase } from '../src/db/client.ts'
import { loadScenarios } from '../src/simulator/catalog.ts'
import { runScenario, type ScenarioRun } from '../src/simulator/runner.ts'
import { freshContext, harnessDb, writeReport } from './_harness.ts'

/**
 * Run scenario files through the real pipeline and write reports/scenario-run.md.
 *   npm run sim -- 8          one scenario
 *   npm run sim:all           all 30
 * Each scenario gets a fresh database on a local replica set (or --use-env).
 */
const only = process.argv.slice(2).find((a) => /^\d+$/.test(a))
const scenarios = loadScenarios().filter((s) => !only || s.number === Number(only))
const runs: ScenarioRun[] = []
const started = Date.now()
const env = await harnessDb('sim')
try {
  for (const s of scenarios) {
    const name = `${env.dbName}_s${s.number}_${Date.now() % 100000}`
    const scoped = await connectDatabase(env.uri, name)
    const ctx = await freshContext(scoped)
    const extra: { close(): Promise<void> }[] = []
    const run = await runScenario(ctx, s, {
      reconnect: async () => {
        const d = await connectDatabase(env.uri, name)
        extra.push(d)
        return d
      },
    })
    for (const d of extra) await d.close()
    await scoped.close()
    runs.push(run)
    console.log(`${run.passed ? 'PASS' : 'FAIL'}  scenario ${String(s.number).padStart(2, '0')} ${s.title} — ${run.assertions.filter((a) => a.pass).length}/${run.assertions.length} assertions, ${run.eventsDelivered} events, ${run.durationMs} ms`)
  }
} finally {
  await env.stop()
}

const passed = runs.filter((r) => r.passed).length
const md = [
  `# Scenario run`,
  ``,
  `- Date: ${new Date().toISOString()}`,
  `- Database: ${env.where}`,
  `- LLM: deterministic stub (scores are rubric checks; costs projected at Groq prices)`,
  `- Result: **${passed}/${runs.length} scenarios passed** in ${Math.round((Date.now() - started) / 1000)} s`,
  ``,
  `| # | Scenario | Proves | Result | Assertions | Events delivered | Notes |`,
  `| --- | --- | --- | --- | --- | --- | --- |`,
  ...runs.map((r) => `| ${r.number} | ${r.title} | ${r.proves.join(', ')} | ${r.passed ? '✅ pass' : '❌ FAIL'} | ${r.assertions.filter((a) => a.pass).length}/${r.assertions.length} | ${r.eventsDelivered} | ${r.notes.join('; ').replace(/\|/g, '/') || '—'} |`),
  ``,
  `## Assertions per scenario`,
  ``,
  ...runs.flatMap((r) => [
    `### ${String(r.number).padStart(2, '0')} — ${r.title}`,
    ``,
    `| Target | Check | Expected | Actual | |`,
    `| --- | --- | --- | --- | --- |`,
    ...r.assertions.map((a) => `| ${a.target} | ${a.check} | \`${JSON.stringify(a.expected)}\` | \`${JSON.stringify(a.actual)}\` | ${a.pass ? '✅' : '❌'} |`),
    ``,
  ]),
].join('\n')
writeReport(only ? `scenario-${only}` : 'scenario-run', md, runs)
process.exitCode = passed === runs.length ? 0 : 1
