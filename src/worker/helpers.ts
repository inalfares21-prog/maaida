import type { Handler } from 'hono'
import type { AccountStatus, Locale, OrderStatus, RoleKey } from '../shared/types'
import type { Env } from './auth'

export type UserRecord = {
  id: string
  name: string
  email: string | null
  phone: string | null
  locale: Locale
  status: AccountStatus
  roles: RoleKey[]
  createdAt: number
}

export type AppContext = {
  Bindings: Env
  Variables: {
    user: UserRecord
    db: D1Database
    freebuffId: string | null
  }
}

export type RouteDeps = {
  requireDb: Handler<AppContext>
  requireAuth: Handler<AppContext>
  requireAdmin: Handler<AppContext>
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function text(value: unknown, max = 120): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) return null
  return trimmed
}

export function optionalText(value: unknown, max = 1000): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length <= max ? trimmed : null
}

export function safeImageUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > 1000) return null
  // Allow https://, http://, or local relative paths starting with /
  if (trimmed.startsWith('/')) return trimmed
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return trimmed
  } catch {
    return null
  }
  return null
}

export function isWholeNumber(value: unknown, min = 0): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min
}

export function actorLabel(user: UserRecord): string {
  return user.email ?? user.phone ?? user.name
}

export function generateCode(prefix: string): string {
  const rand = crypto.randomUUID().slice(0, 6).toUpperCase()
  const day = new Date().toISOString().slice(2, 10).replace(/-/g, '')
  return `${prefix}-${day}-${rand}`
}

export async function createNotification(
  db: D1Database,
  input: {
    userId: string
    titleAr: string
    titleFr: string
    titleEn: string
    bodyAr?: string
    bodyFr?: string
    bodyEn?: string
    link?: string | null
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO notifications (id, user_id, title_ar, title_fr, title_en, body_ar, body_fr, body_en, link, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      input.userId,
      input.titleAr,
      input.titleFr,
      input.titleEn,
      input.bodyAr ?? '',
      input.bodyFr ?? '',
      input.bodyEn ?? '',
      input.link ?? null,
      Date.now(),
    )
    .run()
}

export async function notifyAdmins(
  db: D1Database,
  input: {
    titleAr: string
    titleFr: string
    titleEn: string
    bodyAr?: string
    bodyFr?: string
    bodyEn?: string
    link?: string | null
  },
): Promise<void> {
  const admins = await db
    .prepare(
      `SELECT u.id FROM users u JOIN user_roles r ON r.user_id = u.id AND r.role = 'admin' WHERE u.status = 'active'`,
    )
    .all<{ id: string }>()
  for (const admin of admins.results) {
    await createNotification(db, { userId: admin.id, ...input })
  }
}

export function computeRollupOrderStatus(statuses: OrderStatus[]): OrderStatus {
  if (statuses.length === 0) return 'pending_confirmation'
  const unique = new Set(statuses)
  if (unique.size === 1) return statuses[0]!
  if (unique.has('failed_delivery')) return 'failed_delivery'
  if (statuses.every((s) => s === 'cancelled' || s === 'rejected')) return 'cancelled'
  if (statuses.every((s) => s === 'delivered' || s === 'cancelled' || s === 'rejected'))
    return 'delivered'
  if (unique.has('out_for_delivery')) return 'out_for_delivery'
  if (unique.has('collected')) return 'collected'
  if (unique.has('ready_for_pickup')) return 'ready_for_pickup'
  if (unique.has('preparing')) return 'preparing'
  if (unique.has('accepted')) return 'accepted'
  return 'pending_confirmation'
}

export function addFrequencyDays(isoDate: string, frequency: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return isoDate
  const days =
    frequency === 'daily'
      ? 1
      : frequency === 'twice_weekly'
        ? 3
        : frequency === 'weekly'
          ? 7
          : frequency === 'biweekly'
            ? 14
            : 30
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
