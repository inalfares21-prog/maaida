import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { DELIVERY_FREQUENCIES } from '../shared/types'
import type {
  Agreement,
  AgreementSubstitution,
  DeliveryFrequency,
  DeliveryZone,
  Order,
  Product,
  ProfilesResponse,
  Quotation,
} from '../shared/types'
import { api } from './api'
import {
  ErrorText,
  InfoText,
  formatMoney,
  localizedName,
  statusBadgeClass,
  statusLabel,
  useApp,
} from './components'

export function BusinessDashboardPage() {
  const { t, locale, session } = useApp()
  const [profiles, setProfiles] = useState<ProfilesResponse | null>(null)
  const [quotations, setQuotations] = useState<Quotation[]>([])
  const [agreements, setAgreements] = useState<Agreement[]>([])
  const [substitutions, setSubstitutions] = useState<AgreementSubstitution[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [zones, setZones] = useState<DeliveryZone[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [tab, setTab] = useState<'agreements' | 'quotations' | 'substitutions'>('agreements')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Quotation form
  const [qProductId, setQProductId] = useState('')
  const [qQty, setQQty] = useState(10)
  const [qNotes, setQNotes] = useState('')
  const [quotePrices, setQuotePrices] = useState<Record<string, number>>({})

  // Agreement form
  const [agProductId, setAgProductId] = useState('')
  const [agQty, setAgQty] = useState(20)
  const [agFreq, setAgFreq] = useState<DeliveryFrequency>('weekly')
  const [agStart, setAgStart] = useState(() => new Date().toISOString().slice(0, 10))
  const [agEnd, setAgEnd] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 90)
    return d.toISOString().slice(0, 10)
  })
  const [agZoneId, setAgZoneId] = useState('')
  const [agPackaging, setAgPackaging] = useState('')
  const [agQuality, setAgQuality] = useState('')
  const [agConditions, setAgConditions] = useState('')

  const load = useCallback(async () => {
    if (!session?.user) return
    try {
      const [prof, qRes, agRes, subRes, pRes, zRes, oRes] = await Promise.all([
        api<ProfilesResponse>('/api/profile'),
        api<{ quotations: Quotation[] }>('/api/quotations'),
        api<{ agreements: Agreement[] }>('/api/agreements'),
        api<{ substitutions: AgreementSubstitution[] }>('/api/substitutions'),
        api<{ products: Product[] }>('/api/products'),
        api<{ zones: DeliveryZone[] }>('/api/delivery-zones'),
        api<{ orders: Order[] }>('/api/orders'),
      ])
      setProfiles(prof)
      setQuotations(qRes.quotations)
      setAgreements(agRes.agreements)
      setSubstitutions(subRes.substitutions)
      setProducts(pRes.products)
      setZones(zRes.zones)
      setOrders(oRes.orders)
      if (!qProductId && pRes.products.length > 0) setQProductId(pRes.products[0]!.id)
      if (!agProductId && pRes.products.length > 0) setAgProductId(pRes.products[0]!.id)
      if (!agZoneId && zRes.zones.length > 0) setAgZoneId(zRes.zones[0]!.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [session?.user, qProductId, agProductId, agZoneId, t])

  useEffect(() => {
    void load()
  }, [load])

  if (!session?.user) return <p className="alert info">{t('profile.signInFirst')}</p>

  const isBusinessApproved = profiles?.business?.status === 'approved'
  const isProducer = session.user.roles.includes('producer')
  const isAdmin = session.user.roles.includes('admin')
  const totalSpending = orders
    .filter((o) => o.status !== 'cancelled' && o.status !== 'rejected')
    .reduce((s, o) => s + o.totalAmount, 0)

  async function requestQuotation(e: FormEvent) {
    e.preventDefault()
    setError('')
    try {
      await api('/api/quotations', {
        method: 'POST',
        body: JSON.stringify({ productId: qProductId, quantity: qQty, requestedNotes: qNotes }),
      })
      setQNotes('')
      setNotice('Quotation requested.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  async function createAgreement(e: FormEvent) {
    e.preventDefault()
    setError('')
    const selected = products.find((p) => p.id === agProductId)
    if (!selected) return
    try {
      await api('/api/agreements', {
        method: 'POST',
        body: JSON.stringify({
          producerUserId: selected.producerUserId,
          deliveryFrequency: agFreq,
          startDate: agStart,
          endDate: agEnd,
          zoneId: agZoneId || null,
          packagingSpecs: agPackaging,
          qualitySpecs: agQuality,
          conditions: agConditions,
          items: [{ productId: selected.id, quantity: agQty }],
        }),
      })
      setAgPackaging('')
      setAgQuality('')
      setAgConditions('')
      setNotice('Supply agreement requested.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  async function generateDueOrders() {
    setError('')
    try {
      const res = await api<{ count: number }>('/api/agreements/generate-due', { method: 'POST' })
      setNotice(t('business.generatedCount', { count: res.count }))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  function printSummary(ag: Agreement) {
    const win = window.open('', '_blank')
    if (!win) return
    const items = ag.versions[0]?.items ?? []
    const html = `<!doctype html><html><head><title>${ag.agreementNumber}</title>
      <style>body{font-family:sans-serif;padding:24px;line-height:1.5}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border:1px solid #ccc;padding:8px;text-align:left}</style></head>
      <body>
      <h1>Maaida — Supply Agreement ${ag.agreementNumber}</h1>
      <p><strong>Status:</strong> ${ag.status} | <strong>Version:</strong> v${ag.currentVersion}</p>
      <p><strong>Business:</strong> ${ag.businessName ?? ag.businessUserId}</p>
      <p><strong>Producer:</strong> ${ag.producerName ?? ag.producerUserId}</p>
      <p><strong>Term:</strong> ${ag.startDate} → ${ag.endDate} | <strong>Frequency:</strong> ${ag.deliveryFrequency}</p>
      <p><strong>Packaging:</strong> ${ag.packagingSpecs || '—'} | <strong>Quality:</strong> ${ag.qualitySpecs || '—'}</p>
      <p><strong>Conditions:</strong> ${ag.conditions || '—'}</p>
      <table><thead><tr><th>Product</th><th>Qty</th><th>Unit Producer</th><th>Platform Fee</th><th>Unit Customer</th></tr></thead>
      <tbody>${items.map((it) => `<tr><td>${it.productNameEn ?? it.productId}</td><td>${it.quantity}</td><td>${it.unitProducerPrice}</td><td>${it.unitPlatformFee}</td><td>${it.unitCustomerPrice}</td></tr>`).join('')}</tbody></table>
      <p style="margin-top:24px;color:#666;font-size:12px">Structured platform summary record (not a legally certified electronic signature).</p>
      </body></html>`
    win.document.write(html)
    win.document.close()
    win.print()
  }

  return (
    <div className="stack">
      <div className="spread">
        <div>
          <h1>{t('business.title')}</h1>
          <div className="muted">
            {t('business.spending')}: <strong>{formatMoney(totalSpending, t)}</strong>
          </div>
        </div>
        <div className="row">
          <button type="button" className="secondary small" onClick={() => void generateDueOrders()}>
            {t('business.generateDue')}
          </button>
          <div className="tabs">
            <button type="button" className={tab === 'agreements' ? 'active' : ''} onClick={() => setTab('agreements')}>
              {t('business.agreements')}
            </button>
            <button type="button" className={tab === 'quotations' ? 'active' : ''} onClick={() => setTab('quotations')}>
              {t('business.quotations')}
            </button>
            <button type="button" className={tab === 'substitutions' ? 'active' : ''} onClick={() => setTab('substitutions')}>
              {t('business.substitutions')} ({substitutions.length})
            </button>
          </div>
        </div>
      </div>
      <ErrorText message={error} />
      <InfoText message={notice} />
      {!isBusinessApproved && !isProducer && !isAdmin && (
        <p className="alert info">{t('business.needsApproval')}</p>
      )}

      {tab === 'agreements' && (
        <div className="stack">
          {isBusinessApproved && (
            <form className="card stack" onSubmit={(e) => void createAgreement(e)}>
              <h2>{t('business.newAgreement')}</h2>
              <div className="form-grid">
                <label className="field">
                  {t('nav.browse')}
                  <select value={agProductId} onChange={(e) => setAgProductId(e.target.value)}>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {localizedName(locale, p.nameAr, p.nameFr, p.nameEn)} — {p.producerName} ({formatMoney(p.customerPrice, t)})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Qty
                  <input type="number" min={1} value={agQty} onChange={(e) => setAgQty(Number(e.target.value) || 1)} />
                </label>
                <label className="field">
                  {t('business.frequency')}
                  <select value={agFreq} onChange={(e) => setAgFreq(e.target.value as DeliveryFrequency)}>
                    {DELIVERY_FREQUENCIES.map((f) => (
                      <option key={f} value={f}>{t(`freq.${f}` as 'freq.weekly')}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  {t('cart.zone')}
                  <select value={agZoneId} onChange={(e) => setAgZoneId(e.target.value)}>
                    <option value="">{t('common.none')}</option>
                    {zones.map((z) => (
                      <option key={z.id} value={z.id}>{localizedName(locale, z.nameAr, z.nameFr, z.nameEn)}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="form-grid">
                <label className="field">
                  {t('business.startDate')}
                  <input type="date" value={agStart} onChange={(e) => setAgStart(e.target.value)} required />
                </label>
                <label className="field">
                  {t('business.endDate')}
                  <input type="date" value={agEnd} onChange={(e) => setAgEnd(e.target.value)} required />
                </label>
              </div>
              <div className="form-grid">
                <label className="field">
                  {t('business.packaging')}
                  <input type="text" value={agPackaging} onChange={(e) => setAgPackaging(e.target.value)} />
                </label>
                <label className="field">
                  {t('business.quality')}
                  <input type="text" value={agQuality} onChange={(e) => setAgQuality(e.target.value)} />
                </label>
              </div>
              <label className="field">
                {t('business.conditions')}
                <textarea value={agConditions} onChange={(e) => setAgConditions(e.target.value)} />
              </label>
              <button type="submit">{t('business.newAgreement')}</button>
            </form>
          )}

          {agreements.map((ag) => {
            const latest = ag.versions[0]
            return (
              <div key={ag.id} className="card stack">
                <div className="spread">
                  <div>
                    <strong>{ag.agreementNumber}</strong> · v{ag.currentVersion}
                    <div className="muted" style={{ fontSize: '0.82rem' }}>
                      {ag.businessName} ↔ {ag.producerName} · {t(`freq.${ag.deliveryFrequency}` as 'freq.weekly')} · {ag.startDate} → {ag.endDate}
                      {ag.nextDueDate && ` · Next: ${ag.nextDueDate}`}
                    </div>
                  </div>
                  <span className={statusBadgeClass(ag.status)}>{statusLabel(ag.status, t)}</span>
                </div>
                {latest && (
                  <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                    {latest.items.map((it, idx) => (
                      <li key={idx} style={{ fontSize: '0.88rem' }}>
                        {localizedName(locale, it.productNameAr, it.productNameFr, it.productNameEn)} × {it.quantity} — {formatMoney(it.unitCustomerPrice, t)} / {it.unit}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="row">
                  {(ag.status === 'requested' || ag.status === 'negotiating' || ag.status === 'pending_approval') && (
                    <button
                      type="button"
                      className="small"
                      onClick={async () => {
                        await api(`/api/agreements/${ag.id}/action`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) })
                        void load()
                      }}
                    >
                      {t('business.approve')}
                    </button>
                  )}
                  {ag.status === 'active' && (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={async () => {
                        await api(`/api/agreements/${ag.id}/action`, { method: 'POST', body: JSON.stringify({ action: 'pause' }) })
                        void load()
                      }}
                    >
                      {t('business.pause')}
                    </button>
                  )}
                  {ag.status === 'paused' && (
                    <button
                      type="button"
                      className="small"
                      onClick={async () => {
                        await api(`/api/agreements/${ag.id}/action`, { method: 'POST', body: JSON.stringify({ action: 'resume' }) })
                        void load()
                      }}
                    >
                      {t('business.resume')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="secondary small"
                    onClick={async () => {
                      const next = new Date(ag.endDate || Date.now())
                      next.setDate(next.getDate() + 30)
                      await api(`/api/agreements/${ag.id}/action`, {
                        method: 'POST',
                        body: JSON.stringify({ action: 'renew', endDate: next.toISOString().slice(0, 10) }),
                      })
                      void load()
                    }}
                  >
                    {t('business.renew')}
                  </button>
                  <button type="button" className="ghost small" onClick={() => printSummary(ag)}>
                    {t('common.print')}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {tab === 'quotations' && (
        <div className="stack">
          {isBusinessApproved && (
            <form className="card stack" onSubmit={(e) => void requestQuotation(e)}>
              <h2>{t('business.requestQuote')}</h2>
              <div className="form-grid">
                <label className="field">
                  {t('nav.browse')}
                  <select value={qProductId} onChange={(e) => setQProductId(e.target.value)}>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {localizedName(locale, p.nameAr, p.nameFr, p.nameEn)} — {p.producerName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Qty
                  <input type="number" min={1} value={qQty} onChange={(e) => setQQty(Number(e.target.value) || 1)} />
                </label>
              </div>
              <label className="field">
                {t('cart.notes')}
                <input type="text" value={qNotes} onChange={(e) => setQNotes(e.target.value)} />
              </label>
              <button type="submit">{t('business.requestQuote')}</button>
            </form>
          )}
          <div className="card table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('nav.browse')}</th>
                  <th>Qty</th>
                  <th>{t('product.customerPrice')}</th>
                  <th>{t('common.status')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {quotations.map((q) => (
                  <tr key={q.id}>
                    <td>
                      <strong>{localizedName(locale, q.productNameAr, q.productNameFr, q.productNameEn)}</strong>
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        {q.businessName} ↔ {q.producerName}
                      </div>
                    </td>
                    <td>{q.quantity}</td>
                    <td>{q.quotedUnitCustomerPrice ? formatMoney(q.quotedUnitCustomerPrice, t) : '—'}</td>
                    <td><span className={statusBadgeClass(q.status)}>{statusLabel(q.status, t)}</span></td>
                    <td>
                      {q.status === 'requested' && (q.producerUserId === session.user?.id || isAdmin) && (
                        <div className="row">
                          <input
                            type="number"
                            min={1}
                            placeholder={t('business.quotePrice')}
                            style={{ width: 110 }}
                            value={quotePrices[q.id] ?? ''}
                            onChange={(e) => setQuotePrices((prev) => ({ ...prev, [q.id]: Number(e.target.value) }))}
                          />
                          <button
                            type="button"
                            className="small"
                            onClick={async () => {
                              await api(`/api/quotations/${q.id}/respond`, {
                                method: 'POST',
                                body: JSON.stringify({ action: 'quote', quotedUnitProducerPrice: quotePrices[q.id] ?? 0 }),
                              })
                              void load()
                            }}
                          >
                            {t('business.sendQuote')}
                          </button>
                        </div>
                      )}
                      {q.status === 'quoted' && q.businessUserId === session.user?.id && (
                        <div className="row">
                          <button
                            type="button"
                            className="small"
                            onClick={async () => {
                              await api(`/api/quotations/${q.id}/respond`, { method: 'POST', body: JSON.stringify({ action: 'accept' }) })
                              void load()
                            }}
                          >
                            {t('producer.accept')}
                          </button>
                          <button
                            type="button"
                            className="danger small"
                            onClick={async () => {
                              await api(`/api/quotations/${q.id}/respond`, { method: 'POST', body: JSON.stringify({ action: 'reject' }) })
                              void load()
                            }}
                          >
                            {t('producer.reject')}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'substitutions' && (
        <div className="stack">
          {substitutions.length === 0 ? (
            <div className="card empty">{t('common.none')}</div>
          ) : (
            substitutions.map((s) => (
              <div key={s.id} className="card stack">
                <div className="spread">
                  <strong>{s.agreementNumber}</strong>
                  <span className={statusBadgeClass(s.status)}>{statusLabel(s.status, t)}</span>
                </div>
                <p style={{ margin: 0 }}>
                  {s.originalProducerName} → <strong>{s.proposedProducerName}</strong>
                </p>
                <p className="muted" style={{ margin: 0 }}>{s.reason}</p>
                {s.status === 'pending' && (
                  <div className="row">
                    <button
                      type="button"
                      className="small"
                      onClick={async () => {
                        await api(`/api/substitutions/${s.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'approved' }) })
                        void load()
                      }}
                    >
                      {t('admin.profiles.approve')}
                    </button>
                    <button
                      type="button"
                      className="danger small"
                      onClick={async () => {
                        await api(`/api/substitutions/${s.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'rejected' }) })
                        void load()
                      }}
                    >
                      {t('admin.profiles.reject')}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
