/**
 * Shared wheel normalization and accumulation helpers for mobile editors and
 * readers (iPad Magic Keyboard trackpad, Bluetooth mice, and desktop preview).
 */

/** Standard CSS pixels per line when a browser emits `DOM_DELTA_LINE` (deltaMode = 1). */
export const WHEEL_LINE_PX = 40
/** Fallback viewport extent (px) when a browser emits `DOM_DELTA_PAGE` (deltaMode = 2). */
export const WHEEL_PAGE_FALLBACK_PX = 600

/** Default accumulated travel (px) required to turn a page or slide. */
export const WHEEL_TURN_THRESHOLD_PX = 48
/** Gap (ms) after which an unfinished small-delta trackpad gesture resets. */
export const WHEEL_IDLE_RESET_MS = 280
/** Minimum time (ms) after a turn before another turn can fire. */
export const WHEEL_TURN_COOLDOWN_MS = 280

export interface WheelDeltaLike {
  readonly deltaX: number
  readonly deltaY: number
  readonly deltaMode?: number
}

export interface WheelViewportSize {
  readonly width?: number
  readonly height?: number
}

/**
 * Converts a `WheelEvent`'s `(deltaX, deltaY)` into CSS pixels regardless of
 * `deltaMode` (`DOM_DELTA_PIXEL`, `DOM_DELTA_LINE`, or `DOM_DELTA_PAGE`).
 */
export function normalizeWheelDelta(
  event: WheelDeltaLike,
  viewport?: WheelViewportSize,
): { readonly dx: number; readonly dy: number } {
  const mode = event.deltaMode ?? 0
  if (mode === 1) {
    return { dx: event.deltaX * WHEEL_LINE_PX, dy: event.deltaY * WHEEL_LINE_PX }
  }
  if (mode === 2) {
    const w = viewport?.width && viewport.width > 0 ? viewport.width : WHEEL_PAGE_FALLBACK_PX
    const h = viewport?.height && viewport.height > 0 ? viewport.height : WHEEL_PAGE_FALLBACK_PX
    return { dx: event.deltaX * w, dy: event.deltaY * h }
  }
  return { dx: event.deltaX, dy: event.deltaY }
}

/**
 * Picks the dominant scroll delta for a page/slide-turning surface.
 * Vertical deltas always advance forward when positive; horizontal deltas invert in RTL.
 */
export function dominantTurnDelta(dx: number, dy: number, rtl = false): number {
  if (Math.abs(dy) >= Math.abs(dx)) return dy
  return rtl ? -dx : dx
}

export interface WheelTurnAccumulatorOptions {
  readonly threshold?: number
  readonly idleResetMs?: number
  readonly cooldownMs?: number
}

export interface WheelTurnAccumulator {
  /** Feeds one normalized pixel delta at timestamp `nowMs`. Returns +1 / -1 on turn, else 0. */
  feed(deltaPx: number, nowMs: number): -1 | 0 | 1
  /** Clears accumulated travel while optionally keeping the post-turn cooldown active. */
  reset(options?: { readonly keepCooldown?: boolean }): void
}

/**
 * Accumulates small high-frequency trackpad wheel deltas (e.g. 2-4 px every 16 ms)
 * into clean discrete page/slide turns while keeping single-notch mouse wheels
 * (`~100 px`) responsive in one event.
 *
 * - Resets accumulated travel after an idle gap or immediate direction reversal.
 * - Uses a sliding post-turn cooldown (`cooldownMs`): any wheel event arriving
 *   during cooldown restarts the quiet timer so long iPadOS trackpad inertia
 *   tails (0.5-1.5 s) turn at most one page until the stream stays quiet.
 */
export function createWheelTurnAccumulator(
  options: WheelTurnAccumulatorOptions = {},
): WheelTurnAccumulator {
  const threshold = options.threshold ?? WHEEL_TURN_THRESHOLD_PX
  const idleResetMs = options.idleResetMs ?? WHEEL_IDLE_RESET_MS
  const cooldownMs = options.cooldownMs ?? WHEEL_TURN_COOLDOWN_MS

  let sum = 0
  let lastEventAt = -Infinity
  let cooling = false

  return {
    feed(deltaPx: number, nowMs: number): -1 | 0 | 1 {
      if (!Number.isFinite(deltaPx) || deltaPx === 0) return 0
      const gap = nowMs - lastEventAt
      lastEventAt = nowMs

      if (cooling) {
        if (gap < cooldownMs) return 0
        cooling = false
        sum = 0
      } else if (gap > idleResetMs) {
        sum = 0
      }

      // Direction reversal drops residual travel in the opposite direction immediately.
      if (sum !== 0 && Math.sign(deltaPx) !== Math.sign(sum)) {
        sum = 0
      }

      sum += deltaPx
      if (Math.abs(sum) < threshold) return 0

      const step: -1 | 1 = sum > 0 ? 1 : -1
      sum = 0
      cooling = true
      return step
    },
    reset(resetOptions) {
      sum = 0
      if (!resetOptions?.keepCooldown) {
        cooling = false
        lastEventAt = -Infinity
      }
    },
  }
}

