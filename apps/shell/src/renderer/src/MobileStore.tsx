import { useCallback, useEffect, useState } from 'react'
import qrUrl from './assets/mobile-app-store-qr.svg'
import { useI18n } from './locale'
import { mobileStoreText } from './i18n/strings-mobile-store'
import type { MobileStoreApi, MobileStoreState } from '../../shared/mobile-store'
import './mobile-store.css'

// Where to get the phone app (decision 0231). The home card shows until it is
// closed or its store button is used; the Settings → About row stays. Both
// appear only where the store sells the app. The QR picture encodes the store
// address and ships with the app.

declare global {
  interface Window {
    aiOfficeMobileStore?: MobileStoreApi
  }
}

const HIDDEN: MobileStoreState = { offered: false, noticeDue: false }

function useMobileStore() {
  const { lang } = useI18n()
  const [state, setState] = useState<MobileStoreState>(HIDDEN)

  // the language can stand in for the OS region, so a change asks again
  useEffect(() => {
    let alive = true
    void window.aiOfficeMobileStore
      ?.get()
      .then((next) => {
        if (alive) setState(next)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [lang])

  const open = useCallback(() => {
    setState((s) => ({ ...s, noticeDue: false }))
    void window.aiOfficeMobileStore?.open().catch(() => {})
  }, [])

  const dismiss = useCallback(() => {
    setState((s) => ({ ...s, noticeDue: false }))
    void window.aiOfficeMobileStore?.dismiss().catch(() => {})
  }, [])

  return { lang, state, open, dismiss }
}

function StoreQr({ alt }: { alt: string }) {
  return <img className="mobile-store-qr" src={qrUrl} alt={alt} width={72} height={72} />
}

/** Home: one row under the new-document tiles */
export function MobileStoreHomeCard() {
  const { lang, state, open, dismiss } = useMobileStore()
  if (!state.noticeDue) return null
  const title = mobileStoreText(lang, 'mobileStoreCardTitle')
  return (
    <section className="mobile-store-card" aria-label={title} data-testid="home-mobile-store">
      <StoreQr alt={mobileStoreText(lang, 'mobileStoreQrAlt')} />
      <div className="mobile-store-text">
        <div className="mobile-store-title">{title}</div>
        <div className="mobile-store-body">{mobileStoreText(lang, 'mobileStoreCardBody')}</div>
      </div>
      <button type="button" className="btn btn-secondary mobile-store-open" onClick={open}>
        {mobileStoreText(lang, 'mobileStoreOpen')}
      </button>
      <button
        type="button"
        className="mobile-store-close"
        aria-label={mobileStoreText(lang, 'mobileStoreDismiss')}
        title={mobileStoreText(lang, 'mobileStoreDismiss')}
        onClick={dismiss}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M4 4l8 8M12 4l-8 8"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </section>
  )
}

/** Settings → About: stays after the home card is closed */
export function MobileStoreAboutRow() {
  const { lang, state, open } = useMobileStore()
  if (!state.offered) return null
  return (
    <div className="set-field mobile-store-about">
      <div className="set-field-text">
        <div className="set-field-stack">
          <div className="set-field-label">{mobileStoreText(lang, 'mobileStoreAboutLabel')}</div>
          <div className="set-field-desc">{mobileStoreText(lang, 'mobileStoreAboutDesc')}</div>
        </div>
      </div>
      <StoreQr alt={mobileStoreText(lang, 'mobileStoreQrAlt')} />
      <button type="button" className="set-btn" onClick={open}>
        {mobileStoreText(lang, 'mobileStoreOpen')}
      </button>
    </div>
  )
}
