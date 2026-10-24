import { MongoServerError, type Db } from 'mongodb'
import { collections, type CollectionDef } from './schema.ts'

export interface SetupReport {
  createdCollections: string[]
  updatedValidators: string[]
  createdIndexes: string[]
  existingIndexes: string[]
  conflicts: string[]
}

async function ensureCollection(db: Db, def: CollectionDef, existing: Set<string>, report: SetupReport) {
  const options = { validator: def.validator, validationLevel: 'strict' as const, validationAction: 'error' as const }
  if (!existing.has(def.name)) {
    try {
      await db.createCollection(def.name, options)
      report.createdCollections.push(def.name)
      return
    } catch (err) {
      // Created concurrently by another setup run — fall through to collMod.
      if (!(err instanceof MongoServerError && err.code === 48)) throw err
    }
  }
  // Existing collection: update the validator in place. Never drops or rewrites data.
  await db.command({ collMod: def.name, ...options })
  report.updatedValidators.push(def.name)
}

async function ensureIndexes(db: Db, def: CollectionDef, report: SetupReport) {
  const coll = db.collection(def.name)
  const current = new Map((await coll.indexes()).map((i) => [i.name, i]))
  for (const idx of def.indexes) {
    const label = `${def.name}.${idx.name}`
    const found = current.get(idx.name)
    if (found) {
      const sameKey = JSON.stringify(found.key) === JSON.stringify(idx.key)
      const sameUnique = Boolean(found.unique) === Boolean(idx.options?.unique)
      if (sameKey && sameUnique) report.existingIndexes.push(label)
      else report.conflicts.push(`${label}: an index with this name exists with a different definition — not modified`)
      continue
    }
    try {
      await coll.createIndex(idx.key, { ...idx.options, name: idx.name })
      report.createdIndexes.push(label)
    } catch (err) {
      if (err instanceof MongoServerError && [85, 86].includes(err.code as number)) {
        report.conflicts.push(`${label}: conflicts with an existing index (${err.codeName}) — not modified`)
      } else if (err instanceof MongoServerError && err.code === 11000) {
        report.conflicts.push(`${label}: existing data violates this unique index — fix the duplicates; nothing was deleted`)
      } else {
        throw err
      }
    }
  }
}

/** Create missing collections and indexes and refresh validators. Idempotent and non-destructive. */
export async function setupDatabase(db: Db): Promise<SetupReport> {
  const report: SetupReport = { createdCollections: [], updatedValidators: [], createdIndexes: [], existingIndexes: [], conflicts: [] }
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name))
  for (const def of collections) {
    await ensureCollection(db, def, existing, report)
    await ensureIndexes(db, def, report)
  }
  return report
}

export interface CheckReport {
  ok: boolean
  missingCollections: string[]
  missingIndexes: string[]
  validatorsMissing: string[]
}

/** Verify that every expected collection, validator and index exists. Read-only. */
export async function checkDatabase(db: Db): Promise<CheckReport> {
  const infos = await db.listCollections().toArray()
  const byName = new Map(infos.map((c) => [c.name, c]))
  const report: CheckReport = { ok: true, missingCollections: [], missingIndexes: [], validatorsMissing: [] }
  for (const def of collections) {
    const info = byName.get(def.name) as { options?: { validator?: unknown } } | undefined
    if (!info) {
      report.missingCollections.push(def.name)
      continue
    }
    if (!info.options?.validator) report.validatorsMissing.push(def.name)
    const names = new Set((await db.collection(def.name).indexes()).map((i) => i.name))
    for (const idx of def.indexes) if (!names.has(idx.name)) report.missingIndexes.push(`${def.name}.${idx.name}`)
  }
  report.ok = report.missingCollections.length === 0 && report.missingIndexes.length === 0 && report.validatorsMissing.length === 0
  return report
}
