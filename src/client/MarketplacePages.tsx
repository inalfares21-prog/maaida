import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { computeCustomerPrice, computeDeliveryFee, computeOrderTotal } from '../shared/pricing'
import type {
  Category,
  DeliveryZone,
  Order,
  OrderFulfillment,
  Product,
  ProductType,
  ProfilesResponse,
  PublicProducer,
  Review,
} from '../shared/types'
import { api } from './api'
import {
  ErrorText,
  InfoText,
  Link,
  formatDate,
  formatMoney,
  localizedName,
  statusBadgeClass,
  statusLabel,
  useApp,
} from './components'

export function BrowseProductsPage() {
  const { t, locale, addToCart } = useApp()
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [q, setQ] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [type, setType] = useState('')
  const [wilaya, setWilaya] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (q.trim()) params.set('q', q.trim())
      if (categoryId) params.set('categoryId', categoryId)
      if (type) params.set('type', type)
      if (wilaya.trim()) params.set('wilaya', wilaya.trim())
      const [prodRes, catRes] = await Promise.all([
        api<{ products: Product[] }>(`/api/products?${params.toString()}`),
        api<{ categories: Category[] }>('/api/categories'),
      ])
      setProducts(prodRes.products)
      setCategories(catRes.categories)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setLoading(false)
    }
  }, [q, categoryId, type, wilaya, t])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('nav.browse')}</h1>
        <p className="muted">{t('home.body')}</p>
      </div>
      <div className="card">
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault()
            void load()
          }}
        >
          <label className="field">
            {t('common.search')}
            <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mahajeb, couscous…" />
          </label>
          <label className="field">
            {t('nav.adminCategories')}
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {localizedName(locale, cat.nameAr, cat.nameFr, cat.nameEn)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Type
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">{t('common.all')}</option>
              <option value="ready_to_eat">{t('product.type.ready_to_eat')}</option>
              <option value="ingredient">{t('product.type.ingredient')}</option>
            </select>
          </label>
          <label className="field">
            {t('profile.wilaya')}
            <input type="text" value={wilaya} onChange={(e) => setWilaya(e.target.value)} placeholder="Alger" />
          </label>
        </form>
      </div>
      <ErrorText message={error} />
      <InfoText message={notice} />
      {loading ? (
        <p className="muted">{t('common.loading')}</p>
      ) : products.length === 0 ? (
        <div className="card empty">{t('product.empty')}</div>
      ) : (
        <div className="grid">
          {products.map((product) => (
            <article key={product.id} className="card stack" style={{ gap: 10 }}>
              {product.imageUrl && (
                <img
                  src={product.imageUrl}
                  alt={localizedName(locale, product.nameAr, product.nameFr, product.nameEn)}
                  style={{ width: '100%', height: 160, objectFit: 'cover', borderRadius: 10 }}
                />
              )}
              <div className="spread">
                <span className="badge primary">
                  {t(product.productType === 'ingredient' ? 'product.type.ingredient' : 'product.type.ready_to_eat')}
                </span>
                <span className="muted" style={{ fontSize: '0.8rem' }}>
                  {product.producerWilaya}
                </span>
              </div>
              <h2 style={{ margin: 0 }}>
                <Link to={`/products/${product.id}`}>
                  {localizedName(locale, product.nameAr, product.nameFr, product.nameEn)}
                </Link>
              </h2>
              <p className="muted" style={{ margin: 0 }}>
                {t('product.by')}{' '}
                <Link to={`/producers/${product.producerUserId}`}>{product.producerName}</Link>
              </p>
              <div className="spread" style={{ marginTop: 'auto' }}>
                <strong>
                  {formatMoney(product.customerPrice, t)} / {product.unit}
                </strong>
                <button
                  type="button"
                  className="small"
                  onClick={() => {
                    addToCart(product, product.minQty)
                    setNotice(`${localizedName(locale, product.nameAr, product.nameFr, product.nameEn)} ✓`)
                  }}
                >
                  {t('product.addToCart')}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}

export function ProductDetailPage({ productId }: { productId: string }) {
  const { t, locale, addToCart } = useApp()
  const [product, setProduct] = useState<Product | null>(null)
  const [reviews, setReviews] = useState<Review[]>([])
  const [qty, setQty] = useState(1)
  const [error, setError] = useState('')
  const [added, setAdded] = useState(false)

  useEffect(() => {
    api<{ product: Product; reviews: Review[] }>(`/api/products/${productId}`)
      .then((res) => {
        setProduct(res.product)
        setReviews(res.reviews)
        setQty(res.product.minQty)
      })
      .catch((err) => setError(err instanceof Error ? err.message : t('common.error')))
  }, [productId, t])

  if (error) return <ErrorText message={error} />
  if (!product) return <p className="muted">{t('common.loading')}</p>

  return (
    <div className="stack">
      <div className="spread">
        <Link to="/products" className="button secondary small">
          ← {t('nav.browse')}
        </Link>
        <span className="badge primary">
          {t(product.productType === 'ingredient' ? 'product.type.ingredient' : 'product.type.ready_to_eat')}
        </span>
      </div>
      <div className="card grid">
        {product.imageUrl && (
          <img
            src={product.imageUrl}
            alt={localizedName(locale, product.nameAr, product.nameFr, product.nameEn)}
            style={{ width: '100%', maxHeight: 320, objectFit: 'cover', borderRadius: 12 }}
          />
        )}
        <div className="stack">
          <h1>{localizedName(locale, product.nameAr, product.nameFr, product.nameEn)}</h1>
          <p className="muted">
            {t('product.by')}{' '}
            <Link to={`/producers/${product.producerUserId}`}>{product.producerName}</Link> ·{' '}
            {product.producerCity}, {product.producerWilaya}
          </p>
          <p>{localizedName(locale, product.descriptionAr, product.descriptionFr, product.descriptionEn)}</p>
          <div className="card" style={{ background: 'var(--bg-subtle)' }}>
            <div className="spread">
              <span>{t('product.customerPrice')}</span>
              <strong style={{ fontSize: '1.3rem' }}>
                {formatMoney(product.customerPrice, t)} / {product.unit}
              </strong>
            </div>
            <p className="muted" style={{ margin: '6px 0 0', fontSize: '0.82rem' }}>
              {t('product.minQty')}: {product.minQty} · {t('product.prepTime')}: {product.prepTimeMinutes} ·{' '}
              {t('product.capacity')}: {product.maxCapacityPerDay}
            </p>
            {(product.storageNotes || product.shelfLifeNotes) && (
              <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.82rem' }}>
                {product.storageNotes} {product.shelfLifeNotes && `· ${product.shelfLifeNotes}`}
              </p>
            )}
          </div>
          <div className="row">
            <input
              type="number"
              min={product.minQty}
              value={qty}
              onChange={(e) => setQty(Math.max(product.minQty, Number(e.target.value) || product.minQty))}
              style={{ maxWidth: 110 }}
            />
            <button
              type="button"
              onClick={() => {
                addToCart(product, qty)
                setAdded(true)
              }}
            >
              {t('product.addToCart')}
            </button>
            {added && (
              <Link to="/cart" className="button secondary">
                {t('nav.cart')} →
              </Link>
            )}
          </div>
        </div>
      </div>
      <div className="card">
        <h2>{t('product.reviews')}</h2>
        {reviews.length === 0 ? (
          <p className="muted">{t('product.noReviews')}</p>
        ) : (
          <div className="stack">
            {reviews.map((r) => (
              <div key={r.id} style={{ borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
                <div className="spread">
                  <strong>{r.customerName}</strong>
                  <span className="badge warning">{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span>
                </div>
                {r.comment && <p style={{ margin: '4px 0 0' }}>{r.comment}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function ProducersListPage() {
  const { t } = useApp()
  const [producers, setProducers] = useState<PublicProducer[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ producers: PublicProducer[] }>('/api/producers')
      .then((res) => setProducers(res.producers))
      .catch((err) => setError(err instanceof Error ? err.message : t('common.error')))
  }, [t])

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('producers.title')}</h1>
      </div>
      <ErrorText message={error} />
      {producers.length === 0 ? (
        <div className="card empty">{t('producers.empty')}</div>
      ) : (
        <div className="grid">
          {producers.map((p) => (
            <div key={p.userId} className="card stack" style={{ gap: 8 }}>
              <div className="spread">
                <h2>{p.businessName}</h2>
                {p.avgRating !== null && p.avgRating !== undefined && (
                  <span className="badge warning">★ {p.avgRating} ({p.reviewCount})</span>
                )}
              </div>
              <p className="muted" style={{ margin: 0 }}>
                {p.city}, {p.wilaya} · {p.productCount} {t('producers.products')}
              </p>
              {p.description && <p style={{ margin: 0 }}>{p.description}</p>}
              <Link to={`/producers/${p.userId}`} className="button secondary small">
                {t('common.view')}
              </Link>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function ProducerPublicPage({ producerId }: { producerId: string }) {
  const { t, locale, addToCart } = useApp()
  const [data, setData] = useState<{ producer: PublicProducer; products: Product[]; reviews: Review[] } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ producer: PublicProducer; products: Product[]; reviews: Review[] }>(`/api/producers/${producerId}`)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : t('common.error')))
  }, [producerId, t])

  if (error) return <ErrorText message={error} />
  if (!data) return <p className="muted">{t('common.loading')}</p>

  return (
    <div className="stack">
      <div className="card">
        <div className="spread">
          <div>
            <h1>{data.producer.businessName}</h1>
            <p className="muted">
              {data.producer.city}, {data.producer.wilaya}
            </p>
          </div>
          {data.producer.avgRating !== null && (
            <span className="badge warning">★ {data.producer.avgRating} ({data.producer.reviewCount})</span>
          )}
        </div>
        {data.producer.description && <p>{data.producer.description}</p>}
      </div>
      <div className="grid">
        {data.products.map((product) => (
          <article key={product.id} className="card stack" style={{ gap: 10 }}>
            {product.imageUrl && (
              <img
                src={product.imageUrl}
                alt={localizedName(locale, product.nameAr, product.nameFr, product.nameEn)}
                style={{ width: '100%', height: 160, objectFit: 'cover', borderRadius: 10 }}
              />
            )}
            <div className="spread">
              <span className="badge primary">
                {t(product.productType === 'ingredient' ? 'product.type.ingredient' : 'product.type.ready_to_eat')}
              </span>
            </div>
            <h3 style={{ margin: 0 }}>
              <Link to={`/products/${product.id}`}>
                {localizedName(locale, product.nameAr, product.nameFr, product.nameEn)}
              </Link>
            </h3>
            <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
              {localizedName(locale, product.descriptionAr, product.descriptionFr, product.descriptionEn)}
            </p>
            <div className="spread" style={{ marginTop: 'auto' }}>
              <strong>{formatMoney(product.customerPrice, t)} / {product.unit}</strong>
              <button type="button" className="small" onClick={() => addToCart(product, product.minQty)}>
                {t('product.addToCart')}
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}

export function CartPage() {
  const { t, locale, session, cart, updateCartQty, clearCart, go } = useApp()
  const [zones, setZones] = useState<DeliveryZone[]>([])
  const [zoneId, setZoneId] = useState('')
  const [address, setAddress] = useState('')
  const [wilaya, setWilaya] = useState('Alger')
  const [city, setCity] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [scheduledDate, setScheduledDate] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    api<{ zones: DeliveryZone[] }>('/api/delivery-zones')
      .then((res) => {
        setZones(res.zones)
        if (res.zones.length > 0 && !zoneId) setZoneId(res.zones[0]!.id)
      })
      .catch(() => undefined)
  }, [zoneId])

  const producerCount = useMemo(
    () => new Set(cart.map((c) => c.product.producerUserId)).size,
    [cart],
  )
  const subtotal = useMemo(
    () => cart.reduce((s, c) => s + c.product.customerPrice * c.quantity, 0),
    [cart],
  )
  const selectedZone = zones.find((z) => z.id === zoneId)
  const deliveryFee =
    selectedZone && producerCount > 0
      ? computeDeliveryFee(selectedZone.baseFee, selectedZone.feePerPickupStop, producerCount)
      : 0
  const total = computeOrderTotal(subtotal, deliveryFee)

  async function placeOrder(e: FormEvent) {
    e.preventDefault()
    if (!session?.user) {
      go('/login')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      await api('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
          zoneId: zoneId || null,
          deliveryAddress: address,
          deliveryWilaya: wilaya,
          deliveryCity: city,
          deliveryPhone: phone,
          deliveryNotes: notes,
          scheduledDate: scheduledDate || null,
          orderType: session.user.roles.includes('business') ? 'business' : 'individual',
        }),
      })
      clearCart()
      go('/orders')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('cart.title')}</h1>
      </div>
      <ErrorText message={error} />
      {cart.length === 0 ? (
        <div className="card empty">
          <p>{t('cart.empty')}</p>
          <Link to="/products" className="button">
            {t('home.ctaBrowse')}
          </Link>
        </div>
      ) : (
        <div className="grid">
          <div className="card">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('nav.browse')}</th>
                    <th>Qty</th>
                    <th>{t('product.customerPrice')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {cart.map((item) => (
                    <tr key={item.product.id}>
                      <td>
                        <strong>
                          {localizedName(locale, item.product.nameAr, item.product.nameFr, item.product.nameEn)}
                        </strong>
                        <div className="muted" style={{ fontSize: '0.8rem' }}>
                          {item.product.producerName}
                        </div>
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          value={item.quantity}
                          style={{ width: 80 }}
                          onChange={(e) => updateCartQty(item.product.id, Number(e.target.value) || 0)}
                        />
                      </td>
                      <td>{formatMoney(item.product.customerPrice * item.quantity, t)}</td>
                      <td>
                        <button type="button" className="danger small" onClick={() => updateCartQty(item.product.id, 0)}>
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <form className="card stack" onSubmit={(e) => void placeOrder(e)}>
            <h2>{t('cart.title')}</h2>
            <label className="field">
              {t('cart.zone')}
              <select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                <option value="">{t('common.none')}</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {localizedName(locale, z.nameAr, z.nameFr, z.nameEn)} ({formatMoney(z.baseFee, t)} +{' '}
                    {formatMoney(z.feePerPickupStop, t)}/stop)
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              {t('cart.address')}
              <input type="text" required value={address} onChange={(e) => setAddress(e.target.value)} />
            </label>
            <div className="form-grid">
              <label className="field">
                {t('profile.wilaya')}
                <input type="text" required value={wilaya} onChange={(e) => setWilaya(e.target.value)} />
              </label>
              <label className="field">
                {t('profile.city')}
                <input type="text" required value={city} onChange={(e) => setCity(e.target.value)} />
              </label>
            </div>
            <div className="form-grid">
              <label className="field">
                {t('profile.phone')}
                <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+213555..." />
              </label>
              <label className="field">
                {t('cart.scheduledDate')}
                <input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} />
              </label>
            </div>
            <label className="field">
              {t('cart.notes')}
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }} className="stack">
              <div className="spread">
                <span>{t('cart.subtotalProducts')}</span>
                <strong>{formatMoney(subtotal, t)}</strong>
              </div>
              <div className="spread">
                <span>
                  {t('cart.deliveryFee')} ({producerCount} {t('cart.pickupStops')})
                </span>
                <strong>{formatMoney(deliveryFee, t)}</strong>
              </div>
              <div className="spread" style={{ fontSize: '1.1rem' }}>
                <strong>{t('cart.total')}</strong>
                <strong>{formatMoney(total, t)}</strong>
              </div>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: '0.8rem' }}>
              {t('cart.noPaymentNote')}
            </p>
            <button type="submit" disabled={submitting}>
              {submitting ? t('common.saving') : t('cart.placeOrder')}
            </button>
          </form>
        </div>
      )}
    </div>
  )
}

export function CustomerOrdersPage() {
  const { t, locale, session } = useApp()
  const [orders, setOrders] = useState<Order[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reviewing, setReviewing] = useState<{ orderId: string; producerId: string; productId?: string } | null>(null)
  const [rating, setRating] = useState(5)
  const [comment, setComment] = useState('')

  const load = useCallback(async () => {
    if (!session?.user) return
    try {
      const res = await api<{ orders: Order[] }>('/api/orders')
      setOrders(res.orders)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [session?.user, t])

  useEffect(() => {
    void load()
  }, [load])

  if (!session?.user) return <p className="alert info">{t('profile.signInFirst')}</p>

  async function submitReview(e: FormEvent) {
    e.preventDefault()
    if (!reviewing) return
    try {
      await api('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({
          orderId: reviewing.orderId,
          producerUserId: reviewing.producerId,
          productId: reviewing.productId ?? null,
          rating,
          comment,
        }),
      })
      setReviewing(null)
      setComment('')
      setNotice('Review submitted.')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('orders.title')}</h1>
      </div>
      <ErrorText message={error} />
      <InfoText message={notice} />
      {reviewing && (
        <form className="card stack" onSubmit={(e) => void submitReview(e)}>
          <h2>{t('orders.writeReview')}</h2>
          <label className="field">
            {t('orders.rating')}
            <select value={rating} onChange={(e) => setRating(Number(e.target.value))}>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>{'★'.repeat(n)} ({n})</option>
              ))}
            </select>
          </label>
          <label className="field">
            {t('orders.comment')}
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <div className="row">
            <button type="submit">{t('orders.submitReview')}</button>
            <button type="button" className="secondary" onClick={() => setReviewing(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}
      {orders.length === 0 ? (
        <div className="card empty">{t('orders.empty')}</div>
      ) : (
        <div className="stack">
          {orders.map((order) => (
            <div key={order.id} className="card stack">
              <div className="spread">
                <div>
                  <strong>{order.orderNumber}</strong>
                  <div className="muted" style={{ fontSize: '0.82rem' }}>
                    {formatDate(order.createdAt, locale)} · {order.deliveryCity}, {order.deliveryWilaya}
                  </div>
                </div>
                <div className="row">
                  <span className={statusBadgeClass(order.status)}>{statusLabel(order.status, t)}</span>
                  <strong>{formatMoney(order.totalAmount, t)}</strong>
                </div>
              </div>
              {order.deliveryStatus && (
                <div className="muted" style={{ fontSize: '0.85rem' }}>
                  {t('orders.deliveryStatus')}: <span className={statusBadgeClass(order.deliveryStatus)}>{statusLabel(order.deliveryStatus, t)}</span>
                  {order.deliveryDriverName && ` · ${t('orders.driver')}: ${order.deliveryDriverName}`}
                </div>
              )}
              <div className="stack" style={{ gap: 8 }}>
                {order.fulfillments.map((f) => (
                  <div key={f.id} style={{ background: 'var(--bg-subtle)', padding: 12, borderRadius: 10 }}>
                    <div className="spread">
                      <strong>{f.producerName}</strong>
                      <span className={statusBadgeClass(f.status)}>{statusLabel(f.status, t)}</span>
                    </div>
                    <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
                      {f.items.map((it) => (
                        <li key={it.id} style={{ fontSize: '0.88rem' }}>
                          {localizedName(locale, it.productNameAr, it.productNameFr, it.productNameEn)} × {it.quantity} ({formatMoney(it.lineCustomerTotal, t)})
                        </li>
                      ))}
                    </ul>
                    {order.status === 'delivered' && (
                      <button
                        type="button"
                        className="secondary small"
                        style={{ marginTop: 8 }}
                        onClick={() =>
                          setReviewing({
                            orderId: order.id,
                            producerId: f.producerUserId,
                            productId: f.items[0]?.productId,
                          })
                        }
                      >
                        {t('orders.writeReview')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="row">
                {order.status === 'pending_confirmation' && (
                  <button
                    type="button"
                    className="danger small"
                    onClick={async () => {
                      await api(`/api/orders/${order.id}/cancel`, { method: 'POST' })
                      void load()
                    }}
                  >
                    {t('orders.cancelOrder')}
                  </button>
                )}
                {order.status === 'out_for_delivery' && (
                  <button
                    type="button"
                    className="small"
                    onClick={async () => {
                      await api(`/api/orders/${order.id}/confirm-delivery`, { method: 'POST' })
                      void load()
                    }}
                  >
                    {t('orders.confirmDelivery')}
                  </button>
                )}
                <Link to="/disputes" className="button ghost small">
                  {t('orders.openDispute')}
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function ProducerDashboardPage() {
  const { t, locale, session, config } = useApp()
  const [profiles, setProfiles] = useState<ProfilesResponse | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [fulfillments, setFulfillments] = useState<OrderFulfillment[]>([])
  const [earnings, setEarnings] = useState<{ totalTasks: number; expectedEarnings: number; deliveredEarnings: number; platformFees: number } | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [tab, setTab] = useState<'listings' | 'orders' | 'earnings'>('listings')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [categoryId, setCategoryId] = useState('')
  const [productType, setProductType] = useState<ProductType>('ready_to_eat')
  const [nameAr, setNameAr] = useState('')
  const [nameFr, setNameFr] = useState('')
  const [nameEn, setNameEn] = useState('')
  const [descriptionEn, setDescriptionEn] = useState('')
  const [producerPrice, setProducerPrice] = useState(500)
  const [unit, setUnit] = useState('unit')
  const [minQty, setMinQty] = useState(1)
  const [capacity, setCapacity] = useState(20)
  const [prepTime, setPrepTime] = useState(60)
  const [storageNotes, setStorageNotes] = useState('')
  const [shelfLifeNotes, setShelfLifeNotes] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [uploadingImage, setUploadingImage] = useState(false)
  const [isAvailable, setIsAvailable] = useState(true)

  async function handleImageFile(file: File | null) {
    if (!file) return
    setUploadingImage(true)
    setError('')
    try {
      const bitmap = await createImageBitmap(file)
      const maxDim = 800
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable.')
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close()
      let quality = 0.78
      let dataUrl = canvas.toDataURL('image/jpeg', quality)
      // Shrink quality further if still above ~300 KB base64 (~225 KB raw).
      while (dataUrl.length > 420_000 && quality > 0.35) {
        quality -= 0.12
        dataUrl = canvas.toDataURL('image/jpeg', quality)
      }
      const res = await api<{ id: string; url: string }>('/api/images/upload', {
        method: 'POST',
        body: JSON.stringify({ contentType: 'image/jpeg', dataBase64: dataUrl }),
      })
      setImageUrl(res.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setUploadingImage(false)
    }
  }

  const feePercent = config?.feePercent ?? 5
  const preview = useMemo(() => {
    try {
      return computeCustomerPrice(Math.max(0, Math.round(producerPrice || 0)), feePercent)
    } catch {
      return null
    }
  }, [producerPrice, feePercent])

  const load = useCallback(async () => {
    if (!session?.user) return
    try {
      const [prof, prodRes, fulfRes, earnRes, catRes] = await Promise.all([
        api<ProfilesResponse>('/api/profile'),
        api<{ products: Product[] }>('/api/producer/products'),
        api<{ fulfillments: OrderFulfillment[] }>('/api/producer/fulfillments'),
        api<{ totalTasks: number; expectedEarnings: number; deliveredEarnings: number; platformFees: number }>('/api/producer/earnings'),
        api<{ categories: Category[] }>('/api/categories'),
      ])
      setProfiles(prof)
      setProducts(prodRes.products)
      setFulfillments(fulfRes.fulfillments)
      setEarnings(earnRes)
      setCategories(catRes.categories)
      if (!categoryId && catRes.categories.length > 0) setCategoryId(catRes.categories[0]!.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [session?.user, categoryId, t])

  useEffect(() => {
    void load()
  }, [load])

  if (!session?.user) return <p className="alert info">{t('profile.signInFirst')}</p>
  if (profiles && profiles.producer?.status !== 'approved') {
    return (
      <div className="stack">
        <h1>{t('producer.dashboard')}</h1>
        <p className="alert info">{t('producer.needsApproval')}</p>
        <Link to="/profile" className="button">{t('nav.profile')}</Link>
      </div>
    )
  }

  function startEdit(p: Product) {
    setEditingId(p.id)
    setCategoryId(p.categoryId)
    setProductType(p.productType)
    setNameAr(p.nameAr)
    setNameFr(p.nameFr)
    setNameEn(p.nameEn)
    setDescriptionEn(p.descriptionEn)
    setProducerPrice(p.producerPrice)
    setUnit(p.unit)
    setMinQty(p.minQty)
    setCapacity(p.maxCapacityPerDay)
    setPrepTime(p.prepTimeMinutes)
    setStorageNotes(p.storageNotes)
    setShelfLifeNotes(p.shelfLifeNotes)
    setImageUrl(p.imageUrl ?? '')
    setIsAvailable(p.isAvailable)
  }

  function resetForm() {
    setEditingId(null)
    setNameAr('')
    setNameFr('')
    setNameEn('')
    setDescriptionEn('')
    setProducerPrice(500)
    setUnit('unit')
    setMinQty(1)
    setCapacity(20)
    setPrepTime(60)
    setStorageNotes('')
    setShelfLifeNotes('')
    setImageUrl('')
    setIsAvailable(true)
  }

  async function saveProduct(e: FormEvent) {
    e.preventDefault()
    setError('')
    setNotice('')
    const payload = {
      categoryId,
      productType,
      nameAr,
      nameFr,
      nameEn,
      descriptionAr: descriptionEn,
      descriptionFr: descriptionEn,
      descriptionEn,
      producerPrice: Math.round(producerPrice),
      unit,
      minQty,
      maxCapacityPerDay: capacity,
      prepTimeMinutes: prepTime,
      storageNotes,
      shelfLifeNotes,
      imageUrl: imageUrl || null,
      isAvailable,
    }
    try {
      if (editingId) {
        await api(`/api/producer/products/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) })
      } else {
        await api('/api/producer/products', { method: 'POST', body: JSON.stringify(payload) })
      }
      resetForm()
      setNotice('Saved.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  async function updateFulfillment(id: string, status: string) {
    try {
      await api(`/api/producer/fulfillments/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="stack">
      <div className="spread">
        <h1>{t('producer.dashboard')}</h1>
        <div className="tabs">
          <button type="button" className={tab === 'listings' ? 'active' : ''} onClick={() => setTab('listings')}>
            {t('producer.listings')}
          </button>
          <button type="button" className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}>
            {t('producer.incomingOrders')} ({fulfillments.length})
          </button>
          <button type="button" className={tab === 'earnings' ? 'active' : ''} onClick={() => setTab('earnings')}>
            {t('producer.earnings')}
          </button>
        </div>
      </div>
      <ErrorText message={error} />
      <InfoText message={notice} />

      {tab === 'earnings' && earnings && (
        <div className="grid">
          <div className="card">
            <div className="muted">{t('producer.totalTasks')}</div>
            <strong style={{ fontSize: '1.8rem' }}>{earnings.totalTasks}</strong>
          </div>
          <div className="card">
            <div className="muted">{t('producer.expectedEarnings')}</div>
            <strong style={{ fontSize: '1.8rem' }}>{formatMoney(earnings.expectedEarnings, t)}</strong>
          </div>
          <div className="card">
            <div className="muted">{t('producer.deliveredEarnings')}</div>
            <strong style={{ fontSize: '1.8rem' }}>{formatMoney(earnings.deliveredEarnings, t)}</strong>
          </div>
          <div className="card">
            <div className="muted">{t('producer.platformFees')}</div>
            <strong style={{ fontSize: '1.8rem' }}>{formatMoney(earnings.platformFees, t)}</strong>
          </div>
        </div>
      )}

      {tab === 'orders' && (
        <div className="stack">
          {fulfillments.length === 0 ? (
            <div className="card empty">{t('orders.empty')}</div>
          ) : (
            fulfillments.map((f) => (
              <div key={f.id} className="card stack">
                <div className="spread">
                  <div>
                    <strong>{f.orderNumber}</strong>
                    <div className="muted" style={{ fontSize: '0.82rem' }}>
                      {f.deliveryCity}, {f.deliveryWilaya} · {formatMoney(f.subtotalProducer, t)} ({t('product.producerEarns')})
                    </div>
                  </div>
                  <span className={statusBadgeClass(f.status)}>{statusLabel(f.status, t)}</span>
                </div>
                <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                  {f.items.map((it) => (
                    <li key={it.id}>
                      {localizedName(locale, it.productNameAr, it.productNameFr, it.productNameEn)} × {it.quantity}
                    </li>
                  ))}
                </ul>
                <div className="row">
                  {f.status === 'pending_confirmation' && (
                    <>
                      <button type="button" className="small" onClick={() => void updateFulfillment(f.id, 'accepted')}>
                        {t('producer.accept')}
                      </button>
                      <button type="button" className="danger small" onClick={() => void updateFulfillment(f.id, 'rejected')}>
                        {t('producer.reject')}
                      </button>
                    </>
                  )}
                  {f.status === 'accepted' && (
                    <button type="button" className="small" onClick={() => void updateFulfillment(f.id, 'preparing')}>
                      {t('producer.startPrep')}
                    </button>
                  )}
                  {f.status === 'preparing' && (
                    <button type="button" className="small" onClick={() => void updateFulfillment(f.id, 'ready_for_pickup')}>
                      {t('producer.markReady')}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'listings' && (
        <div className="stack">
          <form className="card stack" onSubmit={(e) => void saveProduct(e)}>
            <h2>{editingId ? t('producer.editProduct') : t('producer.addProduct')}</h2>
            <div className="form-grid">
              <label className="field">
                {t('nav.adminCategories')}
                <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {localizedName(locale, cat.nameAr, cat.nameFr, cat.nameEn)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Type
                <select value={productType} onChange={(e) => setProductType(e.target.value as ProductType)}>
                  <option value="ready_to_eat">{t('product.type.ready_to_eat')}</option>
                  <option value="ingredient">{t('product.type.ingredient')}</option>
                </select>
              </label>
              <label className="field">
                {t('product.unit')}
                <input type="text" required value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="kg / box / piece" />
              </label>
            </div>
            <div className="form-grid">
              <label className="field">
                {t('admin.categories.nameAr')}
                <input type="text" required value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
              </label>
              <label className="field">
                {t('admin.categories.nameFr')}
                <input type="text" required value={nameFr} onChange={(e) => setNameFr(e.target.value)} />
              </label>
              <label className="field">
                {t('admin.categories.nameEn')}
                <input type="text" required value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
              </label>
            </div>
            <label className="field">
              {t('profile.description')}
              <textarea value={descriptionEn} onChange={(e) => setDescriptionEn(e.target.value)} />
            </label>
            <div className="form-grid">
              <label className="field">
                {t('product.producerEarns')} ({t('common.dzd')})
                <input type="number" min={1} required value={producerPrice} onChange={(e) => setProducerPrice(Number(e.target.value) || 0)} />
              </label>
              <label className="field">
                {t('product.minQty')}
                <input type="number" min={1} required value={minQty} onChange={(e) => setMinQty(Number(e.target.value) || 1)} />
              </label>
              <label className="field">
                {t('product.capacity')}
                <input type="number" min={0} required value={capacity} onChange={(e) => setCapacity(Number(e.target.value) || 0)} />
              </label>
              <label className="field">
                {t('product.prepTime')}
                <input type="number" min={0} required value={prepTime} onChange={(e) => setPrepTime(Number(e.target.value) || 0)} />
              </label>
            </div>
            {preview && (
              <div className="card" style={{ background: 'var(--bg-subtle)', padding: 14 }}>
                <div className="muted" style={{ fontSize: '0.8rem', marginBottom: 6 }}>
                  {t('producer.livePreview')} ({preview.feePercent}%)
                </div>
                <div className="row" style={{ gap: 24 }}>
                  <div>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>{t('product.producerEarns')}</div>
                    <strong>{formatMoney(preview.producerPrice, t)}</strong>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>{t('product.platformFee')}</div>
                    <strong>{formatMoney(preview.platformFee, t)}</strong>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>{t('product.customerPrice')}</div>
                    <strong style={{ color: 'var(--primary)' }}>{formatMoney(preview.customerPrice, t)}</strong>
                  </div>
                </div>
              </div>
            )}
            <div className="form-grid">
              <label className="field">
                {t('product.storage')}
                <input type="text" value={storageNotes} onChange={(e) => setStorageNotes(e.target.value)} />
              </label>
              <label className="field">
                {t('product.shelfLife')}
                <input type="text" value={shelfLifeNotes} onChange={(e) => setShelfLifeNotes(e.target.value)} />
              </label>
              <label className="field">
                {t('product.imageUrl')}
                <input type="text" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://... or /api/images/..." />
              </label>
            </div>
            <div className="form-grid">
              <label className="field">
                {uploadingImage ? t('product.uploading') : t('product.uploadImage')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploadingImage}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null
                    void handleImageFile(file)
                    e.target.value = ''
                  }}
                />
                <span className="muted" style={{ fontSize: '0.78rem' }}>{t('product.uploadHint')}</span>
              </label>
              {imageUrl && (
                <div>
                  <img
                    src={imageUrl}
                    alt="Preview"
                    style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 10, border: '1px solid var(--border)' }}
                  />
                </div>
              )}
            </div>
            <label className="checkbox">
              <input type="checkbox" checked={isAvailable} onChange={(e) => setIsAvailable(e.target.checked)} />
              {t('product.available')}
            </label>
            <div className="row">
              <button type="submit">{t('common.save')}</button>
              {editingId && (
                <button type="button" className="secondary" onClick={resetForm}>
                  {t('common.cancel')}
                </button>
              )}
            </div>
          </form>

          <div className="card table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('nav.browse')}</th>
                  <th>{t('product.producerEarns')}</th>
                  <th>{t('product.customerPrice')}</th>
                  <th>{t('common.status')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{localizedName(locale, p.nameAr, p.nameFr, p.nameEn)}</strong>
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        {t(p.productType === 'ingredient' ? 'product.type.ingredient' : 'product.type.ready_to_eat')}
                      </div>
                    </td>
                    <td>{formatMoney(p.producerPrice, t)}</td>
                    <td>{formatMoney(p.customerPrice, t)}</td>
                    <td>
                      <span className={statusBadgeClass(p.status)}>{statusLabel(p.status, t)}</span>
                      {!p.isAvailable && <span className="badge danger" style={{ marginInlineStart: 4 }}>{t('product.unavailable')}</span>}
                    </td>
                    <td className="row">
                      <button type="button" className="secondary small" onClick={() => startEdit(p)}>
                        {t('common.edit')}
                      </button>
                      <button
                        type="button"
                        className="danger small"
                        onClick={async () => {
                          await api(`/api/producer/products/${p.id}`, { method: 'DELETE' })
                          void load()
                        }}
                      >
                        {t('common.delete')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
