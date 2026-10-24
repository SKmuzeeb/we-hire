import { issueDevToken } from '../src/auth/devAuth.ts'
import { getCollections } from '../src/db/collections.ts'
import { connectFromEnv } from './_connect.ts'

/**
 * DEVELOPMENT ONLY. Mint a signed bearer token for a seeded user or candidate.
 *   npm run dev:token -- --user usr_acme_reviewer
 *   npm run dev:token -- --candidate cand_acme_001 --interview int_acme_demo_001
 * The tenant is read from the database record, not from an argument.
 */
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const secret = process.env.DEV_AUTH_SECRET ?? ''
if (secret.length < 32) {
  console.error('Set DEV_AUTH_SECRET (at least 32 characters) in backend/.env first.')
  process.exit(1)
}

const database = await connectFromEnv()
try {
  const c = getCollections(database.db)
  const userId = arg('user')
  const candidateId = arg('candidate')
  if (userId) {
    const user = await c.users.findOne({ userId, status: 'active' })
    if (!user) throw new Error(`Active user ${userId} not found`)
    console.log(issueDevToken(secret, { kind: 'user', sub: userId, tid: user.tenantId }))
  } else if (candidateId) {
    const interviewId = arg('interview')
    if (!interviewId) throw new Error('--interview is required for a candidate token')
    const interview = await c.interviews.findOne({ interviewId, candidateId })
    if (!interview) throw new Error(`Interview ${interviewId} for candidate ${candidateId} not found`)
    console.log(issueDevToken(secret, { kind: 'candidate', sub: candidateId, tid: interview.tenantId, iid: interviewId }))
  } else {
    console.error('Usage: npm run dev:token -- --user <userId> | --candidate <candidateId> --interview <interviewId>')
    process.exitCode = 1
  }
} catch (err) {
  console.error((err as Error).message)
  process.exitCode = 1
} finally {
  await database.close()
}
