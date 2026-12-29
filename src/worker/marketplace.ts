import type { Hono } from 'hono'
import {
  computeCustomerPrice,
  computeDeliveryFee,
  computeOrderTotal,
} from '../shared/pricing'
import type {
  Order,
  OrderFulfillment,
  OrderItem,
  OrderStatus,
  OrderType,
  Product,
  ProductStatus,
  ProductType,
  PublicProducer,
} from '../shared/types'
import { ORDER_STATUSES } from '../shared/types'
import { getPlatformFeePercent, writeAudit } from './db'
import {
  actorLabel,
  computeRollupOrderStatus,
  createNotification,
  generateCode,
  isObject,
  isWholeNumber,
  notifyAdmins,
  optionalText,
  safeImageUrl,
  text,
  type AppContext,
  type RouteDeps,
} from './helpers'

function mapProduct(row: Record<string, unknown>, feePercent: number): Product {
  const producerPrice = Number(row.producer_price)
  const price = computeCustomerPrice(producerPrice, feePercent)
  return {
    id: row.id as string,
    producerUserId: row.producer_user_id as string,
    producerName: (row.producer_name as string | undefined) ?? undefined,
    producerWilaya: (row.producer_wilaya as string | undefined) ?? undefined,
    producerCity: (row.producer_city as string | undefined) ?? undefined,
    categoryId: row.category_id as string,
    categorySlug: (row.category_slug as string | undefined) ?? undefined,
    categoryNameAr: (row.category_name_ar as string | undefined) ?? undefined,
    categoryNameFr: (row.category_name_fr as string | undefined) ?? undefined,
    categoryNameEn: (row.category_name_en as string | undefined) ?? undefined,
    productType: row.product_type as ProductType,
    nameAr: row.name_ar as string,
    nameFr: row.name_fr as string,
    nameEn: row.name_en as string,
    descriptionAr: (row.description_ar as string) ?? '',
    descriptionFr: (row.description_fr as string) ?? '',
    descriptionEn: (row.description_en as string) ?? '',
    producerPrice: price.producerPrice,
    platformFee: price.platformFee,
    customerPrice: price.customerPrice,
    feePercent: price.feePercent,
    unit: (row.unit as string) ?? 'unit',
    minQty: Number(row.min_qty),
    maxCapacityPerDay: Number(row.max_capacity_per_day),
    prepTimeMinutes: Number(row.prep_time_minutes),
    storageNotes: (row.storage_notes as string) ?? '',
    shelfLifeNotes: (row.shelf_life_notes as string) ?? '',
    imageUrl: (row.image_url as string | null) ?? null,
    isAvailable: Boolean(row.is_available),
    status: row.status as ProductStatus,
    rejectionReason: (row.rejection_reason as string | null) ?? null,
    reviewedAt: (row.reviewed_at as number | null) ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

export function mapOrderItem(row: Record<string, unknown>): OrderItem {
  return {
    id: row.id as string,
    orderId: row.order_id as string,
    fulfillmentId: row.fulfillment_id as string,
    productId: row.product_id as string,
    producerUserId: row.producer_user_id as string,
    productNameAr: row.product_name_ar as string,
    productNameFr: row.product_name_fr as string,
    productNameEn: row.product_name_en as string,
    productType: row.product_type as ProductType,
    quantity: Number(row.quantity),
    unit: row.unit as string,
    unitProducerPrice: Number(row.unit_producer_price),
    feePercent: Number(row.fee_percent),
    unitPlatformFee: Number(row.unit_platform_fee),
    unitCustomerPrice: Number(row.unit_customer_price),
    lineProducerTotal: Number(row.line_producer_total),
    lineFeeTotal: Number(row.line_fee_total),
    lineCustomerTotal: Number(row.line_customer_total),
  }
}

export async function hydrateOrders(
  db: D1Database,
  orderRows: Array<Record<string, unknown>>,
): Promise<Order[]> {
  if (orderRows.length === 0) return []
  const orderIds = orderRows.map((r) => r.id as string)
  const placeholders = orderIds.map(() => '?').join(',')

  const [fulfRows, itemRows, delivRows] = await Promise.all([
    db
      .prepare(
        `SELECT f.*, pp.business_name AS producer_name, pp.city AS producer_city,
                pp.wilaya AS producer_wilaya, pp.phone AS producer_phone
         FROM order_fulfillments f
         LEFT JOIN producer_profiles pp ON pp.user_id = f.producer_user_id
         WHERE f.order_id IN (${placeholders})
         ORDER BY f.created_at ASC`,
      )
      .bind(...orderIds)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY created_at ASC`,
      )
      .bind(...orderIds)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT d.order_id, d.status, u.name AS driver_name
         FROM deliveries d LEFT JOIN users u ON u.id = d.driver_user_id
         WHERE d.order_id IN (${placeholders})`,
      )
      .bind(...orderIds)
      .all<{ order_id: string; status: string; driver_name: string | null }>(),
  ])

  const itemsByFulf = new Map<string, OrderItem[]>()
  for (const row of itemRows.results) {
    const item = mapOrderItem(row)
    const list = itemsByFulf.get(item.fulfillmentId) ?? []
    list.push(item)
    itemsByFulf.set(item.fulfillmentId, list)
  }

  const fulfByOrder = new Map<string, OrderFulfillment[]>()
  for (const row of fulfRows.results) {
    const fulfId = row.id as string
    const fulf: OrderFulfillment = {
      id: fulfId,
      orderId: row.order_id as string,
      producerUserId: row.producer_user_id as string,
      producerName: (row.producer_name as string | undefined) ?? undefined,
      producerCity: (row.producer_city as string | undefined) ?? undefined,
      producerWilaya: (row.producer_wilaya as string | undefined) ?? undefined,
      producerPhone: (row.producer_phone as string | undefined) ?? undefined,
      status: row.status as OrderStatus,
      rejectionReason: (row.rejection_reason as string | null) ?? null,
      subtotalProducer: Number(row.subtotal_producer),
      subtotalFee: Number(row.subtotal_fee),
      subtotalCustomer: Number(row.subtotal_customer),
      prepTimeMinutes: Number(row.prep_time_minutes),
      readyAt: (row.ready_at as number | null) ?? null,
      acceptedAt: (row.accepted_at as number | null) ?? null,
      deliveredAt: (row.delivered_at as number | null) ?? null,
      items: itemsByFulf.get(fulfId) ?? [],
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }
    const list = fulfByOrder.get(fulf.orderId) ?? []
    list.push(fulf)
    fulfByOrder.set(fulf.orderId, list)
  }

  const delivByOrder = new Map<string, { status: string; driverName: string | null }>()
  for (const d of delivRows.results) {
    delivByOrder.set(d.order_id, { status: d.status, driverName: d.driver_name })
  }

  return orderRows.map((row) => {
    const id = row.id as string
    const d = delivByOrder.get(id)
    return {
      id,
      orderNumber: row.order_number as string,
      customerUserId: row.customer_user_id as string,
      customerName: (row.customer_name as string | undefined) ?? undefined,
      orderType: row.order_type as OrderType,
      zoneId: (row.zone_id as string | null) ?? null,
      deliveryAddress: row.delivery_address as string,
      deliveryWilaya: row.delivery_wilaya as string,
      deliveryCity: row.delivery_city as string,
      deliveryPhone: row.delivery_phone as string,
      deliveryNotes: (row.delivery_notes as string) ?? '',
      scheduledDate: (row.scheduled_date as string | null) ?? null,
      subtotalProducer: Number(row.subtotal_producer),
      subtotalFee: Number(row.subtotal_fee),
      subtotalCustomer: Number(row.subtotal_customer),
      deliveryFee: Number(row.delivery_fee),
      totalAmount: Number(row.total_amount),
      feePercent: Number(row.fee_percent),
      driverPayout: Number(row.driver_payout),
      platformRevenue: Number(row.platform_revenue),
      agreementId: (row.agreement_id as string | null) ?? null,
      status: row.status as OrderStatus,
      fulfillments: fulfByOrder.get(id) ?? [],
      deliveryStatus: (d?.status as Order['deliveryStatus']) ?? null,
      deliveryDriverName: d?.driverName ?? null,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }
  })
}

const PRODUCT_SELECT = `
  SELECT p.*, pp.business_name AS producer_name, pp.wilaya AS producer_wilaya, pp.city AS producer_city,
         c.slug AS category_slug, c.name_ar AS category_name_ar, c.name_fr AS category_name_fr, c.name_en AS category_name_en
  FROM products p
  JOIN producer_profiles pp ON pp.user_id = p.producer_user_id
  JOIN categories c ON c.id = p.category_id
`

export function registerMarketplaceRoutes(app: Hono<AppContext>, deps: RouteDeps) {
  const { requireDb, requireAuth, requireAdmin } = deps

  // ---------- Free D1-backed product image storage ----------

  const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
  const MAX_IMAGE_BYTES = 350 * 1024

  app.post('/api/images/upload', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const contentType = typeof body.contentType === 'string' ? body.contentType.trim().toLowerCase() : ''
    const dataBase64Raw = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : ''
    if (!ALLOWED_IMAGE_TYPES.has(contentType))
      return c.json({ error: 'Only JPEG, PNG, or WebP images are supported.' }, 400)
    const cleaned = dataBase64Raw.replace(/^data:image\/[a-z+]+;base64,/i, '')
    if (!cleaned || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned))
      return c.json({ error: 'Invalid image data.' }, 400)
    const sizeBytes = Math.floor((cleaned.length * 3) / 4)
    if (sizeBytes === 0 || sizeBytes > MAX_IMAGE_BYTES)
      return c.json({ error: 'Image is too large (max 350 KB after compression).' }, 413)

    const id = crypto.randomUUID()
    await db
      .prepare(
        `INSERT INTO product_images (id, owner_user_id, content_type, data_base64, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, user.id, contentType, cleaned, sizeBytes, Date.now())
      .run()

    return c.json({ id, url: `/api/images/${id}`, sizeBytes }, 201)
  })

  app.get('/api/images/:id', requireDb, async (c) => {
    const db = c.get('db')
    const id = c.req.param('id')
    const row = await db
      .prepare('SELECT content_type, data_base64 FROM product_images WHERE id = ?')
      .bind(id)
      .first<{ content_type: string; data_base64: string }>()
    if (!row) return c.json({ error: 'Image not found.' }, 404)
    const binary = atob(row.data_base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': row.content_type,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })

  // ---------- Public catalog ----------

  app.get('/api/products', requireDb, async (c) => {
    const db = c.get('db')
    const feePercent = await getPlatformFeePercent(db)
    const search = (c.req.query('q') ?? '').trim().toLowerCase()
    const categoryId = (c.req.query('categoryId') ?? '').trim()
    const productType = (c.req.query('type') ?? '').trim()
    const producerId = (c.req.query('producerId') ?? '').trim()
    const wilaya = (c.req.query('wilaya') ?? '').trim().toLowerCase()

    const clauses = [`p.status = 'approved'`, `pp.status = 'approved'`, `p.is_available = 1`]
    const params: unknown[] = []
    if (categoryId) {
      clauses.push('p.category_id = ?')
      params.push(categoryId)
    }
    if (productType === 'ready_to_eat' || productType === 'ingredient') {
      clauses.push('p.product_type = ?')
      params.push(productType)
    }
    if (producerId) {
      clauses.push('p.producer_user_id = ?')
      params.push(producerId)
    }
    if (wilaya) {
      clauses.push('LOWER(pp.wilaya) = ?')
      params.push(wilaya)
    }
    if (search) {
      clauses.push(
        '(LOWER(p.name_ar) LIKE ? OR LOWER(p.name_fr) LIKE ? OR LOWER(p.name_en) LIKE ? OR LOWER(pp.business_name) LIKE ?)',
      )
      const like = `%${search}%`
      params.push(like, like, like, like)
    }

    const rows = await db
      .prepare(`${PRODUCT_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY p.created_at DESC LIMIT 200`)
      .bind(...params)
      .all<Record<string, unknown>>()
    return c.json({ products: rows.results.map((r) => mapProduct(r, feePercent)), feePercent })
  })

  app.get('/api/products/:id', requireDb, async (c) => {
    const db = c.get('db')
    const id = c.req.param('id')
    const feePercent = await getPlatformFeePercent(db)
    const row = await db
      .prepare(`${PRODUCT_SELECT} WHERE p.id = ?`)
      .bind(id)
      .first<Record<string, unknown>>()
    if (!row) return c.json({ error: 'Product not found.' }, 404)
    const user = c.get('user')
    const isOwner = user && user.id === row.producer_user_id
    const isAdmin = user && user.roles.includes('admin')
    if (row.status !== 'approved' && !isOwner && !isAdmin)
      return c.json({ error: 'Product not found.' }, 404)
    const reviews = await db
      .prepare(
        `SELECT r.id, r.order_id, r.product_id, r.producer_user_id, r.customer_user_id, r.rating, r.comment, r.created_at,
                u.name AS customer_name
         FROM reviews r JOIN users u ON u.id = r.customer_user_id
         WHERE r.product_id = ? ORDER BY r.created_at DESC LIMIT 50`,
      )
      .bind(id)
      .all<Record<string, unknown>>()
    return c.json({
      product: mapProduct(row, feePercent),
      reviews: reviews.results.map((r) => ({
        id: r.id,
        orderId: r.order_id,
        productId: r.product_id,
        producerUserId: r.producer_user_id,
        customerUserId: r.customer_user_id,
        customerName: r.customer_name,
        rating: Number(r.rating),
        comment: r.comment,
        createdAt: Number(r.created_at),
      })),
    })
  })

  app.get('/api/producers', requireDb, async (c) => {
    const db = c.get('db')
    const rows = await db
      .prepare(
        `SELECT pp.user_id, pp.business_name, pp.description, pp.wilaya, pp.city,
                (SELECT COUNT(*) FROM products p WHERE p.producer_user_id = pp.user_id AND p.status = 'approved' AND p.is_available = 1) AS product_count,
                (SELECT ROUND(AVG(r.rating), 1) FROM reviews r WHERE r.producer_user_id = pp.user_id) AS avg_rating,
                (SELECT COUNT(*) FROM reviews r WHERE r.producer_user_id = pp.user_id) AS review_count
         FROM producer_profiles pp
         WHERE pp.status = 'approved'
         ORDER BY pp.business_name ASC`,
      )
      .all<Record<string, unknown>>()
    const producers: PublicProducer[] = rows.results.map((r) => ({
      userId: r.user_id as string,
      businessName: r.business_name as string,
      description: (r.description as string) ?? '',
      wilaya: r.wilaya as string,
      city: r.city as string,
      productCount: Number(r.product_count ?? 0),
      avgRating: r.avg_rating === null ? null : Number(r.avg_rating),
      reviewCount: Number(r.review_count ?? 0),
    }))
    return c.json({ producers })
  })

  app.get('/api/producers/:userId', requireDb, async (c) => {
    const db = c.get('db')
    const userId = c.req.param('userId')
    const feePercent = await getPlatformFeePercent(db)
    const profile = await db
      .prepare(
        `SELECT pp.user_id, pp.business_name, pp.description, pp.wilaya, pp.city,
                (SELECT ROUND(AVG(r.rating), 1) FROM reviews r WHERE r.producer_user_id = pp.user_id) AS avg_rating,
                (SELECT COUNT(*) FROM reviews r WHERE r.producer_user_id = pp.user_id) AS review_count
         FROM producer_profiles pp
         WHERE pp.user_id = ? AND pp.status = 'approved'`,
      )
      .bind(userId)
      .first<Record<string, unknown>>()
    if (!profile) return c.json({ error: 'Producer not found.' }, 404)
    const [products, reviews] = await Promise.all([
      db
        .prepare(
          `${PRODUCT_SELECT} WHERE p.producer_user_id = ? AND p.status = 'approved' ORDER BY p.created_at DESC`,
        )
        .bind(userId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT r.*, u.name AS customer_name FROM reviews r JOIN users u ON u.id = r.customer_user_id
           WHERE r.producer_user_id = ? ORDER BY r.created_at DESC LIMIT 50`,
        )
        .bind(userId)
        .all<Record<string, unknown>>(),
    ])
    return c.json({
      producer: {
        userId: profile.user_id as string,
        businessName: profile.business_name as string,
        description: (profile.description as string) ?? '',
        wilaya: profile.wilaya as string,
        city: profile.city as string,
        productCount: products.results.length,
        avgRating: profile.avg_rating === null ? null : Number(profile.avg_rating),
        reviewCount: Number(profile.review_count ?? 0),
      },
      products: products.results.map((r) => mapProduct(r, feePercent)),
      reviews: reviews.results.map((r) => ({
        id: r.id,
        orderId: r.order_id,
        productId: r.product_id,
        producerUserId: r.producer_user_id,
        customerUserId: r.customer_user_id,
        customerName: r.customer_name,
        rating: Number(r.rating),
        comment: r.comment,
        createdAt: Number(r.created_at),
      })),
    })
  })

  // ---------- Producer dashboard ----------

  app.get('/api/producer/products', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const feePercent = await getPlatformFeePercent(db)
    const rows = await db
      .prepare(`${PRODUCT_SELECT} WHERE p.producer_user_id = ? ORDER BY p.updated_at DESC`)
      .bind(user.id)
      .all<Record<string, unknown>>()
    return c.json({ products: rows.results.map((r) => mapProduct(r, feePercent)), feePercent })
  })

  app.post('/api/producer/products', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const profile = await db
      .prepare('SELECT status FROM producer_profiles WHERE user_id = ?')
      .bind(user.id)
      .first<{ status: string }>()
    if (!profile || profile.status !== 'approved')
      return c.json({ error: 'Your producer profile must be approved before adding products.' }, 403)

    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const categoryId = text(body.categoryId, 80)
    const productType =
      body.productType === 'ingredient' ? 'ingredient' : 'ready_to_eat'
    const nameAr = text(body.nameAr, 120)
    const nameFr = text(body.nameFr, 120)
    const nameEn = text(body.nameEn, 120)
    const descriptionAr = optionalText(body.descriptionAr, 1000)
    const descriptionFr = optionalText(body.descriptionFr, 1000)
    const descriptionEn = optionalText(body.descriptionEn, 1000)
    const producerPrice = body.producerPrice
    const unit = text(body.unit ?? 'unit', 40)
    const minQty = body.minQty ?? 1
    const maxCapacityPerDay = body.maxCapacityPerDay ?? 20
    const prepTimeMinutes = body.prepTimeMinutes ?? 60
    const storageNotes = optionalText(body.storageNotes, 400)
    const shelfLifeNotes = optionalText(body.shelfLifeNotes, 400)
    const imageUrl = safeImageUrl(body.imageUrl)
    const isAvailable = body.isAvailable === undefined ? true : Boolean(body.isAvailable)

    if (!categoryId || !nameAr || !nameFr || !nameEn || !unit)
      return c.json({ error: 'Category, unit and names in all three languages are required.' }, 400)
    if (descriptionAr === null || descriptionFr === null || descriptionEn === null || storageNotes === null || shelfLifeNotes === null)
      return c.json({ error: 'One or more text fields are too long.' }, 400)
    if (!isWholeNumber(producerPrice, 1))
      return c.json({ error: 'Producer price must be a whole number of dinars greater than zero.' }, 400)
    if (!isWholeNumber(minQty, 1) || !isWholeNumber(maxCapacityPerDay, 0) || !isWholeNumber(prepTimeMinutes, 0))
      return c.json({ error: 'Quantity, capacity and preparation time must be valid whole numbers.' }, 400)

    const category = await db
      .prepare('SELECT id FROM categories WHERE id = ?')
      .bind(categoryId)
      .first()
    if (!category) return c.json({ error: 'Selected category does not exist.' }, 400)

    const id = crypto.randomUUID()
    const now = Date.now()
    await db
      .prepare(
        `INSERT INTO products (
          id, producer_user_id, category_id, product_type,
          name_ar, name_fr, name_en, description_ar, description_fr, description_en,
          producer_price, unit, min_qty, max_capacity_per_day, prep_time_minutes,
          storage_notes, shelf_life_notes, image_url, is_available, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .bind(
        id,
        user.id,
        categoryId,
        productType,
        nameAr,
        nameFr,
        nameEn,
        descriptionAr,
        descriptionFr,
        descriptionEn,
        producerPrice,
        unit,
        minQty,
        maxCapacityPerDay,
        prepTimeMinutes,
        storageNotes,
        shelfLifeNotes,
        imageUrl,
        isAvailable ? 1 : 0,
        now,
        now,
      )
      .run()

    await notifyAdmins(db, {
      titleAr: 'منتج جديد للمراجعة',
      titleFr: 'Nouveau produit à vérifier',
      titleEn: 'New product pending review',
      bodyAr: `${nameAr} (${producerPrice} دج)`,
      bodyFr: `${nameFr} (${producerPrice} DA)`,
      bodyEn: `${nameEn} (${producerPrice} DZD)`,
      link: '/admin/products',
    })

    const feePercent = await getPlatformFeePercent(db)
    const row = await db
      .prepare(`${PRODUCT_SELECT} WHERE p.id = ?`)
      .bind(id)
      .first<Record<string, unknown>>()
    return c.json({ product: mapProduct(row!, feePercent) }, 201)
  })

  app.patch('/api/producer/products/:id', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const existing = await db
      .prepare('SELECT * FROM products WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    if (!existing) return c.json({ error: 'Product not found.' }, 404)
    if (existing.producer_user_id !== user.id && !user.roles.includes('admin'))
      return c.json({ error: 'Not allowed to edit this product.' }, 403)

    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)

    const nameAr = body.nameAr !== undefined ? text(body.nameAr, 120) : (existing.name_ar as string)
    const nameFr = body.nameFr !== undefined ? text(body.nameFr, 120) : (existing.name_fr as string)
    const nameEn = body.nameEn !== undefined ? text(body.nameEn, 120) : (existing.name_en as string)
    const descriptionAr = body.descriptionAr !== undefined ? optionalText(body.descriptionAr, 1000) : (existing.description_ar as string)
    const descriptionFr = body.descriptionFr !== undefined ? optionalText(body.descriptionFr, 1000) : (existing.description_fr as string)
    const descriptionEn = body.descriptionEn !== undefined ? optionalText(body.descriptionEn, 1000) : (existing.description_en as string)
    const categoryId = body.categoryId !== undefined ? text(body.categoryId, 80) : (existing.category_id as string)
    const productType = body.productType !== undefined ? (body.productType === 'ingredient' ? 'ingredient' : 'ready_to_eat') : (existing.product_type as ProductType)
    const producerPrice = body.producerPrice !== undefined ? body.producerPrice : Number(existing.producer_price)
    const unit = body.unit !== undefined ? text(body.unit, 40) : (existing.unit as string)
    const minQty = body.minQty !== undefined ? body.minQty : Number(existing.min_qty)
    const maxCapacityPerDay = body.maxCapacityPerDay !== undefined ? body.maxCapacityPerDay : Number(existing.max_capacity_per_day)
    const prepTimeMinutes = body.prepTimeMinutes !== undefined ? body.prepTimeMinutes : Number(existing.prep_time_minutes)
    const storageNotes = body.storageNotes !== undefined ? optionalText(body.storageNotes, 400) : (existing.storage_notes as string)
    const shelfLifeNotes = body.shelfLifeNotes !== undefined ? optionalText(body.shelfLifeNotes, 400) : (existing.shelf_life_notes as string)
    const imageUrl = body.imageUrl !== undefined ? safeImageUrl(body.imageUrl) : ((existing.image_url as string | null) ?? null)
    const isAvailable = body.isAvailable !== undefined ? Boolean(body.isAvailable) : Boolean(existing.is_available)

    if (!nameAr || !nameFr || !nameEn || !categoryId || !unit)
      return c.json({ error: 'Category, unit and names in all three languages are required.' }, 400)
    if (descriptionAr === null || descriptionFr === null || descriptionEn === null || storageNotes === null || shelfLifeNotes === null)
      return c.json({ error: 'Text field is too long.' }, 400)
    if (!isWholeNumber(producerPrice, 1) || !isWholeNumber(minQty, 1) || !isWholeNumber(maxCapacityPerDay, 0) || !isWholeNumber(prepTimeMinutes, 0))
      return c.json({ error: 'Numeric fields must be valid whole numbers.' }, 400)

    const nextStatus = existing.status === 'rejected' ? 'pending' : (existing.status as string)
    const nextReason = nextStatus === 'pending' ? null : (existing.rejection_reason as string | null)
    await db
      .prepare(
        `UPDATE products SET category_id=?, product_type=?, name_ar=?, name_fr=?, name_en=?,
           description_ar=?, description_fr=?, description_en=?, producer_price=?, unit=?,
           min_qty=?, max_capacity_per_day=?, prep_time_minutes=?, storage_notes=?, shelf_life_notes=?,
           image_url=?, is_available=?, status=?, rejection_reason=?, updated_at=?
         WHERE id=?`,
      )
      .bind(
        categoryId, productType, nameAr, nameFr, nameEn,
        descriptionAr, descriptionFr, descriptionEn, producerPrice, unit,
        minQty, maxCapacityPerDay, prepTimeMinutes, storageNotes, shelfLifeNotes,
        imageUrl, isAvailable ? 1 : 0, nextStatus, nextReason, Date.now(), id,
      )
      .run()

    const feePercent = await getPlatformFeePercent(db)
    const row = await db
      .prepare(`${PRODUCT_SELECT} WHERE p.id = ?`)
      .bind(id)
      .first<Record<string, unknown>>()
    return c.json({ product: mapProduct(row!, feePercent) })
  })

  app.delete('/api/producer/products/:id', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const existing = await db
      .prepare('SELECT producer_user_id FROM products WHERE id = ?')
      .bind(id)
      .first<{ producer_user_id: string }>()
    if (!existing) return c.json({ error: 'Product not found.' }, 404)
    if (existing.producer_user_id !== user.id && !user.roles.includes('admin'))
      return c.json({ error: 'Not allowed.' }, 403)
    const used = await db
      .prepare('SELECT id FROM order_items WHERE product_id = ? LIMIT 1')
      .bind(id)
      .first()
    if (used) {
      await db
        .prepare(`UPDATE products SET is_available = 0, status = 'paused', updated_at = ? WHERE id = ?`)
        .bind(Date.now(), id)
        .run()
      return c.json({ ok: true, paused: true })
    }
    await db.prepare('DELETE FROM products WHERE id = ?').bind(id).run()
    return c.json({ ok: true, deleted: true })
  })

  app.get('/api/producer/fulfillments', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const rows = await db
      .prepare(
        `SELECT f.*, o.order_number, o.delivery_address, o.delivery_wilaya, o.delivery_city,
                o.delivery_phone, o.scheduled_date
         FROM order_fulfillments f
         JOIN orders o ON o.id = f.order_id
         WHERE f.producer_user_id = ?
         ORDER BY f.created_at DESC LIMIT 200`,
      )
      .bind(user.id)
      .all<Record<string, unknown>>()
    const ids = rows.results.map((r) => r.id as string)
    const itemsByFulf = new Map<string, OrderItem[]>()
    if (ids.length > 0) {
      const ph = ids.map(() => '?').join(',')
      const items = await db
        .prepare(`SELECT * FROM order_items WHERE fulfillment_id IN (${ph})`)
        .bind(...ids)
        .all<Record<string, unknown>>()
      for (const r of items.results) {
        const it = mapOrderItem(r)
        const arr = itemsByFulf.get(it.fulfillmentId) ?? []
        arr.push(it)
        itemsByFulf.set(it.fulfillmentId, arr)
      }
    }
    const fulfillments: OrderFulfillment[] = rows.results.map((r) => ({
      id: r.id as string,
      orderId: r.order_id as string,
      orderNumber: r.order_number as string,
      producerUserId: r.producer_user_id as string,
      status: r.status as OrderStatus,
      rejectionReason: (r.rejection_reason as string | null) ?? null,
      subtotalProducer: Number(r.subtotal_producer),
      subtotalFee: Number(r.subtotal_fee),
      subtotalCustomer: Number(r.subtotal_customer),
      prepTimeMinutes: Number(r.prep_time_minutes),
      readyAt: (r.ready_at as number | null) ?? null,
      acceptedAt: (r.accepted_at as number | null) ?? null,
      deliveredAt: (r.delivered_at as number | null) ?? null,
      deliveryAddress: r.delivery_address as string,
      deliveryWilaya: r.delivery_wilaya as string,
      deliveryCity: r.delivery_city as string,
      deliveryPhone: r.delivery_phone as string,
      scheduledDate: (r.scheduled_date as string | null) ?? null,
      items: itemsByFulf.get(r.id as string) ?? [],
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }))
    return c.json({ fulfillments })
  })

  app.post('/api/producer/fulfillments/:id/status', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const status = body.status as OrderStatus
    const allowed: OrderStatus[] = ['accepted', 'rejected', 'preparing', 'ready_for_pickup']
    if (!allowed.includes(status))
      return c.json({ error: 'Invalid fulfillment status transition.' }, 400)

    const fulf = await db
      .prepare('SELECT * FROM order_fulfillments WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    if (!fulf) return c.json({ error: 'Fulfillment not found.' }, 404)
    if (fulf.producer_user_id !== user.id && !user.roles.includes('admin'))
      return c.json({ error: 'Not allowed.' }, 403)

    const now = Date.now()
    const reason = status === 'rejected' ? (text(body.reason, 500) ?? 'Rejected by producer.') : null
    await db
      .prepare(
        `UPDATE order_fulfillments SET status = ?, rejection_reason = ?,
           accepted_at = CASE WHEN ? = 'accepted' THEN ? ELSE accepted_at END,
           ready_at = CASE WHEN ? = 'ready_for_pickup' THEN ? ELSE ready_at END,
           updated_at = ?
         WHERE id = ?`,
      )
      .bind(status, reason, status, now, status, now, now, id)
      .run()

    // Recompute parent order status
    const orderId = fulf.order_id as string
    const siblings = await db
      .prepare('SELECT status FROM order_fulfillments WHERE order_id = ?')
      .bind(orderId)
      .all<{ status: string }>()
    const nextOrderStatus = computeRollupOrderStatus(siblings.results.map((s) => s.status as OrderStatus))
    await db
      .prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?')
      .bind(nextOrderStatus, now, orderId)
      .run()

    const order = await db
      .prepare('SELECT customer_user_id, order_number FROM orders WHERE id = ?')
      .bind(orderId)
      .first<{ customer_user_id: string; order_number: string }>()
    if (order) {
      await createNotification(db, {
        userId: order.customer_user_id,
        titleAr: `تحديث الطلب ${order.order_number}`,
        titleFr: `Mise à jour commande ${order.order_number}`,
        titleEn: `Order update ${order.order_number}`,
        bodyAr: `الحالة: ${status}`,
        bodyFr: `Statut : ${status}`,
        bodyEn: `Status: ${status}`,
        link: '/orders',
      })
    }

    return c.json({ ok: true, status, orderStatus: nextOrderStatus })
  })

  app.get('/api/producer/earnings', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const stats = await db
      .prepare(
        `SELECT
           COUNT(*) AS total_tasks,
           COALESCE(SUM(CASE WHEN status NOT IN ('rejected','cancelled') THEN subtotal_producer ELSE 0 END), 0) AS expected_earnings,
           COALESCE(SUM(CASE WHEN status = 'delivered' THEN subtotal_producer ELSE 0 END), 0) AS delivered_earnings,
           COALESCE(SUM(CASE WHEN status NOT IN ('rejected','cancelled') THEN subtotal_fee ELSE 0 END), 0) AS platform_fees
         FROM order_fulfillments WHERE producer_user_id = ?`,
      )
      .bind(user.id)
      .first<Record<string, unknown>>()
    return c.json({
      totalTasks: Number(stats?.total_tasks ?? 0),
      expectedEarnings: Number(stats?.expected_earnings ?? 0),
      deliveredEarnings: Number(stats?.delivered_earnings ?? 0),
      platformFees: Number(stats?.platform_fees ?? 0),
    })
  })

  // ---------- Orders (customer & business) ----------

  app.post('/api/orders', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)

    const itemsInput = body.items
    if (!Array.isArray(itemsInput) || itemsInput.length === 0)
      return c.json({ error: 'Add at least one product to your order.' }, 400)

    const deliveryAddress = text(body.deliveryAddress, 300)
    const deliveryWilaya = text(body.deliveryWilaya, 80)
    const deliveryCity = text(body.deliveryCity, 80)
    const deliveryPhone = text(body.deliveryPhone, 40)
    const deliveryNotes = optionalText(body.deliveryNotes, 500) ?? ''
    const scheduledDate = typeof body.scheduledDate === 'string' && body.scheduledDate.trim() ? body.scheduledDate.trim() : null
    const zoneId = typeof body.zoneId === 'string' && body.zoneId.trim() ? body.zoneId.trim() : null
    const orderType: OrderType =
      body.orderType === 'business' && user.roles.includes('business')
        ? 'business'
        : 'individual'

    if (!deliveryAddress || !deliveryWilaya || !deliveryCity || !deliveryPhone)
      return c.json({ error: 'Delivery address, wilaya, city and phone are required.' }, 400)

    // Consolidate quantities by product
    const qtyByProduct = new Map<string, number>()
    for (const raw of itemsInput) {
      if (!isObject(raw)) return c.json({ error: 'Invalid order item.' }, 400)
      const pid = text(raw.productId, 80)
      const qty = raw.quantity
      if (!pid || !isWholeNumber(qty, 1))
        return c.json({ error: 'Each item must have a product and a valid quantity.' }, 400)
      qtyByProduct.set(pid, (qtyByProduct.get(pid) ?? 0) + qty)
    }

    const productIds = [...qtyByProduct.keys()]
    const ph = productIds.map(() => '?').join(',')
    const prodRows = await db
      .prepare(
        `SELECT p.*, pp.city AS producer_city, pp.wilaya AS producer_wilaya, pp.phone AS producer_phone
         FROM products p JOIN producer_profiles pp ON pp.user_id = p.producer_user_id
         WHERE p.id IN (${ph}) AND p.status = 'approved' AND p.is_available = 1 AND pp.status = 'approved'`,
      )
      .bind(...productIds)
      .all<Record<string, unknown>>()

    if (prodRows.results.length !== productIds.length)
      return c.json({ error: 'One or more products are unavailable.' }, 400)

    const feePercent = await getPlatformFeePercent(db)

    // Group items by producer
    type GroupItem = {
      product: Record<string, unknown>
      qty: number
      price: ReturnType<typeof computeCustomerPrice>
    }
    const groups = new Map<string, GroupItem[]>()
    let subtotalProducer = 0
    let subtotalFee = 0
    let subtotalCustomer = 0

    for (const product of prodRows.results) {
      const pid = product.id as string
      const qty = qtyByProduct.get(pid)!
      const minQty = Number(product.min_qty)
      if (qty < minQty)
        return c.json({ error: `Minimum quantity for ${product.name_en} is ${minQty}.` }, 400)
      const unitPrice = computeCustomerPrice(Number(product.producer_price), feePercent)
      const producerId = product.producer_user_id as string
      const list = groups.get(producerId) ?? []
      list.push({ product, qty, price: unitPrice })
      groups.set(producerId, list)
      subtotalProducer += unitPrice.producerPrice * qty
      subtotalFee += unitPrice.platformFee * qty
      subtotalCustomer += unitPrice.customerPrice * qty
    }

    // Delivery fee from zone (if chosen)
    const pickupStops = groups.size
    let deliveryFee = 0
    let driverPayout = 0
    let validZoneId: string | null = null
    if (zoneId) {
      const zone = await db
        .prepare('SELECT * FROM delivery_zones WHERE id = ? AND is_active = 1')
        .bind(zoneId)
        .first<Record<string, unknown>>()
      if (!zone) return c.json({ error: 'Selected delivery zone not found.' }, 400)
      validZoneId = zone.id as string
      deliveryFee = computeDeliveryFee(
        Number(zone.base_fee),
        Number(zone.fee_per_pickup_stop),
        pickupStops,
      )
      driverPayout = computeDeliveryFee(
        Number(zone.driver_payout_base),
        Number(zone.driver_payout_per_stop),
        pickupStops,
      )
    }

    const totalAmount = computeOrderTotal(subtotalCustomer, deliveryFee)
    const platformRevenue = subtotalFee + Math.max(0, deliveryFee - driverPayout)
    const orderId = crypto.randomUUID()
    const orderNumber = generateCode('MD')
    const now = Date.now()
    const deliveryId = crypto.randomUUID()

    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO orders (
            id, order_number, customer_user_id, order_type, zone_id,
            delivery_address, delivery_wilaya, delivery_city, delivery_phone, delivery_notes, scheduled_date,
            subtotal_producer, subtotal_fee, subtotal_customer, delivery_fee, total_amount,
            fee_percent, driver_payout, platform_revenue, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_confirmation', ?, ?)`,
        )
        .bind(
          orderId, orderNumber, user.id, orderType, validZoneId,
          deliveryAddress, deliveryWilaya, deliveryCity, deliveryPhone, deliveryNotes, scheduledDate,
          subtotalProducer, subtotalFee, subtotalCustomer, deliveryFee, totalAmount,
          feePercent, driverPayout, platformRevenue, now, now,
        ),
      db
        .prepare(
          `INSERT INTO deliveries (
            id, order_id, zone_id, status, scheduled_pickup_at, delivery_address, delivery_phone, delivery_notes,
            delivery_fee, driver_payout, pickup_stops_count, created_at, updated_at
          ) VALUES (?, ?, ?, 'pending_assignment', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          deliveryId, orderId, validZoneId, scheduledDate, deliveryAddress, deliveryPhone, deliveryNotes,
          deliveryFee, driverPayout, pickupStops, now, now,
        ),
    ]

    let stopOrder = 1
    const producerIdsToNotify: string[] = []
    for (const [producerId, items] of groups.entries()) {
      producerIdsToNotify.push(producerId)
      const fulfId = crypto.randomUUID()
      const fProd = items.reduce((s, it) => s + it.price.producerPrice * it.qty, 0)
      const fFee = items.reduce((s, it) => s + it.price.platformFee * it.qty, 0)
      const fCust = items.reduce((s, it) => s + it.price.customerPrice * it.qty, 0)
      const maxPrep = items.reduce((m, it) => Math.max(m, Number(it.product.prep_time_minutes)), 0)
      const firstProd = items[0]!.product

      statements.push(
        db
          .prepare(
            `INSERT INTO order_fulfillments (
              id, order_id, producer_user_id, status, subtotal_producer, subtotal_fee, subtotal_customer,
              prep_time_minutes, created_at, updated_at
            ) VALUES (?, ?, ?, 'pending_confirmation', ?, ?, ?, ?, ?, ?)`,
          )
          .bind(fulfId, orderId, producerId, fProd, fFee, fCust, maxPrep, now, now),
        db
          .prepare(
            `INSERT INTO delivery_stops (
              id, delivery_id, fulfillment_id, producer_user_id, stop_order, pickup_location, pickup_phone, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
          )
          .bind(
            crypto.randomUUID(),
            deliveryId,
            fulfId,
            producerId,
            stopOrder++,
            `${firstProd.producer_city}, ${firstProd.producer_wilaya}`,
            String(firstProd.producer_phone ?? ''),
            now,
          ),
      )

      for (const it of items) {
        statements.push(
          db
            .prepare(
              `INSERT INTO order_items (
                id, order_id, fulfillment_id, product_id, producer_user_id,
                product_name_ar, product_name_fr, product_name_en, product_type,
                quantity, unit, unit_producer_price, fee_percent, unit_platform_fee, unit_customer_price,
                line_producer_total, line_fee_total, line_customer_total, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              crypto.randomUUID(),
              orderId,
              fulfId,
              it.product.id as string,
              producerId,
              it.product.name_ar as string,
              it.product.name_fr as string,
              it.product.name_en as string,
              it.product.product_type as string,
              it.qty,
              it.product.unit as string,
              it.price.producerPrice,
              it.price.feePercent,
              it.price.platformFee,
              it.price.customerPrice,
              it.price.producerPrice * it.qty,
              it.price.platformFee * it.qty,
              it.price.customerPrice * it.qty,
              now,
            ),
        )
      }
    }

    await db.batch(statements)

    for (const producerId of producerIdsToNotify) {
      await createNotification(db, {
        userId: producerId,
        titleAr: `طلب جديد ${orderNumber}`,
        titleFr: `Nouvelle commande ${orderNumber}`,
        titleEn: `New order ${orderNumber}`,
        bodyAr: 'لديك طلب جديد بانتظار التأكيد.',
        bodyFr: 'Vous avez une nouvelle commande en attente de confirmation.',
        bodyEn: 'You have a new order waiting for confirmation.',
        link: '/producer',
      })
    }
    await notifyAdmins(db, {
      titleAr: `طلب جديد ${orderNumber}`,
      titleFr: `Nouvelle commande ${orderNumber}`,
      titleEn: `New order ${orderNumber}`,
      bodyAr: `المجموع: ${totalAmount} دج`,
      bodyFr: `Total : ${totalAmount} DA`,
      bodyEn: `Total: ${totalAmount} DZD`,
      link: '/admin/orders',
    })

    const createdRow = await db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .bind(orderId)
      .first<Record<string, unknown>>()
    const [order] = await hydrateOrders(db, [createdRow!])
    return c.json({ order }, 201)
  })

  app.get('/api/orders', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const rows = await db
      .prepare('SELECT * FROM orders WHERE customer_user_id = ? ORDER BY created_at DESC LIMIT 100')
      .bind(user.id)
      .all<Record<string, unknown>>()
    const orders = await hydrateOrders(db, rows.results)
    return c.json({ orders })
  })

  app.get('/api/orders/:id', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const row = await db
      .prepare('SELECT o.*, u.name AS customer_name FROM orders o JOIN users u ON u.id = o.customer_user_id WHERE o.id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    if (!row) return c.json({ error: 'Order not found.' }, 404)
    const isAdmin = user.roles.includes('admin')
    const isCustomer = row.customer_user_id === user.id
    if (!isAdmin && !isCustomer) {
      const producerOnOrder = await db
        .prepare('SELECT id FROM order_fulfillments WHERE order_id = ? AND producer_user_id = ? LIMIT 1')
        .bind(id, user.id)
        .first()
      const driverOnOrder = await db
        .prepare('SELECT id FROM deliveries WHERE order_id = ? AND driver_user_id = ? LIMIT 1')
        .bind(id, user.id)
        .first()
      if (!producerOnOrder && !driverOnOrder) return c.json({ error: 'Not allowed.' }, 403)
    }
    const [order] = await hydrateOrders(db, [row])
    return c.json({ order })
  })

  app.post('/api/orders/:id/cancel', requireAuth, async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const id = c.req.param('id')
    const row = await db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    if (!row) return c.json({ error: 'Order not found.' }, 404)
    if (row.customer_user_id !== user.id && !user.roles.includes('admin'))
      return c.json({ error: 'Not allowed.' }, 403)
    if (row.status !== 'pending_confirmation' && !user.roles.includes('admin'))
      return c.json({ error: 'Only pending orders can be cancelled.' }, 400)
    const now = Date.now()
    await db.batch([
      db.prepare(`UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?`).bind(now, id),
      db.prepare(`UPDATE order_fulfillments SET status = 'cancelled', updated_at = ? WHERE order_id = ?`).bind(now, id),
    ])
    return c.json({ ok: true })
  })

  // ---------- Admin: products & orders ----------

  app.get('/api/admin/products', requireAdmin, async (c) => {
    const db = c.get('db')
    const feePercent = await getPlatformFeePercent(db)
    const statusParam = c.req.query('status') ?? 'all'
    const filter = statusParam === 'all' ? '' : 'WHERE p.status = ?'
    const stmt = db.prepare(`${PRODUCT_SELECT} ${filter} ORDER BY p.updated_at DESC LIMIT 300`)
    const rows = await (statusParam === 'all' ? stmt : stmt.bind(statusParam)).all<Record<string, unknown>>()
    return c.json({ products: rows.results.map((r) => mapProduct(r, feePercent)), feePercent })
  })

  app.post('/api/admin/products/:id/review', requireAdmin, async (c) => {
    const db = c.get('db')
    const actor = c.get('user')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const decision = body.decision
    if (decision !== 'approved' && decision !== 'rejected' && decision !== 'paused')
      return c.json({ error: 'Decision must be approved, rejected or paused.' }, 400)
    const reason = decision === 'rejected' ? (text(body.reason, 500) ?? 'Not approved.') : null
    const now = Date.now()
    const updated = await db
      .prepare(
        `UPDATE products SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
         WHERE id = ? RETURNING producer_user_id, name_ar, name_fr, name_en`,
      )
      .bind(decision, reason, actor.id, now, now, id)
      .first<{ producer_user_id: string; name_ar: string; name_fr: string; name_en: string }>()
    if (!updated) return c.json({ error: 'Product not found.' }, 404)
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actorLabel(actor),
      action: `product.${decision}`,
      entityType: 'product',
      entityId: id,
      metadata: { decision, reason },
    })
    await createNotification(db, {
      userId: updated.producer_user_id,
      titleAr: decision === 'approved' ? 'تمت الموافقة على المنتج' : 'تحديث مراجعة المنتج',
      titleFr: decision === 'approved' ? 'Produit approuvé' : 'Mise à jour du produit',
      titleEn: decision === 'approved' ? 'Product approved' : `Product ${decision}`,
      bodyAr: updated.name_ar + (reason ? ` — ${reason}` : ''),
      bodyFr: updated.name_fr + (reason ? ` — ${reason}` : ''),
      bodyEn: updated.name_en + (reason ? ` — ${reason}` : ''),
      link: '/producer',
    })
    const feePercent = await getPlatformFeePercent(db)
    const row = await db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).bind(id).first<Record<string, unknown>>()
    return c.json({ product: mapProduct(row!, feePercent) })
  })

  app.get('/api/admin/orders', requireAdmin, async (c) => {
    const db = c.get('db')
    const statusParam = c.req.query('status') ?? 'all'
    const filter = statusParam === 'all' ? '' : 'WHERE o.status = ?'
    const stmt = db.prepare(
      `SELECT o.*, u.name AS customer_name FROM orders o JOIN users u ON u.id = o.customer_user_id
       ${filter} ORDER BY o.created_at DESC LIMIT 200`,
    )
    const rows = await (statusParam === 'all' ? stmt : stmt.bind(statusParam)).all<Record<string, unknown>>()
    const orders = await hydrateOrders(db, rows.results)
    return c.json({ orders })
  })

  app.post('/api/admin/orders/:id/status', requireAdmin, async (c) => {
    const db = c.get('db')
    const actor = c.get('user')
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'Invalid request body.' }, 400)
    const status = body.status as OrderStatus
    if (!ORDER_STATUSES.includes(status))
      return c.json({ error: 'Unknown order status.' }, 400)
    const now = Date.now()
    const updated = await db
      .prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ? RETURNING order_number')
      .bind(status, now, id)
      .first<{ order_number: string }>()
    if (!updated) return c.json({ error: 'Order not found.' }, 404)
    await writeAudit(db, {
      actorUserId: actor.id,
      actorLabel: actorLabel(actor),
      action: 'order.status_change',
      entityType: 'order',
      entityId: id,
      metadata: { orderNumber: updated.order_number, status },
    })
    return c.json({ ok: true, status })
  })
}
