/**
 * In Electron main processes AI requests run on Node's fetch (undici), which
 * connects directly instead of going through Chromium's network stack. Under
 * VPN/tun setups those direct connections can get reset (ECONNRESET) while
 * Chromium traffic — login, renderer fetches — works fine. Main processes
 * inject Electron's net.fetch here as a rescue path: when the primary fetch
 * fails at the network layer, the request is retried once over the Chromium
 * stack. Renderers never inject one (their fetch already is Chromium's).
 */
import { PRODUCT_NAME } from '@genoffice/i18n'
import { freeLimitOf, isFreeTierModelRefusal } from './free-ai'

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export type AiProxyRoute = 'direct' | 'proxy'
export type AiProxyRouteResolver = (url: string) => AiProxyRoute

let rescueFetch: FetchLike | null = null
let proxyRouteResolver: AiProxyRouteResolver | null = null

export function setRescueFetch(fn: FetchLike | null): void {
  rescueFetch = fn
}

/**
 * Registers a route classifier (`'direct'` | `'proxy'`) used for failure
 * diagnostics so `@genoffice/ai-provider` stays decoupled from `undici` and
 * `@genoffice/electron-utils`.
 */
export function setAiProxyRouteResolver(resolver: AiProxyRouteResolver | null): void {
  proxyRouteResolver = resolver
}

const TIMEOUT_ERROR_NAMES: ReadonlySet<string> = new Set([
  'TimeoutError',
  'AiTimeoutError',
  'ConnectTimeoutError',
  'HeadersTimeoutError',
  'BodyTimeoutError',
])

const TIMEOUT_ERROR_CODES: ReadonlySet<string> = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'ERR_TIMED_OUT',
])

const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9_]{2,64}$/
const MESSAGE_ERROR_CODE_RE = new RegExp(
  '\\b(' +
    [
      'UND_ERR_[A-Z0-9_]{2,48}',
      'ERR_[A-Z0-9_]{2,48}',
      'ABORT_ERR',
      'ECONNRESET',
      'ECONNREFUSED',
      'ECONNABORTED',
      'ETIMEDOUT',
      'ENOTFOUND',
      'EAI_AGAIN',
      'EAI_NONAME',
      'EAI_FAIL',
      'ENETUNREACH',
      'ENETDOWN',
      'EHOSTUNREACH',
      'EHOSTDOWN',
      'EPIPE',
      'EPROTO',
      'EPROXY',
      'ECANCELED',
      'ESOCKETTIMEDOUT',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'UNABLE_TO_GET_ISSUER_CERT(?:_LOCALLY)?',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'CERT_HAS_EXPIRED',
      'CERT_NOT_YET_VALID',
      'CERT_UNTRUSTED',
      'CERT_REVOKED',
    ].join('|') +
    ')\\b',
)
const GENERIC_ERROR_NAMES: ReadonlySet<string> = new Set(['Error', 'TypeError', 'DOMException'])

function safeHostOf(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'unknown'
    return parsed.hostname || 'unknown'
  } catch {
    return 'unknown'
  }
}

function resolveProxyRoute(url: string): AiProxyRoute {
  if (!proxyRouteResolver) return 'direct'
  try {
    return proxyRouteResolver(url) === 'proxy' ? 'proxy' : 'direct'
  } catch {
    return 'direct'
  }
}

function inspectErrorChain(root: unknown): {
  code: string | undefined
  name: string | undefined
  messageCode: string | undefined
  timeout: boolean
} {
  let code: string | undefined
  let name: string | undefined
  let messageCode: string | undefined
  let timeout = false
  const seen = new Set<unknown>()
  let current: unknown = root
  for (let depth = 0; current && depth < 5; depth++) {
    if (typeof current === 'string') {
      const m = MESSAGE_ERROR_CODE_RE.exec(current)
      if (m && !messageCode) messageCode = m[1]
      break
    }
    if (typeof current !== 'object' || seen.has(current)) break
    seen.add(current)
    const e = current as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown }
    if (typeof e.code === 'string' && SAFE_ERROR_CODE_RE.test(e.code)) {
      if (!code) code = e.code
      if (TIMEOUT_ERROR_CODES.has(e.code)) timeout = true
    }
    if (typeof e.name === 'string' && SAFE_ERROR_CODE_RE.test(e.name)) {
      if (TIMEOUT_ERROR_NAMES.has(e.name)) timeout = true
      if (!name && !GENERIC_ERROR_NAMES.has(e.name)) name = e.name
    }
    if (typeof e.message === 'string') {
      const m = MESSAGE_ERROR_CODE_RE.exec(e.message)
      if (m) {
        if (!messageCode) messageCode = m[1]
        if (TIMEOUT_ERROR_CODES.has(m[1]!)) timeout = true
      }
    }
    current = e.cause
  }
  return { code, name, messageCode, timeout }
}

function logFetchFailure(
  url: string,
  error: unknown,
  signal: AbortSignal | null | undefined,
  retryingViaRescue: boolean,
): void {
  const host = safeHostOf(url)
  const route = resolveProxyRoute(url)
  const errInfo = inspectErrorChain(error)
  const reasonInfo = signal?.aborted ? inspectErrorChain(signal.reason) : undefined
  const kind: 'timeout' | 'network' =
    signal?.aborted || errInfo.timeout || reasonInfo?.timeout ? 'timeout' : 'network'
  const code =
    errInfo.code ??
    reasonInfo?.code ??
    reasonInfo?.name ??
    errInfo.name ??
    errInfo.messageCode ??
    reasonInfo?.messageCode ??
    (signal?.aborted ? 'ABORTED' : 'UNKNOWN')
  const suffix = retryingViaRescue ? ' retrying=rescue' : ''
  console.warn(
    `[ai-provider] fetch failed host=${host} route=${route} kind=${kind} code=${code}${suffix}`,
  )
}

