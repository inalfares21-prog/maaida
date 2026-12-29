import type { Hono } from 'hono'
import type { DeliveryStatus, DeliveryStop, DeliveryTask, DeliveryZone } from '../shared/types'
import { writeAudit } from './db'
import {
  actorLabel,
  createNotification,
  isObject,
  isWholeNumber,
  optionalText,
  safeImageUrl,
  text,
  type AppContext,
  type RouteDeps,
} from './helpers'
import { mapOrderItem } from './marketplace'

function mapZone(row: Record<string, unknown>): DeliveryZone {
  return {
    id: row.id as string,
    nameAr: row.name_ar as string,
    nameFr: row.name_fr as string,
    nameEn: row.name_en as string,
    wilaya: row.wilaya as string,
    baseFee: Number(row.base_fee),
    feePerPickupStop: Number(row.fee_per_pickup_stop),
    driverPayoutBase: Number(row.driver_payout_base),
    driverPayoutPerStop: Number(row.driver_payout_per_stop),
    isActive: Boolean(row.is_active),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

async function hydrateDeliveries(
  db: D1Database,
  rows: Array<Record<string, unknown>>,
): Promise<DeliveryTask[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id as string)
  const ph = ids.map(() => '?').join(',')

  const stopRows = await db
    .prepare(
      `SELECT ds.*, pp.business_name AS producer_name
       FROM delivery_stops ds
       LEFT JOIN producer_profiles pp ON pp.user_id = ds.producer_user_id
       WHERE ds.delivery_id IN (${ph})
       ORDER BY ds.stop_order ASC`,
    )
    .bind(...ids)
    .all<Record<string, unknown>>()

  const fulfIds = stopRows.results.map((s) => s.fulfillment_id as string)
  const itemsByFulf = new Map<string, ReturnType<typeof mapOrderItem>[]>()
  if (fulfIds.length > 0) {
    const fph = fulfIds.map(() => '?').join(',')
    const itemRows = await db
      .prepare(`SELECT * FROM order_items WHERE fulfillment_id IN (${fph})`)
      .bind(...fulfIds)
      .all<Record<string, unknown>>()
    for (const r of itemRows.results) {
      const it = mapOrderItem(r)
      const list = itemsByFulf.get(it.fulfillmentId) ?? []
      list.push(it)
      itemsByFulf.set(it.fulfillmentId, list)
    }
  }

  const stopsByDeliv = new Map<string, DeliveryStop[]>()
  for (const s of stopRows.results) {
    const stop: DeliveryStop = {
      id: s.id as string,
      deliveryId: s.delivery_id as string,
      fulfillmentId: s.fulfillment_id as string,
      producerUserId: s.producer_user_id as string,
      producerName: (s.producer_name as string | undefined) ?? undefined,
      stopOrder: Number(s.stop_order),
      pickupLocation: s.pickup_location as string,
      pickupPhone: s.pickup_phone as string,
      status: s.status as DeliveryStop['status'],
      notes: (s.notes as string) ?? '',
      collectedAt: (s.collected_at as number | null) ?? null,
      items: itemsByFulf.get(s.fulfillment_id as string) ?? [],
    }
    const list = stopsByDeliv.get(stop.deliveryId) ?? []
    list.push(stop)
    stopsByDeliv.set(stop.deliveryId, list)
  }

  return rows.map((r) => ({
    id: r.id as string,
    orderId: r.order_id as string,
    orderNumber: (r.order_number as string | undefined) ?? undefined,
    customerName: (r.customer_name as string | undefined) ?? undefined,
    driverUserId: (r.driver_user_id as string | null) ?? null,
    driverName: (r.driver_name as string | null) ?? null,
    zoneId: (r.zone_id as string | null) ?? null,
    zoneNameEn: (r.zone_name_en as string | undefined) ?? undefined,
    zoneNameFr: (r.zone_name_fr as string | undefined) ?? undefined,
    zoneNameAr: (r.zone_name_ar as string | undefined) ?? undefined,
    status: r.status as DeliveryStatus,
    scheduledPickupAt: (r.scheduled_pickup_at as string | null) ?? null,
    deliveryAddress: r.delivery_address as string,
    deliveryPhone: r.delivery_phone as string,
    deliveryNotes: (r.delivery_notes as string) ?? '',
    deliveryFee: Number(r.delivery_fee),
    driverPayout: Number(r.driver_payout),
    pickupStopsCount: Number(r.pickup_stops_count),
    proofNote: (r.proof_note as string | null) ?? null,
    proofPhotoUrl: (r.proof_photo_url as string | null) ?? null,
    issueNote: (r.issue_note as string | null) ?? null,
    customerConfirmedAt: (r.customer_confirmed_at as number | null) ?? null,
    assignedAt: (r.assigned_at as number | null) ?? null,
    deliveredAt: (r.delivered_at as number | null) ?? null,
    stops: stopsByDeliv.get(r.id as string) ?? [],
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }))
}

const DELIVERY_SELECT = `
  SELECT d.*, o.order_number, cu.name AS customer_name, du.name AS driver_name,
         z.name_ar AS zone_name_ar, z.name_fr AS zone_name_fr, z.name_en AS zone_name_en
  FROM deliveries d
  JOIN orders o ON o.id = d.order_id
  JOIN users cu ON cu.id = o.customer_user_id
  LEFT JOIN users du ON du.id = d.driver_user_id
  LEFT JOIN delivery_zones z ON z.id = d.zone_id
`

export function registerDeliveryRoutes(app: Hono<AppContext>, deps: RouteDeps) {
  const { requireDb, requireAuth, requireAdmin } = deps

  // ---------- Public zones ----------

  app.get('/api/delivery-zones', requireDb, async (c) => {
    const rows = await c
      .get('db')
      .prepare('SELECT * FROM delivery_zones WHERE is_active = 1 ORDER BY wilaya ASC, name_en ASC')
      .all<Record<string, unknown>>()
    return c.json({ zones: rows.results.map(mapZone) })
  })

  // ---------- Admin zones ----------

  app.get('/api/admin/delivery-zones', requireAdmin, async (c) => {
    const rows = await c
      .get('db')
      .prepare('SELECT * FROM delivery_zones ORDER BY wilaya ASC, name_en ASC')
      .all<Record<string, unknown>>()
    return c.json({ zones: rows.results.map(mapZone) })
  })

  app.post('/api/admin/delivery-zones', requireAdmin, async (c) => {
    const db = c.get('db')
    const actor = c.get('user')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const nameAr = text(body.nameAr, 100)
    const nameFr = text(body.nameFr, 100)
    const nameEn = text(body.nameEn, 100)
    const wilaya = text(body.wilaya, 80)
    if (!nameAr || !nameFr || !nameEn || !wilaya)
      return c.json({ error: 'Zone names (ar/fr/en) and wilaya are required.' }, 400)
    if (
      !isWholeNumber(body.baseFee, 0) ||
      !isWholeNumber(body.feePerPickupStop, 0) ||
      !isWholeNumber(body.driverPayoutBase ?? 0, 0) ||
      !isWholeNumber(body.driverPayoutPerStop ?? 0, 0)
    )
      return c.json({ error: 'Fees must be whole numbers of dinars.' }, 400)

    const id = crypto.randomUUID()
    const now = Date.now()
    const row = await db
      .prepare(
        `INSERT INTO delivery_zones (id, name_ar, name_fr, name_en, wilaya, base_fee, fee_per_pickup_stop, driver_payout_base, driver_payout_per_stop, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?) RETURNING *`,
      )
      .bind(id, nameAr, nameFr, nameEn, wilaya, body.baseFee, body.feePerPickupStop, body.driverPayoutBase ?? 0, body.driverPayoutPerStop ?? 0, now, now)
      .first<Record<string, unknown>>()
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actorLabel(actor),
      action: 'zone.create',
      entityType: 'delivery_zone',
      entityId: id,
      metadata: { nameEn, wilaya },
    })
    return c.json({ zone: mapZone(row!) }, 201)
  })

  app.patch('/api/admin/delivery-zones/:id', requireAdmin, async (c) => {
    const db = c.get('db')
    const actor = c.get('user')
    const id = c.req.param('id')
    const existing = await db.prepare('SELECT * FROM delivery_zones WHERE id = ?').bind(id).first<Record<string, unknown>>()
    if (!existing) return c.json({ error: 'Zone not found.' }, 404)
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const nameAr = body.nameAr !== undefined ? text(body.nameAr, 100) : (existing.name_ar as string)
    const nameFr = body.nameFr !== undefined ? text(body.nameFr, 100) : (existing.name_fr as string)
    const nameEn = body.nameEn !== undefined ? text(body.nameEn, 100) : (existing.name_en as string)
    const wilaya = body.wilaya !== undefined ? text(body.wilaya, 80) : (existing.wilaya as string)
    const baseFee = body.baseFee !== undefined ? body.baseFee : Number(existing.base_fee)
    const feePerPickupStop = body.feePerPickupStop !== undefined ? body.feePerPickupStop : Number(existing.fee_per_pickup_stop)
    const driverPayoutBase = body.driverPayoutBase !== undefined ? body.driverPayoutBase : Number(existing.driver_payout_base)
    const driverPayoutPerStop = body.driverPayoutPerStop !== undefined ? body.driverPayoutPerStop : Number(existing.driver_payout_per_stop)
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : Boolean(existing.is_active)

    if (!nameAr || !nameFr || !nameEn || !wilaya || !isWholeNumber(baseFee, 0) || !isWholeNumber(feePerPickupStop, 0) || !isWholeNumber(driverPayoutBase, 0) || !isWholeNumber(driverPayoutPerStop, 0))
      return c.json({ error: 'Invalid zone values.' }, 400)

    const row = await db
      .prepare(
        `UPDATE delivery_zones SET name_ar=?, name_fr=?, name_en=?, wilaya=?, base_fee=?, fee_per_pickup_stop=?,
           driver_payout_base=?, driver_payout_per_stop=?, is_active=?, updated_at=? WHERE id=? RETURNING *`,
      )
      .bind(nameAr, nameFr, nameEn, wilaya, baseFee, feePerPickupStop, driverPayoutBase, driverPayoutPerStop, isActive ? 1 : 0, Date.now(), id)
      .first<Record<string, unknown>>()
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actorLabel(actor),
      action: 'zone.update',
      entityType: 'delivery_zone',
      entityId: id,
    })
    return c.json({ zone: mapZone(row!) })
  })

  // ---------- Admin: drivers & delivery assignment ----------

  app.get('/api/admin/drivers', requireAdmin, async (c) => {
    const rows = await c
      .get('db')
      .prepare(
        `SELECT dp.user_id, dp.full_name, dp.phone, dp.wilaya, dp.city, dp.vehicle_type, dp.vehicle_plate, dp.status
         FROM driver_profiles dp WHERE dp.status = 'approved' ORDER BY dp.full_name ASC`,
      )
      .all<Record<string, unknown>>()
    return c.json({
      drivers: rows.results.map((r) => ({
        userId: r.user_id,
        fullName: r.full_name,
        phone: r.phone,
        wilaya: r.wilaya,
        city: r.city,
        vehicleType: r.vehicle_type,
        vehiclePlate: r.vehicle_plate,
      })),
    })
  })

  app.get('/api/admin/deliveries', requireAdmin, async (c) => {
    const db = c.get('db')
    const statusParam = c.req.query('status') ?? 'all'
    const filter = statusParam === 'all' ? '' : 'WHERE d.status = ?'
    const stmt = db.prepare(`${DELIVERY_SELECT} ${filter} ORDER BY d.created_at DESC LIMIT 200`)
    const rows = await (statusParam === 'all' ? stmt : stmt.bind(statusParam)).all<Record<string, unknown>>()
    const deliveries = await hydrateDeliveries(db, rows.results)
    return c.json({ deliveries })
  })

  app.post('/api/admin/deliveries/:id/assign', requireAdmin, async (c) => {
    const db = c.get('db')
    const actor = c.get('user')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const driverUserId = text(body.driverUserId, 80)
    const scheduledPickupAt = optionalText(body.scheduledPickupAt, 40) || null
    if (!driverUserId) return c.json({ error: 'Select a driver.' }, 400)

    const driver = await db
      .prepare(`SELECT user_id, full_name FROM driver_profiles WHERE user_id = ? AND status = 'approved'`)
      .bind(driverUserId)
      .first<{ user_id: string; full_name: string }>()
    if (!driver) return c.json({ error: 'Driver must be approved.' }, 400)

    const now = Date.now()
    const updated = await db
      .prepare(
        `UPDATE deliveries SET driver_user_id = ?, status = 'assigned', scheduled_pickup_at = COALESCE(?, scheduled_pickup_at),
           assigned_by = ?, assigned_at = ?, updated_at = ?
         WHERE id = ? RETURNING order_id`,
      )
      .bind(driverUserId, scheduledPickupAt, actor.id, now, now, id)
      .first<{ order_id: string }>()
    if (!updated) return c.json({ error: 'Delivery task not found.' }, 404)

    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actorLabel(actor),
      action: 'delivery.assign',
      entityType: 'delivery',
      entityId: id,
      metadata: { driverUserId, driverName: driver.full_name },
    })
    await createNotification(db, {
      userId: driverUserId,
      titleAr: 'مهمة توصيل جديدة',
      titleFr: 'Nouvelle livraison assignée',
      titleEn: 'New delivery assigned',
      link: '/driver',
    })
    return c.json({ ok: true })
  })

  // ---------- Driver dashboard ----------

  app.get('/api/driver/deliveries', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const rows = await db
      .prepare(`${DELIVERY_SELECT} WHERE d.driver_user_id = ? ORDER BY d.created_at DESC LIMIT 100`)
      .bind(user.id)
      .all<Record<string, unknown>>()
    const deliveries = await hydrateDeliveries(db, rows.results)
    return c.json({ deliveries })
  })

  app.post('/api/driver/deliveries/:id/status', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)

    const deliv = await db
      .prepare('SELECT * FROM deliveries WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    if (!deliv) return c.json({ error: 'Delivery not found.' }, 404)
    if (deliv.driver_user_id !== user.id && !user.roles.includes('admin'))
      return c.json({ error: 'Not allowed.' }, 403)

    const status = body.status as DeliveryStatus
    const allowed: DeliveryStatus[] = [
      'pickup_in_progress',
      'collected',
      'out_for_delivery',
      'delivered',
      'failed',
      'delayed',
    ]
    if (!allowed.includes(status))
      return c.json({ error: 'Invalid delivery status.' }, 400)

    const proofNote = body.proofNote !== undefined ? optionalText(body.proofNote, 400) : (deliv.proof_note as string | null)
    const proofPhotoUrl = body.proofPhotoUrl !== undefined ? safeImageUrl(body.proofPhotoUrl) : (deliv.proof_photo_url as string | null)
    const issueNote = body.issueNote !== undefined ? optionalText(body.issueNote, 500) : (deliv.issue_note as string | null)
    const now = Date.now()
    const orderId = deliv.order_id as string

    const stmts: D1PreparedStatement[] = [
      db
        .prepare(
          `UPDATE deliveries SET status = ?, proof_note = ?, proof_photo_url = ?, issue_note = ?,
             delivered_at = CASE WHEN ? = 'delivered' THEN ? ELSE delivered_at END,
             updated_at = ?
           WHERE id = ?`,
        )
        .bind(status, proofNote, proofPhotoUrl, issueNote, status, now, now, id),
    ]

    if (status === 'collected' || status === 'out_for_delivery' || status === 'delivered' || status === 'failed') {
      const orderStatus =
        status === 'failed' ? 'failed_delivery' : status
      stmts.push(
        db
          .prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?')
          .bind(orderStatus, now, orderId),
      )
      if (status === 'delivered') {
        stmts.push(
          db
            .prepare(`UPDATE order_fulfillments SET status = 'delivered', delivered_at = ?, updated_at = ? WHERE order_id = ?`)
            .bind(now, now, orderId),
        )
      } else if (status === 'collected' || status === 'out_for_delivery') {
        stmts.push(
          db
            .prepare(`UPDATE order_fulfillments SET status = ?, updated_at = ? WHERE order_id = ? AND status NOT IN ('rejected','cancelled')`)
            .bind(status, now, orderId),
        )
      }
    }

    await db.batch(stmts)

    const order = await db
      .prepare('SELECT customer_user_id, order_number FROM orders WHERE id = ?')
      .bind(orderId)
      .first<{ customer_user_id: string; order_number: string }>()
    if (order) {
      await createNotification(db, {
        userId: order.customer_user_id,
        titleAr: `تحديث التوصيل للطلب ${order.order_number}`,
        titleFr: `Livraison ${order.order_number}`,
        titleEn: `Delivery update ${order.order_number}`,
        bodyEn: issueNote ? `${status}: ${issueNote}` : status,
        bodyFr: issueNote ? `${status} : ${issueNote}` : status,
        bodyAr: issueNote ? `${status}: ${issueNote}` : status,
        link: '/orders',
      })
    }

    return c.json({ ok: true, status })
  })

  app.post('/api/driver/stops/:stopId/status', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const stopId = c.req.param('stopId')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const status = body.status
    if (status !== 'collected' && status !== 'failed')
      return c.json({ error: 'Stop status must be collected or failed.' }, 400)

    const stop = await db
      .prepare(
        `SELECT ds.*, d.driver_user_id FROM delivery_stops ds JOIN deliveries d ON d.id = ds.delivery_id WHERE ds.id = ?`,
      )
      .bind(stopId)
      .first<Record<string, unknown>>()
    if (!stop) return c.json({ error: 'Stop not found.' }, 404)
    if (stop.driver_user_id !== user.id && !user.roles.includes('admin'))
      return c.json({ error: 'Not allowed.' }, 403)

    const now = Date.now()
    const notes = optionalText(body.notes, 300) ?? ''
    await db
      .prepare(
        `UPDATE delivery_stops SET status = ?, notes = ?, collected_at = CASE WHEN ? = 'collected' THEN ? ELSE collected_at END WHERE id = ?`,
      )
      .bind(status, notes, status, now, stopId)
      .run()
    return c.json({ ok: true, status })
  })

  app.post('/api/orders/:orderId/confirm-delivery', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const orderId = c.req.param('orderId')
    const order = await db
      .prepare('SELECT customer_user_id FROM orders WHERE id = ?')
      .bind(orderId)
      .first<{ customer_user_id: string }>()
    if (!order) return c.json({ error: 'Order not found.' }, 404)
    if (order.customer_user_id !== user.id && !user.roles.includes('admin'))
      return c.json({ error: 'Not allowed.' }, 403)

    const now = Date.now()
    await db.batch([
      db
        .prepare(`UPDATE deliveries SET customer_confirmed_at = ?, status = 'delivered', delivered_at = COALESCE(delivered_at, ?), updated_at = ? WHERE order_id = ?`)
        .bind(now, now, now, orderId),
      db
        .prepare(`UPDATE orders SET status = 'delivered', updated_at = ? WHERE id = ?`)
        .bind(now, orderId),
      db
        .prepare(`UPDATE order_fulfillments SET status = 'delivered', delivered_at = COALESCE(delivered_at, ?), updated_at = ? WHERE order_id = ? AND status NOT IN ('rejected','cancelled')`)
        .bind(now, now, orderId),
    ])
    return c.json({ ok: true })
  })
}
