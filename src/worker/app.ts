import { isSameOriginRequest } from '@freebuff/auth'
import type { FreebuffUser } from '@freebuff/auth'
import { Hono, type Context, type Handler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import {
  computeCustomerPrice,
  computeDeliveryFee,
  computeOrderTotal,
} from '../shared/pricing'
import type {
  AccountStatus,
  AdminUser,
  AnyProfile,
  AuditLogEntry,
  Category,
  Locale,
  ProfileKind,
  RoleKey,
  VerificationStatus,
} from '../shared/types'
import { LOCALES, PROFILE_KINDS, ROLE_KEYS } from '../shared/types'
import {
  freebuffUser,
  hashPassword,
  hashToken,
  newSessionToken,
  normalizeEmail,
  normalizePhone,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  validPassword,
  verifyPassword,
  type Env,
} from './auth'
import { FEE_SETTING_KEY, getPlatformFeePercent, migrate, writeAudit } from './db'
import { createNotification } from './helpers'
import { registerMarketplaceRoutes } from './marketplace'
import { registerSupplyRoutes } from './supply'
import { registerDeliveryRoutes } from './delivery'
import { registerAdminExtraRoutes } from './admin_extra'

type UserRecord = {
  id: string
  name: string
  email: string | null
  phone: string | null
  locale: Locale
  status: AccountStatus
  roles: RoleKey[]
  createdAt: number
}

type AppContext = {
  Bindings: Env
  Variables: {
    user: UserRecord
    db: D1Database
    freebuffId: string | null
  }
}

type FreebuffResolver = (request: Request, env: Env) => Promise<FreebuffUser | null>

type UserRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  locale: string
  status: string
  created_at: number
}

function mapUser(row: UserRow, roles: RoleKey[]): UserRecord {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    locale: row.locale as Locale,
    status: row.status as AccountStatus,
    roles,
    createdAt: row.created_at,
  }
}

async function rolesFor(db: D1Database, userIds: string[]): Promise<Map<string, RoleKey[]>> {
  const result = new Map<string, RoleKey[]>()
  if (!userIds.length) return result
  const placeholders = userIds.map(() => '?').join(',')
  const rows = await db
    .prepare(`SELECT user_id, role FROM user_roles WHERE user_id IN (${placeholders})`)
    .bind(...userIds)
    .all<{ user_id: string; role: string }>()
  for (const row of rows.results) {
    const list = result.get(row.user_id) ?? []
    list.push(row.role as RoleKey)
    result.set(row.user_id, list)
  }
  return result
}

async function loadUser(db: D1Database, id: string): Promise<UserRecord | null> {
  const row = await db
    .prepare('SELECT id, name, email, phone, locale, status, created_at FROM users WHERE id = ?')
    .bind(id)
    .first<UserRow>()
  if (!row) return null
  const roles = await rolesFor(db, [id])
  return mapUser(row, roles.get(id) ?? [])
}

async function bootstrapFreebuffUser(
  db: D1Database,
  fb: FreebuffUser,
  adminSub: string | undefined,
): Promise<UserRecord | null> {
  const existing = await db
    .prepare('SELECT id FROM users WHERE freebuff_sub = ?')
    .bind(fb.sub)
    .first<{ id: string }>()
  let id = existing?.id
  if (!id) {
    id = crypto.randomUUID()
    const now = Date.now()
    // Email is not copied from Freebuff. Accounts are never merged by email.
    await db
      .prepare(
        `INSERT INTO users (id, name, freebuff_sub, locale, status, created_at, updated_at)
         VALUES (?, ?, ?, 'en', 'active', ?, ?)`,
      )
      .bind(id, fb.name?.trim() || 'Freebuff user', fb.sub, now, now)
      .run()
  }
  if (adminSub && fb.sub === adminSub) {
    await db
      .prepare('INSERT OR IGNORE INTO user_roles (user_id, role) VALUES (?, ?)')
      .bind(id, 'admin')
      .run()
  }
  return loadUser(db, id)
}

