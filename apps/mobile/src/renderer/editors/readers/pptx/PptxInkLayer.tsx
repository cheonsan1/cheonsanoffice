// Interactive SVG ink overlay for one PPTX slide. Lives inside `.mobile-pptx-zoom` over
// `<PptxSlide>` and converts pointer coordinates into 1280px PC slide coordinates so strokes
// rasterized by PC `apps/slides/src/renderer/ink.ts` align at any screen size or zoom level.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { RenderSlide } from '@genoffice/pptx-render'
import {
  HIGHLIGHTER_ALPHA,
  inkNodeHitTest,
  inkNodesOf,
  rasterizeStroke,
  strokePathD,
  type InkPoint,
  type InkRaster,
  type InkStroke,
} from '../../../../../../slides/src/renderer/ink'
import type { PenInputRouter } from '../../shared/penInput'
import { PPTX_RENDER_WIDTH_PX } from './pptxDocument'
import type { PptxInkTool } from './PptxInkSheet'

/** Eraser hit radius in CSS px: fingertips are wider than stylus or mouse pointers. */
const ERASE_TOLERANCE_TOUCH = 14
const ERASE_TOLERANCE_PRECISE = 8
/** Minimum distance (1280px slide coords) between consecutive recorded stroke points. */
const MIN_POINT_STEP = 0.8

type Gesture =
  | {
      readonly kind: 'stroke'
      readonly pointerId: number
      readonly pointerType: string
      readonly tool: 'pen' | 'highlighter'
      readonly color: string
      readonly width: number
      readonly points: InkPoint[]
    }
  | {
      readonly kind: 'erase'
      readonly pointerId: number
      readonly pointerType: string
      readonly key: string
      readonly cssTolerance: number
      readonly removed: Set<string>
    }

let eraseSeq = 0

export interface PptxInkLayerProps {
  readonly slide: RenderSlide | null
  readonly slideIndex: number
  readonly aspect: number
  readonly active: boolean
  readonly tool: PptxInkTool
  readonly color: string
  readonly width: number
  readonly fingerDraws: boolean
  readonly router: PenInputRouter
  readonly zooming?: boolean
  readonly ariaLabel: string
  readonly onStrokeStart?: () => void
  readonly onCommit: (slideIndex: number, raster: InkRaster) => void
  readonly onErase: (slideIndex: number, elementIds: readonly string[], coalesceKey: string) => void
}

