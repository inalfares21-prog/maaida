import { createContext, useContext, type CSSProperties, type ReactNode } from 'react'
import type { Locale, Product, PublicConfig, SessionInfo } from '../shared/types'
import type { MessageKey } from './i18n'

export type CartItem = {
  product: Product
  quantity: number
}

export type AppContextValue = {
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  locale: Locale
  session: SessionInfo | null
  config: PublicConfig | null
  refresh: () => Promise<void>
  go: (to: string) => void
  cart: CartItem[]
  addToCart: (product: Product, quantity?: number) => void
  updateCartQty: (productId: string, quantity: number) => void
  clearCart: () => void
  unreadCount: number
  refreshUnread: () => Promise<void>
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const value = useContext(AppContext)
  if (!value) throw new Error('App context is missing.')
  return value
}

export function navigate(to: string) {
  if (window.location.pathname !== to) window.history.pushState(null, '', to)
  window.dispatchEvent(new PopStateEvent('popstate'))
  window.scrollTo(0, 0)
}

export function Link({
  to,
  children,
  className,
  style,
}: {
  to: string
  children: ReactNode
  className?: string
  style?: CSSProperties
}) {
  return (
    <a
      href={to}
      className={className}
      style={style}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}

export function localizedName(
  locale: Locale,
  ar?: string,
  fr?: string,
  en?: string,
): string {
  if (locale === 'ar') return ar || en || fr || ''
  if (locale === 'fr') return fr || en || ar || ''
  return en || fr || ar || ''
}

export function statusBadgeClass(status: string): string {
  if (
    status === 'approved' ||
    status === 'active' ||
    status === 'delivered' ||
    status === 'resolved' ||
    status === 'accepted'
  )
    return 'badge success'
  if (
    status === 'rejected' ||
    status === 'disabled' ||
    status === 'cancelled' ||
    status === 'failed_delivery' ||
    status === 'failed'
  )
    return 'badge danger'
  if (
    status === 'ready_for_pickup' ||
    status === 'out_for_delivery' ||
    status === 'collected' ||
    status === 'preparing' ||
    status === 'assigned'
  )
    return 'badge primary'
  return 'badge warning'
}

export function statusLabel(status: string, t: AppContextValue['t']): string {
  const key = `status.${status}` as MessageKey
  const translated = t(key)
  return translated === key ? status.replaceAll('_', ' ') : translated
}

export function ErrorText({ message }: { message: string }) {
  if (!message) return null
  return (
    <p role="alert" className="alert">
      {message}
    </p>
  )
}

export function InfoText({ message }: { message: string }) {
  if (!message) return null
  return <p className="alert info">{message}</p>
}

export function formatMoney(amount: number, t: AppContextValue['t']): string {
  return `${Math.round(amount).toLocaleString()} ${t('common.dzd')}`
}

export function formatDate(ms: number | null | undefined, locale: Locale): string {
  if (!ms) return '—'
  return new Date(ms).toLocaleString(locale === 'ar' ? 'ar-DZ' : locale === 'fr' ? 'fr-DZ' : 'en-GB')
}
