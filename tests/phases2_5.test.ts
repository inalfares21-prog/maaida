import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-db-p25',
        compatibilityDate: '2026-11-11',
        manifest: {
          mainModule: 'index.js',
          modules: {
            'index.js': {
              type: 'esm',
              contents: 'export default { fetch() { return new Response("test") } }',
            },
          },
        },
        env: { DB: { type: 'd1', name: 'maaida-test-p25' } },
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
    ASSETS: { fetch: async () => new Response('public') } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

const app = createApp(async (request) => {
  const sub = request.headers.get('test-freebuff')
  return sub ? { sub } : null
})

type CallOptions = {
  cookie?: string
  freebuff?: string
  method?: string
  body?: unknown
}

async function call(path: string, options: CallOptions = {}) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Origin: env.APP_ORIGIN!,
  }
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

async function registerUser(name: string, email: string) {
  const res = await call('/api/auth/register', {
    method: 'POST',
    body: { name, email, password: 'password123' },
  })
  expect(res.status).toBe(201)
  const data = (await res.json()) as { user: { id: string } }
  return { id: data.user.id, cookie: cookieFrom(res) }
}

test('Phases 2–5 end-to-end: products, split orders, agreements, delivery, reviews, disputes, reports', async () => {
  const p1 = await registerUser('Chef Amina', 'chef1@example.test')
  const p2 = await registerUser('Chef Karim', 'chef2@example.test')
  const biz = await registerUser('Cafe Casbah', 'biz@example.test')
  const drv = await registerUser('Driver Ali', 'driver@example.test')
  const cust = await registerUser('Customer Nora', 'cust@example.test')

  // Submit & approve profiles
  await call('/api/profile/producer', { method: 'PUT', cookie: p1.cookie, body: { businessName: 'Dar Amina', description: 'Traditional', phone: '0555000101', wilaya: 'Alger', city: 'Centre' } })
  await call('/api/profile/producer', { method: 'PUT', cookie: p2.cookie, body: { businessName: 'Atelier Karim', description: 'Handmade pasta', phone: '0555000102', wilaya: 'Alger', city: 'Bab Ezzouar' } })
  await call('/api/profile/business', { method: 'PUT', cookie: biz.cookie, body: { businessName: 'Cafe Casbah', businessType: 'Cafe', contactName: 'Salim', phone: '0661000201', wilaya: 'Alger', city: 'Centre' } })
  await call('/api/profile/driver', { method: 'PUT', cookie: drv.cookie, body: { fullName: 'Ali M.', phone: '0770000301', wilaya: 'Alger', city: 'Centre', vehicleType: 'Van', vehiclePlate: '00123-116-16' } })

  for (const [kind, id] of [
    ['producer', p1.id],
    ['producer', p2.id],
    ['business', biz.id],
    ['driver', drv.id],
  ] as const) {
    const r = await call(`/api/admin/profiles/${kind}/${id}/review`, {
      method: 'POST',
      freebuff: 'fb-admin',
      body: { decision: 'approved' },
    })
    expect(r.status).toBe(200)
  }

  // Producer 1 publishes Mahajeb (ready_to_eat), Producer 2 publishes Rechta (ingredient)
  const prod1Res = await call('/api/producer/products', {
    method: 'POST',
    cookie: p1.cookie,
    body: {
      categoryId: 'cat-bread',
      productType: 'ready_to_eat',
      nameAr: 'محاجب',
      nameFr: 'Mahajeb',
      nameEn: 'Mahajeb',
      producerPrice: 100,
      unit: 'piece',
      minQty: 2,
      maxCapacityPerDay: 50,
      prepTimeMinutes: 30,
    },
  })
  expect(prod1Res.status).toBe(201)
  const prod1 = ((await prod1Res.json()) as { product: { id: string; customerPrice: number } }).product
  // 100 * 1.05 = 105
  expect(prod1.customerPrice).toBe(105)

  const prod2Res = await call('/api/producer/products', {
    method: 'POST',
    cookie: p2.cookie,
    body: {
      categoryId: 'cat-couscous',
      productType: 'ingredient',
      nameAr: 'رشتة',
      nameFr: 'Rechta',
      nameEn: 'Rechta',
      producerPrice: 400,
      unit: 'kg',
      minQty: 1,
      maxCapacityPerDay: 30,
      prepTimeMinutes: 90,
    },
  })
  expect(prod2Res.status).toBe(201)
  const prod2 = ((await prod2Res.json()) as { product: { id: string; customerPrice: number } }).product
  expect(prod2.customerPrice).toBe(420)

  // Approve both products
  expect((await call(`/api/admin/products/${prod1.id}/review`, { method: 'POST', freebuff: 'fb-admin', body: { decision: 'approved' } })).status).toBe(200)
  expect((await call(`/api/admin/products/${prod2.id}/review`, { method: 'POST', freebuff: 'fb-admin', body: { decision: 'approved' } })).status).toBe(200)

  // Public browse finds both
  const browse = (await (await call('/api/products?type=ingredient')).json()) as { products: Array<{ id: string }> }
  expect(browse.products.some((p) => p.id === prod2.id)).toBe(true)

  // Customer places one multi-producer order -> splits into 2 fulfillments + 2 pickup stops
  const orderRes = await call('/api/orders', {
    method: 'POST',
    cookie: cust.cookie,
    body: {
      items: [
        { productId: prod1.id, quantity: 4 },
        { productId: prod2.id, quantity: 2 },
      ],
      zoneId: 'zone-algiers-center', // base 250 + 80 * 2 stops = 410
      deliveryAddress: '12 Rue Didouche Mourad',
      deliveryWilaya: 'Alger',
      deliveryCity: 'Centre',
      deliveryPhone: '+213555999000',
    },
  })
  expect(orderRes.status).toBe(201)
  const order = ((await orderRes.json()) as { order: { id: string; subtotalProducer: number; subtotalCustomer: number; deliveryFee: number; totalAmount: number; fulfillments: Array<{ id: string }> } }).order
  expect(order.fulfillments.length).toBe(2)
  expect(order.subtotalProducer).toBe(4 * 100 + 2 * 400) // 1200
  expect(order.subtotalCustomer).toBe(4 * 105 + 2 * 420) // 1260
  expect(order.deliveryFee).toBe(250 + 80 * 2) // 410
  expect(order.totalAmount).toBe(1670)

  // Phase 4: Admin assigns driver; driver marks delivered; customer confirms
  const delivs = (await (await call('/api/admin/deliveries', { freebuff: 'fb-admin' })).json()) as { deliveries: Array<{ id: string; orderId: string }> }
  const deliv = delivs.deliveries.find((d) => d.orderId === order.id)!
  expect((await call(`/api/admin/deliveries/${deliv.id}/assign`, { method: 'POST', freebuff: 'fb-admin', body: { driverUserId: drv.id } })).status).toBe(200)
  expect((await call(`/api/driver/deliveries/${deliv.id}/status`, { method: 'POST', cookie: drv.cookie, body: { status: 'delivered', proofNote: 'Left at reception' } })).status).toBe(200)
  expect((await call(`/api/orders/${order.id}/confirm-delivery`, { method: 'POST', cookie: cust.cookie })).status).toBe(200)

  // Phase 3: Business creates supply agreement -> both approve -> generate due orders
  const agRes = await call('/api/agreements', {
    method: 'POST',
    cookie: biz.cookie,
    body: {
      producerUserId: p2.id,
      deliveryFrequency: 'weekly',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      zoneId: 'zone-algiers-center',
      items: [{ productId: prod2.id, quantity: 5 }],
    },
  })
  expect(agRes.status).toBe(201)
  const agId = ((await agRes.json()) as { agreement: { id: string } }).agreement.id
  expect((await call(`/api/agreements/${agId}/action`, { method: 'POST', cookie: p2.cookie, body: { action: 'approve' } })).status).toBe(200)
  const genRes = await call('/api/agreements/generate-due', { method: 'POST', cookie: biz.cookie })
  expect(genRes.status).toBe(200)
  expect(((await genRes.json()) as { count: number }).count).toBeGreaterThanOrEqual(1)

  // Phase 5: Review, dispute, admin overview, fee-change notification
  expect((await call('/api/reviews', { method: 'POST', cookie: cust.cookie, body: { orderId: order.id, producerUserId: p1.id, productId: prod1.id, rating: 5, comment: 'Excellent!' } })).status).toBe(201)
  expect((await call('/api/disputes', { method: 'POST', cookie: cust.cookie, body: { orderId: order.id, subject: 'Late arrival', description: 'Arrived 10 min late.' } })).status).toBe(201)
  const overview = (await (await call('/api/admin/overview', { freebuff: 'fb-admin' })).json()) as { stats: { totalOrders: number; activeAgreements: number; openDisputes: number } }
  expect(overview.stats.totalOrders).toBeGreaterThanOrEqual(2)
  expect(overview.stats.activeAgreements).toBe(1)
  expect(overview.stats.openDisputes).toBe(1)

  // Fee change notifies producers
  expect((await call('/api/admin/settings/fee', { method: 'PUT', freebuff: 'fb-admin', body: { percent: 8 } })).status).toBe(200)
  const notifs = (await (await call('/api/notifications', { cookie: p1.cookie })).json()) as { notifications: Array<{ titleEn: string }> }
  expect(notifs.notifications.some((n) => n.titleEn.includes('fee'))).toBe(true)
})
