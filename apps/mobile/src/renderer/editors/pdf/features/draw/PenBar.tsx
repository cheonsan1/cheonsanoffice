// The pen bar (spec 3.8): while the [Pen] tool is on it takes the edit bar's place
// (apps/mobile/DESIGN.md, one bottom bar at a time): [Pen] [Shape] [Eraser], the color
// dot and the width line, and [Close]. [Shape] opens a small window over the bar with
// the four shapes; the color dot and the width line open one small window with the five
// colors, the four widths and the "draw with finger too" switch. Nothing here sits above
// the pages: the bar and its windows live in one dock after the pages in the stage column.
import { ChoiceGroup, EditBar, Swatch, SwitchRow, iconPx } from '../../../../ds'
import type { ReactNode, RefObject } from 'react'
import type { Params } from '@genoffice/i18n'
import type { IconProps } from '../../../../components/icons/svgIcon'
import { cssRgb, DRAW_COLORS } from '../../../../../../../pdf/src/renderer/DrawLayer'
import type { MobileStringKey } from '../../../../i18n/strings'
import { DRAW_WIDTHS, type DrawShapeTool, type DrawToolChoice, type Rgb } from './drawGeometry'
import {
  IconDrawArrow,
  IconDrawClose,
  IconDrawEllipse,
  IconDrawEraser,
  IconDrawInk,
  IconDrawLine,
  IconDrawRect,
  IconDrawShapes,
} from './icons'

/** The shapes of the [Shape] window, in its order. */
export type DrawShapeChoice = Exclude<DrawShapeTool, 'ink'>
export const DRAW_SHAPES: readonly DrawShapeChoice[] = ['rect', 'ellipse', 'line', 'arrow']

export const isShapeTool = (tool: DrawToolChoice): tool is DrawShapeChoice =>
  (DRAW_SHAPES as readonly string[]).includes(tool)

const SHAPE_ENTRIES: Readonly<
  Record<
    DrawShapeChoice,
    { readonly label: MobileStringKey; readonly Icon: (props: IconProps) => ReactNode }
  >
> = {
  rect: { label: 'pdfDrawRect', Icon: IconDrawRect },
  ellipse: { label: 'pdfDrawEllipse', Icon: IconDrawEllipse },
  line: { label: 'pdfDrawLine', Icon: IconDrawLine },
  arrow: { label: 'pdfDrawArrow', Icon: IconDrawArrow },
}

const COLOR_LABELS: Readonly<Record<string, MobileStringKey>> = {
  red: 'pdfDrawColorRed',
  yellow: 'pdfDrawColorYellow',
  green: 'pdfDrawColorGreen',
  blue: 'pdfDrawColorBlue',
  black: 'pdfDrawColorBlack',
}

const sameRgb = (a: Rgb, b: Rgb) => a.every((v, i) => v === b[i])

/** Which small window over the bar is open. */
export type PenPopover = 'shape' | 'style' | null

/** Shown height of a width sample, CSS px (document points, scaled like the old sheet). */
const widthSamplePx = (width: number) => Math.max(1, width * 1.5)

export interface PenBarProps {
  readonly t: (key: MobileStringKey, params?: Params) => string
  readonly tool: DrawToolChoice
  /** The shape last picked, drawn on [Shape]; null shows the generic shapes picture. */
  readonly lastShape: DrawShapeChoice | null
  readonly color: Rgb
  readonly width: number
  readonly fingerDraws: boolean
  readonly popover: PenPopover
  readonly dockRef: RefObject<HTMLDivElement | null>
  onTool(tool: DrawToolChoice): void
  onPopover(popover: PenPopover): void
  onColor(color: Rgb): void
  onWidth(width: number): void
  onFingerDraws(on: boolean): void
  onClose(): void
}