export interface FractionalScroller {
  /**
   * Applies a (possibly sub-pixel) scroll delta to `target`, preserving fractional
   * remainders so integer-quantized `scrollTop`/`scrollLeft` (as in WebKit) never
   * drops small trackpad deltas to 0.
   */
  scrollBy(target: { scrollLeft: number; scrollTop: number }, dx: number, dy: number): boolean
  reset(): void
}

export function createFractionalScroller(): FractionalScroller {
  let remX = 0
  let remY = 0
  let lastX: number | null = null
  let lastY: number | null = null

  return {
    scrollBy(target, dx, dy) {
      if (!Number.isFinite(dx) && !Number.isFinite(dy)) return false
      const curX = target.scrollLeft
      const curY = target.scrollTop
      // Clear stale remainders if the container was scrolled externally.
      if (lastX !== null && Math.abs(curX - lastX) > 1) remX = 0
      if (lastY !== null && Math.abs(curY - lastY) > 1) remY = 0

      const totalX = (Number.isFinite(dx) ? dx : 0) + remX
      const totalY = (Number.isFinite(dy) ? dy : 0) + remY
      const applyX = Math.trunc(totalX)
      const applyY = Math.trunc(totalY)
      remX = totalX - applyX
      remY = totalY - applyY

      if (applyX !== 0) target.scrollLeft = curX + applyX
      if (applyY !== 0) target.scrollTop = curY + applyY

      const nextX = target.scrollLeft
      const nextY = target.scrollTop
      // Drop remainder against a scroll boundary so reversing direction does not lag.
      if (applyX !== 0 && nextX === curX) remX = 0
      if (applyY !== 0 && nextY === curY) remY = 0
      lastX = nextX
      lastY = nextY
      return nextX !== curX || nextY !== curY
    },
    reset() {
      remX = 0
      remY = 0
      lastX = null
      lastY = null
    },
  }
}

/**
 * Lets the browser/WKWebView handle plain wheel scrolling natively (preserving sub-pixel
 * trackpad accumulation and native momentum) by stopping propagation before a bubble-phase
 * library listener (such as rhwp-studio's `onWheel`) can call `preventDefault()` and write
 * quantized `scrollTop` directly. Ctrl/Meta/Shift+wheel still passes through for zoom and
 * horizontal shortcuts.
 */
export function attachNativeWheelBypass(surface: HTMLElement): () => void {
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return
    event.stopImmediatePropagation()
  }
  surface.addEventListener('wheel', onWheel, { capture: true, passive: true })
  return () => {
    surface.removeEventListener('wheel', onWheel, { capture: true })
  }
}

/**
 * Forwards trackpad and mouse wheel events from an overlay layer (such as the HTML edit
 * parent hit layer on iOS WKWebView) into the underlying scroller with `deltaMode`
 * normalization and fractional sub-pixel accumulation.
 */
export function attachForwardedWheelScroll(
  hitLayer: HTMLElement,
  getScroller: () => { scrollLeft: number; scrollTop: number } | null,
  onScrolled?: () => void,
): () => void {
  const scrollerAcc = createFractionalScroller()
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) return
    const scroller = getScroller()
    if (!scroller) return
    const { dx, dy } = normalizeWheelDelta(event, {
      width: hitLayer.clientWidth,
      height: hitLayer.clientHeight,
    })
    if (dx === 0 && dy === 0) return
    event.preventDefault()
    scrollerAcc.scrollBy(scroller, dx, dy)
    onScrolled?.()
  }
  hitLayer.addEventListener('wheel', onWheel, { passive: false })
  return () => {
    hitLayer.removeEventListener('wheel', onWheel)
  }
}

/**
 * Normalizes non-pixel (`DOM_DELTA_LINE` / `DOM_DELTA_PAGE`) plain wheel pan events on a
 * canvas container whose library only consumes raw `deltaX`/`deltaY` (such as mind-elixir).
 * Pixel-mode trackpad/mouse pan and Ctrl/Meta zoom pass through untouched.
 */
export function attachLineModeWheelPan(
  container: HTMLElement,
  move: (dx: number, dy: number) => void,
): () => void {
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey || event.deltaMode === 0) return
    const { dx, dy } = normalizeWheelDelta(event, {
      width: container.clientWidth,
      height: container.clientHeight,
    })
    if (dx === 0 && dy === 0) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.shiftKey && dx === 0) {
      move(-dy, 0)
    } else {
      move(-dx, -dy)
    }
  }
  container.addEventListener('wheel', onWheel, { capture: true, passive: false })
  return () => {
    container.removeEventListener('wheel', onWheel, { capture: true })
  }
}
