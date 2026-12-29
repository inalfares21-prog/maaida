import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from 'react'
import { createRoot } from 'react-dom/client'
import {
  LOCALES,
  PROFILE_KINDS,
  ROLE_KEYS,
  type AdminSettings,
  type AdminUser,
  type AnyProfile,
  type AuditLogEntry,
  type Category,
  type Locale,
  type Product,
  type ProfileKind,
  type ProfilesResponse,
  type PublicConfig,
  type RoleKey,
  type SessionInfo,
  type VerificationStatus,
} from '../shared/types'
import { api } from './api'
import {
  AppContext,
  ErrorText,
  Link,
  navigate,
  statusBadgeClass,
  statusLabel,
  useApp,
  type CartItem,
} from './components'
import {
  BrowseProductsPage,
  CartPage,
  CustomerOrdersPage,
  ProducerDashboardPage,
  ProducerPublicPage,
  ProducersListPage,
  ProductDetailPage,
} from './MarketplacePages'
import { BusinessDashboardPage } from './SupplyPages'
import {
  AdminDeliveriesPage,
  AdminZonesPage,
  DriverDashboardPage,
} from './DeliveryPages'
import {
  AdminOrdersPage,
  AdminOverviewPage,
  AdminProductsPage,
  DisputesPage,
  NotificationsPage,
} from './AdminExtraPages'
import { AboutPage, ContactPage, HowItWorksPage } from './InfoPages'
import { translate, type MessageKey } from './i18n'
import './style.css'

function useRoute() {
  const [path, setPath] = useState(window.location.pathname)
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return path
}

// ---------- Home ----------

function HomePage() {
  const { t, config, session } = useApp()
  return (
    <div className="stack">
      <section className="hero stack" style={{ gap: 14 }}>
        <span className="eyebrow">{t('home.eyebrow')}</span>
        <h1>{t('home.title')}</h1>
        <p>{t('home.body')}</p>
        <div className="row">
          <Link to="/products" className="button">
            {t('home.ctaBrowse')}
          </Link>
          {!session?.user && (
            <Link to="/register" className="button secondary">
              {t('home.ctaJoin')}
            </Link>
          )}
          <Link to="/how-it-works" className="button ghost">
            {t('nav.howItWorks')}
          </Link>
        </div>
      </section>
      <div className="grid">
        <section className="card">
          <h2>{t('home.catReady')}</h2>
          <p className="muted">{t('home.catReadyBody')}</p>
          <Link to="/products" className="button secondary small">
            {t('home.ctaBrowse')}
          </Link>
        </section>
        <section className="card">
          <h2>{t('home.catIngredients')}</h2>
          <p className="muted">{t('home.catIngredientsBody')}</p>
          <Link to="/business" className="button secondary small">
            {t('nav.business')}
          </Link>
        </section>
        <section className="card">
          <h2>{t('home.feeTitle')}</h2>
          <p className="muted">{t('home.feeBody')}</p>
          {config && (
            <p>
              <span className="badge primary">
                {t('home.pricingNote', { percent: config.feePercent })}
              </span>
            </p>
          )}
        </section>
        <section className="card">
          <h2>{t('home.managedTitle')}</h2>
          <p className="muted">{t('home.managedBody')}</p>
          <div className="row">
            <Link to="/producers" className="button secondary small">
              {t('nav.producers')}
            </Link>
            <Link to="/profile" className="button ghost small">
              {t('nav.profile')}
            </Link>
          </div>
        </section>
      </div>
    </div>
  )
}

// ---------- Auth ----------

