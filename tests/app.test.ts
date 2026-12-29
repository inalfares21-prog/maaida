import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-db',
        compatibilityDate: '2026-11-11',
        manifest: {
          mainModule: 'index.js',
          modules: {
            'index.js': {
              type: 'esm',
              contents:
                'export default { fetch() { return new Response("test") } }',
            },
          },
        },
        env: { DB: { type: 'd1', name: 'maaida-test' } },
      },
    },
  ],
  port: 0,
})

let env: Env
beforeAll(async () => {
  const db = await runtime.getD1Database('DB')
  env = {
    DB: db as unknown as D1Database,
    APP_ORIGIN: 'https://app.example.test',
    ADMIN_FREEBUFF_SUB: 'fb-admin',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

// Test seam only: the shipped Worker always uses the Freebuff SDK.
const app = createApp(async (request) => {
  const sub = request.headers.get('test-freebuff')
  return sub ? { sub } : null
})

type CallOptions = {
  cookie?: string
  freebuff?: string
  method?: string
  body?: unknown
  origin?: string | null
}

async function call(path: string, options: CallOptions = {}) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (options.origin !== null) headers.Origin = options.origin ?? env.APP_ORIGIN!
  if (options.cookie) headers.Cookie = options.cookie
  if (options.freebuff) headers['test-freebuff'] = options.freebuff
  return app.request(
    `https://app.example.test${path}`,
    {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    },
    env,
  )
}

function cookieFrom(response: Response): string {
  const raw = response.headers.get('set-cookie')
  return raw ? raw.split(';')[0]! : ''
}

async function register(name: string, email: string, password = 'password123') {
  const response = await call('/api/auth/register', {
    method: 'POST',
    body: { name, email, password },
  })
  expect(response.status).toBe(201)
  return cookieFrom(response)
}

test('public config and categories work; protected routes refuse signed-out access', async () => {
  const health = await call('/api/health')
  expect(health.status).toBe(200)

  const config = await call('/api/config')
  expect(config.status).toBe(200)
  expect(await config.json()).toMatchObject({
    appName: 'Maaida',
    feePercent: 5,
    locales: ['ar', 'fr', 'en'],
  })
  const categories = (await (await call('/api/categories')).json()) as {
    categories: Array<{ slug: string }>
  }
  expect(categories.categories.length).toBeGreaterThan(0)

  for (const [path, method] of [
    ['/api/auth/session', 'GET'],
    ['/api/profile', 'GET'],
    ['/api/admin/users', 'GET'],
    ['/api/admin/profiles', 'GET'],
    ['/api/admin/categories', 'GET'],
    ['/api/admin/settings', 'GET'],
    ['/api/admin/audit-logs', 'GET'],
  ] as const) {
    const response = await call(path, { method })
    if (path === '/api/auth/session') {
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ user: null, freebuffId: null })
    } else {
      expect(response.status).toBe(401)
      expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    }
  }
  expect(await (await call('/')).text()).toBe('public page')
})

test('register, sign in with email or phone, session and sign out', async () => {
  const cookie = await register('Amina', 'amina@example.test')
  const session = await call('/api/auth/session', { cookie })
  expect(await session.json()).toMatchObject({
    user: { name: 'Amina', email: 'amina@example.test', roles: ['customer'] },
  })

  // Duplicate email is refused.
  const duplicate = await call('/api/auth/register', {
    method: 'POST',
    body: { name: 'Other', email: 'amina@example.test', password: 'password123' },
  })
  expect(duplicate.status).toBe(409)

  // Phone sign-in works without any SMS.
  const phoneRegister = await call('/api/auth/register', {
    method: 'POST',
    body: { name: 'Karim', phone: '+213 555 12 34 56', password: 'password123' },
  })
  expect(phoneRegister.status).toBe(201)

  const phoneLogin = await call('/api/auth/login', {
    method: 'POST',
    body: { identifier: '0555123456', password: 'password123' },
  })
  // Wrong phone format is not matched; use the stored number format.
  expect(phoneLogin.status).toBe(401)
  const phoneLoginOk = await call('/api/auth/login', {
    method: 'POST',
    body: { identifier: '+213555123456', password: 'password123' },
  })
  expect(phoneLoginOk.status).toBe(200)

  const wrong = await call('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'amina@example.test', password: 'wrong-password' },
  })
  expect(wrong.status).toBe(401)

  const login = await call('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'AMINA@example.test', password: 'password123' },
  })
  expect(login.status).toBe(200)
  const freshCookie = cookieFrom(login)
  expect((await call('/api/profile', { cookie: freshCookie })).status).toBe(200)

  const logout = await call('/api/auth/logout', { method: 'POST', cookie: freshCookie })
  expect(logout.status).toBe(200)
  const afterLogout = await call('/api/auth/session', { cookie: freshCookie })
  expect(await afterLogout.json()).toMatchObject({ user: null })

  // Validation errors.
  for (const body of [
    { name: '', email: 'x@example.test', password: 'password123' },
    { name: 'X', password: 'password123' },
    { name: 'X', email: 'not-an-email', password: 'password123' },
    { name: 'X', email: 'x2@example.test', password: 'short' },
  ]) {
    expect(
      (await call('/api/auth/register', { method: 'POST', body })).status,
    ).toBe(400)
  }
})

