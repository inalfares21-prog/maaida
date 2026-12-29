import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ORDER_STATUSES } from '../shared/types'
import type {
  AdminOverviewStats,
  Dispute,
  NotificationItem,
  Order,
  Product,
} from '../shared/types'
import { api } from './api'
import {
  ErrorText,
  Link,
  formatDate,
  formatMoney,
  localizedName,
  statusBadgeClass,
  statusLabel,
  useApp,
} from './components'

export function AdminOverviewPage() {
  const { t } = useApp()
  const [stats, setStats] = useState<AdminOverviewStats | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ stats: AdminOverviewStats }>('/api/admin/overview')
      .then((res) => setStats(res.stats))
      .catch((err) => setError(err instanceof Error ? err.message : t('common.error')))
  }, [t])

  if (error) return <ErrorText message={error} />
  if (!stats) return <p className="muted">{t('common.loading')}</p>

  const cards = [
    { label: t('admin.overview.grossSales'), value: formatMoney(stats.grossProductSales, t) },
    { label: t('admin.overview.producerPayouts'), value: formatMoney(stats.totalProducerPayouts, t) },
    { label: t('admin.overview.deliveryFees'), value: formatMoney(stats.totalDeliveryFees, t) },
    { label: t('admin.overview.driverPayouts'), value: formatMoney(stats.totalDriverPayouts, t) },
    { label: t('admin.overview.feeRevenue'), value: formatMoney(stats.totalPlatformFeeRevenue, t) },
    { label: t('admin.overview.totalRevenue'), value: formatMoney(stats.totalPlatformRevenue, t) },
    { label: t('admin.overview.pendingVerif'), value: String(stats.pendingVerifications), to: '/admin/profiles' },
    { label: t('admin.overview.pendingProducts'), value: String(stats.pendingProducts), to: '/admin/products' },
    { label: t('admin.overview.activeAgreements'), value: String(stats.activeAgreements), to: '/business' },
    { label: t('admin.overview.pendingDeliveries'), value: String(stats.pendingDeliveries), to: '/admin/deliveries' },
    { label: t('admin.overview.openDisputes'), value: String(stats.openDisputes), to: '/admin/disputes' },
    { label: t('nav.adminUsers'), value: String(stats.totalUsers), to: '/admin/users' },
  ]

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.overview.title')}</h1>
      </div>
      <div className="grid">
        {cards.map((c) => (
          <div key={c.label} className="card">
            <div className="muted" style={{ fontSize: '0.84rem' }}>{c.label}</div>
            <div style={{ fontSize: '1.6rem', fontWeight: 700, marginTop: 4 }}>{c.value}</div>
            {c.to && (
              <Link to={c.to} className="muted" style={{ fontSize: '0.8rem' }}>
                {t('common.view')} →
              </Link>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdminProductsPage() {
  const { t, locale } = useApp()
  const [products, setProducts] = useState<Product[]>([])
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await api<{ products: Product[] }>('/api/admin/products')
      setProducts(res.products)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.products.title')}</h1>
      </div>
      <ErrorText message={error} />
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('nav.browse')}</th>
              <th>{t('role.producer')}</th>
              <th>{t('product.producerEarns')} / {t('product.customerPrice')}</th>
              <th>{t('common.status')}</th>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td><strong>{localizedName(locale, p.nameAr, p.nameFr, p.nameEn)}</strong></td>
                <td>{p.producerName}</td>
                <td>{formatMoney(p.producerPrice, t)} / {formatMoney(p.customerPrice, t)}</td>
                <td><span className={statusBadgeClass(p.status)}>{statusLabel(p.status, t)}</span></td>
                <td>
                  <div className="row">
                    <button
                      type="button"
                      className="small"
                      onClick={async () => {
                        await api(`/api/admin/products/${p.id}/review`, {
                          method: 'POST',
                          body: JSON.stringify({ decision: 'approved' }),
                        })
                        void load()
                      }}
                    >
                      {t('admin.profiles.approve')}
                    </button>
                    <input
                      type="text"
                      placeholder={t('admin.profiles.reason')}
                      style={{ width: 140 }}
                      value={reasons[p.id] ?? ''}
                      onChange={(e) => setReasons((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    />
                    <button
                      type="button"
                      className="danger small"
                      onClick={async () => {
                        await api(`/api/admin/products/${p.id}/review`, {
                          method: 'POST',
                          body: JSON.stringify({ decision: 'rejected', reason: reasons[p.id] || 'Not approved.' }),
                        })
                        void load()
                      }}
                    >
                      {t('admin.profiles.reject')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function AdminOrdersPage() {
  const { t, locale } = useApp()
  const [orders, setOrders] = useState<Order[]>([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await api<{ orders: Order[] }>('/api/admin/orders')
      setOrders(res.orders)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.orders.title')}</h1>
      </div>
      <ErrorText message={error} />
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Customer</th>
              <th>Total / Fee</th>
              <th>{t('common.status')}</th>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>
                  <strong>{o.orderNumber}</strong>
                  <div className="muted" style={{ fontSize: '0.8rem' }}>{formatDate(o.createdAt, locale)}</div>
                </td>
                <td>{o.customerName}</td>
                <td>
                  {formatMoney(o.totalAmount, t)}
                  <div className="muted" style={{ fontSize: '0.8rem' }}>
                    {t('product.platformFee')}: {formatMoney(o.subtotalFee, t)} ({o.feePercent}%)
                  </div>
                </td>
                <td><span className={statusBadgeClass(o.status)}>{statusLabel(o.status, t)}</span></td>
                <td>
                  <select
                    style={{ width: 'auto' }}
                    value={o.status}
                    onChange={async (e) => {
                      await api(`/api/admin/orders/${o.id}/status`, {
                        method: 'POST',
                        body: JSON.stringify({ status: e.target.value }),
                      })
                      void load()
                    }}
                  >
                    {ORDER_STATUSES.map((s) => (
                      <option key={s} value={s}>{statusLabel(s, t)}</option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function NotificationsPage() {
  const { t, locale, refreshUnread } = useApp()
  const [items, setItems] = useState<NotificationItem[]>([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await api<{ notifications: NotificationItem[] }>('/api/notifications')
      setItems(res.notifications)
      await refreshUnread()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t, refreshUnread])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="stack">
      <div className="spread">
        <h1>{t('notifications.title')}</h1>
        <button
          type="button"
          className="secondary small"
          onClick={async () => {
            await api('/api/notifications/read', { method: 'POST', body: JSON.stringify({}) })
            void load()
          }}
        >
          {t('notifications.markAllRead')}
        </button>
      </div>
      <ErrorText message={error} />
      {items.length === 0 ? (
        <div className="card empty">{t('notifications.empty')}</div>
      ) : (
        items.map((n) => (
          <div key={n.id} className="card" style={{ opacity: n.isRead ? 0.72 : 1 }}>
            <div className="spread">
              <strong>{localizedName(locale, n.titleAr, n.titleFr, n.titleEn)}</strong>
              <span className="muted" style={{ fontSize: '0.8rem' }}>{formatDate(n.createdAt, locale)}</span>
            </div>
            <p style={{ margin: '6px 0 0' }}>{localizedName(locale, n.bodyAr, n.bodyFr, n.bodyEn)}</p>
            {n.link && (
              <Link to={n.link} className="muted" style={{ fontSize: '0.82rem' }}>
                {t('common.view')} →
              </Link>
            )}
          </div>
        ))
      )}
    </div>
  )
}

export function DisputesPage({ isAdminView = false }: { isAdminView?: boolean }) {
  const { t, locale, session } = useApp()
  const [disputes, setDisputes] = useState<Dispute[]>([])
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!session?.user) return
    try {
      const res = await api<{ disputes: Dispute[] }>('/api/disputes')
      setDisputes(res.disputes)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [session?.user, t])

  useEffect(() => {
    void load()
  }, [load])

  if (!session?.user) return <p className="alert info">{t('profile.signInFirst')}</p>

  async function openDispute(e: FormEvent) {
    e.preventDefault()
    setError('')
    try {
      await api('/api/disputes', {
        method: 'POST',
        body: JSON.stringify({ subject, description }),
      })
      setSubject('')
      setDescription('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.disputes.title')}</h1>
      </div>
      <ErrorText message={error} />
      {!isAdminView && (
        <form className="card stack" onSubmit={(e) => void openDispute(e)}>
          <h2>{t('admin.disputes.openNew')}</h2>
          <label className="field">
            {t('admin.disputes.subject')}
            <input type="text" required value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="field">
            {t('admin.disputes.description')}
            <textarea required value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <button type="submit">{t('admin.disputes.openNew')}</button>
        </form>
      )}
      {disputes.map((d) => (
        <div key={d.id} className="card stack">
          <div className="spread">
            <div>
              <strong>{d.subject}</strong>
              <div className="muted" style={{ fontSize: '0.8rem' }}>
                {d.openedByName} · {formatDate(d.createdAt, locale)}
              </div>
            </div>
            <span className={statusBadgeClass(d.status)}>{statusLabel(d.status, t)}</span>
          </div>
          <p style={{ margin: 0 }}>{d.description}</p>
          {d.resolutionNote && <p className="alert info" style={{ margin: 0 }}>{d.resolutionNote}</p>}
          {isAdminView && (
            <div className="row">
              <input
                type="text"
                placeholder={t('admin.disputes.resolution')}
                value={notes[d.id] ?? d.resolutionNote ?? ''}
                onChange={(e) => setNotes((prev) => ({ ...prev, [d.id]: e.target.value }))}
              />
              <button
                type="button"
                className="small"
                onClick={async () => {
                  await api(`/api/admin/disputes/${d.id}/resolve`, {
                    method: 'POST',
                    body: JSON.stringify({ status: 'resolved', resolutionNote: notes[d.id] ?? '' }),
                  })
                  void load()
                }}
              >
                {t('status.resolved')}
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