export function PptxInkLayer({
  slide,
  slideIndex,
  aspect,
  active,
  tool,
  color,
  width,
  fingerDraws,
  router,
  zooming = false,
  ariaLabel,
  onStrokeStart,
  onCommit,
  onErase,
}: PptxInkLayerProps) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const [live, setLive] = useState<InkStroke | null>(null)
  const slideRef = useRef(slide)
  slideRef.current = slide

  const viewHeight = PPTX_RENDER_WIDTH_PX * aspect

  const cancelGesture = () => {
    const prev = gestureRef.current
    gestureRef.current = null
    setLive(null)
    if (prev && svgRef.current?.hasPointerCapture?.(prev.pointerId)) {
      try {
        svgRef.current.releasePointerCapture(prev.pointerId)
      } catch {
        // already released
      }
    }
  }

  // Drop any half-made stroke when the tool turns off, the slide changes, or a pinch begins
  useEffect(() => {
    if (!active || zooming) cancelGesture()
  }, [active, slideIndex, zooming])

  useEffect(() => {
    cancelGesture()
  }, [slideIndex])

  // While a stylus is touching, block palm touchstart events from starting zoom/swipe
  useEffect(() => {
    const el = svgRef.current
    if (!el || !active) return
    const onTouchStart = (e: TouchEvent) => {
      const stylus = [...(e.changedTouches ?? [])].some(
        (touch) => (touch as Touch & { touchType?: string }).touchType === 'stylus',
      )
      if (!stylus && !router.penDown()) return
      e.preventDefault()
      e.stopPropagation()
    }
    el.addEventListener('touchstart', onTouchStart, { passive: false })
    return () => el.removeEventListener('touchstart', onTouchStart)
  }, [active, router])

  const toSlidePoint = (clientX: number, clientY: number): { pt: InkPoint; scale: number } => {
    const rect = svgRef.current!.getBoundingClientRect()
    const scaleX = rect.width > 0 ? PPTX_RENDER_WIDTH_PX / rect.width : 1
    const scaleY = rect.height > 0 ? viewHeight / rect.height : scaleX
    return {
      pt: {
        x: Math.max(0, Math.min(PPTX_RENDER_WIDTH_PX, (clientX - rect.left) * scaleX)),
        y: Math.max(0, Math.min(viewHeight, (clientY - rect.top) * scaleY)),
      },
      scale: scaleX,
    }
  }

  const eraseAt = (
    gesture: Extract<Gesture, { kind: 'erase' }>,
    clientX: number,
    clientY: number,
  ) => {
    const currentSlide = slideRef.current
    if (!currentSlide) return
    const { pt, scale } = toSlidePoint(clientX, clientY)
    const threshold = gesture.cssTolerance * scale
    const hitIds: string[] = []
    for (const entry of inkNodesOf(currentSlide)) {
      const id = entry.node.sourceId
      if (!id || gesture.removed.has(id)) continue
      if (inkNodeHitTest(entry, pt, threshold)) {
        gesture.removed.add(id)
        hitIds.push(id)
      }
    }
    if (hitIds.length > 0) onErase(slideIndex, hitIds, gesture.key)
  }

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!active) return
    if (e.pointerType !== 'touch' && e.button !== 0) return
    const decision = router.down(e.pointerId, e.pointerType)
    if (decision.abortLive) cancelGesture()
    if (decision.route === 'pass') return
    e.preventDefault()
    if (decision.route === 'block') {
      e.stopPropagation()
      return
    }
    if (gestureRef.current !== null) return
    // Keep non-touch (pen/mouse) isolated from SlideStage; allow touch to bubble so a second
    // finger can still engage SlideStage's two-finger pinch/pan while fingerDraws is on.
    if (e.pointerType !== 'touch' || !fingerDraws) {
      e.stopPropagation()
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    onStrokeStart?.()

    if (tool === 'eraser') {
      eraseSeq += 1
      const gesture: Gesture = {
        kind: 'erase',
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        key: `pptx-ink-erase-${eraseSeq}`,
        cssTolerance: e.pointerType === 'touch' ? ERASE_TOLERANCE_TOUCH : ERASE_TOLERANCE_PRECISE,
        removed: new Set(),
      }
      gestureRef.current = gesture
      eraseAt(gesture, e.clientX, e.clientY)
      return
    }

    const { pt } = toSlidePoint(e.clientX, e.clientY)
    const points: InkPoint[] = [pt]
    gestureRef.current = {
      kind: 'stroke',
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      tool,
      color,
      width,
      points,
    }
    setLive({ tool, color, width, points: [...points] })
  }

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== e.pointerId) return
    if (gesture.pointerType !== 'touch') e.stopPropagation()
    // Collect high-frequency stylus/touch samples between animation frames
    const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? []
    const events = coalesced.length > 0 ? coalesced : [e.nativeEvent]
    if (gesture.kind === 'erase') {
      for (const ev of events) eraseAt(gesture, ev.clientX, ev.clientY)
      return
    }
    let appended = false
    for (const ev of events) {
      const { pt } = toSlidePoint(ev.clientX, ev.clientY)
      const prev = gesture.points[gesture.points.length - 1]!
      if (Math.hypot(pt.x - prev.x, pt.y - prev.y) >= MIN_POINT_STEP) {
        gesture.points.push(pt)
        appended = true
      }
    }
    if (appended) {
      setLive({
        tool: gesture.tool,
        color: gesture.color,
        width: gesture.width,
        points: [...gesture.points],
      })
    }
  }

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    router.up(e.pointerId)
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== e.pointerId) return
    if (gesture.pointerType !== 'touch') e.stopPropagation()
    cancelGesture()
    if (gesture.kind === 'stroke' && gesture.points.length > 0) {
      const stroke: InkStroke = {
        tool: gesture.tool,
        color: gesture.color,
        width: gesture.width,
        points: gesture.points,
      }
      onCommit(slideIndex, rasterizeStroke(stroke))
    }
  }

  const onPointerCancel = (e: ReactPointerEvent<SVGSVGElement>) => {
    router.up(e.pointerId)
    if (gestureRef.current?.pointerId === e.pointerId) cancelGesture()
  }

  return (
    <svg
      ref={svgRef}
      className="mobile-pptx-ink-layer"
      viewBox={`0 0 ${PPTX_RENDER_WIDTH_PX} ${viewHeight}`}
      preserveAspectRatio="none"
      aria-label={ariaLabel}
      data-active={active ? 'true' : undefined}
      data-tool={active ? tool : undefined}
      data-testid="pptx-ink-layer"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {live && (
        <path
          d={strokePathD(live.points)}
          fill="none"
          stroke={`#${live.color}`}
          strokeWidth={live.width}
          strokeOpacity={live.tool === 'highlighter' ? HIGHLIGHTER_ALPHA : 1}
          strokeLinecap="round"
          strokeLinejoin="round"
          data-testid="pptx-ink-live-stroke"
        />
      )}
    </svg>
  )
}