function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { t, refresh, go } = useApp()
  const [identifier, setIdentifier] = useState('')
  const [name, setName] = useState('')
  const [method, setMethod] = useState<'email' | 'phone'>('email')
  const [contact, setContact] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'login') {
        await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier, password }),
        })
      } else {
        await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            name,
            ...(method === 'email' ? { email: contact } : { phone: contact }),
            password,
          }),
        })
      }
      await refresh()
      go('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card" style={{ maxWidth: 480, margin: '0 auto' }}>
      <h2>{mode === 'login' ? t('auth.loginTitle') : t('auth.registerTitle')}</h2>
      <p className="muted">{t('auth.localNote')}</p>
      <form className="stack" onSubmit={submit} style={{ marginTop: 16 }}>
        {mode === 'register' && (
          <>
            <label className="field">
              {t('auth.name')}
              <input
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="tabs" role="tablist">
              <button
                type="button"
                className={method === 'email' ? 'active' : ''}
                onClick={() => setMethod('email')}
              >
                {t('auth.email')}
              </button>
              <button
                type="button"
                className={method === 'phone' ? 'active' : ''}
                onClick={() => setMethod('phone')}
              >
                {t('auth.phone')}
              </button>
            </div>
            <label className="field">
              {method === 'email' ? t('auth.email') : t('auth.phone')}
              <input
                type={method === 'email' ? 'email' : 'tel'}
                required
                value={contact}
                autoComplete={method === 'email' ? 'email' : 'tel'}
                placeholder={method === 'phone' ? '+213555123456' : 'name@example.com'}
                onChange={(e) => setContact(e.target.value)}
              />
            </label>
          </>
        )}
        {mode === 'login' && (
          <label className="field">
            {t('auth.identifier')}
            <input
              type="text"
              required
              value={identifier}
              autoComplete="username"
              onChange={(e) => setIdentifier(e.target.value)}
            />
          </label>
        )}
        <label className="field">
          {t('auth.password')}
          <input
            type="password"
            required
            minLength={8}
            value={password}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <ErrorText message={error} />
        <button disabled={busy}>
          {busy ? t('common.loading') : mode === 'login' ? t('auth.loginButton') : t('auth.registerButton')}
        </button>
      </form>
      <p className="muted" style={{ marginTop: 16 }}>
        {mode === 'login' ? (
          <Link to="/register">{t('auth.toRegister')}</Link>
        ) : (
          <Link to="/login">{t('auth.toLogin')}</Link>
        )}
      </p>
    </div>
  )
}

// ---------- Profile ----------

const PROFILE_FIELDS: Record<ProfileKind, string[]> = {
  producer: ['businessName', 'description', 'phone', 'wilaya', 'city'],
  business: ['businessName', 'businessType', 'contactName', 'phone', 'wilaya', 'city'],
  driver: ['fullName', 'phone', 'wilaya', 'city', 'vehicleType', 'vehiclePlate'],
}

const FIELD_LABELS: Record<string, MessageKey> = {
  businessName: 'profile.businessName',
  description: 'profile.description',
  phone: 'profile.phone',
  wilaya: 'profile.wilaya',
  city: 'profile.city',
  businessType: 'profile.businessType',
  contactName: 'profile.contactName',
  fullName: 'profile.fullName',
  vehicleType: 'profile.vehicleType',
  vehiclePlate: 'profile.vehiclePlate',
}

const KIND_LABELS: Record<ProfileKind, MessageKey> = {
  producer: 'profile.producer',
  business: 'profile.business',
  driver: 'profile.driver',
}

function fillForm(profiles: ProfilesResponse | null, kind: ProfileKind): Record<string, string> {
  const values: Record<string, string> = {}
  for (const field of PROFILE_FIELDS[kind]) values[field] = ''
  const existing = profiles?.[kind] as unknown as Record<string, unknown> | null | undefined
  if (existing) {
    for (const field of PROFILE_FIELDS[kind]) {
      const value = existing[field]
      if (typeof value === 'string') values[field] = value
    }
  }
  return values
}

