// The highlighter bar (spec 3.2): it takes the edit bar's place at the bottom while the
// highlighter tool is on. Four pen slots on the left (each a markup type and a palette
// color, drawn so the type shows), then [Memo], and [Close] at the end. Pressing the
// chosen slot again opens a small window right above the bar to change its type and
// color; a press outside it or Back closes it. The bar keeps one height in every state
// and nothing of it sits over the pages (invariant I1).
import { useEffect, useRef } from 'react'
import { ChoiceGroup, EditBar, Swatch, iconPx, type EditBarItem } from '../../../../ds'
import { MARKUP_PALETTE } from '../../../../../../../pdf/src/renderer/annotations'
import { sameColor } from '../../../../../../../pdf/src/renderer/selection-colors'
import type { MarkupType } from '../../../../../../../pdf/src/shared/ipc'
import type { MobileStringKey } from '../../../../i18n/strings'
import { useBackLayer } from '../../../../shell/backStack'
import type { PdfFeatureContext } from '../../edit/types'
import { IconAnnotClose, IconAnnotNote } from './icons'
import type { PenSlot } from './penSlots'

export const MARKUP_LABEL: Readonly<Record<MarkupType, MobileStringKey>> = {
  highlight: 'pdfAnnotHighlight',
  underline: 'pdfAnnotUnderline',
  squiggly: 'pdfAnnotSquiggly',
  strikeout: 'pdfAnnotStrikeout',
}

const KINDS: readonly MarkupType[] = ['highlight', 'underline', 'squiggly', 'strikeout']

/** A markup color as CSS (a document color, not a theme color). */
export const cssRgb = (c: readonly number[]): string =>
  `rgb(${c.map((v) => Math.round(v * 255)).join(', ')})`

/** The look of a slot: a color bar for a highlight, a sample letter marked for the rest. */
export function SlotGlyph(props: {
  readonly kind: MarkupType
  readonly color: readonly number[]
  readonly sample: string
}) {
  const color = cssRgb(props.color)
  if (props.kind === 'highlight') {
    return (
      <span className="m-pdf-annot-glyph" data-kind="highlight" aria-hidden="true">
        <span className="m-pdf-annot-glyph-bar" style={{ background: color }} />
      </span>
    )
  }
  return (
    <span className="m-pdf-annot-glyph" data-kind={props.kind} aria-hidden="true">
      <span className="m-pdf-annot-glyph-text">{props.sample}</span>
      {props.kind === 'squiggly' ? (
        <svg className="m-pdf-annot-glyph-wave" viewBox="0 0 24 6" preserveAspectRatio="none">
          <path d="M1 4.5c2.5-3 4.5-3 7 0s4.5 3 7 0 4.5-3 7 0" fill="none" stroke={color} />
        </svg>
      ) : (
        <span className="m-pdf-annot-glyph-line" style={{ background: color }} />
      )}
    </span>
  )
}

export interface HighlighterBarProps {
  readonly t: PdfFeatureContext['t']
  readonly slots: readonly PenSlot[]
  readonly selected: number
  readonly editorOpen: boolean
  readonly memoArmed: boolean
  readonly onSlotPress: (index: number) => void
  readonly onSlotChange: (index: number, slot: PenSlot) => void
  readonly onEditorClose: () => void
  readonly onMemoPress: () => void
  readonly onClose: () => void
}

export function HighlighterBar(props: HighlighterBarProps) {
  const { t, slots, selected, editorOpen, memoArmed } = props
  const rootRef = useRef<HTMLDivElement>(null)
  const closeEditor = useRef(props.onEditorClose)
  closeEditor.current = props.onEditorClose

  // a press anywhere outside the bar and its window closes the window; the bar's own
  // buttons decide for themselves
  useEffect(() => {
    if (!editorOpen) return
    const onPointerDown = (e: PointerEvent | MouseEvent) => {
      const root = rootRef.current
      if (root && e.target instanceof Node && root.contains(e.target)) return
      closeEditor.current()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [editorOpen])
  useBackLayer(editorOpen, () => closeEditor.current())

  const sample = t('pdfAnnotSlotSample')
  const slotItems = slots.map((slot, i): EditBarItem => ({
    id: `slot-${i}`,
    kind: 'toggle',
    pressed: i === selected,
    label: t('pdfAnnotSlot', { n: i + 1, kind: t(MARKUP_LABEL[slot.kind]) }),
    icon: <SlotGlyph kind={slot.kind} color={slot.color} sample={sample} />,
    onPress: () => props.onSlotPress(i),
    testId: `pdf-annot-slot-${i}`,
  }))
  const items: EditBarItem[] = [
    ...slotItems,
    { id: 'sep', kind: 'separator' },
    {
      id: 'memo',
      kind: 'toggle',
      pressed: memoArmed,
      label: t('pdfAnnotMemo'),
      showLabel: true,
      icon: <IconAnnotNote size={iconPx('m')} />,
      onPress: props.onMemoPress,
      testId: 'pdf-annot-memo',
    },
  ]
  const trailing: EditBarItem[] = [
    {
      id: 'close',
      label: t('pdfAnnotCloseBar'),
      icon: <IconAnnotClose size={iconPx('m')} />,
      onPress: props.onClose,
      testId: 'pdf-annot-close',
    },
  ]

  const current = slots[selected]
  return (
    <div ref={rootRef} className="m-pdf-annot-bar" data-testid="pdf-annot-bar">
      {editorOpen && current && (
        <div
          className="m-pdf-annot-slot-editor"
          role="group"
          aria-label={t('pdfAnnotSlotEditor', { n: selected + 1 })}
          data-testid="pdf-annot-slot-popover"
        >
          <p className="m-pdf-annot-slot-label">{t('pdfAnnotSlotKind')}</p>
          <ChoiceGroup
            layout="grid"
            tiles="quarters"
            label={t('pdfAnnotSlotKind')}
            value={current.kind}
            onChange={(kind) => props.onSlotChange(selected, { kind, color: current.color })}
            options={KINDS.map((kind) => ({
              value: kind,
              label: <span className="m-pdf-annot-slot-kind-name">{t(MARKUP_LABEL[kind])}</span>,
              ariaLabel: t(MARKUP_LABEL[kind]),
              icon: <SlotGlyph kind={kind} color={current.color} sample={sample} />,
              testId: `pdf-annot-kind-${kind}`,
            }))}
          />
          <p className="m-pdf-annot-slot-label">{t('pdfAnnotSlotColor')}</p>
          <div className="m-pdf-annot-slot-colors" role="group" aria-label={t('pdfAnnotSlotColor')}>
            {MARKUP_PALETTE.map((p, i) => (
              <Swatch
                key={p.hex}
                color={p.hex}
                label={t('pdfAnnotColor', { n: i + 1 })}
                selected={sameColor(current.color, p.color)}
                onSelect={() =>
                  props.onSlotChange(selected, { kind: current.kind, color: [...p.color] })
                }
                testId={`pdf-annot-color-${i}`}
              />
            ))}
          </div>
        </div>
      )}
      <EditBar label={t('pdfEditHighlighter')} items={items} trailing={trailing} />
    </div>
  )
}
