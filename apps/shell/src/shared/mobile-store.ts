// Where to get the phone and tablet app (decision 0231). The iOS app is on the
// Korean App Store only, so the home card and the Settings → About row appear
// only where that store can install it. The card is shown until it is closed
// or its store button is used; the About row stays. Nothing is fetched: the
// address and the QR picture ship with the app, and the store opens in the
// browser only when the person presses the button.

/** the iOS app on the Korean App Store */
export const MOBILE_APP_STORE_URL = 'https://apps.apple.com/kr/app/id6840882729'

/** `mobileStoreNoticeSeen` in userData/app-settings.json: true once the home card is done with */
export const MOBILE_STORE_NOTICE_KEY = 'mobileStoreNoticeSeen'

/** the storefronts the app is sold in (ISO 3166-1 alpha-2) */
export const MOBILE_STORE_COUNTRIES: readonly string[] = ['KR']

/** UI languages that stand in for the country when the OS reports none */
const FALLBACK_LANGS: readonly string[] = ['ko']

export const MOBILE_STORE_CHANNELS = {
  get: 'mobile-store:get',
  open: 'mobile-store:open',
  dismiss: 'mobile-store:dismiss',
} as const

export interface MobileStoreState {
  /** the store can install the app here: show the About row */
  offered: boolean
  /** show the home card */
  noticeDue: boolean
}

/** home's bridge (`window.aiOfficeMobileStore`) */
export interface MobileStoreApi {
  get(): Promise<MobileStoreState>
  /** open the store page in the browser; the home card is done with */
  open(): Promise<void>
  /** close the home card for good */
  dismiss(): Promise<void>
}

/**
 * Whether the store sells the app to this person. The OS region decides
 * (`app.getLocaleCountryCode()`); when the OS reports none, a Korean UI
 * stands in for it.
 */
export function mobileStoreOffered(country: string, lang: string): boolean {
  const code = country.trim().toUpperCase()
  if (code) return MOBILE_STORE_COUNTRIES.includes(code)
  return FALLBACK_LANGS.includes(lang)
}

export function mobileStoreState(country: string, lang: string, seen: unknown): MobileStoreState {
  const offered = mobileStoreOffered(country, lang)
  return { offered, noticeDue: offered && seen !== true }
}

/** Read whatever the bridge answered; anything unexpected shows nothing */
export function normalizeMobileStoreState(raw: unknown): MobileStoreState {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const offered = obj.offered === true
  return { offered, noticeDue: offered && obj.noticeDue === true }
}
