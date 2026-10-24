import { describe, expect, it } from 'vitest'
import { checkDatabase, setupDatabase } from '../../src/db/setup.ts'
import { SEED, seedDatabase } from '../../src/db/seed.ts'
import { collections } from '../../src/db/schema.ts'
import { connectTestDb } from '../helpers/testApp.ts'

describe('db:setup (collections, validators, indexes)', () => {
  it('creates every collection and index, and a second run changes nothing', async () => {
    const { database } = await connectTestDb()
    try {
      const first = await setupDatabase(database.db)
      expect(first.createdCollections).toHaveLength(collections.length)
      expect(first.createdIndexes.length).toBe(collections.reduce((n, c) => n + c.indexes.length, 0))
      expect(first.conflicts).toEqual([])

      const second = await setupDatabase(database.db)
      expect(second.createdCollections).toEqual([])
      expect(second.createdIndexes).toEqual([])
      expect(second.conflicts).toEqual([])
      expect((await checkDatabase(database.db)).ok).toBe(true)
    } finally {
      await database.close()
    }
  })

  it('never drops data: re-running setup keeps existing documents', async () => {
    const { database } = await connectTestDb()
    try {
      await setupDatabase(database.db)
      await seedDatabase(database.db)
      const before = await database.db.collection('answers').countDocuments()
      await setupDatabase(database.db)
      expect(await database.db.collection('answers').countDocuments()).toBe(before)
    } finally {
      await database.close()
    }
  })

  it('reports (and does not modify) an index whose name conflicts', async () => {
    const { database } = await connectTestDb()
    try {
      await database.db.createCollection('tenants')
      await database.db.collection('tenants').createIndex({ name: 1 }, { name: 'uniq_tenantId' })
      const r = await setupDatabase(database.db)
      expect(r.conflicts.some((c) => c.startsWith('tenants.uniq_tenantId'))).toBe(true)
      const idx = (await database.db.collection('tenants').indexes()).find((i) => i.name === 'uniq_tenantId')
      expect(idx?.key).toEqual({ name: 1 })
    } finally {
      await database.close()
    }
  })

  it('schema validation rejects malformed documents', async () => {
    const { database } = await connectTestDb()
    try {
      await setupDatabase(database.db)
      await expect(database.db.collection('answers').insertOne({ answerId: 'a1', tenantId: 't1' })).rejects.toMatchObject({ code: 121 })
      await expect(
        database.db.collection('evaluations').insertOne({
          evaluationId: 'e1', tenantId: 't1', interviewId: 'i1', questionId: 'q1', answerId: 'a1', competency: 'x', classification: 'answered',
          score: 9, maxScore: 4, evidenceIds: [], rubricVersion: 'r', promptVersion: 'p', modelId: 'm', status: 'completed', createdAt: new Date(),
        }),
      ).rejects.toMatchObject({ code: 121 })
    } finally {
      await database.close()
    }
  })

  it('checkDatabase reports missing pieces on an empty database', async () => {
    const { database } = await connectTestDb()
    try {
      const r = await checkDatabase(database.db)
      expect(r.ok).toBe(false)
      expect(r.missingCollections).toContain('answers')
    } finally {
      await database.close()
    }
  })
})

describe('db:seed', () => {
  it('is repeatable: the second run inserts nothing and counts are unchanged', async () => {
    const { database } = await connectTestDb()
    try {
      await setupDatabase(database.db)
      const first = await seedDatabase(database.db)
      expect(first.inserted).toBeGreaterThan(20)
      const second = await seedDatabase(database.db)
      expect(second.inserted).toBe(0)
      expect(second.counts).toEqual(first.counts)
    } finally {
      await database.close()
    }
  })

  it('does not overwrite documents changed after seeding', async () => {
    const { database } = await connectTestDb()
    try {
      await setupDatabase(database.db)
      await seedDatabase(database.db)
      await database.db.collection('review_inbox').updateOne({ reviewItemId: SEED.reviewItems.acme }, { $set: { status: 'decided', decision: 'hold' } })
      await seedDatabase(database.db)
      expect(await database.db.collection('review_inbox').findOne({ reviewItemId: SEED.reviewItems.acme })).toMatchObject({ status: 'decided', decision: 'hold' })
    } finally {
      await database.close()
    }
  })

  it('contains no fabricated scores: evaluations are not seeded', async () => {
    const { database } = await connectTestDb()
    try {
      await setupDatabase(database.db)
      await seedDatabase(database.db)
      expect(await database.db.collection('evaluations').countDocuments()).toBe(0)
      const q = await database.db.collection('interview_questions').findOne({})
      expect(q?.modelId).toBe('seed:synthetic')
    } finally {
      await database.close()
    }
  })
})