async function resolveUser(
  c: Context<AppContext>,
  resolveFreebuff: FreebuffResolver,
): Promise<UserRecord | null> {
  const db = c.env.DB
  if (!db) return null
  const token = getCookie(c, SESSION_COOKIE)
  if (token) {
    const row = await db
      .prepare(
        `SELECT u.id FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .bind(await hashToken(token), Date.now())
      .first<{ id: string }>()
    if (row) {
      const user = await loadUser(db, row.id)
      if (user) return user
    }
  }
  const fb = await resolveFreebuff(c.req.raw, c.env)
  if (fb) {
    c.set('freebuffId', fb.sub)
    return bootstrapFreebuffUser(db, fb, c.env.ADMIN_FREEBUFF_SUB)
  }
  return null
}

async function startSession(
  c: Context<AppContext>,
  userId: string,
): Promise<void> {
  const token = newSessionToken()
  const now = Date.now()
  await c
    .get('db')
    .prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    )
    .bind(await hashToken(token), userId, now, now + SESSION_TTL_SECONDS * 1000)
    .run()
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    secure: new URL(c.req.url).protocol === 'https:',
  })
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown, max = 120): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) return null
  return trimmed
}

function optionalText(value: unknown, max = 1000): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length <= max ? trimmed : null
}

const PRODUCER_COLUMNS =
  'user_id, business_name, description, phone, wilaya, city, status, rejection_reason, reviewed_at, updated_at'
const BUSINESS_COLUMNS =
  'user_id, business_name, business_type, contact_name, phone, wilaya, city, status, rejection_reason, reviewed_at, updated_at'
const DRIVER_COLUMNS =
  'user_id, full_name, phone, wilaya, city, vehicle_type, vehicle_plate, status, rejection_reason, reviewed_at, updated_at'

function mapProducer(row: Record<string, unknown>) {
  return {
    userId: row.user_id as string,
    businessName: row.business_name as string,
    description: row.description as string,
    phone: row.phone as string,
    wilaya: row.wilaya as string,
    city: row.city as string,
    status: row.status as VerificationStatus,
    rejectionReason: (row.rejection_reason as string | null) ?? null,
    reviewedAt: (row.reviewed_at as number | null) ?? null,
    updatedAt: row.updated_at as number,
  }
}

function mapBusiness(row: Record<string, unknown>) {
  return {
    userId: row.user_id as string,
    businessName: row.business_name as string,
    businessType: row.business_type as string,
    contactName: row.contact_name as string,
    phone: row.phone as string,
    wilaya: row.wilaya as string,
    city: row.city as string,
    status: row.status as VerificationStatus,
    rejectionReason: (row.rejection_reason as string | null) ?? null,
    reviewedAt: (row.reviewed_at as number | null) ?? null,
    updatedAt: row.updated_at as number,
  }
}

function mapDriver(row: Record<string, unknown>) {
  return {
    userId: row.user_id as string,
    fullName: row.full_name as string,
    phone: row.phone as string,
    wilaya: row.wilaya as string,
    city: row.city as string,
    vehicleType: row.vehicle_type as string,
    vehiclePlate: row.vehicle_plate as string,
    status: row.status as VerificationStatus,
    rejectionReason: (row.rejection_reason as string | null) ?? null,
    reviewedAt: (row.reviewed_at as number | null) ?? null,
    updatedAt: row.updated_at as number,
  }
}

function mapCategory(row: Record<string, unknown>): Category {
  return {
    id: row.id as string,
    slug: row.slug as string,
    nameAr: row.name_ar as string,
    nameFr: row.name_fr as string,
    nameEn: row.name_en as string,
    sortOrder: row.sort_order as number,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at as number,
    updatedAt: row.updated_at as number,
  }
}

function mapProfileRow(kind: ProfileKind, row: Record<string, unknown>): AnyProfile {
  if (kind === 'producer') return { kind, profile: mapProducer(row) }
  if (kind === 'business') return { kind, profile: mapBusiness(row) }
  return { kind, profile: mapDriver(row) }
}

/** Tests inject a Freebuff identity seam. Production uses the Freebuff SDK. */
export function createApp(resolveFreebuff: FreebuffResolver = freebuffUser) {
  const app = new Hono<AppContext>()

  app.get('/api/health', (c) => c.json({ ok: true }))

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      const origin = c.env.APP_ORIGIN || new URL(c.req.url).origin
      if (!isSameOriginRequest(c.req.raw, origin))
        return c.json({ error: 'Cross-origin request refused.' }, 403)
    }
    await next()
  })

  app.use('/api/*', async (c, next) => {
    const maxSize = c.req.path === '/api/images/upload' ? 512 * 1024 : 32 * 1024
    return bodyLimit({
      maxSize,
      onError: (ctx) => ctx.json({ error: 'Request is too large.' }, 413),
    })(c, next)
  })

  app.use('/api/*', async (c, next) => {
    if (c.env.DB) {
      await migrate(c.env.DB)
      c.set('db', c.env.DB)
      const user = await resolveUser(c, resolveFreebuff)
      if (user) c.set('user', user)
    }
    await next()
  })

  const requireDb: Handler<AppContext> = async (c, next) => {
    if (!c.env.DB)
      return c.json({ error: 'This app is still being set up. Please try again later.' }, 503)
    await next()
  }

  const requireAuth: Handler<AppContext> = async (c, next) => {
    if (!c.env.DB)
      return c.json({ error: 'This app is still being set up. Please try again later.' }, 503)
    const user = c.get('user')
    if (!user) return c.json({ error: 'Sign in required.' }, 401)
    if (user.status !== 'active') return c.json({ error: 'This account is disabled.' }, 403)
    await next()
  }

  const requireAdmin: Handler<AppContext> = async (c, next) => {
    if (!c.env.DB)
      return c.json({ error: 'This app is still being set up. Please try again later.' }, 503)
    const user = c.get('user')
    if (!user) return c.json({ error: 'Sign in required.' }, 401)
    if (user.status !== 'active') return c.json({ error: 'This account is disabled.' }, 403)
    if (!user.roles.includes('admin'))
      return c.json({ error: 'Administrator access is required.' }, 403)
    await next()
  }

  // ---------- Public config and categories ----------

  app.get('/api/config', requireDb, async (c) => {
    const feePercent = await getPlatformFeePercent(c.get('db'))
    return c.json({ appName: 'Maaida', feePercent, locales: LOCALES })
  })

  app.get('/api/categories', requireDb, async (c) => {
    const rows = await c
      .get('db')
      .prepare(
        `SELECT id, slug, name_ar, name_fr, name_en, sort_order, is_active, created_at, updated_at
         FROM categories WHERE is_active = 1 ORDER BY sort_order ASC, name_en ASC`,
      )
      .all<Record<string, unknown>>()
    return c.json({ categories: rows.results.map(mapCategory) })
  })

  app.post('/api/pricing/quote', requireDb, async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const producerPrice = body.producerPrice
    const pickupStops = body.pickupStops ?? 0
    const zoneBaseFee = body.zoneBaseFee ?? 0
    const feePerPickupStop = body.feePerPickupStop ?? 0
    if (
      typeof producerPrice !== 'number' ||
      !Number.isInteger(producerPrice) ||
      producerPrice < 0 ||
      typeof pickupStops !== 'number' ||
      typeof zoneBaseFee !== 'number' ||
      typeof feePerPickupStop !== 'number'
    )
      return c.json({ error: 'Producer price must be a whole number of dinars.' }, 400)
    try {
      const feePercent = await getPlatformFeePercent(c.get('db'))
      const price = computeCustomerPrice(producerPrice, feePercent)
      const deliveryFee = computeDeliveryFee(zoneBaseFee, feePerPickupStop, pickupStops)
      return c.json({
        ...price,
        deliveryFee,
        total: computeOrderTotal(price.customerPrice, deliveryFee),
      })
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : 'Invalid pricing input.' },
        400,
      )
    }
  })

  // ---------- Auth ----------

  app.get('/api/auth/session', requireDb, (c) => {
    const user = c.get('user')
    return c.json({
      user:
        user && user.status === 'active'
          ? {
              id: user.id,
              name: user.name,
              email: user.email,
              phone: user.phone,
              locale: user.locale,
              status: user.status,
              roles: user.roles,
              createdAt: user.createdAt,
            }
          : null,
      freebuffId: c.get('freebuffId') ?? null,
    })
  })

  app.post('/api/auth/register', requireDb, async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const name = text(body.name, 100)
    const email = body.email ? normalizeEmail(body.email) : null
    const phone = body.phone ? normalizePhone(body.phone) : null
    const locale: Locale =
      typeof body.locale === 'string' && (LOCALES as string[]).includes(body.locale)
        ? (body.locale as Locale)
        : 'en'
    if (!name) return c.json({ error: 'Enter your name.' }, 400)
    if (!email && !phone)
      return c.json({ error: 'Enter a valid email address or phone number.' }, 400)
    if ((body.email && !email) || (body.phone && !phone))
      return c.json({ error: 'The email address or phone number is not valid.' }, 400)
    if (!validPassword(body.password))
      return c.json({ error: 'The password must have at least 8 characters.' }, 400)

    const db = c.get('db')
    if (email) {
      const taken = await db
        .prepare('SELECT id FROM users WHERE email = ?')
        .bind(email)
        .first()
      if (taken) return c.json({ error: 'This email address is already used.' }, 409)
    }
    if (phone) {
      const taken = await db
        .prepare('SELECT id FROM users WHERE phone = ?')
        .bind(phone)
        .first()
      if (taken) return c.json({ error: 'This phone number is already used.' }, 409)
    }
    const id = crypto.randomUUID()
    const now = Date.now()
    const passwordHash = await hashPassword(body.password)
    await db.batch([
      db
        .prepare(
          `INSERT INTO users (id, name, email, phone, password_hash, locale, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
        )
        .bind(id, name, email, phone, passwordHash, locale, now, now),
      db
        .prepare('INSERT INTO user_roles (user_id, role) VALUES (?, ?)')
        .bind(id, 'customer'),
    ])
    await writeAudit(db, {
      actorUserId: id,
      actorLabel: email ?? phone ?? name,
      action: 'auth.register',
      entityType: 'user',
      entityId: id,
      metadata: { method: email ? 'email' : 'phone' },
    })
    await startSession(c, id)
    const user = await loadUser(db, id)
    return c.json({ user }, 201)
  })

  app.post('/api/auth/login', requireDb, async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const identifier = text(body.identifier, 254)
    const password = body.password
    if (!identifier || typeof password !== 'string' || !password)
      return c.json({ error: 'Enter your sign-in details and password.' }, 400)
    const db = c.get('db')
    const isEmail = identifier.includes('@')
    const normalized = isEmail ? normalizeEmail(identifier) : normalizePhone(identifier)
    if (!normalized)
      return c.json({ error: 'Wrong sign-in details or password.' }, 401)
    const row = await db
      .prepare(
        `SELECT id, name, email, phone, locale, status, created_at, password_hash
         FROM users WHERE ${isEmail ? 'email' : 'phone'} = ?`,
      )
      .bind(normalized)
      .first<UserRow & { password_hash: string | null }>()
    if (!row?.password_hash || !(await verifyPassword(password, row.password_hash)))
      return c.json({ error: 'Wrong sign-in details or password.' }, 401)
    if (row.status !== 'active')
      return c.json({ error: 'This account is disabled.' }, 403)
    await startSession(c, row.id)
    const user = await loadUser(db, row.id)
    return c.json({ user })
  })

  app.post('/api/auth/logout', requireDb, async (c) => {
    const token = getCookie(c, SESSION_COOKIE)
    if (token) {
      await c
        .get('db')
        .prepare('DELETE FROM sessions WHERE token_hash = ?')
        .bind(await hashToken(token))
        .run()
    }
    deleteCookie(c, SESSION_COOKIE, { path: '/' })
    return c.json({ ok: true })
  })

  // ---------- Own profile and verification profiles ----------

  app.get('/api/profile', requireAuth, async (c) => {
    const db = c.get('db')
    const userId = c.get('user').id
    const [producer, business, driver] = await Promise.all([
      db.prepare(`SELECT ${PRODUCER_COLUMNS} FROM producer_profiles WHERE user_id = ?`).bind(userId).first<Record<string, unknown>>(),
      db.prepare(`SELECT ${BUSINESS_COLUMNS} FROM business_profiles WHERE user_id = ?`).bind(userId).first<Record<string, unknown>>(),
      db.prepare(`SELECT ${DRIVER_COLUMNS} FROM driver_profiles WHERE user_id = ?`).bind(userId).first<Record<string, unknown>>(),
    ])
    return c.json({
      producer: producer ? mapProducer(producer) : null,
      business: business ? mapBusiness(business) : null,
      driver: driver ? mapDriver(driver) : null,
    })
  })

  app.put('/api/profile/:kind', requireAuth, async (c) => {
    const kind = c.req.param('kind') as ProfileKind
    if (!PROFILE_KINDS.includes(kind))
      return c.json({ error: 'Unknown profile kind.' }, 400)
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const user = c.get('user')
    if (user.status !== 'active') return c.json({ error: 'This account is disabled.' }, 403)
    const db = c.get('db')
    const now = Date.now()

    const phone = normalizePhone(body.phone)
    const wilaya = text(body.wilaya, 80)
    const city = text(body.city, 80)
    if (!phone || !wilaya || !city)
      return c.json({ error: 'Phone, wilaya and city are required.' }, 400)

    if (kind === 'producer') {
      const businessName = text(body.businessName, 120)
      const description = optionalText(body.description, 1000)
      if (!businessName || description === null)
        return c.json({ error: 'A business name is required.' }, 400)
      const existing = await db
        .prepare('SELECT status FROM producer_profiles WHERE user_id = ?')
        .bind(user.id)
        .first<{ status: string }>()
      const status = existing?.status === 'rejected' || !existing ? 'pending' : existing.status
      await db
        .prepare(
          `INSERT INTO producer_profiles
             (user_id, business_name, description, phone, wilaya, city, status, rejection_reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             business_name = excluded.business_name,
             description = excluded.description,
             phone = excluded.phone,
             wilaya = excluded.wilaya,
             city = excluded.city,
             status = ?,
             rejection_reason = CASE WHEN ? = 'pending' THEN NULL ELSE rejection_reason END,
             updated_at = excluded.updated_at`,
        )
        .bind(user.id, businessName, description, phone, wilaya, city, now, now, status, status)
        .run()
    } else if (kind === 'business') {
      const businessName = text(body.businessName, 120)
      const businessType = text(body.businessType, 80)
      const contactName = text(body.contactName, 100)
      if (!businessName || !businessType || !contactName)
        return c.json({ error: 'Business name, business type and contact name are required.' }, 400)
      const existing = await db
        .prepare('SELECT status FROM business_profiles WHERE user_id = ?')
        .bind(user.id)
        .first<{ status: string }>()
      const status = existing?.status === 'rejected' || !existing ? 'pending' : existing.status
      await db
        .prepare(
          `INSERT INTO business_profiles
             (user_id, business_name, business_type, contact_name, phone, wilaya, city, status, rejection_reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             business_name = excluded.business_name,
             business_type = excluded.business_type,
             contact_name = excluded.contact_name,
             phone = excluded.phone,
             wilaya = excluded.wilaya,
             city = excluded.city,
             status = ?,
             rejection_reason = CASE WHEN ? = 'pending' THEN NULL ELSE rejection_reason END,
             updated_at = excluded.updated_at`,
        )
        .bind(user.id, businessName, businessType, contactName, phone, wilaya, city, now, now, status, status)
        .run()
    } else {
      const fullName = text(body.fullName, 100)
      const vehicleType = text(body.vehicleType, 80)
      const vehiclePlate = text(body.vehiclePlate, 40)
      if (!fullName || !vehicleType || !vehiclePlate)
        return c.json({ error: 'Full name, vehicle type and vehicle plate are required.' }, 400)
      const existing = await db
        .prepare('SELECT status FROM driver_profiles WHERE user_id = ?')
        .bind(user.id)
        .first<{ status: string }>()
      const status = existing?.status === 'rejected' || !existing ? 'pending' : existing.status
      await db
        .prepare(
          `INSERT INTO driver_profiles
             (user_id, full_name, phone, wilaya, city, vehicle_type, vehicle_plate, status, rejection_reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             full_name = excluded.full_name,
             phone = excluded.phone,
             wilaya = excluded.wilaya,
             city = excluded.city,
             vehicle_type = excluded.vehicle_type,
             vehicle_plate = excluded.vehicle_plate,
             status = ?,
             rejection_reason = CASE WHEN ? = 'pending' THEN NULL ELSE rejection_reason END,
             updated_at = excluded.updated_at`,
        )
        .bind(user.id, fullName, phone, wilaya, city, vehicleType, vehiclePlate, now, now, status, status)
        .run()
    }
    await db
      .prepare('INSERT OR IGNORE INTO user_roles (user_id, role) VALUES (?, ?)')
      .bind(user.id, kind)
      .run()
    await writeAudit(db, {
      actorUserId: user.id,
      actorLabel: user.email ?? user.phone ?? user.name,
      action: `profile.${kind}_submit`,
      entityType: `${kind}_profile`,
      entityId: user.id,
    })
    const row = await db
      .prepare(
        `SELECT ${
          kind === 'producer' ? PRODUCER_COLUMNS : kind === 'business' ? BUSINESS_COLUMNS : DRIVER_COLUMNS
        } FROM ${kind}_profiles WHERE user_id = ?`,
      )
      .bind(user.id)
      .first<Record<string, unknown>>()
    return c.json({ profile: row ? mapProfileRow(kind, row) : null })
  })

  // ---------- Admin: users ----------

  app.get('/api/admin/users', requireAdmin, async (c) => {
    const db = c.get('db')
    const rows = await db
      .prepare(
        'SELECT id, name, email, phone, locale, status, created_at, freebuff_sub FROM users ORDER BY created_at DESC, id DESC LIMIT 500',
      )
      .all<UserRow & { freebuff_sub: string | null }>()
    const roles = await rolesFor(db, rows.results.map((r) => r.id))
    const users: AdminUser[] = rows.results.map((row) => ({
      ...mapUser(row, roles.get(row.id) ?? []),
      freebuffSub: row.freebuff_sub,
    }))
    return c.json({ users })
  })

  app.post('/api/admin/users', requireAdmin, async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const actor = c.get('user')
    const name = text(body.name, 100)
    const email = body.email ? normalizeEmail(body.email) : null
    const phone = body.phone ? normalizePhone(body.phone) : null
    if (!name) return c.json({ error: 'Enter a name.' }, 400)
    if (!email && !phone)
      return c.json({ error: 'Enter a valid email address or phone number.' }, 400)
    if ((body.email && !email) || (body.phone && !phone))
      return c.json({ error: 'The email address or phone number is not valid.' }, 400)
    if (!validPassword(body.password))
      return c.json({ error: 'The password must have at least 8 characters.' }, 400)
    const requestedRoles = Array.isArray(body.roles) ? body.roles : ['customer']
    if (
      requestedRoles.length === 0 ||
      requestedRoles.some((role) => typeof role !== 'string' || !ROLE_KEYS.includes(role as RoleKey))
    )
      return c.json({ error: 'Choose at least one valid role.' }, 400)
    const roles = [...new Set(requestedRoles as RoleKey[])]
    const db = c.get('db')
    if (email) {
      const taken = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()
      if (taken) return c.json({ error: 'This email address is already used.' }, 409)
    }
    if (phone) {
      const taken = await db.prepare('SELECT id FROM users WHERE phone = ?').bind(phone).first()
      if (taken) return c.json({ error: 'This phone number is already used.' }, 409)
    }
    const id = crypto.randomUUID()
    const now = Date.now()
    const passwordHash = await hashPassword(body.password)
    await db.batch([
      db
        .prepare(
          `INSERT INTO users (id, name, email, phone, password_hash, locale, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'en', 'active', ?, ?)`,
        )
        .bind(id, name, email, phone, passwordHash, now, now),
      ...roles.map((role) =>
        db.prepare('INSERT INTO user_roles (user_id, role) VALUES (?, ?)').bind(id, role),
      ),
    ])
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actor.email ?? actor.phone ?? actor.name,
      action: 'user.create',
      entityType: 'user',
      entityId: id,
      metadata: { roles },
    })
    const user = await loadUser(db, id)
    return c.json({ user }, 201)
  })

  app.patch('/api/admin/users/:id', requireAdmin, async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const actor = c.get('user')
    const db = c.get('db')
    const targetId = c.req.param('id') ?? ''
    const target = await loadUser(db, targetId)
    if (!target) return c.json({ error: 'User not found.' }, 404)

    const updates: { name?: string; status?: AccountStatus } = {}
    if (body.name !== undefined) {
      const name = text(body.name, 100)
      if (!name) return c.json({ error: 'Enter a name.' }, 400)
      updates.name = name
    }
    if (body.status !== undefined) {
      if (body.status !== 'active' && body.status !== 'disabled')
        return c.json({ error: 'Status must be active or disabled.' }, 400)
      updates.status = body.status
    }
    let nextRoles: RoleKey[] | null = null
    if (body.roles !== undefined) {
      if (
        !Array.isArray(body.roles) ||
        body.roles.length === 0 ||
        body.roles.some((role) => typeof role !== 'string' || !ROLE_KEYS.includes(role as RoleKey))
      )
        return c.json({ error: 'Choose at least one valid role.' }, 400)
      nextRoles = [...new Set(body.roles as RoleKey[])]
    }

    const wasActiveAdmin = target.status === 'active' && target.roles.includes('admin')
    const willBeActiveAdmin =
      (updates.status ?? target.status) === 'active' &&
      (nextRoles ?? target.roles).includes('admin')
    if (wasActiveAdmin && !willBeActiveAdmin) {
      const others = await db
        .prepare(
          `SELECT COUNT(*) AS count FROM users u
           JOIN user_roles r ON r.user_id = u.id AND r.role = 'admin'
           WHERE u.status = 'active' AND u.id != ?`,
        )
        .bind(targetId)
        .first<{ count: number }>()
      if (!others || others.count < 1)
        return c.json({ error: 'At least one active administrator must remain.' }, 400)
    }

    const now = Date.now()
    const statements: D1PreparedStatement[] = [
      db
        .prepare('UPDATE users SET name = ?, status = ?, updated_at = ? WHERE id = ?')
        .bind(
          updates.name ?? target.name,
          updates.status ?? target.status,
          now,
          targetId,
        ),
    ]
    if (nextRoles) {
      statements.push(db.prepare('DELETE FROM user_roles WHERE user_id = ?').bind(targetId))
      for (const role of nextRoles)
        statements.push(
          db.prepare('INSERT INTO user_roles (user_id, role) VALUES (?, ?)').bind(targetId, role),
        )
    }
    await db.batch(statements)
    if ((updates.status ?? target.status) === 'disabled')
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(targetId).run()
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actor.email ?? actor.phone ?? actor.name,
      action: 'user.update',
      entityType: 'user',
      entityId: targetId,
      metadata: {
        before: { name: target.name, status: target.status, roles: target.roles },
        after: {
          name: updates.name ?? target.name,
          status: updates.status ?? target.status,
          roles: nextRoles ?? target.roles,
        },
      },
    })
    const user = await loadUser(db, targetId)
    return c.json({ user })
  })

  // ---------- Admin: profiles and verification ----------

  app.get('/api/admin/profiles', requireAdmin, async (c) => {
    const db = c.get('db')
    const statusParam = c.req.query('status') ?? 'all'
    const allowedStatuses = ['pending', 'approved', 'rejected', 'all']
    if (!allowedStatuses.includes(statusParam))
      return c.json({ error: 'Unknown status filter.' }, 400)
    const profiles: AnyProfile[] = []
    const sets: Array<[ProfileKind, string]> = [
      ['producer', PRODUCER_COLUMNS],
      ['business', BUSINESS_COLUMNS],
      ['driver', DRIVER_COLUMNS],
    ]
    for (const [kind, columns] of sets) {
      const filter = statusParam === 'all' ? '' : 'WHERE p.status = ?'
      const query = db.prepare(
        `SELECT ${columns
          .split(', ')
          .map((col) => `p.${col}`)
          .join(', ')}, u.name AS user_name, u.email AS user_email
         FROM ${kind}_profiles p JOIN users u ON u.id = p.user_id
         ${filter} ORDER BY p.updated_at DESC`,
      )
      const rows = await (statusParam === 'all' ? query : query.bind(statusParam)).all<
        Record<string, unknown>
      >()
      for (const row of rows.results) {
        const item = mapProfileRow(kind, row) as AnyProfile & {
          userName?: string
          userEmail?: string | null
        }
        item.userName = row.user_name as string
        item.userEmail = (row.user_email as string | null) ?? null
        profiles.push(item)
      }
    }
    profiles.sort((a, b) => b.profile.updatedAt - a.profile.updatedAt)
    return c.json({ profiles })
  })

  app.post('/api/admin/profiles/:kind/:userId/review', requireAdmin, async (c) => {
    const kind = c.req.param('kind') as ProfileKind
    if (!PROFILE_KINDS.includes(kind))
      return c.json({ error: 'Unknown profile kind.' }, 400)
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const decision = body.decision
    if (decision !== 'approved' && decision !== 'rejected')
      return c.json({ error: 'Decision must be approved or rejected.' }, 400)
    const reason =
      decision === 'rejected'
        ? (text(body.reason, 500) ?? 'Not approved.')
        : null
    const db = c.get('db')
    const actor = c.get('user')
    const userId = c.req.param('userId')
    const table = `${kind}_profiles`
    const updated = await db
      .prepare(
        `UPDATE ${table} SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
         WHERE user_id = ? RETURNING ${kind === 'producer' ? PRODUCER_COLUMNS : kind === 'business' ? BUSINESS_COLUMNS : DRIVER_COLUMNS}`,
      )
      .bind(decision, reason, actor.id, Date.now(), Date.now(), userId)
      .first<Record<string, unknown>>()
    if (!updated) return c.json({ error: 'Profile not found.' }, 404)
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actor.email ?? actor.phone ?? actor.name,
      action: `profile.${decision}`,
      entityType: table,
      entityId: userId,
      metadata: { decision, reason },
    })
    return c.json({ profile: mapProfileRow(kind, updated) })
  })

  // ---------- Admin: categories ----------

  app.get('/api/admin/categories', requireAdmin, async (c) => {
    const rows = await c
      .get('db')
      .prepare(
        `SELECT id, slug, name_ar, name_fr, name_en, sort_order, is_active, created_at, updated_at
         FROM categories ORDER BY sort_order ASC, name_en ASC`,
      )
      .all<Record<string, unknown>>()
    return c.json({ categories: rows.results.map(mapCategory) })
  })

  const validateCategory = (body: Record<string, unknown>) => {
    const slug = text(body.slug, 60)?.toLowerCase() ?? null
    if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
      return { error: 'Slug must use lowercase letters, numbers and hyphens.' }
    const nameAr = text(body.nameAr, 80)
    const nameFr = text(body.nameFr, 80)
    const nameEn = text(body.nameEn, 80)
    if (!nameAr || !nameFr || !nameEn)
      return { error: 'All three category names are required.' }
    const sortOrder = body.sortOrder === undefined ? 0 : body.sortOrder
    if (typeof sortOrder !== 'number' || !Number.isInteger(sortOrder) || sortOrder < 0)
      return { error: 'Sort order must be a whole number that is zero or more.' }
    const isActive = body.isActive === undefined ? true : body.isActive
    if (typeof isActive !== 'boolean') return { error: 'isActive must be true or false.' }
    return { value: { slug, nameAr, nameFr, nameEn, sortOrder, isActive } }
  }

  app.post('/api/admin/categories', requireAdmin, async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const checked = validateCategory(body)
    if (!checked.value) return c.json({ error: checked.error }, 400)
    const value = checked.value
    const db = c.get('db')
    const actor = c.get('user')
    const duplicate = await db
      .prepare('SELECT id FROM categories WHERE slug = ?')
      .bind(value.slug)
      .first()
    if (duplicate) return c.json({ error: 'This category slug is already used.' }, 409)
    const id = crypto.randomUUID()
    const now = Date.now()
    const row = await db
      .prepare(
        `INSERT INTO categories (id, slug, name_ar, name_fr, name_en, sort_order, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id, slug, name_ar, name_fr, name_en, sort_order, is_active, created_at, updated_at`,
      )
      .bind(id, value.slug, value.nameAr, value.nameFr, value.nameEn, value.sortOrder, value.isActive ? 1 : 0, now, now)
      .first<Record<string, unknown>>()
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actor.email ?? actor.phone ?? actor.name,
      action: 'category.create',
      entityType: 'category',
      entityId: id,
      metadata: { slug: value.slug },
    })
    return c.json({ category: mapCategory(row!) }, 201)
  })

  app.patch('/api/admin/categories/:id', requireAdmin, async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const db = c.get('db')
    const actor = c.get('user')
    const id = c.req.param('id')
    const existing = await db
      .prepare(
        `SELECT id, slug, name_ar, name_fr, name_en, sort_order, is_active, created_at, updated_at
         FROM categories WHERE id = ?`,
      )
      .bind(id)
      .first<Record<string, unknown>>()
    if (!existing) return c.json({ error: 'Category not found.' }, 404)
    const current = mapCategory(existing)
    const merged = {
      slug: body.slug ?? current.slug,
      nameAr: body.nameAr ?? current.nameAr,
      nameFr: body.nameFr ?? current.nameFr,
      nameEn: body.nameEn ?? current.nameEn,
      sortOrder: body.sortOrder ?? current.sortOrder,
      isActive: body.isActive ?? current.isActive,
    }
    const checked = validateCategory(merged)
    if (!checked.value) return c.json({ error: checked.error }, 400)
    const value = checked.value
    if (value.slug !== current.slug) {
      const duplicate = await db
        .prepare('SELECT id FROM categories WHERE slug = ? AND id != ?')
        .bind(value.slug, id)
        .first()
      if (duplicate) return c.json({ error: 'This category slug is already used.' }, 409)
    }
    const row = await db
      .prepare(
        `UPDATE categories SET slug = ?, name_ar = ?, name_fr = ?, name_en = ?, sort_order = ?, is_active = ?, updated_at = ?
         WHERE id = ?
         RETURNING id, slug, name_ar, name_fr, name_en, sort_order, is_active, created_at, updated_at`,
      )
      .bind(
        value.slug,
        value.nameAr,
        value.nameFr,
        value.nameEn,
        value.sortOrder,
        value.isActive ? 1 : 0,
        Date.now(),
        id,
      )
      .first<Record<string, unknown>>()
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actor.email ?? actor.phone ?? actor.name,
      action: 'category.update',
      entityType: 'category',
      entityId: id,
      metadata: { before: { slug: current.slug, nameEn: current.nameEn, isActive: current.isActive }, after: { slug: value.slug, nameEn: value.nameEn, isActive: value.isActive } },
    })
    return c.json({ category: mapCategory(row!) })
  })

  app.delete('/api/admin/categories/:id', requireAdmin, async (c) => {
    const db = c.get('db')
    const actor = c.get('user')
    const id = c.req.param('id')
    const removed = await db
      .prepare('DELETE FROM categories WHERE id = ? RETURNING id, slug')
      .bind(id)
      .first<{ id: string; slug: string }>()
    if (!removed) return c.json({ error: 'Category not found.' }, 404)
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actor.email ?? actor.phone ?? actor.name,
      action: 'category.delete',
      entityType: 'category',
      entityId: id,
      metadata: { slug: removed.slug },
    })
    return c.json({ ok: true })
  })

  // ---------- Admin: fee setting and audit log ----------

  app.get('/api/admin/settings', requireAdmin, async (c) => {
    const platformFeePercent = await getPlatformFeePercent(c.get('db'))
    return c.json({ platformFeePercent })
  })

  app.put('/api/admin/settings/fee', requireAdmin, async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const percent = body.percent
    if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100)
      return c.json({ error: 'Fee percent must be a number between 0 and 100.' }, 400)
    const rounded = Math.round(percent * 10000) / 10000
    const db = c.get('db')
    const actor = c.get('user')
    const previous = await getPlatformFeePercent(db)
    const now = Date.now()
    await db
      .prepare(
        `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .bind(FEE_SETTING_KEY, String(rounded), now, actor.id)
      .run()
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actor.email ?? actor.phone ?? actor.name,
      action: 'settings.fee_change',
      entityType: 'setting',
      entityId: FEE_SETTING_KEY,
      metadata: { from: previous, to: rounded },
    })
    // Notify all producers about the platform fee change (price applies immediately).
    const producers = await db
      .prepare('SELECT user_id FROM producer_profiles')
      .all<{ user_id: string }>()
    for (const p of producers.results) {
      await createNotification(db, {
        userId: p.user_id,
        titleAr: 'تغيير عمولة المنصة',
        titleFr: 'Modification des frais de la plateforme',
        titleEn: 'Platform fee updated',
        bodyAr: `تغيرت عمولة المنصة من ${previous}% إلى ${rounded}% وتُطبق فوراً على الأسعار الجديدة.`,
        bodyFr: `Les frais sont passés de ${previous}% à ${rounded}% et s'appliquent immédiatement.`,
        bodyEn: `The platform fee changed from ${previous}% to ${rounded}% and applies immediately to new prices.`,
        link: '/producer',
      })
    }
    return c.json({ platformFeePercent: rounded })
  })

  app.get('/api/admin/audit-logs', requireAdmin, async (c) => {
    const requested = Number(c.req.query('limit') ?? 100)
    const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 200) : 100
    const rows = await c
      .get('db')
      .prepare(
        `SELECT id, actor_user_id, actor_label, action, entity_type, entity_id, metadata, created_at
         FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .bind(limit)
      .all<{
        id: string
        actor_user_id: string | null
        actor_label: string | null
        action: string
        entity_type: string
        entity_id: string | null
        metadata: string | null
        created_at: number
      }>()
    const logs: AuditLogEntry[] = rows.results.map((row) => ({
      id: row.id,
      actorUserId: row.actor_user_id,
      actorLabel: row.actor_label,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      metadata: row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : null,
      createdAt: row.created_at,
    }))
    return c.json({ logs })
  })

  // ---------- Phases 2–5 route modules ----------
  const routeDeps = { requireDb, requireAuth, requireAdmin }
  registerMarketplaceRoutes(app, routeDeps)
  registerSupplyRoutes(app, routeDeps)
  registerDeliveryRoutes(app, routeDeps)
  registerAdminExtraRoutes(app, routeDeps)

  app.notFound((c) =>
    c.req.path === '/api' || c.req.path.startsWith('/api/')
      ? c.json({ error: 'Endpoint not found.' }, 404)
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError((_error, c) =>
    c.json({ error: 'Something went wrong. Please try again.' }, 500),
  )
  return app
}