test('cross-origin mutations are refused', async () => {
  const response = await call('/api/auth/register', {
    method: 'POST',
    body: { name: 'Mallory', email: 'mallory@example.test', password: 'password123' },
    origin: 'https://foreign.example',
  })
  expect(response.status).toBe(403)
  const noOrigin = await call('/api/auth/register', {
    method: 'POST',
    body: { name: 'Mallory', email: 'mallory@example.test', password: 'password123' },
    origin: null,
  })
  expect(noOrigin.status).toBe(403)
})

test('Freebuff user ID in the environment bootstraps the first admin', async () => {
  const before = await call('/api/admin/users', { freebuff: 'fb-admin' })
  expect(before.status).toBe(200)
  const { users } = (await before.json()) as {
    users: Array<{ name: string; roles: string[]; freebuffSub: string | null }>
  }
  expect(users.some((u) => u.freebuffSub === 'fb-admin' && u.roles.includes('admin'))).toBe(true)

  // A different Freebuff ID does not get admin.
  const other = await call('/api/admin/users', { freebuff: 'fb-other' })
  expect(other.status).toBe(403)

  // Session endpoint exposes the Freebuff ID for admin setup.
  const session = await call('/api/auth/session', { freebuff: 'fb-other' })
  expect(await session.json()).toMatchObject({ freebuffId: 'fb-other' })
})

test('RBAC: normal users cannot use admin routes; admin manages users', async () => {
  const cookie = await register('Nadia', 'nadia@example.test')
  expect((await call('/api/admin/users', { cookie })).status).toBe(403)
  expect(
    (
      await call('/api/admin/settings/fee', {
        method: 'PUT',
        cookie,
        body: { percent: 1 },
      })
    ).status,
  ).toBe(403)

  // Admin creates a producer account.
  const created = await call('/api/admin/users', {
    method: 'POST',
    freebuff: 'fb-admin',
    body: {
      name: 'Yacine',
      email: 'yacine@example.test',
      password: 'password123',
      roles: ['producer', 'customer'],
    },
  })
  expect(created.status).toBe(201)
  const { user } = (await created.json()) as {
    user: { id: string; roles: string[] }
  }
  expect(user.roles.sort()).toEqual(['customer', 'producer'])

  // Admin promotes Nadia to admin, then she can use admin routes.
  const list = (await (await call('/api/admin/users', { freebuff: 'fb-admin' })).json()) as {
    users: Array<{ id: string; email: string | null }>
  }
  const nadia = list.users.find((u) => u.email === 'nadia@example.test')!
  const promoted = await call(`/api/admin/users/${nadia.id}`, {
    method: 'PATCH',
    freebuff: 'fb-admin',
    body: { roles: ['admin', 'customer'] },
  })
  expect(promoted.status).toBe(200)
  expect((await call('/api/admin/users', { cookie })).status).toBe(200)

  // Admin removes Nadia's admin role (another admin remains).
  const demoteNadia = await call(`/api/admin/users/${nadia.id}`, {
    method: 'PATCH',
    freebuff: 'fb-admin',
    body: { roles: ['customer'] },
  })
  expect(demoteNadia.status).toBe(200)
  expect((await call('/api/admin/users', { cookie })).status).toBe(403)

  // The last active admin cannot be removed.
  const adminList = (await (await call('/api/admin/users', { freebuff: 'fb-admin' })).json()) as {
    users: Array<{ id: string; freebuffSub: string | null; roles: string[] }>
  }
  const fbAdmin = adminList.users.find((u) => u.freebuffSub === 'fb-admin')!
  const demoteSelf = await call(`/api/admin/users/${fbAdmin.id}`, {
    method: 'PATCH',
    freebuff: 'fb-admin',
    body: { roles: ['customer'] },
  })
  expect(demoteSelf.status).toBe(400)
})

