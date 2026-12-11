// The "draw" feature (spec 3.5, 3.8): [Pen] turns the drawing tool on and swaps the edit
// bar for the pen bar (PenBar.tsx); pages get a drawing layer; strokes become PC `addDrawing` ops and the eraser
// `removeDrawing` ops, written only through the frame's dispatch in edit mode.
//
// The eraser removes drawings that are not saved yet. Strokes and shapes already in
// the file stay: the PC save code can delete saved markups, notes and polygons only
// (`AnnotDeleteInput.subtype`), not saved Ink/Square/Circle/Line annotations.
import './draw.css'
import { useViewportLayout } from '../../../../shell/useViewportLayout'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DRAW_COLORS, type LocalDrawing } from '../../../../../../../pdf/src/renderer/DrawLayer'
import { STROKE_WIDTH } from '../../../../../../../pdf/src/renderer/view-config'
import type { DrawingInput } from '../../../../../../../pdf/src/shared/ipc'
import type { PdfFeatureChrome, PdfFeatureContext, PdfFeaturePage } from '../../edit/types'
import { DrawPageLayer } from './DrawPageLayer'
import { useBackLayer } from '../../../../shell/backStack'
import { isStrokeDrawing, type DrawToolChoice, type Rgb } from './drawGeometry'
import { isShapeTool, PenBar, type DrawShapeChoice, type PenPopover } from './PenBar'
import {
  createPenInputRouter,
  fingerDrawsWith,
  loadPenPrefs,
  savePenPrefs,
  type PenInputRouter,
  type PenPrefs,
} from '../../../shared/penInput'

const NO_DRAWINGS: readonly LocalDrawing[] = []

/** localStorage key: the "one finger draws, two fingers move" notice was shown (device only). */
export const PEN_FIRST_HINT_KEY = 'ieum.mobile.pdf.penFirstHint'

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

/** True the first time on this device; remembers that it was asked. */
function takeFirstHint(): boolean {
  const store = storage()
  try {
    if (!store || store.getItem(PEN_FIRST_HINT_KEY)) return false
    store.setItem(PEN_FIRST_HINT_KEY, '1')
    return true
  } catch {
    return false
  }
}

export function useDrawFeature(ctx: PdfFeatureContext): PdfFeatureChrome {
  const { editing, toolActive, edits, t } = ctx
  const { isTablet } = useViewportLayout()
  const active = editing && toolActive

  const [tool, setTool] = useState<DrawToolChoice>('ink')
  const [lastShape, setLastShape] = useState<DrawShapeChoice | null>(null)
  const [color, setColor] = useState<Rgb>(DRAW_COLORS[0]!.rgb)
  const [width, setWidth] = useState(STROKE_WIDTH)
  const [prefs, setPrefs] = useState<PenPrefs>(() => loadPenPrefs())
  // one pen/finger state machine for every page layer of this document
  const [router] = useState<PenInputRouter>(() =>
    createPenInputRouter({
      initial: prefs,
      onChange: (next) => {
        savePenPrefs(next)
        setPrefs(next)
      },
    }),
  )

  // the small window over the pen bar; closes on an outside press and on back
  const [popover, setPopover] = useState<PenPopover>(null)
  const dockRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!active) setPopover(null)
  }, [active])
  useBackLayer(active && popover !== null, () => setPopover(null))
  useEffect(() => {
    if (popover === null) return
    const outside = (e: PointerEvent) => {
      const dock = dockRef.current
      if (dock && e.target instanceof Node && dock.contains(e.target)) return
      setPopover(null)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [popover])

  // a pointer released or cancelled off every page layer must not stay "down"
  useEffect(() => {
    const release = (e: PointerEvent) => router.up(e.pointerId)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    return () => {
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
    }
  }, [router])

  // the latest context for pointer handlers that outlive a render
  const ctxRef = useRef(ctx)
  useLayoutEffect(() => {
    ctxRef.current = ctx
  })

  const onCommit = useCallback((pageIndex: number, input: DrawingInput) => {
    const current = ctxRef.current
    if (!current.editing || !current.toolActive) return
    // PC App `commitDrawing`: the layer's drawing with its page
    const plan = current.services.dispatch([{ op: 'addDrawing', drawing: { ...input, pageIndex } }])
    if (plan.failures.length > 0) current.services.showToast(current.t('pdfDrawRefused'))
  }, [])

  const onErase = useCallback((ids: string[], gestureKey: string) => {
    const current = ctxRef.current
    if (!current.editing || !current.toolActive) return
    const pending = new Set(current.services.getEdits().drawings.map((d) => d.id))
    const ops = ids.filter((id) => pending.has(id)).map((id) => ({ op: 'removeDrawing', id }))
    if (ops.length === 0) return
    const plan = current.services.dispatch(ops, { coalesceKey: gestureKey })
    if (plan.failures.length > 0) current.services.showToast(current.t('pdfDrawRefused'))
  }, [])

  const byPage = useMemo(() => {
    const map = new Map<number, LocalDrawing[]>()
    for (const d of edits.drawings) {
      if (!isStrokeDrawing(d)) continue
      const list = map.get(d.input.pageIndex)
      if (list) list.push(d)
      else map.set(d.input.pageIndex, [d])
    }
    return map
  }, [edits.drawings])

  const fingerDraws = fingerDrawsWith(prefs)
  const style = useMemo(() => ({ color, width }), [color, width])

  const chooseTool = (next: DrawToolChoice) => {
    setTool(next)
    setPopover(null)
    if (isShapeTool(next)) setLastShape(next)
    // the eraser cannot reach drawings already in the file; say so when it is chosen
    if (next === 'eraser') ctx.services.showToast(t('pdfDrawEraserHint'))
  }

  return {
    onToolPress: (on) => {
      if (!on) {
        setPopover(null)
        return
      }
      if (takeFirstHint()) ctx.services.showToast(t('pdfDrawFirstHint'))
    },
    // the pen bar takes the edit bar's place instead of stacking on it; a wide window
    // keeps its toolbar under the header, so hiding it there would move the pages
    ...(active
      ? {
          ...(isTablet ? {} : { hideDefaultEditToolbar: true }),
          stageExtras: (
            <PenBar
              t={t}
              tool={tool}
              lastShape={lastShape}
              color={color}
              width={width}
              fingerDraws={prefs.fingerDraws}
              popover={popover}
              dockRef={dockRef}
              onTool={chooseTool}
              onPopover={setPopover}
              onColor={setColor}
              onWidth={setWidth}
              onFingerDraws={(on) => router.setFingerDraws(on)}
              onClose={() => {
                setPopover(null)
                ctx.setActiveTool(null)
              }}
            />
          ),
        }
      : {}),
    renderPageOverlay: (page: PdfFeaturePage) => {
      const drawings = byPage.get(page.pageIndex) ?? NO_DRAWINGS
      // a page marked for deletion takes no new drawings (the PC op would refuse them)
      const pageActive = active && !edits.deleted.has(page.pageIndex)
      if (!pageActive && drawings.length === 0) return null
      return (
        <DrawPageLayer
          page={page}
          drawings={drawings}
          active={pageActive}
          tool={tool}
          style={style}
          fingerDraws={fingerDraws}
          router={router}
          onCommit={onCommit}
          onErase={onErase}
        />
      )
    },
  }
}