/**
 * Node's fetch announces itself as a bare `node`, which gateways that watch
 * for anonymous automation treat as abusive traffic (OpenCode Go requires
 * clients to identify themselves and flags "broad" user agents). Main
 * processes refine the default with the app version.
 */
export const AI_DEFAULT_USER_AGENT = PRODUCT_NAME

let userAgent = AI_DEFAULT_USER_AGENT

export function setAiUserAgent(ua: string): void {
  userAgent = ua || AI_DEFAULT_USER_AGENT
}

/** protocols pass plain header records; keep that shape so callers can read the request back */
export function withUserAgent(init: RequestInit): RequestInit {
  const given = init.headers
  const headers: Record<string, string> = {}
  if (given instanceof Headers) given.forEach((value, name) => (headers[name] = value))
  else if (Array.isArray(given)) for (const [name, value] of given) headers[name] = value
  else Object.assign(headers, given)
  if (!Object.keys(headers).some((name) => name.toLowerCase() === 'user-agent')) {
    headers['User-Agent'] = userAgent
  }
  return { ...init, headers }
}

/**
 * A 403 with an HTML body is an edge block page (bot management, WAF), not an API
 * answer. Those edges score the Node network stack's TLS fingerprint differently
 * from Chromium's, so the rescue fetch (Electron net.fetch) often gets through.
 */
function isBlockPage(response: Response): boolean {
  return (
    response.status === 403 && (response.headers.get('content-type') || '').includes('text/html')
  )
}

/**
 * Waits before each new attempt after a transient refusal: a busy model (503,
 * 529) or a per-minute limit (429). Free tiers answer this way often (Gemini's
 * free tier refused most requests with 503 "high demand" on 2026-10-14), and a
 * request is resent only before any of its answer was read.
 */
const DEFAULT_TRANSIENT_RETRY_DELAYS_MS: readonly number[] = [2000, 5000]
let transientRetryDelays: readonly number[] = DEFAULT_TRANSIENT_RETRY_DELAYS_MS

/** Tests shorten or turn off the waits; null restores the default */
export function setAiTransientRetryDelays(delays: readonly number[] | null): void {
  transientRetryDelays = delays ?? DEFAULT_TRANSIENT_RETRY_DELAYS_MS
}

/** a Retry-After longer than this is not waited for: the failure is reported instead */
const MAX_RETRY_AFTER_MS = 20_000

function retryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get('retry-after')
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const at = Date.parse(raw)
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined
}

function wait(ms: number, signal: AbortSignal | null | undefined): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false)
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Whether a refusal is worth one more try: a busy answer, or a 429 that is not
 * today's free allowance being used up (that one lasts until the reset).
 */
async function isTransientRefusal(response: Response): Promise<boolean> {
  if (response.status === 503 || response.status === 529) return true
  if (response.status !== 429) return false
  try {
    const text = `HTTP 429: ${await response.clone().text()}`
    return !freeLimitOf(text) && !isFreeTierModelRefusal(text)
  } catch {
    return true
  }
}

/**
 * Why a request went out a second time. `failed`: the first try threw, and
 * whether it reached the service is unknown. `busy`: the service answered
 * 503, 529 or 429. `blocked`: an edge block page answered, so the service
 * itself never saw the first try.
 */
export type AiFetchResend = 'failed' | 'busy' | 'blocked'

/** For a caller whose request is good only once (a sign-in code): told before each resend */
export interface AiFetchWatch {
  onResend?: ((why: AiFetchResend) => void) | undefined
}

export async function aiFetch(
  url: string,
  rawInit: RequestInit,
  watch?: AiFetchWatch,
): Promise<Response> {
  const init = withUserAgent(rawInit)
  const signal = init.signal as AbortSignal | null | undefined
  let response = await fetchOnce(url, init, watch)
  const resendable = init.body == null || typeof init.body === 'string'
  for (const delay of transientRetryDelays) {
    if (!resendable || signal?.aborted || !(await isTransientRefusal(response))) break
    const after = retryAfterMs(response)
    if (after !== undefined && after > MAX_RETRY_AFTER_MS) break
    if (!(await wait(after ?? delay, signal))) break
    // the refused answer is dropped unread; only the last one reaches the caller
    void response.body?.cancel().catch(() => {})
    watch?.onResend?.('busy')
    response = await fetchOnce(url, init, watch)
  }
  return response
}

async function fetchOnce(url: string, init: RequestInit, watch?: AiFetchWatch): Promise<Response> {
  const signal = init.signal as AbortSignal | null | undefined
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (primaryError) {
    const canRescue = Boolean(rescueFetch && !signal?.aborted)
    logFetchFailure(url, primaryError, signal, canRescue)
    if (!canRescue || !rescueFetch) throw primaryError
    watch?.onResend?.('failed')
    try {
      return await rescueFetch(url, init)
    } catch {
      throw primaryError
    }
  }
  const resendable = init.body == null || typeof init.body === 'string'
  if (rescueFetch && resendable && !signal?.aborted && isBlockPage(response)) {
    console.warn(
      '[ai-provider] 403 block page from',
      new URL(url).host,
      '- retrying via rescue fetch',
    )
    watch?.onResend?.('blocked')
    try {
      const rescued = await rescueFetch(url, init)
      if (!isBlockPage(rescued)) return rescued
    } catch {
      // fall through to the primary response
    }
  }
  return response
}
