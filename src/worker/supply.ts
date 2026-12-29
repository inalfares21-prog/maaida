import type { Hono } from 'hono'
import { computeCustomerPrice, computeDeliveryFee, computeOrderTotal } from '../shared/pricing'
import type {
  Agreement,
  AgreementItemSpec,
  AgreementSubstitution,
  AgreementVersion,
  DeliveryFrequency,
  Quotation,
} from '../shared/types'
import { DELIVERY_FREQUENCIES } from '../shared/types'
import { getPlatformFeePercent, writeAudit } from './db'
import {
  actorLabel,
  addFrequencyDays,
  createNotification,
  generateCode,
  isObject,
  isWholeNumber,
  notifyAdmins,
  optionalText,
  text,
  type AppContext,
  type RouteDeps,
} from './helpers'

function mapQuotation(row: Record<string, unknown>): Quotation {
  return {
    id: row.id as string,
    businessUserId: row.business_user_id as string,
    businessName: (row.business_name as string | undefined) ?? undefined,
    producerUserId: row.producer_user_id as string,
    producerName: (row.producer_name as string | undefined) ?? undefined,
    productId: row.product_id as string,
    productNameAr: (row.product_name_ar as string | undefined) ?? undefined,
    productNameFr: (row.product_name_fr as string | undefined) ?? undefined,
    productNameEn: (row.product_name_en as string | undefined) ?? undefined,
    quantity: Number(row.quantity),
    requestedNotes: (row.requested_notes as string) ?? '',
    quotedUnitProducerPrice:
      row.quoted_unit_producer_price === null ? null : Number(row.quoted_unit_producer_price),
    quotedFeePercent: row.quoted_fee_percent === null ? null : Number(row.quoted_fee_percent),
    quotedUnitCustomerPrice:
      row.quoted_unit_customer_price === null ? null : Number(row.quoted_unit_customer_price),
    producerNotes: (row.producer_notes as string) ?? '',
    status: row.status as Quotation['status'],
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

async function hydrateAgreements(
  db: D1Database,
  rows: Array<Record<string, unknown>>,
): Promise<Agreement[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id as string)
  const ph = ids.map(() => '?').join(',')
  const versionRows = await db
    .prepare(
      `SELECT * FROM agreement_versions WHERE agreement_id IN (${ph}) ORDER BY version DESC`,
    )
    .bind(...ids)
    .all<Record<string, unknown>>()

  const byAgreement = new Map<string, AgreementVersion[]>()
  for (const v of versionRows.results) {
    let items: AgreementItemSpec[] = []
    try {
      items = JSON.parse(String(v.items_json ?? '[]')) as AgreementItemSpec[]
    } catch {
      items = []
    }
    const ver: AgreementVersion = {
      id: v.id as string,
      agreementId: v.agreement_id as string,
      version: Number(v.version),
      items,
      deliveryFrequency: v.delivery_frequency as DeliveryFrequency,
      scheduleNotes: (v.schedule_notes as string) ?? '',
      packagingSpecs: (v.packaging_specs as string) ?? '',
      qualitySpecs: (v.quality_specs as string) ?? '',
      conditions: (v.conditions as string) ?? '',
      startDate: v.start_date as string,
      endDate: v.end_date as string,
      status: v.status as AgreementVersion['status'],
      proposedBy: v.proposed_by as string,
      approvedByBusinessAt: (v.approved_by_business_at as number | null) ?? null,
      approvedByProducerAt: (v.approved_by_producer_at as number | null) ?? null,
      createdAt: Number(v.created_at),
    }
    const list = byAgreement.get(ver.agreementId) ?? []
    list.push(ver)
    byAgreement.set(ver.agreementId, list)
  }

  return rows.map((r) => ({
    id: r.id as string,
    agreementNumber: r.agreement_number as string,
    businessUserId: r.business_user_id as string,
    businessName: (r.business_name as string | undefined) ?? undefined,
    producerUserId: r.producer_user_id as string,
    producerName: (r.producer_name as string | undefined) ?? undefined,
    status: r.status as Agreement['status'],
    deliveryFrequency: r.delivery_frequency as DeliveryFrequency,
    scheduleNotes: (r.schedule_notes as string) ?? '',
    packagingSpecs: (r.packaging_specs as string) ?? '',
    qualitySpecs: (r.quality_specs as string) ?? '',
    conditions: (r.conditions as string) ?? '',
    startDate: r.start_date as string,
    endDate: r.end_date as string,
    currentVersion: Number(r.current_version),
    nextDueDate: (r.next_due_date as string | null) ?? null,
    deliveryAddress: (r.delivery_address as string) ?? '',
    deliveryWilaya: (r.delivery_wilaya as string) ?? '',
    deliveryCity: (r.delivery_city as string) ?? '',
    deliveryPhone: (r.delivery_phone as string) ?? '',
    zoneId: (r.zone_id as string | null) ?? null,
    businessApprovedAt: (r.business_approved_at as number | null) ?? null,
    producerApprovedAt: (r.producer_approved_at as number | null) ?? null,
    versions: byAgreement.get(r.id as string) ?? [],
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }))
}

const AGREEMENT_SELECT = `
  SELECT a.*, bp.business_name AS business_name, pp.business_name AS producer_name
  FROM agreements a
  LEFT JOIN business_profiles bp ON bp.user_id = a.business_user_id
  LEFT JOIN producer_profiles pp ON pp.user_id = a.producer_user_id
`

export function registerSupplyRoutes(app: Hono<AppContext>, deps: RouteDeps) {
  const { requireAuth, requireAdmin } = deps

  // ---------- Quotations ----------

  app.get('/api/quotations', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const isAdmin = user.roles.includes('admin')
    const roleFilter = c.req.query('role')
    let where = '(q.business_user_id = ? OR q.producer_user_id = ?)'
    let params: unknown[] = [user.id, user.id]
    if (isAdmin && roleFilter === 'all') {
      where = '1=1'
      params = []
    } else if (roleFilter === 'business') {
      where = 'q.business_user_id = ?'
      params = [user.id]
    } else if (roleFilter === 'producer') {
      where = 'q.producer_user_id = ?'
      params = [user.id]
    }
    const rows = await db
      .prepare(
        `SELECT q.*, bp.business_name AS business_name, pp.business_name AS producer_name,
                p.name_ar AS product_name_ar, p.name_fr AS product_name_fr, p.name_en AS product_name_en
         FROM quotations q
         LEFT JOIN business_profiles bp ON bp.user_id = q.business_user_id
         LEFT JOIN producer_profiles pp ON pp.user_id = q.producer_user_id
         LEFT JOIN products p ON p.id = q.product_id
         WHERE ${where}
         ORDER BY q.updated_at DESC LIMIT 200`,
      )
      .bind(...params)
      .all<Record<string, unknown>>()
    return c.json({ quotations: rows.results.map(mapQuotation) })
  })

  app.post('/api/quotations', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const bp = await db
      .prepare('SELECT status FROM business_profiles WHERE user_id = ?')
      .bind(user.id)
      .first<{ status: string }>()
    if (!bp || bp.status !== 'approved')
      return c.json({ error: 'Your business profile must be approved to request quotations.' }, 403)

    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const productId = text(body.productId, 80)
    const quantity = body.quantity
    const requestedNotes = optionalText(body.requestedNotes, 600) ?? ''
    if (!productId || !isWholeNumber(quantity, 1))
      return c.json({ error: 'Select a product and valid quantity.' }, 400)

    const product = await db
      .prepare(`SELECT id, producer_user_id, name_ar, name_fr, name_en FROM products WHERE id = ? AND status = 'approved'`)
      .bind(productId)
      .first<{ id: string; producer_user_id: string; name_ar: string; name_fr: string; name_en: string }>()
    if (!product) return c.json({ error: 'Product not found.' }, 404)

    const id = crypto.randomUUID()
    const now = Date.now()
    await db
      .prepare(
        `INSERT INTO quotations (id, business_user_id, producer_user_id, product_id, quantity, requested_notes, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'requested', ?, ?)`,
      )
      .bind(id, user.id, product.producer_user_id, productId, quantity, requestedNotes, now, now)
      .run()

    await createNotification(db, {
      userId: product.producer_user_id,
      titleAr: 'طلب عرض سعر جديد',
      titleFr: 'Nouvelle demande de devis',
      titleEn: 'New quotation request',
      bodyAr: `${product.name_ar} × ${quantity}`,
      bodyFr: `${product.name_fr} × ${quantity}`,
      bodyEn: `${product.name_en} × ${quantity}`,
      link: '/business',
    })
    return c.json({ id }, 201)
  })

  app.post('/api/quotations/:id/respond', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const q = await db
      .prepare('SELECT * FROM quotations WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    if (!q) return c.json({ error: 'Quotation not found.' }, 404)

    const action = body.action as string
    const now = Date.now()
    if (action === 'quote') {
      if (q.producer_user_id !== user.id && !user.roles.includes('admin'))
        return c.json({ error: 'Only the producer can quote this request.' }, 403)
      const unitProducerPrice = body.quotedUnitProducerPrice
      if (!isWholeNumber(unitProducerPrice, 1))
        return c.json({ error: 'Quoted producer price must be a whole number of dinars.' }, 400)
      const feePercent = await getPlatformFeePercent(db)
      const breakdown = computeCustomerPrice(unitProducerPrice, feePercent)
      const producerNotes = optionalText(body.producerNotes, 600) ?? ''
      await db
        .prepare(
          `UPDATE quotations SET quoted_unit_producer_price=?, quoted_fee_percent=?, quoted_unit_customer_price=?,
             producer_notes=?, status='quoted', updated_at=? WHERE id=?`,
        )
        .bind(breakdown.producerPrice, feePercent, breakdown.customerPrice, producerNotes, now, id)
        .run()
      await createNotification(db, {
        userId: q.business_user_id as string,
        titleAr: 'تم استلام عرض سعر',
        titleFr: 'Devis reçu',
        titleEn: 'Quotation received',
        bodyAr: `${breakdown.customerPrice} دج للوحدة`,
        bodyFr: `${breakdown.customerPrice} DA / unité`,
        bodyEn: `${breakdown.customerPrice} DZD / unit`,
        link: '/business',
      })
      return c.json({ ok: true, status: 'quoted', breakdown })
    }
    if (action === 'accept' || action === 'reject') {
      const canAct =
        q.business_user_id === user.id ||
        q.producer_user_id === user.id ||
        user.roles.includes('admin')
      if (!canAct) return c.json({ error: 'Not allowed.' }, 403)
      const nextStatus = action === 'accept' ? 'accepted' : 'rejected'
      await db
        .prepare('UPDATE quotations SET status = ?, updated_at = ? WHERE id = ?')
        .bind(nextStatus, now, id)
        .run()
      return c.json({ ok: true, status: nextStatus })
    }
    return c.json({ error: 'Invalid quotation action.' }, 400)
  })

  // ---------- Supply agreements ----------

  async function buildAgreementItems(
    db: D1Database,
    rawItems: unknown,
    producerId: string,
  ): Promise<{ items?: AgreementItemSpec[]; error?: string }> {
    if (!Array.isArray(rawItems) || rawItems.length === 0)
      return { error: 'Add at least one product to the agreement.' }
    const feePercent = await getPlatformFeePercent(db)
    const items: AgreementItemSpec[] = []
    for (const raw of rawItems) {
      if (!isObject(raw)) return { error: 'Invalid agreement item.' }
      const productId = text(raw.productId, 80)
      const quantity = raw.quantity
      if (!productId || !isWholeNumber(quantity, 1))
        return { error: 'Each item requires a product and quantity.' }
      const prod = await db
        .prepare(
          `SELECT id, producer_user_id, name_ar, name_fr, name_en, unit, producer_price
           FROM products WHERE id = ? AND status = 'approved'`,
        )
        .bind(productId)
        .first<Record<string, unknown>>()
      if (!prod) return { error: 'Product not found.' }
      if (prod.producer_user_id !== producerId)
        return { error: 'All agreement items must belong to the same producer.' }
      const unitProducer = isWholeNumber(raw.unitProducerPrice, 1)
        ? raw.unitProducerPrice
        : Number(prod.producer_price)
      const price = computeCustomerPrice(unitProducer, feePercent)
      items.push({
        productId,
        productNameAr: prod.name_ar as string,
        productNameFr: prod.name_fr as string,
        productNameEn: prod.name_en as string,
        unit: prod.unit as string,
        quantity,
        unitProducerPrice: price.producerPrice,
        feePercent: price.feePercent,
        unitPlatformFee: price.platformFee,
        unitCustomerPrice: price.customerPrice,
      })
    }
    return { items }
  }

  app.get('/api/agreements', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const isAdmin = user.roles.includes('admin')
    const rows = isAdmin
      ? await db.prepare(`${AGREEMENT_SELECT} ORDER BY a.updated_at DESC LIMIT 200`).all<Record<string, unknown>>()
      : await db
          .prepare(`${AGREEMENT_SELECT} WHERE a.business_user_id = ? OR a.producer_user_id = ? ORDER BY a.updated_at DESC LIMIT 200`)
          .bind(user.id, user.id)
          .all<Record<string, unknown>>()
    const agreements = await hydrateAgreements(db, rows.results)
    return c.json({ agreements })
  })

  app.get('/api/agreements/:id', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const row = await db
      .prepare(`${AGREEMENT_SELECT} WHERE a.id = ?`)
      .bind(id)
      .first<Record<string, unknown>>()
    if (!row) return c.json({ error: 'Agreement not found.' }, 404)
    if (
      row.business_user_id !== user.id &&
      row.producer_user_id !== user.id &&
      !user.roles.includes('admin')
    )
      return c.json({ error: 'Not allowed.' }, 403)
    const [agreement] = await hydrateAgreements(db, [row])
    return c.json({ agreement })
  })

  app.post('/api/agreements', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const bp = await db
      .prepare('SELECT status, wilaya, city, phone FROM business_profiles WHERE user_id = ?')
      .bind(user.id)
      .first<{ status: string; wilaya: string; city: string; phone: string }>()
    if (!bp || bp.status !== 'approved')
      return c.json({ error: 'Your business profile must be approved to create supply agreements.' }, 403)

    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const producerUserId = text(body.producerUserId, 80)
    const deliveryFrequency = body.deliveryFrequency as DeliveryFrequency
    const startDate = text(body.startDate, 20)
    const endDate = text(body.endDate, 20)
    if (!producerUserId || !DELIVERY_FREQUENCIES.includes(deliveryFrequency) || !startDate || !endDate)
      return c.json({ error: 'Producer, frequency, start date and end date are required.' }, 400)

    const checked = await buildAgreementItems(db, body.items, producerUserId)
    if (!checked.items) return c.json({ error: checked.error }, 400)

    const scheduleNotes = optionalText(body.scheduleNotes, 500) ?? ''
    const packagingSpecs = optionalText(body.packagingSpecs, 500) ?? ''
    const qualitySpecs = optionalText(body.qualitySpecs, 500) ?? ''
    const conditions = optionalText(body.conditions, 1000) ?? ''
    const deliveryAddress = optionalText(body.deliveryAddress, 300) || `${bp.city}, ${bp.wilaya}`
    const deliveryWilaya = optionalText(body.deliveryWilaya, 80) || bp.wilaya
    const deliveryCity = optionalText(body.deliveryCity, 80) || bp.city
    const deliveryPhone = optionalText(body.deliveryPhone, 40) || bp.phone
    const zoneId = typeof body.zoneId === 'string' && body.zoneId.trim() ? body.zoneId.trim() : null

    const id = crypto.randomUUID()
    const agreementNumber = generateCode('AG')
    const now = Date.now()
    await db.batch([
      db
        .prepare(
          `INSERT INTO agreements (
            id, agreement_number, business_user_id, producer_user_id, status,
            delivery_frequency, schedule_notes, packaging_specs, quality_specs, conditions,
            start_date, end_date, current_version, next_due_date,
            delivery_address, delivery_wilaya, delivery_city, delivery_phone, zone_id,
            business_approved_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'requested', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id, agreementNumber, user.id, producerUserId, deliveryFrequency,
          scheduleNotes, packagingSpecs, qualitySpecs, conditions,
          startDate, endDate, startDate,
          deliveryAddress, deliveryWilaya, deliveryCity, deliveryPhone, zoneId,
          now, now, now,
        ),
      db
        .prepare(
          `INSERT INTO agreement_versions (
            id, agreement_id, version, items_json, delivery_frequency, schedule_notes,
            packaging_specs, quality_specs, conditions, start_date, end_date,
            status, proposed_by, approved_by_business_at, created_at
          ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(), id, JSON.stringify(checked.items), deliveryFrequency,
          scheduleNotes, packagingSpecs, qualitySpecs, conditions,
          startDate, endDate, user.id, now, now,
        ),
    ])

    await createNotification(db, {
      userId: producerUserId,
      titleAr: `طلب اتفاقية توريد ${agreementNumber}`,
      titleFr: `Nouvelle demande d'accord ${agreementNumber}`,
      titleEn: `New supply agreement request ${agreementNumber}`,
      bodyAr: 'يرجى المراجعة والموافقة أو اقتراح تعديلات.',
      bodyFr: 'Veuillez examiner et approuver ou proposer des modifications.',
      bodyEn: 'Please review and approve or propose changes.',
      link: '/business',
    })
    await notifyAdmins(db, {
      titleAr: `اتفاقية جديدة ${agreementNumber}`,
      titleFr: `Nouvel accord ${agreementNumber}`,
      titleEn: `New agreement ${agreementNumber}`,
      link: '/business',
    })

    const row = await db.prepare(`${AGREEMENT_SELECT} WHERE a.id = ?`).bind(id).first<Record<string, unknown>>()
    const [agreement] = await hydrateAgreements(db, [row!])
    return c.json({ agreement }, 201)
  })

  // Propose a new version (prices remain fixed until both approve the new version)
  app.post('/api/agreements/:id/propose', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const ag = await db.prepare('SELECT * FROM agreements WHERE id = ?').bind(id).first<Record<string, unknown>>()
    if (!ag) return c.json({ error: 'Agreement not found.' }, 404)
    const isBusiness = ag.business_user_id === user.id
    const isProducer = ag.producer_user_id === user.id
    if (!isBusiness && !isProducer && !user.roles.includes('admin'))
      return c.json({ error: 'Not allowed.' }, 403)

    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const deliveryFrequency = (body.deliveryFrequency ?? ag.delivery_frequency) as DeliveryFrequency
    if (!DELIVERY_FREQUENCIES.includes(deliveryFrequency))
      return c.json({ error: 'Invalid frequency.' }, 400)
    const startDate = text(body.startDate ?? ag.start_date, 20)
    const endDate = text(body.endDate ?? ag.end_date, 20)
    if (!startDate || !endDate) return c.json({ error: 'Start and end dates are required.' }, 400)

    const checked = await buildAgreementItems(db, body.items, ag.producer_user_id as string)
    if (!checked.items) return c.json({ error: checked.error }, 400)

    const scheduleNotes = optionalText(body.scheduleNotes ?? ag.schedule_notes, 500) ?? ''
    const packagingSpecs = optionalText(body.packagingSpecs ?? ag.packaging_specs, 500) ?? ''
    const qualitySpecs = optionalText(body.qualitySpecs ?? ag.quality_specs, 500) ?? ''
    const conditions = optionalText(body.conditions ?? ag.conditions, 1000) ?? ''
    const nextVersion = Number(ag.current_version) + 1
    const now = Date.now()

    await db.batch([
      db
        .prepare(`UPDATE agreement_versions SET status = 'superseded' WHERE agreement_id = ? AND status = 'proposed'`)
        .bind(id),
      db
        .prepare(
          `INSERT INTO agreement_versions (
            id, agreement_id, version, items_json, delivery_frequency, schedule_notes,
            packaging_specs, quality_specs, conditions, start_date, end_date,
            status, proposed_by, approved_by_business_at, approved_by_producer_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(), id, nextVersion, JSON.stringify(checked.items), deliveryFrequency,
          scheduleNotes, packagingSpecs, qualitySpecs, conditions,
          startDate, endDate, user.id,
          isBusiness ? now : null,
          isProducer ? now : null,
          now,
        ),
      db
        .prepare(
          `UPDATE agreements SET status = 'negotiating', current_version = ?, updated_at = ?,
             business_approved_at = ?, producer_approved_at = ?
           WHERE id = ?`,
        )
        .bind(nextVersion, now, isBusiness ? now : null, isProducer ? now : null, id),
    ])

    const otherId = isBusiness ? (ag.producer_user_id as string) : (ag.business_user_id as string)
    await createNotification(db, {
      userId: otherId,
      titleAr: `تعديل مقترح للاتفاقية ${ag.agreement_number}`,
      titleFr: `Modification proposée ${ag.agreement_number}`,
      titleEn: `Proposed revision ${ag.agreement_number}`,
      bodyEn: `Version ${nextVersion} proposed for review.`,
      bodyFr: `Version ${nextVersion} proposée pour révision.`,
      bodyAr: `تم اقتراح النسخة ${nextVersion} للمراجعة.`,
      link: '/business',
    })
    return c.json({ ok: true, version: nextVersion })
  })

  app.post('/api/agreements/:id/action', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const action = body.action as string

    const ag = await db.prepare('SELECT * FROM agreements WHERE id = ?').bind(id).first<Record<string, unknown>>()
    if (!ag) return c.json({ error: 'Agreement not found.' }, 404)
    const isBusiness = ag.business_user_id === user.id
    const isProducer = ag.producer_user_id === user.id
    const isAdmin = user.roles.includes('admin')
    if (!isBusiness && !isProducer && !isAdmin)
      return c.json({ error: 'Not allowed.' }, 403)

    const now = Date.now()
    if (action === 'approve') {
      const latest = await db
        .prepare(
          `SELECT * FROM agreement_versions WHERE agreement_id = ? AND version = ?`,
        )
        .bind(id, Number(ag.current_version))
        .first<Record<string, unknown>>()
      if (!latest) return c.json({ error: 'Agreement version not found.' }, 404)

      const bizAt = isBusiness ? now : (latest.approved_by_business_at as number | null)
      const prodAt = isProducer ? now : (latest.approved_by_producer_at as number | null)
      const bothApproved = Boolean(bizAt && prodAt)
      await db.batch([
        db
          .prepare(
            `UPDATE agreement_versions SET approved_by_business_at = ?, approved_by_producer_at = ?,
               status = CASE WHEN ? THEN 'approved' ELSE status END
             WHERE id = ?`,
          )
          .bind(bizAt, prodAt, bothApproved ? 1 : 0, latest.id as string),
        db
          .prepare(
            `UPDATE agreements SET
               business_approved_at = ?, producer_approved_at = ?,
               delivery_frequency = CASE WHEN ? THEN ? ELSE delivery_frequency END,
               schedule_notes = CASE WHEN ? THEN ? ELSE schedule_notes END,
               packaging_specs = CASE WHEN ? THEN ? ELSE packaging_specs END,
               quality_specs = CASE WHEN ? THEN ? ELSE quality_specs END,
               conditions = CASE WHEN ? THEN ? ELSE conditions END,
               start_date = CASE WHEN ? THEN ? ELSE start_date END,
               end_date = CASE WHEN ? THEN ? ELSE end_date END,
               next_due_date = CASE WHEN ? AND next_due_date IS NULL THEN ? ELSE next_due_date END,
               status = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(
            bizAt, prodAt,
            bothApproved ? 1 : 0, latest.delivery_frequency,
            bothApproved ? 1 : 0, latest.schedule_notes,
            bothApproved ? 1 : 0, latest.packaging_specs,
            bothApproved ? 1 : 0, latest.quality_specs,
            bothApproved ? 1 : 0, latest.conditions,
            bothApproved ? 1 : 0, latest.start_date,
            bothApproved ? 1 : 0, latest.end_date,
            bothApproved ? 1 : 0, latest.start_date,
            bothApproved ? 'active' : 'pending_approval',
            now, id,
          ),
      ])
      return c.json({ ok: true, status: bothApproved ? 'active' : 'pending_approval' })
    }

    if (action === 'pause' || action === 'resume' || action === 'cancel') {
      const nextStatus = action === 'pause' ? 'paused' : action === 'resume' ? 'active' : 'cancelled'
      await db
        .prepare('UPDATE agreements SET status = ?, updated_at = ? WHERE id = ?')
        .bind(nextStatus, now, id)
        .run()
      if (isAdmin) {
        await writeAudit(db, {
          actorUserId: user.id,
          actorLabel: actorLabel(user),
          action: `agreement.${action}`,
          entityType: 'agreement',
          entityId: id,
          metadata: { agreementNumber: ag.agreement_number },
        })
      }
      return c.json({ ok: true, status: nextStatus })
    }

    if (action === 'renew') {
      const newEndDate = text(body.endDate, 20)
      if (!newEndDate) return c.json({ error: 'Provide a new end date to renew.' }, 400)
      await db
        .prepare(`UPDATE agreements SET end_date = ?, status = 'active', updated_at = ? WHERE id = ?`)
        .bind(newEndDate, now, id)
        .run()
      return c.json({ ok: true, status: 'active', endDate: newEndDate })
    }

    return c.json({ error: 'Unknown agreement action.' }, 400)
  })

  // On-demand recurring order generation (no background scheduler)
  app.post('/api/agreements/generate-due', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const isAdmin = user.roles.includes('admin')
    const today = new Date().toISOString().slice(0, 10)

    const agRows = isAdmin
      ? await db
          .prepare(`SELECT * FROM agreements WHERE status = 'active' AND next_due_date IS NOT NULL AND next_due_date <= ?`)
          .bind(today)
          .all<Record<string, unknown>>()
      : await db
          .prepare(
            `SELECT * FROM agreements WHERE status = 'active' AND (business_user_id = ? OR producer_user_id = ?) AND next_due_date IS NOT NULL AND next_due_date <= ?`,
          )
          .bind(user.id, user.id, today)
          .all<Record<string, unknown>>()

    const generated: Array<{ agreementId: string; orderNumber: string; orderId: string }> = []

    for (const ag of agRows.results) {
      const version = await db
        .prepare(`SELECT * FROM agreement_versions WHERE agreement_id = ? AND status = 'approved' ORDER BY version DESC LIMIT 1`)
        .bind(ag.id as string)
        .first<Record<string, unknown>>()
      if (!version) continue
      let items: AgreementItemSpec[] = []
      try {
        items = JSON.parse(String(version.items_json ?? '[]')) as AgreementItemSpec[]
      } catch {
        continue
      }
      if (items.length === 0) continue

      const subtotalProducer = items.reduce((s, it) => s + it.unitProducerPrice * it.quantity, 0)
      const subtotalFee = items.reduce((s, it) => s + it.unitPlatformFee * it.quantity, 0)
      const subtotalCustomer = items.reduce((s, it) => s + it.unitCustomerPrice * it.quantity, 0)
      const feePercent = items[0]!.feePercent

      let deliveryFee = 0
      let driverPayout = 0
      const zoneId = (ag.zone_id as string | null) ?? null
      if (zoneId) {
        const zone = await db
          .prepare('SELECT * FROM delivery_zones WHERE id = ? AND is_active = 1')
          .bind(zoneId)
          .first<Record<string, unknown>>()
        if (zone) {
          deliveryFee = computeDeliveryFee(Number(zone.base_fee), Number(zone.fee_per_pickup_stop), 1)
          driverPayout = computeDeliveryFee(Number(zone.driver_payout_base), Number(zone.driver_payout_per_stop), 1)
        }
      }
      const totalAmount = computeOrderTotal(subtotalCustomer, deliveryFee)
      const platformRevenue = subtotalFee + Math.max(0, deliveryFee - driverPayout)
      const orderId = crypto.randomUUID()
      const orderNumber = generateCode('RC')
      const fulfId = crypto.randomUUID()
      const deliveryId = crypto.randomUUID()
      const now = Date.now()
      const dueDate = String(ag.next_due_date)
      const nextDueDate = addFrequencyDays(dueDate, String(ag.delivery_frequency))

      const prodProfile = await db
        .prepare('SELECT city, wilaya, phone FROM producer_profiles WHERE user_id = ?')
        .bind(ag.producer_user_id as string)
        .first<{ city: string; wilaya: string; phone: string }>()

      const stmts: D1PreparedStatement[] = [
        db
          .prepare(
            `INSERT INTO orders (
              id, order_number, customer_user_id, order_type, zone_id,
              delivery_address, delivery_wilaya, delivery_city, delivery_phone, scheduled_date,
              subtotal_producer, subtotal_fee, subtotal_customer, delivery_fee, total_amount,
              fee_percent, driver_payout, platform_revenue, agreement_id, status, created_at, updated_at
            ) VALUES (?, ?, ?, 'recurring', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_confirmation', ?, ?)`,
          )
          .bind(
            orderId, orderNumber, ag.business_user_id, zoneId,
            ag.delivery_address || 'See agreement', ag.delivery_wilaya || '', ag.delivery_city || '', ag.delivery_phone || '',
            dueDate, subtotalProducer, subtotalFee, subtotalCustomer, deliveryFee, totalAmount,
            feePercent, driverPayout, platformRevenue, ag.id, now, now,
          ),
        db
          .prepare(
            `INSERT INTO order_fulfillments (
              id, order_id, producer_user_id, status, subtotal_producer, subtotal_fee, subtotal_customer,
              prep_time_minutes, created_at, updated_at
            ) VALUES (?, ?, ?, 'pending_confirmation', ?, ?, ?, 60, ?, ?)`,
          )
          .bind(fulfId, orderId, ag.producer_user_id, subtotalProducer, subtotalFee, subtotalCustomer, now, now),
        db
          .prepare(
            `INSERT INTO deliveries (
              id, order_id, zone_id, status, scheduled_pickup_at, delivery_address, delivery_phone,
              delivery_fee, driver_payout, pickup_stops_count, created_at, updated_at
            ) VALUES (?, ?, ?, 'pending_assignment', ?, ?, ?, ?, ?, 1, ?, ?)`,
          )
          .bind(deliveryId, orderId, zoneId, dueDate, ag.delivery_address || '', ag.delivery_phone || '', deliveryFee, driverPayout, now, now),
        db
          .prepare(
            `INSERT INTO delivery_stops (
              id, delivery_id, fulfillment_id, producer_user_id, stop_order, pickup_location, pickup_phone, status, created_at
            ) VALUES (?, ?, ?, ?, 1, ?, ?, 'pending', ?)`,
          )
          .bind(
            crypto.randomUUID(), deliveryId, fulfId, ag.producer_user_id,
            prodProfile ? `${prodProfile.city}, ${prodProfile.wilaya}` : 'Producer',
            prodProfile?.phone ?? '', now,
          ),
        db
          .prepare('UPDATE agreements SET next_due_date = ?, updated_at = ? WHERE id = ?')
          .bind(nextDueDate, now, ag.id),
      ]

      for (const it of items) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO order_items (
                id, order_id, fulfillment_id, product_id, producer_user_id,
                product_name_ar, product_name_fr, product_name_en, product_type,
                quantity, unit, unit_producer_price, fee_percent, unit_platform_fee, unit_customer_price,
                line_producer_total, line_fee_total, line_customer_total, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ingredient', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              crypto.randomUUID(), orderId, fulfId, it.productId, ag.producer_user_id,
              it.productNameAr ?? '', it.productNameFr ?? '', it.productNameEn ?? '',
              it.quantity, it.unit ?? 'unit', it.unitProducerPrice, it.feePercent,
              it.unitPlatformFee, it.unitCustomerPrice,
              it.unitProducerPrice * it.quantity,
              it.unitPlatformFee * it.quantity,
              it.unitCustomerPrice * it.quantity,
              now,
            ),
        )
      }
      await db.batch(stmts)
      generated.push({ agreementId: ag.id as string, orderNumber, orderId })
    }

    return c.json({ generated, count: generated.length })
  })

  // ---------- Substitutions (admin proposes, business approves) ----------

  app.get('/api/substitutions', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const isAdmin = user.roles.includes('admin')
    const rows = isAdmin
      ? await db
          .prepare(
            `SELECT s.*, a.agreement_number, op.business_name AS original_producer_name, np.business_name AS proposed_producer_name
             FROM agreement_substitutions s
             JOIN agreements a ON a.id = s.agreement_id
             LEFT JOIN producer_profiles op ON op.user_id = s.original_producer_id
             LEFT JOIN producer_profiles np ON np.user_id = s.proposed_producer_id
             ORDER BY s.created_at DESC`,
          )
          .all<Record<string, unknown>>()
      : await db
          .prepare(
            `SELECT s.*, a.agreement_number, op.business_name AS original_producer_name, np.business_name AS proposed_producer_name
             FROM agreement_substitutions s
             JOIN agreements a ON a.id = s.agreement_id
             LEFT JOIN producer_profiles op ON op.user_id = s.original_producer_id
             LEFT JOIN producer_profiles np ON np.user_id = s.proposed_producer_id
             WHERE a.business_user_id = ? OR s.original_producer_id = ? OR s.proposed_producer_id = ?
             ORDER BY s.created_at DESC`,
          )
          .bind(user.id, user.id, user.id)
          .all<Record<string, unknown>>()
    const substitutions: AgreementSubstitution[] = rows.results.map((r) => ({
      id: r.id as string,
      agreementId: r.agreement_id as string,
      agreementNumber: r.agreement_number as string,
      orderId: (r.order_id as string | null) ?? null,
      originalProducerId: r.original_producer_id as string,
      originalProducerName: (r.original_producer_name as string | undefined) ?? undefined,
      proposedProducerId: r.proposed_producer_id as string,
      proposedProducerName: (r.proposed_producer_name as string | undefined) ?? undefined,
      reason: r.reason as string,
      status: r.status as AgreementSubstitution['status'],
      proposedBy: r.proposed_by as string,
      decidedAt: (r.decided_at as number | null) ?? null,
      createdAt: Number(r.created_at),
    }))
    return c.json({ substitutions })
  })

  app.post('/api/admin/agreements/:id/substitute', requireAdmin, async (c) => {
    const db = c.get('db')
    const actor = c.get('user')
    const agreementId = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const proposedProducerId = text(body.proposedProducerId, 80)
    const reason = text(body.reason, 500)
    if (!proposedProducerId || !reason)
      return c.json({ error: 'Alternative producer and reason are required.' }, 400)

    const ag = await db
      .prepare('SELECT id, agreement_number, business_user_id, producer_user_id FROM agreements WHERE id = ?')
      .bind(agreementId)
      .first<{ id: string; agreement_number: string; business_user_id: string; producer_user_id: string }>()
    if (!ag) return c.json({ error: 'Agreement not found.' }, 404)

    const prod = await db
      .prepare(`SELECT status FROM producer_profiles WHERE user_id = ? AND status = 'approved'`)
      .bind(proposedProducerId)
      .first()
    if (!prod) return c.json({ error: 'Proposed producer must be approved.' }, 400)

    const id = crypto.randomUUID()
    await db
      .prepare(
        `INSERT INTO agreement_substitutions (id, agreement_id, order_id, original_producer_id, proposed_producer_id, reason, status, proposed_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .bind(id, agreementId, body.orderId ?? null, ag.producer_user_id, proposedProducerId, reason, actor.id, Date.now())
      .run()

    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actorLabel(actor),
      action: 'agreement.propose_substitute',
      entityType: 'agreement',
      entityId: agreementId,
      metadata: { proposedProducerId, reason },
    })
    await createNotification(db, {
      userId: ag.business_user_id,
      titleAr: `اقتراح منتج بديل للاتفاقية ${ag.agreement_number}`,
      titleFr: `Producteur alternatif proposé ${ag.agreement_number}`,
      titleEn: `Alternative producer proposed for ${ag.agreement_number}`,
      bodyAr: reason,
      bodyFr: reason,
      bodyEn: reason,
      link: '/business',
    })
    return c.json({ id }, 201)
  })

  app.post('/api/substitutions/:id/decide', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const decision = body.decision
    if (decision !== 'approved' && decision !== 'rejected')
      return c.json({ error: 'Decision must be approved or rejected.' }, 400)

    const sub = await db
      .prepare(
        `SELECT s.*, a.business_user_id FROM agreement_substitutions s
         JOIN agreements a ON a.id = s.agreement_id WHERE s.id = ?`,
      )
      .bind(id)
      .first<Record<string, unknown>>()
    if (!sub) return c.json({ error: 'Substitution not found.' }, 404)
    if (sub.business_user_id !== user.id && !user.roles.includes('admin'))
      return c.json({ error: 'Only the business customer can approve or reject a substitution.' }, 403)

    const now = Date.now()
    const stmts: D1PreparedStatement[] = [
      db
        .prepare('UPDATE agreement_substitutions SET status = ?, decided_at = ? WHERE id = ?')
        .bind(decision, now, id),
    ]
    if (decision === 'approved') {
      stmts.push(
        db
          .prepare('UPDATE agreements SET producer_user_id = ?, updated_at = ? WHERE id = ?')
          .bind(sub.proposed_producer_id, now, sub.agreement_id),
      )
    }
    await db.batch(stmts)
    return c.json({ ok: true, status: decision })
  })
}