export function PenBar({
  t,
  tool,
  lastShape,
  color,
  width,
  fingerDraws,
  popover,
  dockRef,
  onTool,
  onPopover,
  onColor,
  onWidth,
  onFingerDraws,
  onClose,
}: PenBarProps) {
  const ShapeIcon = lastShape ? SHAPE_ENTRIES[lastShape].Icon : IconDrawShapes
  const colorItem = DRAW_COLORS.find((item) => sameRgb(item.rgb, color))
  const colorName = colorItem ? t(COLOR_LABELS[colorItem.name]!) : ''
  const widthName = t('pdfDrawWidthValue', { width })
  const toggle = (which: Exclude<PenPopover, null>) => onPopover(popover === which ? null : which)
  const styleOpen = popover === 'style'

  return (
    <div className="m-pdf-pen-dock" ref={dockRef}>
      {popover === 'shape' && (
        <div
          className="m-pdf-pen-pop m-pdf-pen-pop-shape"
          role="group"
          aria-label={t('pdfDrawShape')}
          data-testid="pdf-draw-shape-pop"
        >
          <ChoiceGroup
            label={t('pdfDrawShape')}
            tiles="quarters"
            value={isShapeTool(tool) ? tool : null}
            onChange={(shape) => onTool(shape)}
            options={DRAW_SHAPES.map((shape) => {
              const { label, Icon } = SHAPE_ENTRIES[shape]
              return {
                value: shape,
                label: t(label),
                icon: <Icon size={iconPx('m')} />,
                testId: `pdf-draw-shape-${shape}`,
              }
            })}
          />
        </div>
      )}
      {styleOpen && (
        <div
          className="m-pdf-pen-pop m-pdf-pen-pop-style"
          role="group"
          aria-label={t('pdfDrawSettings')}
          data-testid="pdf-draw-style-pop"
        >
          <span className="m-pdf-pen-pop-label">{t('pdfDrawColor')}</span>
          <div className="m-pdf-pen-colors" role="group" aria-label={t('pdfDrawColor')}>
            {DRAW_COLORS.map((item) => (
              <Swatch
                key={item.name}
                color={cssRgb(item.rgb)}
                label={t(COLOR_LABELS[item.name]!)}
                selected={sameRgb(item.rgb, color)}
                onSelect={() => onColor(item.rgb)}
              />
            ))}
          </div>
          <span className="m-pdf-pen-pop-label">{t('pdfDrawWidth')}</span>
          <ChoiceGroup
            label={t('pdfDrawWidth')}
            tiles="quarters"
            value={String(width)}
            onChange={(v) => onWidth(Number(v))}
            options={DRAW_WIDTHS.map((v) => ({
              value: String(v),
              ariaLabel: t('pdfDrawWidthValue', { width: v }),
              testId: `pdf-draw-width-${v}`,
              label: <span className="m-pdf-draw-width-bar" style={{ height: widthSamplePx(v) }} />,
            }))}
          />
          <SwitchRow
            title={t('pdfDrawFinger')}
            hint={t('pdfDrawFingerHint')}
            checked={fingerDraws}
            onChange={onFingerDraws}
            testId="pdf-draw-finger-switch"
          />
        </div>
      )}
      <EditBar
        label={t('pdfDrawBar')}
        testId="pdf-draw-bar"
        items={[
          {
            id: 'ink',
            kind: 'toggle',
            pressed: tool === 'ink',
            label: t('pdfDrawPen'),
            icon: <IconDrawInk size={iconPx('m')} />,
            showLabel: true,
            testId: 'pdf-draw-tool-ink',
            onPress: () => onTool('ink'),
          },
          {
            id: 'shape',
            kind: 'custom',
            content: (
              <button
                type="button"
                className="ds-edit-bar-btn ds-edit-bar-btn-text"
                aria-pressed={isShapeTool(tool)}
                aria-expanded={popover === 'shape'}
                title={t('pdfDrawShape')}
                onClick={() => toggle('shape')}
                data-testid="pdf-draw-tool-shape"
              >
                <ShapeIcon size={iconPx('m')} />
                <span className="ds-edit-bar-label">{t('pdfDrawShape')}</span>
              </button>
            ),
          },
          {
            id: 'eraser',
            kind: 'toggle',
            pressed: tool === 'eraser',
            label: t('pdfDrawEraser'),
            icon: <IconDrawEraser size={iconPx('m')} />,
            showLabel: true,
            testId: 'pdf-draw-tool-eraser',
            onPress: () => onTool('eraser'),
          },
          { id: 'sep', kind: 'separator' },
          {
            id: 'color',
            kind: 'custom',
            content: (
              <button
                type="button"
                className="ds-edit-bar-btn"
                aria-label={`${t('pdfDrawColor')}: ${colorName}`}
                title={t('pdfDrawColor')}
                aria-expanded={styleOpen}
                onClick={() => toggle('style')}
                data-testid="pdf-draw-color"
              >
                <span
                  className="m-pdf-draw-swatch-dot"
                  // document color, shown as it will be drawn
                  style={{ background: cssRgb(color) }}
                />
              </button>
            ),
          },
          {
            id: 'width',
            kind: 'custom',
            content: (
              <button
                type="button"
                className="ds-edit-bar-btn"
                aria-label={`${t('pdfDrawWidth')}: ${widthName}`}
                title={t('pdfDrawWidth')}
                aria-expanded={styleOpen}
                onClick={() => toggle('style')}
                data-testid="pdf-draw-width"
              >
                <span className="m-pdf-draw-width-bar" style={{ height: widthSamplePx(width) }} />
              </button>
            ),
          },
        ]}
        trailing={[
          {
            id: 'close',
            label: t('pdfDrawClose'),
            icon: <IconDrawClose size={iconPx('m')} />,
            testId: 'pdf-draw-close',
            onPress: onClose,
          },
        ]}
      />
    </div>
  )
}
