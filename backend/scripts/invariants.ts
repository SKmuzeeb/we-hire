import { createContext } from '../src/app/createContext.ts'
import { checkInvariants } from '../src/services/invariants.ts'
import { harnessConfig } from './_harness.ts'
import { connectFromEnv } from './_connect.ts'

/** Print the A1 invariants for the configured database (all tenants). Read-only. */
const database = await connectFromEnv()
try {
  const r = await checkInvariants(createContext(harnessConfig(), database), null)
  console.table({ ...r, checked: undefined })
  console.log('checked:', r.checked)
  console.log(r.ok ? 'INVARIANTS OK' : 'INVARIANTS VIOLATED')
  process.exitCode = r.ok ? 0 : 1
} finally {
  await database.close()
}
