import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { DeliveryTask, DeliveryZone } from '../shared/types'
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

export function DriverDashboardPage() {
  const { t, locale, session } = useApp()
  const [deliveries, setDeliveries] = useState<DeliveryTask[]>([])
  const [proofNotes, setProofNotes] = useState<Record<string, string>>({})
  const [issueNotes, setIssueNotes] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!session?.user) return
    try {
      const res = await api<{ deliveries: DeliveryTask[] }>('/api/driver/deliveries')
      setDeliveries(res.deliveries)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [session?.user, t])

  useEffect(() => {
    void load()
  }, [load])

  if (!session?.user) return <p className="alert info">{t('profile.signInFirst')}</p>

  async function updateStatus(id: string, status: string) {
    setError('')
    try {
      await api(`/api/driver/deliveries/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({
          status,
          proofNote: proofNotes[id] ?? '',
          issueNote: issueNotes[id] ?? '',
        }),
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('driver.title')}</h1>
        <p className="muted">{t('driver.noGpsNote')}</p>
      </div>
      <ErrorText message={error} />
      {deliveries.length === 0 ? (
        <div className="card empty">{t('driver.empty')}</div>
      ) : (
        deliveries.map((d) => (
          <div key={d.id} className="card stack">
            <div className="spread">
              <div>
                <strong>{d.orderNumber}</strong> · {d.customerName}
                <div className="muted" style={{ fontSize: '0.84rem' }}>
                  {t('driver.destination')}: {d.deliveryAddress} · {d.deliveryPhone}
                </div>
              </div>
              <div className="row">
                <span className="badge primary">{t('driver.payout')}: {formatMoney(d.driverPayout, t)}</span>
                <span className={statusBadgeClass(d.status)}>{statusLabel(d.status, t)}</span>
              </div>
            </div>
            <div>
              <strong style={{ fontSize: '0.88rem' }}>{t('driver.stops')} ({d.stops.length}):</strong>
              <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
                {d.stops.map((s) => (
                  <li key={s.id} style={{ marginBottom: 4 }}>
                    #{s.stopOrder} <strong>{s.producerName}</strong> — {s.pickupLocation} ({s.pickupPhone})
                    {' '}
                    <span className={statusBadgeClass(s.status)}>{statusLabel(s.status, t)}</span>
                    {s.status === 'pending' && (
                      <button
                        type="button"
                        className="secondary small"
                        style={{ marginInlineStart: 8 }}
                        onClick={async () => {
                          await api(`/api/driver/stops/${s.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'collected' }) })
                          void load()
                        }}
                      >
                        {t('driver.markCollected')}
                      </button>
                    )}
                    {s.items && s.items.length > 0 && (
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        {s.items.map((it) => `${localizedName(locale, it.productNameAr, it.productNameFr, it.productNameEn)} × ${it.quantity}`).join(', ')}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <div className="form-grid">
              <input
                type="text"
                placeholder={t('driver.proofNote')}
                value={proofNotes[d.id] ?? d.proofNote ?? ''}
                onChange={(e) => setProofNotes((prev) => ({ ...prev, [d.id]: e.target.value }))}
              />
              <input
                type="text"
                placeholder={t('driver.issueNote')}
                value={issueNotes[d.id] ?? d.issueNote ?? ''}
                onChange={(e) => setIssueNotes((prev) => ({ ...prev, [d.id]: e.target.value }))}
              />
            </div>
            <div className="row">
              <button type="button" className="secondary small" onClick={() => void updateStatus(d.id, 'collected')}>
                {t('driver.markCollected')}
              </button>
              <button type="button" className="secondary small" onClick={() => void updateStatus(d.id, 'out_for_delivery')}>
                {t('driver.markOut')}
              </button>
              <button type="button" className="small" onClick={() => void updateStatus(d.id, 'delivered')}>
                {t('driver.markDelivered')}
              </button>
              <button type="button" className="ghost small" onClick={() => void updateStatus(d.id, 'delayed')}>
                {t('driver.markDelayed')}
              </button>
              <button type="button" className="danger small" onClick={() => void updateStatus(d.id, 'failed')}>
                {t('driver.markFailed')}
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  )
}