function ProfilePage() {
  const { t, session, refresh } = useApp()
  const [kind, setKind] = useState<ProfileKind>('producer')
  const [profiles, setProfiles] = useState<ProfilesResponse | null>(null)
  const [form, setForm] = useState<Record<string, string>>(() => fillForm(null, 'producer'))
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!session?.user) return
    let live = true
    void (async () => {
      try {
        const result = await api<ProfilesResponse>('/api/profile')
        if (!live) return
        setProfiles(result)
        setForm(fillForm(result, kind))
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : t('common.error'))
      } finally {
        if (live) setLoaded(true)
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id])

  function selectKind(next: ProfileKind) {
    setKind(next)
    setForm(fillForm(profiles, next))
    setMessage('')
    setError('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await api<{ profile: AnyProfile | null }>(`/api/profile/${kind}`, {
        method: 'PUT',
        body: JSON.stringify(form),
      })
      if (result.profile) {
        setProfiles((previous) => ({
          ...(previous ?? { producer: null, business: null, driver: null }),
          [kind]: result.profile!.profile,
        }))
      }
      await refresh()
      setMessage(t('profile.submit'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  if (!session?.user) {
    return (
      <div className="card">
        <p>{t('profile.signInFirst')}</p>
        <Link to="/login" className="button small">
          {t('nav.signIn')}
        </Link>
      </div>
    )
  }

  const current = profiles?.[kind] ?? null

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('profile.title')}</h1>
        <p>{t('profile.body')}</p>
      </div>
      <div className="tabs">
        {PROFILE_KINDS.map((item) => (
          <button
            key={item}
            type="button"
            className={kind === item ? 'active' : ''}
            onClick={() => selectKind(item)}
          >
            {t(KIND_LABELS[item])}
          </button>
        ))}
      </div>
      <section className="card">
        {current && (
          <div className="spread" style={{ marginBottom: 16 }}>
            <span className={statusBadgeClass(current.status)}>
              {statusLabel(current.status, t)}
            </span>
            {current.rejectionReason && (
              <span className="muted">{current.rejectionReason}</span>
            )}
          </div>
        )}
        {!loaded ? (
          <p className="muted">{t('common.loading')}</p>
        ) : (
          <form className="stack" onSubmit={submit}>
            <div className="form-grid">
              {PROFILE_FIELDS[kind].map((field) => (
                <label className="field" key={field}>
                  {t(FIELD_LABELS[field]!)}
                  {field === 'description' ? (
                    <textarea
                      value={form[field] ?? ''}
                      onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                    />
                  ) : (
                    <input
                      type="text"
                      required={field !== 'description'}
                      value={form[field] ?? ''}
                      onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                    />
                  )}
                </label>
              ))}
            </div>
            <ErrorText message={error} />
            {message && <p className="alert info">{message}</p>}
            <div>
              <button disabled={busy}>{busy ? t('common.saving') : t('profile.submit')}</button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}

// ---------- Admin: users ----------

function AdminUsersPage() {
  const { t } = useApp()
  const [users, setUsers] = useState<AdminUser[]>([])
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [newRoles, setNewRoles] = useState<RoleKey[]>(['customer'])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const result = await api<{ users: AdminUser[] }>('/api/admin/users')
      setUsers(result.users)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  async function createUser(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name,
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          password,
          roles: newRoles,
        }),
      })
      setName('')
      setEmail('')
      setPhone('')
      setPassword('')
      setNewRoles(['customer'])
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  async function updateUser(id: string, patch: Record<string, unknown>) {
    setError('')
    try {
      await api(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  function toggleRole(user: AdminUser, role: RoleKey) {
    const has = user.roles.includes(role)
    const next = has ? user.roles.filter((r) => r !== role) : [...user.roles, role]
    if (next.length === 0) {
      setError('A user needs at least one role.')
      return
    }
    void updateUser(user.id, { roles: next })
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.users.title')}</h1>
      </div>
      <ErrorText message={error} />
      <section className="card">
        <h2>{t('admin.users.create')}</h2>
        <form className="stack" onSubmit={createUser}>
          <div className="form-grid">
            <label className="field">
              {t('admin.users.name')}
              <input type="text" required value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              {t('admin.users.email')}
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="field">
              {t('admin.users.phone')}
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </label>
            <label className="field">
              {t('admin.users.password')}
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          </div>
          <div className="checkbox-row">
            {ROLE_KEYS.map((role) => (
              <label className="checkbox" key={role}>
                <input
                  type="checkbox"
                  checked={newRoles.includes(role)}
                  onChange={() =>
                    setNewRoles((prev) =>
                      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
                    )
                  }
                />
                {t(`role.${role}`)}
              </label>
            ))}
          </div>
          <div>
            <button disabled={busy || newRoles.length === 0}>
              {busy ? t('common.saving') : t('admin.users.create')}
            </button>
          </div>
        </form>
      </section>
      <section className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('admin.users.name')}</th>
                <th>{t('common.status')}</th>
                <th>{t('admin.users.email')}</th>
                <th>{t('admin.users.phone')}</th>
                <th>{t('admin.users.freebuffId')}</th>
                <th>{t('admin.users.roles')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>{user.name}</td>
                  <td>
                    <span className={statusBadgeClass(user.status)}>
                      {statusLabel(user.status, t)}
                    </span>
                  </td>
                  <td>{user.email ?? '—'}</td>
                  <td>{user.phone ?? '—'}</td>
                  <td>{user.freebuffSub ?? '—'}</td>
                  <td>
                    <div className="checkbox-row">
                      {ROLE_KEYS.map((role) => (
                        <label className="checkbox" key={role}>
                          <input
                            type="checkbox"
                            checked={user.roles.includes(role)}
                            onChange={() => toggleRole(user, role)}
                          />
                          {t(`role.${role}`)}
                        </label>
                      ))}
                    </div>
                  </td>
                  <td>
                    <button
                      type="button"
                      className={user.status === 'active' ? 'danger small' : 'secondary small'}
                      onClick={() =>
                        void updateUser(user.id, {
                          status: user.status === 'active' ? 'disabled' : 'active',
                        })
                      }
                    >
                      {user.status === 'active' ? t('admin.users.disable') : t('admin.users.enable')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

// ---------- Admin: profiles ----------

const STATUS_FILTERS: Array<VerificationStatus | 'all'> = ['pending', 'approved', 'rejected', 'all']

function profileSummary(item: AnyProfile): string[] {
  if (item.kind === 'producer') {
    const p = item.profile
    return [p.businessName, p.description, p.phone, `${p.city}, ${p.wilaya}`].filter(Boolean)
  }
  if (item.kind === 'business') {
    const p = item.profile
    return [p.businessName, p.businessType, p.contactName, p.phone, `${p.city}, ${p.wilaya}`]
  }
  const p = item.profile
  return [p.fullName, `${p.vehicleType} · ${p.vehiclePlate}`, p.phone, `${p.city}, ${p.wilaya}`]
}

function AdminProfilesPage() {
  const { t, locale } = useApp()
  const [filter, setFilter] = useState<VerificationStatus | 'all'>('pending')
  const [profiles, setProfiles] = useState<AnyProfile[]>([])
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    setLoaded(false)
    try {
      const result = await api<{ profiles: AnyProfile[] }>(
        `/api/admin/profiles?status=${filter}`,
      )
      setProfiles(result.profiles)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setLoaded(true)
    }
  }, [filter, t])

  useEffect(() => {
    void load()
  }, [load])

  async function review(item: AnyProfile, decision: 'approved' | 'rejected') {
    let reason: string | null = null
    if (decision === 'rejected') {
      reason = window.prompt(t('admin.profiles.reason'))
      if (reason === null) return
    }
    setError('')
    try {
      await api(`/api/admin/profiles/${item.kind}/${item.profile.userId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, ...(reason ? { reason } : {}) }),
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.profiles.title')}</h1>
      </div>
      <div className="tabs">
        {STATUS_FILTERS.map((status) => (
          <button
            key={status}
            type="button"
            className={filter === status ? 'active' : ''}
            onClick={() => setFilter(status)}
          >
            {status === 'all' ? t('admin.profiles.filterAll') : statusLabel(status, t)}
          </button>
        ))}
      </div>
      <ErrorText message={error} />
      {!loaded ? (
        <p className="muted">{t('common.loading')}</p>
      ) : profiles.length === 0 ? (
        <p className="empty">{t('admin.profiles.empty')}</p>
      ) : (
        <div className="stack">
          {profiles.map((item) => (
            <section className="card" key={`${item.kind}:${item.profile.userId}`}>
              <div className="spread">
                <div className="pill-list">
                  <span className="badge primary">{t(KIND_LABELS[item.kind])}</span>
                  <span className={statusBadgeClass(item.profile.status)}>
                    {statusLabel(item.profile.status, t)}
                  </span>
                </div>
                <span className="muted">
                  {new Date(item.profile.updatedAt).toLocaleString(locale)}
                </span>
              </div>
              <p style={{ margin: '12px 0 4px' }}>
                {profileSummary(item).map((line, index) => (
                  <span key={index}>
                    {index > 0 && ' · '}
                    {line}
                  </span>
                ))}
              </p>
              <p className="muted">
                {t('admin.profiles.owner')}: {item.userName ?? '—'}
                {item.userEmail ? ` (${item.userEmail})` : ''} · {item.profile.userId}
              </p>
              {item.profile.rejectionReason && (
                <p className="muted">{item.profile.rejectionReason}</p>
              )}
              <div className="row" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="small"
                  disabled={item.profile.status === 'approved'}
                  onClick={() => void review(item, 'approved')}
                >
                  {t('admin.profiles.approve')}
                </button>
                <button
                  type="button"
                  className="danger small"
                  disabled={item.profile.status === 'rejected'}
                  onClick={() => void review(item, 'rejected')}
                >
                  {t('admin.profiles.reject')}
                </button>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------- Admin: categories ----------

function CategoryRow({
  category,
  onSaved,
  onDeleted,
  onError,
}: {
  category: Category
  onSaved: () => Promise<void>
  onDeleted: () => Promise<void>
  onError: (message: string) => void
}) {
  const { t } = useApp()
  const [slug, setSlug] = useState(category.slug)
  const [nameAr, setNameAr] = useState(category.nameAr)
  const [nameFr, setNameFr] = useState(category.nameFr)
  const [nameEn, setNameEn] = useState(category.nameEn)
  const [sortOrder, setSortOrder] = useState(String(category.sortOrder))
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    onError('')
    try {
      await api(`/api/admin/categories/${category.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          slug,
          nameAr,
          nameFr,
          nameEn,
          sortOrder: Number(sortOrder),
          isActive: category.isActive,
        }),
      })
      await onSaved()
    } catch (err) {
      onError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  async function toggleActive() {
    onError('')
    try {
      await api(`/api/admin/categories/${category.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !category.isActive }),
      })
      await onSaved()
    } catch (err) {
      onError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  async function remove() {
    if (!window.confirm(`${t('common.delete')} "${category.nameEn}"?`)) return
    onError('')
    try {
      await api(`/api/admin/categories/${category.id}`, { method: 'DELETE' })
      await onDeleted()
    } catch (err) {
      onError(err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <tr>
      <td>
        <input type="text" value={slug} onChange={(e) => setSlug(e.target.value)} aria-label={t('admin.categories.slug')} />
      </td>
      <td>
        <input type="text" value={nameAr} dir="rtl" onChange={(e) => setNameAr(e.target.value)} aria-label={t('admin.categories.nameAr')} />
      </td>
      <td>
        <input type="text" value={nameFr} onChange={(e) => setNameFr(e.target.value)} aria-label={t('admin.categories.nameFr')} />
      </td>
      <td>
        <input type="text" value={nameEn} onChange={(e) => setNameEn(e.target.value)} aria-label={t('admin.categories.nameEn')} />
      </td>
      <td>
        <input
          type="number"
          min={0}
          style={{ width: 80 }}
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value)}
          aria-label={t('admin.categories.order')}
        />
      </td>
      <td>
        <button
          type="button"
          className={category.isActive ? 'small secondary' : 'small ghost'}
          onClick={() => void toggleActive()}
        >
          {category.isActive ? t('admin.categories.active') : t('admin.categories.inactive')}
        </button>
      </td>
      <td>
        <div className="row">
          <button type="button" className="small" disabled={busy} onClick={() => void save()}>
            {t('common.save')}
          </button>
          <button type="button" className="danger small" onClick={() => void remove()}>
            {t('common.delete')}
          </button>
        </div>
      </td>
    </tr>
  )
}

function AdminCategoriesPage() {
  const { t } = useApp()
  const [categories, setCategories] = useState<Category[]>([])
  const [error, setError] = useState('')
  const [slug, setSlug] = useState('')
  const [nameAr, setNameAr] = useState('')
  const [nameFr, setNameFr] = useState('')
  const [nameEn, setNameEn] = useState('')
  const [sortOrder, setSortOrder] = useState('0')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const result = await api<{ categories: Category[] }>('/api/admin/categories')
      setCategories(result.categories)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  async function addCategory(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({
          slug,
          nameAr,
          nameFr,
          nameEn,
          sortOrder: Number(sortOrder) || 0,
        }),
      })
      setSlug('')
      setNameAr('')
      setNameFr('')
      setNameEn('')
      setSortOrder('0')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.categories.title')}</h1>
      </div>
      <ErrorText message={error} />
      <section className="card">
        <form className="form-grid" onSubmit={addCategory}>
          <label className="field">
            {t('admin.categories.slug')}
            <input type="text" required value={slug} onChange={(e) => setSlug(e.target.value)} />
          </label>
          <label className="field">
            {t('admin.categories.nameAr')}
            <input type="text" required dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
          </label>
          <label className="field">
            {t('admin.categories.nameFr')}
            <input type="text" required value={nameFr} onChange={(e) => setNameFr(e.target.value)} />
          </label>
          <label className="field">
            {t('admin.categories.nameEn')}
            <input type="text" required value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
          </label>
          <label className="field">
            {t('admin.categories.order')}
            <input
              type="number"
              min={0}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
            />
          </label>
          <div>
            <button disabled={busy}>{busy ? t('common.saving') : t('common.add')}</button>
          </div>
        </form>
      </section>
      <section className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('admin.categories.slug')}</th>
                <th>{t('admin.categories.nameAr')}</th>
                <th>{t('admin.categories.nameFr')}</th>
                <th>{t('admin.categories.nameEn')}</th>
                <th>{t('admin.categories.order')}</th>
                <th>{t('common.status')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((category) => (
                <CategoryRow
                  key={category.id}
                  category={category}
                  onSaved={load}
                  onDeleted={load}
                  onError={setError}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

// ---------- Admin: settings and audit ----------

function AdminSettingsPage() {
  const { t, locale, refresh } = useApp()
  const [fee, setFee] = useState('')
  const [logs, setLogs] = useState<AuditLogEntry[]>([])
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const loadLogs = useCallback(async () => {
    try {
      const result = await api<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs?limit=100')
      setLogs(result.logs)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const settings = await api<AdminSettings>('/api/admin/settings')
        if (live) setFee(String(settings.platformFeePercent))
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : t('common.error'))
      }
    })()
    void loadLogs()
    return () => {
      live = false
    }
  }, [loadLogs, t])

  async function saveFee(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await api<AdminSettings>('/api/admin/settings/fee', {
        method: 'PUT',
        body: JSON.stringify({ percent: Number(fee) }),
      })
      setFee(String(result.platformFeePercent))
      await refresh()
      await loadLogs()
      setMessage(t('common.save'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('admin.settings.title')}</h1>
      </div>
      <ErrorText message={error} />
      <section className="card">
        <h2>{t('admin.settings.title')}</h2>
        <form className="row" style={{ alignItems: 'end' }} onSubmit={saveFee}>
          <label className="field" style={{ maxWidth: 260 }}>
            {t('admin.settings.feeLabel')}
            <input
              type="number"
              min={0}
              max={100}
              step={0.01}
              required
              value={fee}
              onChange={(e) => setFee(e.target.value)}
            />
          </label>
          <button disabled={busy}>{busy ? t('common.saving') : t('common.save')}</button>
        </form>
        <p className="muted" style={{ marginTop: 12 }}>
          {t('admin.settings.feeHint')}
        </p>
        {message && <p className="alert info">{message}</p>}
      </section>
      <section className="card">
        <h2>{t('admin.settings.auditTitle')}</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('admin.settings.time')}</th>
                <th>{t('admin.settings.actor')}</th>
                <th>{t('admin.settings.action')}</th>
                <th>Metadata</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td>{new Date(log.createdAt).toLocaleString(locale)}</td>
                  <td>{log.actorLabel ?? '—'}</td>
                  <td>
                    <code>{log.action}</code>
                    <div className="muted">
                      {log.entityType}
                      {log.entityId ? ` · ${log.entityId}` : ''}
                    </div>
                  </td>
                  <td className="muted">
                    {log.metadata ? JSON.stringify(log.metadata) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

// ---------- App shell ----------

function App() {
  const path = useRoute()
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [config, setConfig] = useState<PublicConfig | null>(null)
  const [error, setError] = useState('')
  const [unreadCount, setUnreadCount] = useState(0)
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = window.localStorage.getItem('maaida.cart')
      return saved ? (JSON.parse(saved) as CartItem[]) : []
    } catch {
      return []
    }
  })
  const [locale, setLocale] = useState<Locale>(() => {
    const saved = window.localStorage.getItem('maaida.locale')
    return saved === 'ar' || saved === 'fr' || saved === 'en' ? saved : 'ar'
  })
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = window.localStorage.getItem('maaida.theme')
    if (saved === 'light' || saved === 'dark') return saved
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })

  useEffect(() => {
    try {
      window.localStorage.setItem('maaida.cart', JSON.stringify(cart))
    } catch {
      // Ignore storage quota issues.
    }
  }, [cart])

  const addToCart = useCallback((product: Product, quantity = 1) => {
    setCart((prev) => {
      const existing = prev.find((it) => it.product.id === product.id)
      if (existing) {
        return prev.map((it) =>
          it.product.id === product.id
            ? { product, quantity: it.quantity + quantity }
            : it,
        )
      }
      return [...prev, { product, quantity: Math.max(product.minQty, quantity) }]
    })
  }, [])

  const updateCartQty = useCallback((productId: string, quantity: number) => {
    setCart((prev) =>
      quantity <= 0
        ? prev.filter((it) => it.product.id !== productId)
        : prev.map((it) => (it.product.id === productId ? { ...it, quantity } : it)),
    )
  }, [])

  const clearCart = useCallback(() => setCart([]), [])

  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
    window.localStorage.setItem('maaida.locale', locale)
  }, [locale])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem('maaida.theme', theme)
  }, [theme])

  const refreshUnread = useCallback(async () => {
    try {
      const res = await api<{ unreadCount: number }>('/api/notifications')
      setUnreadCount(res.unreadCount)
    } catch {
      setUnreadCount(0)
    }
  }, [])

  const refresh = useCallback(async () => {
    try {
      const [sessionResult, configResult] = await Promise.all([
        api<SessionInfo>('/api/auth/session'),
        api<PublicConfig>('/api/config'),
      ])
      setSession(sessionResult)
      setConfig(configResult)
      setError('')
      if (sessionResult.user) void refreshUnread()
      else setUnreadCount(0)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    }
  }, [refreshUnread])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) =>
      translate(locale, key, params),
    [locale],
  )

  async function signOut() {
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } catch {
      // The local session is cleared even if the request fails.
    }
    await refresh()
    navigate('/')
  }

  const user = session?.user ?? null
  const isAdmin = Boolean(user?.roles.includes('admin'))
  const isProducer = Boolean(user?.roles.includes('producer'))
  const isBusiness = Boolean(user?.roles.includes('business'))
  const isDriver = Boolean(user?.roles.includes('driver'))
  const cartCount = cart.reduce((s, it) => s + it.quantity, 0)

  const navItems: Array<{ to: string; label: string }> = [
    { to: '/', label: t('nav.home') },
    { to: '/products', label: t('nav.browse') },
    { to: '/producers', label: t('nav.producers') },
    { to: '/cart', label: cartCount > 0 ? `${t('nav.cart')} (${cartCount})` : t('nav.cart') },
    ...(user ? [{ to: '/orders', label: t('nav.orders') }] : []),
    ...(isProducer || isAdmin ? [{ to: '/producer', label: t('nav.producer') }] : []),
    ...(isBusiness || isAdmin ? [{ to: '/business', label: t('nav.business') }] : []),
    ...(isDriver || isAdmin ? [{ to: '/driver', label: t('nav.driver') }] : []),
    ...(user
      ? [
          {
            to: '/notifications',
            label: unreadCount > 0 ? `${t('nav.notifications')} (${unreadCount})` : t('nav.notifications'),
          },
          { to: '/profile', label: t('nav.profile') },
        ]
      : []),
    ...(isAdmin
      ? [
          { to: '/admin', label: t('nav.adminOverview') },
          { to: '/admin/products', label: t('nav.adminProducts') },
          { to: '/admin/orders', label: t('nav.adminOrders') },
          { to: '/admin/deliveries', label: t('nav.adminDeliveries') },
          { to: '/admin/zones', label: t('nav.adminZones') },
          { to: '/admin/disputes', label: t('nav.adminDisputes') },
          { to: '/admin/profiles', label: t('nav.adminProfiles') },
          { to: '/admin/users', label: t('nav.adminUsers') },
          { to: '/admin/categories', label: t('nav.adminCategories') },
          { to: '/admin/settings', label: t('nav.adminSettings') },
        ]
      : []),
  ]

  function renderPage() {
    if (path === '/login') return <AuthPage mode="login" />
    if (path === '/register') return <AuthPage mode="register" />
    if (path === '/profile') return <ProfilePage />
    if (path === '/products') return <BrowseProductsPage />
    if (path.startsWith('/products/')) return <ProductDetailPage productId={path.slice('/products/'.length)} />
    if (path === '/producers') return <ProducersListPage />
    if (path.startsWith('/producers/')) return <ProducerPublicPage producerId={path.slice('/producers/'.length)} />
    if (path === '/cart') return <CartPage />
    if (path === '/orders') return <CustomerOrdersPage />
    if (path === '/producer') return <ProducerDashboardPage />
    if (path === '/business') return <BusinessDashboardPage />
    if (path === '/driver') return <DriverDashboardPage />
    if (path === '/notifications') return <NotificationsPage />
    if (path === '/disputes') return <DisputesPage />
    if (path === '/how-it-works') return <HowItWorksPage />
    if (path === '/about') return <AboutPage />
    if (path === '/contact') return <ContactPage />
    if (path === '/admin') return isAdmin ? <AdminOverviewPage /> : <HomePage />
    if (path === '/admin/users') return isAdmin ? <AdminUsersPage /> : <HomePage />
    if (path === '/admin/profiles') return isAdmin ? <AdminProfilesPage /> : <HomePage />
    if (path === '/admin/products') return isAdmin ? <AdminProductsPage /> : <HomePage />
    if (path === '/admin/orders') return isAdmin ? <AdminOrdersPage /> : <HomePage />
    if (path === '/admin/deliveries') return isAdmin ? <AdminDeliveriesPage /> : <HomePage />
    if (path === '/admin/zones') return isAdmin ? <AdminZonesPage /> : <HomePage />
    if (path === '/admin/disputes') return isAdmin ? <DisputesPage isAdminView /> : <HomePage />
    if (path === '/admin/categories') return isAdmin ? <AdminCategoriesPage /> : <HomePage />
    if (path === '/admin/settings') return isAdmin ? <AdminSettingsPage /> : <HomePage />
    return <HomePage />
  }

  return (
    <AppContext.Provider
      value={{
        t,
        locale,
        session,
        config,
        refresh,
        go: navigate,
        cart,
        addToCart,
        updateCartQty,
        clearCart,
        unreadCount,
        refreshUnread,
      }}
    >
      <div className="shell">
        <header className="topbar">
          <Link to="/" className="brand">
            <strong>Maaida</strong>
            <small>{t('brand.tagline')}</small>
          </Link>
          <nav className="nav" aria-label="Main">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={path === item.to ? 'active' : ''}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="topbar-actions">
            <select
              aria-label="Language"
              value={locale}
              style={{ width: 'auto', minHeight: 36 }}
              onChange={(e) => setLocale(e.target.value as Locale)}
            >
              {LOCALES.map((item) => (
                <option key={item} value={item}>
                  {item === 'ar' ? 'العربية' : item === 'fr' ? 'Français' : 'English'}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondary small"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? t('theme.toLight') : t('theme.toDark')}
            >
              {theme === 'dark' ? '☀' : '☾'}
            </button>
            {user ? (
              <>
                <span className="muted">
                  {user.name}
                  {session?.freebuffId ? ` · Freebuff ID: ${session.freebuffId}` : ''}
                </span>
                <button type="button" className="ghost small" onClick={() => void signOut()}>
                  {t('nav.signOut')}
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className="button secondary small">
                  {t('nav.signIn')}
                </Link>
                <Link to="/register" className="button small">
                  {t('nav.signUp')}
                </Link>
              </>
            )}
          </div>
        </header>
        <main className="content">
          <ErrorText message={error} />
          {renderPage()}
        </main>
        <footer className="footer-note">
          <div className="row" style={{ justifyContent: 'center', gap: 16 }}>
            <span>Maaida · Algeria</span>
            <Link to="/how-it-works" className="muted">{t('nav.howItWorks')}</Link>
            <Link to="/about" className="muted">{t('nav.about')}</Link>
            <Link to="/contact" className="muted">{t('nav.contact')}</Link>
          </div>
        </footer>
      </div>
    </AppContext.Provider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
