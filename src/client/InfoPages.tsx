import { Link, useApp } from './components'

export function HowItWorksPage() {
  const { t, config } = useApp()
  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('nav.howItWorks')}</h1>
        <p>{t('home.body')}</p>
      </div>
      <div className="grid">
        <div className="card">
          <h2>1. {t('home.catReady')}</h2>
          <p className="muted">{t('home.catReadyBody')}</p>
        </div>
        <div className="card">
          <h2>2. {t('home.catIngredients')}</h2>
          <p className="muted">{t('home.catIngredientsBody')}</p>
        </div>
        <div className="card">
          <h2>3. {t('home.feeTitle')}</h2>
          <p className="muted">
            {t('home.feeBody')} ({t('home.pricingNote', { percent: config?.feePercent ?? 5 })})
          </p>
        </div>
        <div className="card">
          <h2>4. {t('home.managedTitle')}</h2>
          <p className="muted">{t('home.managedBody')}</p>
        </div>
      </div>
      <div>
        <Link to="/products" className="button">{t('home.ctaBrowse')}</Link>
      </div>
    </div>
  )
}

export function AboutPage() {
  const { t } = useApp()
  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('nav.about')}</h1>
      </div>
      <div className="card stack">
        <p>{t('home.body')}</p>
        <p className="muted">{t('home.managedBody')}</p>
        <p className="muted">{t('cart.noPaymentNote')}</p>
      </div>
    </div>
  )
}

export function ContactPage() {
  const { t } = useApp()
  return (
    <div className="stack">
      <div className="page-header">
        <h1>{t('nav.contact')}</h1>
      </div>
      <div className="card stack">
        <p>Maaida — Algeria</p>
        <p className="muted">
          {t('auth.localNote')}
        </p>
        <Link to="/disputes" className="button secondary small">
          {t('admin.disputes.openNew')}
        </Link>
      </div>
    </div>
  )
}