test('producer, business and driver profiles are submitted by users and verified by admin', async () => {
  const producerCookie = await register('Brahim', 'brahim@example.test')
  const submit = await call('/api/profile/producer', {
    method: 'PUT',
    cookie: producerCookie,
    body: {
      businessName: 'Dar Brahim',
      description: 'Couscous fait maison',
      phone: '0555000111',
      wilaya: 'Alger',
      city: 'Bab Ezzouar',
    },
  })
  expect(submit.status).toBe(200)
  expect(await submit.json()).toMatchObject({
    profile: { kind: 'producer', profile: { status: 'pending', businessName: 'Dar Brahim' } },
  })
  const session = await call('/api/auth/session', { cookie: producerCookie })
  expect(await session.json()).toMatchObject({
    user: { roles: ['customer', 'producer'] },
  })

  // Admin sees it in pending profiles and approves it.
  const pending = (await (
    await call('/api/admin/profiles?status=pending', { freebuff: 'fb-admin' })
  ).json()) as { profiles: Array<{ kind: string; profile: { userId: string } }> }
  expect(pending.profiles.some((p) => p.kind === 'producer')).toBe(true)
  const profile = await call(`/api/profile`, { cookie: producerCookie })
  const mine = (await profile.json()) as { producer: { status: string } }
  expect(mine.producer.status).toBe('pending')
  const users = (await (await call('/api/admin/users', { freebuff: 'fb-admin' })).json()) as {
    users: Array<{ id: string; email: string | null }>
  }
  const brahim = users.users.find((u) => u.email === 'brahim@example.test')!
  const review = await call(`/api/admin/profiles/producer/${brahim.id}/review`, {
    method: 'POST',
    freebuff: 'fb-admin',
    body: { decision: 'approved' },
  })
  expect(review.status).toBe(200)
  expect(await review.json()).toMatchObject({
    profile: { kind: 'producer', profile: { status: 'approved' } },
  })

  // Business profile.
  const businessCookie = await register('Sara', 'sara@example.test')
  const business = await call('/api/profile/business', {
    method: 'PUT',
    cookie: businessCookie,
    body: {
      businessName: 'Restaurant El Bahdja',
      businessType: 'Restaurant',
      contactName: 'Sara',
      phone: '0661000222',
      wilaya: 'Oran',
      city: 'Oran',
    },
  })
  expect(business.status).toBe(200)
  expect(await business.json()).toMatchObject({
    profile: { kind: 'business', profile: { status: 'pending' } },
  })

  // Driver profile.
  const driverCookie = await register('Mourad', 'mourad@example.test')
  const driver = await call('/api/profile/driver', {
    method: 'PUT',
    cookie: driverCookie,
    body: {
      fullName: 'Mourad B.',
      phone: '0770000333',
      wilaya: 'Constantine',
      city: 'Constantine',
      vehicleType: 'Scooter',
      vehiclePlate: '12345-116-19',
    },
  })
  expect(driver.status).toBe(200)
  const driverData = (await driver.json()) as { profile: { profile: { userId: string } } }
  const reject = await call(`/api/admin/profiles/driver/${driverData.profile.profile.userId}/review`, {
    method: 'POST',
    freebuff: 'fb-admin',
    body: { decision: 'rejected', reason: 'Plate photo missing' },
  })
  expect(reject.status).toBe(200)
  expect(await reject.json()).toMatchObject({
    profile: { kind: 'driver', profile: { status: 'rejected', rejectionReason: 'Plate photo missing' } },
  })

  // Validation.
  expect(
    (
      await call('/api/profile/producer', {
        method: 'PUT',
        cookie: producerCookie,
        body: { businessName: '', phone: '0555000111', wilaya: 'Alger', city: 'Alger' },
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await call('/api/profile/unknown', {
        method: 'PUT',
        cookie: producerCookie,
        body: {},
      })
    ).status,
  ).toBe(400)
})

test('admin manages categories; public list shows only active ones', async () => {
  const created = await call('/api/admin/categories', {
    method: 'POST',
    freebuff: 'fb-admin',
    body: {
      slug: 'olive-oil',
      nameAr: 'زيت الزيتون',
      nameFr: "Huile d'olive",
      nameEn: 'Olive oil',
      sortOrder: 7,
    },
  })
  expect(created.status).toBe(201)
  const { category } = (await created.json()) as { category: { id: string; isActive: boolean } }
  expect(category.isActive).toBe(true)

  const duplicate = await call('/api/admin/categories', {
    method: 'POST',
    freebuff: 'fb-admin',
    body: {
      slug: 'olive-oil',
      nameAr: 'أ',
      nameFr: 'b',
      nameEn: 'c',
    },
  })
  expect(duplicate.status).toBe(409)

  const updated = await call(`/api/admin/categories/${category.id}`, {
    method: 'PATCH',
    freebuff: 'fb-admin',
    body: { isActive: false, nameEn: 'Olive oil (seasonal)' },
  })
  expect(updated.status).toBe(200)
  expect(await updated.json()).toMatchObject({
    category: { isActive: false, nameEn: 'Olive oil (seasonal)' },
  })

  const publicList = (await (await call('/api/categories')).json()) as {
    categories: Array<{ slug: string }>
  }
  expect(publicList.categories.some((c) => c.slug === 'olive-oil')).toBe(false)

  const badSlug = await call('/api/admin/categories', {
    method: 'POST',
    freebuff: 'fb-admin',
    body: { slug: 'Bad Slug', nameAr: 'أ', nameFr: 'b', nameEn: 'c' },
  })
  expect(badSlug.status).toBe(400)

  const removed = await call(`/api/admin/categories/${category.id}`, {
    method: 'DELETE',
    freebuff: 'fb-admin',
  })
  expect(removed.status).toBe(200)
})

test('admin changes the fee setting; pricing and quotes use the new fee; audit log records actions', async () => {
  const current = await call('/api/admin/settings', { freebuff: 'fb-admin' })
  expect(await current.json()).toEqual({ platformFeePercent: 5 })

  const quote = await call('/api/pricing/quote', {
    method: 'POST',
    body: { producerPrice: 999, zoneBaseFee: 200, feePerPickupStop: 50, pickupStops: 2 },
  })
  expect(quote.status).toBe(200)
  expect(await quote.json()).toEqual({
    producerPrice: 999,
    feePercent: 5,
    platformFee: 50,
    customerPrice: 1049,
    deliveryFee: 300,
    total: 1349,
  })

  for (const percent of [-1, 101, '5', null]) {
    expect(
      (
        await call('/api/admin/settings/fee', {
          method: 'PUT',
          freebuff: 'fb-admin',
          body: { percent },
        })
      ).status,
    ).toBe(400)
  }

  const changed = await call('/api/admin/settings/fee', {
    method: 'PUT',
    freebuff: 'fb-admin',
    body: { percent: 7.5 },
  })
  expect(changed.status).toBe(200)
  expect(await changed.json()).toEqual({ platformFeePercent: 7.5 })

  const config = (await (await call('/api/config')).json()) as { feePercent: number }
  expect(config.feePercent).toBe(7.5)

  const newQuote = await call('/api/pricing/quote', {
    method: 'POST',
    body: { producerPrice: 999 },
  })
  // 999 * 1.075 = 1073.925 -> 1074
  expect(await newQuote.json()).toMatchObject({
    feePercent: 7.5,
    customerPrice: 1074,
    platformFee: 75,
  })

  const logs = (await (
    await call('/api/admin/audit-logs', { freebuff: 'fb-admin' })
  ).json()) as {
    logs: Array<{ action: string; entityType: string; metadata: Record<string, unknown> | null }>
  }
  const feeLog = logs.logs.find((l) => l.action === 'settings.fee_change')
  expect(feeLog?.metadata).toEqual({ from: 5, to: 7.5 })
  const actions = new Set(logs.logs.map((l) => l.action))
  expect(actions.has('auth.register')).toBe(true)
  expect(actions.has('user.create')).toBe(true)
  expect(actions.has('profile.approved')).toBe(true)
  expect(actions.has('category.create')).toBe(true)
})