export function AdminDeliveriesPage() {
  const { t } = useApp()
  const [deliveries, setDeliveries] = useState<DeliveryTask[]>([])
  const [drivers, setDrivers] = useState<Array<{ userId: string; fullName: string; wilaya: string; vehicleType: string }>>([])
  const [selectedDriver, setSelectedDriver] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    try {
      const [delivRes, drvRes] = await Promise.all([
        api<{ deliveries: DeliveryTask[] }>('/api/admin/deliveries'),
        api<{ drivers: Array<{ userId: string; fullName: string; wilaya: string; vehicleType: string }> }>('/api/admin/drivers'),
      ])
      setDeliveries(delivRes.deliveries)
      setDrivers(drvRes.drivers)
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
        <h1>{t('admin.deliveries.title')}</h1>
      </div>
      <ErrorText message={error} />
      <InfoText message={notice} />
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Stops</th>
              <th>Fee / Payout</th>
              <th>{t('common.status')}</th>
              <th>{t('admin.deliveries.assignDriver')}</th>
            </tr>
          </thead>
          <tbody>
            {deliveries.map((d) => (
              <tr key={d.id}>
                <td>
                  <strong>{d.orderNumber}</strong>
                  <div className="muted" style={{ fontSize: '0.8rem' }}>{d.deliveryAddress}</div>
                </td>
                <td>{d.pickupStopsCount}</td>
                <td>
                  {formatMoney(d.deliveryFee, t)} / {formatMoney(d.driverPayout, t)}
                </td>
                <td>
                  <span className={statusBadgeClass(d.status)}>{statusLabel(d.status, t)}</span>
                  {d.driverName && <div className="muted" style={{ fontSize: '0.8rem' }}>{d.driverName}</div>}
                </td>
                <td>
                  <div className="row">
                    <select
                      style={{ width: 'auto', minWidth: 160 }}
                      value={selectedDriver[d.id] ?? d.driverUserId ?? ''}
                      onChange={(e) => setSelectedDriver((prev) => ({ ...prev, [d.id]: e.target.value }))}
                    >
                      <option value="">—</option>
                      {drivers.map((drv) => (
                        <option key={drv.userId} value={drv.userId}>
                          {drv.fullName} ({drv.wilaya})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="small"
                      disabled={!(selectedDriver[d.id] ?? d.driverUserId)}
                      onClick={async () => {
                        const driverUserId = selectedDriver[d.id] ?? d.driverUserId
                        if (!driverUserId) return
                        await api(`/api/admin/deliveries/${d.id}/assign`, {
                          method: 'POST',
                          body: JSON.stringify({ driverUserId }),
                        })
                        setNotice('Driver assigned.')
                        void load()
                      }}
                    >
                      {t('common.save')}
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

export function AdminZonesPage() {
  const { t, locale } = useApp()
  const [zones, setZones] = useState<DeliveryZone[]>([])
  const [nameAr, setNameAr] = useState('')
  const [nameFr, setNameFr] = useState('')
  const [nameEn, setNameEn] = useState('')
  const [wilaya, setWilaya] = useState('Alger')
  const [baseFee, setBaseFee] = useState(250)
  const [feePerStop, setFeePerStop] = useState(80)
  const [driverBase, setDriverBase] = useState(200)
  const [driverStop, setDriverStop] = useState(60)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await api<{ zones: DeliveryZone[] }>('/api/admin/delivery-zones')
      setZones(res.zones)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  async function createZone(e: FormEvent) {
    e.preventDefault()
    setError('')
    try {
      await api('/api/admin/delivery-zones', {
        method: 'POST',
        body: JSON.stringify({
          nameAr,
          nameFr,
          nameEn,
          wilaya,
          baseFee,
          feePerPickupStop: feePerStop,
          driverPayoutBase: driverBase,
          driverPayoutPerStop: driverStop,
        }),
      })
      setNameAr('')
      setNameFr('')
      setNameEn('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.zones.title')}</h1>
      </div>
      <ErrorText message={error} />
      <form className="card stack" onSubmit={(e) => void createZone(e)}>
        <div className="form-grid">
          <label className="field">{t('admin.categories.nameAr')}<input type="text" required value={nameAr} onChange={(e) => setNameAr(e.target.value)} /></label>
          <label className="field">{t('admin.categories.nameFr')}<input type="text" required value={nameFr} onChange={(e) => setNameFr(e.target.value)} /></label>
          <label className="field">{t('admin.categories.nameEn')}<input type="text" required value={nameEn} onChange={(e) => setNameEn(e.target.value)} /></label>
          <label className="field">{t('profile.wilaya')}<input type="text" required value={wilaya} onChange={(e) => setWilaya(e.target.value)} /></label>
        </div>
        <div className="form-grid">
          <label className="field">{t('admin.zones.baseFee')}<input type="number" min={0} required value={baseFee} onChange={(e) => setBaseFee(Number(e.target.value) || 0)} /></label>
          <label className="field">{t('admin.zones.perStop')}<input type="number" min={0} required value={feePerStop} onChange={(e) => setFeePerStop(Number(e.target.value) || 0)} /></label>
          <label className="field">{t('admin.zones.driverBase')}<input type="number" min={0} required value={driverBase} onChange={(e) => setDriverBase(Number(e.target.value) || 0)} /></label>
          <label className="field">{t('admin.zones.driverStop')}<input type="number" min={0} required value={driverStop} onChange={(e) => setDriverStop(Number(e.target.value) || 0)} /></label>
        </div>
        <button type="submit">{t('common.add')}</button>
      </form>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Zone</th>
              <th>{t('profile.wilaya')}</th>
              <th>{t('admin.zones.baseFee')} / Stop</th>
              <th>{t('admin.zones.driverBase')} / Stop</th>
              <th>{t('common.status')}</th>
            </tr>
          </thead>
          <tbody>
            {zones.map((z) => (
              <tr key={z.id}>
                <td><strong>{localizedName(locale, z.nameAr, z.nameFr, z.nameEn)}</strong></td>
                <td>{z.wilaya}</td>
                <td>{formatMoney(z.baseFee, t)} + {formatMoney(z.feePerPickupStop, t)}</td>
                <td>{formatMoney(z.driverPayoutBase, t)} + {formatMoney(z.driverPayoutPerStop, t)}</td>
                <td><span className={statusBadgeClass(z.isActive ? 'active' : 'disabled')}>{statusLabel(z.isActive ? 'active' : 'disabled', t)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
