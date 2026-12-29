import type { Hono } from 'hono'
import type { AdminOverviewStats, Dispute, DisputeStatus, NotificationItem } from '../shared/types'
import { writeAudit } from './db'
import {
  actorLabel,
  createNotification,
  isObject,
  isWholeNumber,
  notifyAdmins,
  optionalText,
  text,
  type AppContext,
  type RouteDeps,
} from './helpers'

export function registerAdminExtraRoutes(app: Hono<AppContext>, deps: RouteDeps) {
  const { requireAuth, requireAdmin } = deps

  // ---------- Reviews ----------

  app.post('/api/reviews', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const orderId = text(body.orderId, 80)
    const producerUserId = text(body.producerUserId, 80)
    const productId = typeof body.productId === 'string' && body.productId.trim() ? body.productId.trim() : null
    const rating = body.rating
    const comment = optionalText(body.comment, 600) ?? ''

    if (!orderId || !producerUserId || !isWholeNumber(rating, 1) || rating > 5)
      return c.json({ error: 'Order, producer and rating (1–5) are required.' }, 400)

    const order = await db
      .prepare('SELECT customer_user_id, status FROM orders WHERE id = ?')
      .bind(orderId)
      .first<{ customer_user_id: string; status: string }>()
    if (!order || order.customer_user_id !== user.id)
      return c.json({ error: 'You can only review your own orders.' }, 403)
    if (order.status !== 'delivered')
      return c.json({ error: 'You can review only delivered orders.' }, 400)

    const id = crypto.randomUUID()
    try {
      await db
        .prepare(
          `INSERT INTO reviews (id, order_id, product_id, producer_user_id, customer_user_id, rating, comment, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, orderId, productId, producerUserId, user.id, rating, comment, Date.now())
        .run()
    } catch {
      return c.json({ error: 'You have already reviewed this producer for this order.' }, 409)
    }

    return c.json({ id }, 201)
  })

  // ---------- Notifications ----------

  app.get('/api/notifications', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const rows = await db
      .prepare(
        'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
      )
      .bind(user.id)
      .all<Record<string, unknown>>()
    const notifications: NotificationItem[] = rows.results.map((r) => ({
      id: r.id as string,
      userId: r.user_id as string,
      titleAr: r.title_ar as string,
      titleFr: r.title_fr as string,
      titleEn: r.title_en as string,
      bodyAr: (r.body_ar as string) ?? '',
      bodyFr: (r.body_fr as string) ?? '',
      bodyEn: (r.body_en as string) ?? '',
      link: (r.link as string | null) ?? null,
      isRead: Boolean(r.is_read),
      createdAt: Number(r.created_at),
    }))
    const unreadCount = notifications.filter((n) => !n.isRead).length
    return c.json({ notifications, unreadCount })
  })

  app.post('/api/notifications/read', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const body: unknown = await c.req.json().catch(() => null)
    if (isObject(body) && typeof body.id === 'string') {
      await db
        .prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
        .bind(body.id, user.id)
        .run()
    } else {
      await db
        .prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?')
        .bind(user.id)
        .run()
    }
    return c.json({ ok: true })
  })

  // ---------- Disputes ----------

  app.get('/api/disputes', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const isAdmin = user.roles.includes('admin')
    const rows = isAdmin
      ? await db
          .prepare(
            `SELECT d.*, o.order_number, ou.name AS opened_by_name, au.name AS against_name
             FROM disputes d
             LEFT JOIN orders o ON o.id = d.order_id
             JOIN users ou ON ou.id = d.opened_by_user_id
             LEFT JOIN users au ON au.id = d.against_user_id
             ORDER BY d.updated_at DESC LIMIT 200`,
          )
          .all<Record<string, unknown>>()
      : await db
          .prepare(
            `SELECT d.*, o.order_number, ou.name AS opened_by_name, au.name AS against_name
             FROM disputes d
             LEFT JOIN orders o ON o.id = d.order_id
             JOIN users ou ON ou.id = d.opened_by_user_id
             LEFT JOIN users au ON au.id = d.against_user_id
             WHERE d.opened_by_user_id = ? OR d.against_user_id = ?
             ORDER BY d.updated_at DESC LIMIT 100`,
          )
          .bind(user.id, user.id)
          .all<Record<string, unknown>>()

    const disputes: Dispute[] = rows.results.map((r) => ({
      id: r.id as string,
      orderId: (r.order_id as string | null) ?? null,
      orderNumber: (r.order_number as string | null) ?? null,
      openedByUserId: r.opened_by_user_id as string,
      openedByName: r.opened_by_name as string,
      againstUserId: (r.against_user_id as string | null) ?? null,
      againstName: (r.against_name as string | null) ?? null,
      subject: r.subject as string,
      description: r.description as string,
      status: r.status as DisputeStatus,
      resolutionNote: (r.resolution_note as string | null) ?? null,
      resolvedAt: (r.resolved_at as number | null) ?? null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }))
    return c.json({ disputes })
  })

  app.post('/api/disputes', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const subject = text(body.subject, 160)
    const description = text(body.description, 1500)
    const orderId = typeof body.orderId === 'string' && body.orderId.trim() ? body.orderId.trim() : null
    const againstUserId = typeof body.againstUserId === 'string' && body.againstUserId.trim() ? body.againstUserId.trim() : null
    if (!subject || !description)
      return c.json({ error: 'Subject and description are required.' }, 400)

    const id = crypto.randomUUID()
    const now = Date.now()
    await db
      .prepare(
        `INSERT INTO disputes (id, order_id, opened_by_user_id, against_user_id, subject, description, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
      )
      .bind(id, orderId, user.id, againstUserId, subject, description, now, now)
      .run()

    await notifyAdmins(db, {
      titleAr: 'شكوى / نزاع جديد',
      titleFr: 'Nouveau litige',
      titleEn: 'New dispute opened',
      bodyAr: subject,
      bodyFr: subject,
      bodyEn: subject,
      link: '/admin/disputes',
    })
    return c.json({ id }, 201)
  })

  app.post('/api/admin/disputes/:id/resolve', requireAdmin, async (c) => {
    const db = c.get('db')
    const actor = c.get('user')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const status = body.status as DisputeStatus
    if (!['open', 'in_review', 'resolved', 'closed'].includes(status))
      return c.json({ error: 'Invalid dispute status.' }, 400)
    const resolutionNote = optionalText(body.resolutionNote, 1000) ?? ''
    const now = Date.now()
    const row = await db
      .prepare(
        `UPDATE disputes SET status = ?, resolution_note = ?, resolved_by = ?,
           resolved_at = CASE WHEN ? IN ('resolved','closed') THEN ? ELSE resolved_at END,
           updated_at = ?
         WHERE id = ? RETURNING opened_by_user_id, subject`,
      )
      .bind(status, resolutionNote, actor.id, status, now, now, id)
      .first<{ opened_by_user_id: string; subject: string }>()
    if (!row) return c.json({ error: 'Dispute not found.' }, 404)

    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actorLabel(actor),
      action: 'dispute.update',
      entityType: 'dispute',
      entityId: id,
      metadata: { status, resolutionNote },
    })
    await createNotification(db, {
      userId: row.opened_by_user_id,
      titleAr: 'تحديث بخصوص الشكوى',
      titleFr: 'Mise à jour du litige',
      titleEn: 'Dispute update',
      bodyEn: `${row.subject} — ${status}`,
      bodyFr: `${row.subject} — ${status}`,
      bodyAr: `${row.subject} — ${status}`,
      link: '/disputes',
    })
    return c.json({ ok: true, status })
  })

  // ---------- Admin overview & financial report ----------

  app.get('/api/admin/overview', requireAdmin, async (c) => {
    const db = c.get('db')
    const [
      users,
      producers,
      businesses,
      drivers,
      pendingVerif,
      pendingProds,
      orders,
      agreements,
      deliveries,
      disputes,
    ] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS c FROM users').first<{ c: number }>(),
      db.prepare(`SELECT COUNT(*) AS c FROM producer_profiles WHERE status = 'approved'`).first<{ c: number }>(),
      db.prepare(`SELECT COUNT(*) AS c FROM business_profiles WHERE status = 'approved'`).first<{ c: number }>(),
      db.prepare(`SELECT COUNT(*) AS c FROM driver_profiles WHERE status = 'approved'`).first<{ c: number }>(),
      db.prepare(
        `SELECT (SELECT COUNT(*) FROM producer_profiles WHERE status='pending') +
                (SELECT COUNT(*) FROM business_profiles WHERE status='pending') +
                (SELECT COUNT(*) FROM driver_profiles WHERE status='pending') AS c`,
      ).first<{ c: number }>(),
      db.prepare(`SELECT COUNT(*) AS c FROM products WHERE status = 'pending'`).first<{ c: number }>(),
      db.prepare(
        `SELECT COUNT(*) AS c,
                COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN subtotal_customer ELSE 0 END), 0) AS gross_sales,
                COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN subtotal_producer ELSE 0 END), 0) AS prod_payouts,
                COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN delivery_fee ELSE 0 END), 0) AS deliv_fees,
                COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN driver_payout ELSE 0 END), 0) AS driver_payouts,
                COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN subtotal_fee ELSE 0 END), 0) AS fee_rev,
                COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN platform_revenue ELSE 0 END), 0) AS plat_rev
         FROM orders`,
      ).first<Record<string, unknown>>(),
      db.prepare(`SELECT COUNT(*) AS c FROM agreements WHERE status = 'active'`).first<{ c: number }>(),
      db.prepare(`SELECT COUNT(*) AS c FROM deliveries WHERE status IN ('pending_assignment','assigned','pickup_in_progress','collected','out_for_delivery','delayed')`).first<{ c: number }>(),
      db.prepare(`SELECT COUNT(*) AS c FROM disputes WHERE status IN ('open','in_review')`).first<{ c: number }>(),
    ])

    const stats: AdminOverviewStats = {
      totalUsers: Number(users?.c ?? 0),
      approvedProducers: Number(producers?.c ?? 0),
      approvedBusinesses: Number(businesses?.c ?? 0),
      approvedDrivers: Number(drivers?.c ?? 0),
      pendingVerifications: Number(pendingVerif?.c ?? 0),
      pendingProducts: Number(pendingProds?.c ?? 0),
      totalOrders: Number(orders?.c ?? 0),
      activeAgreements: Number(agreements?.c ?? 0),
      pendingDeliveries: Number(deliveries?.c ?? 0),
      openDisputes: Number(disputes?.c ?? 0),
      grossProductSales: Number(orders?.gross_sales ?? 0),
      totalProducerPayouts: Number(orders?.prod_payouts ?? 0),
      totalDeliveryFees: Number(orders?.deliv_fees ?? 0),
      totalDriverPayouts: Number(orders?.driver_payouts ?? 0),
      totalPlatformFeeRevenue: Number(orders?.fee_rev ?? 0),
      totalPlatformRevenue: Number(orders?.plat_rev ?? 0),
    }
    return c.json({ stats })
  })
}
