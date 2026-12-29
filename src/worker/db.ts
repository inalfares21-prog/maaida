import { migrations } from './migrations'

const ready = new WeakMap<D1Database, Promise<void>>()

/** Apply pending numbered migrations and record them in schema_migrations. */
export function migrate(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = runMigrations(db).catch((error) => {
      ready.delete(db)
      throw error
    })
    ready.set(db, pending)
  }
  return pending
}

async function runMigrations(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      )`,
    )
    .run()
  const applied = await db
    .prepare('SELECT version FROM schema_migrations')
    .all<{ version: string }>()
  const done = new Set(applied.results.map((row) => row.version))
  for (const migration of migrations) {
    if (done.has(migration.version)) continue
    const now = Date.now()
    await db.batch([
      ...migration.statements.map((sql) => db.prepare(sql)),
      db
        .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .bind(migration.version, migration.name, now),
    ])
  }
}

export const FEE_SETTING_KEY = 'platform_fee_percent'

export async function getPlatformFeePercent(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .bind(FEE_SETTING_KEY)
    .first<{ value: string }>()
  const value = row ? Number(row.value) : Number.NaN
  if (!Number.isFinite(value) || value < 0 || value > 100)
    throw new Error('Platform fee setting is missing or invalid.')
  return value
}

export type AuditInput = {
  actorUserId: string | null
  actorLabel: string | null
  action: string
  entityType: string
  entityId?: string | null
  metadata?: Record<string, unknown> | null
}

export async function writeAudit(db: D1Database, input: AuditInput): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor_user_id, actor_label, action, entity_type, entity_id, metadata, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      input.actorUserId,
      input.actorLabel,
      input.action,
      input.entityType,
      input.entityId ?? null,
      input.metadata ? JSON.stringify(input.metadata) : null,
      Date.now(),
    )
    .run()
}
