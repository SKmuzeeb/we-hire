import type { Db, Document, Filter } from 'mongodb'
import { getCollections } from './collections.ts'
import { normalizeEmail } from '../domain/ids.ts'

/**
 * Baseline SYNTHETIC identities only: two tenants (customers), their staff
 * users and one job description each. No interviews, answers, evaluations or
 * charges are seeded — those are produced only by the real pipeline (via the
 * app, the API or the simulator). Safe to re-run: `$setOnInsert` never
 * overwrites or deletes anything.
 */
const T0 = new Date('2026-10-01T09:00:00.000Z')

export const SEED = {
  tenants: { acme: 'tenant_acme', globex: 'tenant_globex', platform: 'tenant_platform' },
  users: {
    platformAdmin: 'usr_platform_admin',
    acmeAdmin: 'usr_acme_admin',
    acmeRecruiter: 'usr_acme_recruiter',
    acmeReviewer: 'usr_acme_reviewer',
    acmeReviewer2: 'usr_acme_reviewer2',
    globexAdmin: 'usr_globex_admin',
    globexReviewer: 'usr_globex_reviewer',
  },
  jd: { acme: 'jd_acme_backend', globex: 'jd_globex_data' },
} as const

async function upsert<T extends Document>(db: Db, coll: string, filter: Filter<T>, doc: T) {
  const r = await db.collection<T>(coll).updateOne(filter, { $setOnInsert: doc }, { upsert: true })
  return r.upsertedCount
}

export async function seedDatabase(db: Db) {
  let inserted = 0
  for (const [tenantId, name] of [
    [SEED.tenants.acme, 'Acme Talent (synthetic)'],
    [SEED.tenants.globex, 'Globex Hiring (synthetic)'],
    // The product operator's own tenant. It has no interviews; it only holds platform_admin users.
    [SEED.tenants.platform, 'Resilient Interview Swarm (product admin)'],
  ] as const) {
    inserted += await upsert(db, 'tenants', { tenantId }, { tenantId, name, status: 'active', createdAt: T0, updatedAt: T0 })
  }
  const users = [
    [SEED.users.platformAdmin, SEED.tenants.platform, 'product-admin@resilient-interview-swarm.example.test', 'Product Admin', 'platform_admin'],
    [SEED.users.acmeAdmin, SEED.tenants.acme, 'admin@acme.example.test', 'Acme Admin', 'admin'],
    [SEED.users.acmeRecruiter, SEED.tenants.acme, 'recruiter@acme.example.test', 'Acme Recruiter', 'recruiter'],
    [SEED.users.acmeReviewer, SEED.tenants.acme, 'reviewer@acme.example.test', 'Acme Reviewer One', 'reviewer'],
    [SEED.users.acmeReviewer2, SEED.tenants.acme, 'reviewer2@acme.example.test', 'Acme Reviewer Two', 'reviewer'],
    [SEED.users.globexAdmin, SEED.tenants.globex, 'admin@globex.example.test', 'Globex Admin', 'admin'],
    [SEED.users.globexReviewer, SEED.tenants.globex, 'reviewer@globex.example.test', 'Globex Reviewer', 'reviewer'],
  ] as const
  for (const [userId, tenantId, email, displayName, role] of users) {
    inserted += await upsert(db, 'users', { userId }, { userId, tenantId, email, emailNormalized: normalizeEmail(email), displayName, role, status: 'active', createdAt: T0, updatedAt: T0 })
  }
  inserted += await upsert(db, 'job_descriptions', { tenantId: SEED.tenants.acme, jobDescriptionId: SEED.jd.acme }, {
    jobDescriptionId: SEED.jd.acme,
    tenantId: SEED.tenants.acme,
    title: 'Senior Backend Engineer (Node.js)',
    description:
      'Synthetic JD. Build and operate reliable Node.js services for a multi-tenant SaaS platform: idempotent APIs, durable persistence, background processing with retries, and strict tenant isolation.',
    requiredSkills: ['Node.js runtime', 'Asynchronous programming', 'API design', 'Databases', 'Error handling', 'Reliability', 'Security'],
    seniority: 'senior',
    createdBy: SEED.users.acmeRecruiter,
    createdAt: T0,
    updatedAt: T0,
  })
  inserted += await upsert(db, 'job_descriptions', { tenantId: SEED.tenants.globex, jobDescriptionId: SEED.jd.globex }, {
    jobDescriptionId: SEED.jd.globex,
    tenantId: SEED.tenants.globex,
    title: 'Data Engineer',
    description: 'Synthetic JD. Design batch and streaming pipelines with data quality checks and idempotent loads.',
    requiredSkills: ['SQL', 'Data modelling', 'Pipelines', 'Data quality'],
    seniority: 'mid',
    createdBy: SEED.users.globexAdmin,
    createdAt: T0,
    updatedAt: T0,
  })
  const c = getCollections(db)
  const counts = { tenants: await c.tenants.countDocuments(), users: await c.users.countDocuments(), jobDescriptions: await c.jobDescriptions.countDocuments() }
  return { inserted, counts }
}
