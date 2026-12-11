/**
 * Review & output configuration screen for scanned or imported pages (design doc 3.2, 3.3).
 *
 * Compact windows show a horizontal thumbnail strip so pages, filename, output format,
 * and OCR toggle stay visible together; medium/expanded tablet windows show a 4-column grid.
 */
import {
  ScanCameraIcon,
  ScanDeleteIcon,
  ScanMoveNextIcon,
  ScanMovePrevIcon,
  ScanPhotoIcon,
  ScanRotateIcon,
} from '../../components/icons/scan'
import {
  Button,
  ChoiceGroup,
  IconButton,
  InlineNotice,
  StickyActions,
  SwitchRow,
  iconPx,
  type ChoiceOption,
} from '../../ds'
import { useMobileLocale, type MobileStringKey } from '../../i18n'
import type { ScanOutputFormat, ScanReviewPage } from './scanEngine'

export interface ScanReviewStepProps {
  readonly pages: readonly ScanReviewPage[]
  readonly selectedIndex: number
  readonly fileName: string
  readonly format: ScanOutputFormat
  readonly ocrEnabled: boolean
  /** False when OCR is unavailable on the device or ML Kit was explicitly bypassed. */
  readonly ocrAllowed: boolean
  /** True on iOS 15 where Vision only supports English/numbers (owner decision 3). */
  readonly ios15LatinOnly: boolean
  /** True when the user bypassed ML Kit from the Android first-use notice sheet. */
  readonly mlKitBypassed: boolean
  /** True when the OS document scanner can be launched again for [Scan more]. */
  readonly canScanMore: boolean
  readonly errorKey: MobileStringKey | null
  readonly onSelectPage: (index: number) => void
  readonly onMovePage: (from: number, to: number) => void
  readonly onRotatePage: (index: number) => void
  readonly onDeletePage: (index: number) => void
  readonly onScanMore: () => void
  readonly onImportPhotos: () => void
  readonly onChangeFileName: (name: string) => void
  readonly onChangeFormat: (format: ScanOutputFormat) => void
  readonly onChangeOcr: (enabled: boolean) => void
  readonly onCancel: () => void
  readonly onCreate: () => void
}

export function ScanReviewStep({
  pages,
  selectedIndex,
  fileName,
  format,
  ocrEnabled,
  ocrAllowed,
  ios15LatinOnly,
  mlKitBypassed,
  canScanMore,
  errorKey,
  onSelectPage,
  onMovePage,
  onRotatePage,
  onDeletePage,
  onScanMore,
  onImportPhotos,
  onChangeFileName,
  onChangeFormat,
  onChangeOcr,
  onCancel,
  onCreate,
}: ScanReviewStepProps) {
  const { t } = useMobileLocale()
  const safeIdx = Math.max(0, Math.min(selectedIndex, pages.length - 1))
  const hasPages = pages.length > 0

  const formatOptions: readonly ChoiceOption<ScanOutputFormat>[] = [
    { value: 'pdf', label: t('scanFormatPdf'), testId: 'scan-format-pdf' },
    { value: 'jpeg', label: t('scanFormatJpeg'), testId: 'scan-format-jpeg' },
    {
      value: 'txt',
      label: t('scanFormatTxt'),
      disabled: !ocrAllowed,
      testId: 'scan-format-txt',
    },
    {
      value: 'md',
      label: t('scanFormatMd'),
      disabled: !ocrAllowed,
      testId: 'scan-format-md',
    },
  ]

  const ocrSwitchChecked =
    format === 'jpeg'
      ? false
      : format === 'txt' || format === 'md'
        ? true
        : ocrAllowed && ocrEnabled
  const ocrSwitchDisabled = !ocrAllowed || format === 'jpeg' || format === 'txt' || format === 'md'

  let ocrHint: string
  if (!ocrAllowed) {
    ocrHint = t(mlKitBypassed ? 'scanOcrHintMlKitSkipped' : 'scanOcrHintJpeg')
  } else if (format === 'jpeg') {
    ocrHint = t('scanOcrHintJpeg')
  } else if (format === 'txt' || format === 'md') {
    ocrHint = ios15LatinOnly ? t('scanOcrHintIos15') : t('scanOcrHintRequired')
  } else if (ios15LatinOnly) {
    ocrHint = t('scanOcrHintIos15')
  } else {
    ocrHint = t('scanOcrHintPdf')
  }

  return (
    <div className="scan-review" data-testid="scan-review-step">
      <section
        className="scan-pages-section"
        aria-label={t('scanPagesHeading', { n: pages.length })}
      >
        <div className="scan-pages-header">
          <h2 className="mobile-section-title">{t('scanPagesHeading', { n: pages.length })}</h2>
          <div className="scan-pages-add-actions">
            {canScanMore && (
              <Button
                variant="secondary"
                icon={<ScanCameraIcon size={iconPx('s')} />}
                onClick={onScanMore}
                data-testid="scan-add-more"
              >
                {t('scanAddMore')}
              </Button>
            )}
            <Button
              variant="ghost"
              icon={<ScanPhotoIcon size={iconPx('s')} />}
              onClick={onImportPhotos}
              data-testid="scan-add-photos"
            >
              {t('scanAddPhotos')}
            </Button>
          </div>
        </div>

        <ul className="scan-thumb-list" data-testid="scan-thumb-list">
          {pages.map((page, index) => {
            const isSelected = index === safeIdx
            const pageNo = index + 1
            return (
              <li key={page.id} className="scan-thumb-item">
                <button
                  type="button"
                  className="scan-thumb-btn"
                  aria-current={isSelected ? 'true' : undefined}
                  aria-label={t(isSelected ? 'scanPageSelected' : 'scanPageLabel', { n: pageNo })}
                  onClick={() => onSelectPage(index)}
                  data-testid={`scan-thumb-${index}`}
                >
                  <span className="scan-thumb-frame">
                    {page.thumbBase64 ? (
                      <img
                        src={`data:image/jpeg;base64,${page.thumbBase64}`}
                        alt=""
                        className="scan-thumb-img"
                        data-rot={page.rotation}
                      />
                    ) : (
                      <span className="scan-thumb-placeholder" aria-hidden="true">
                        {pageNo}
                      </span>
                    )}
                  </span>
                  <span className="scan-thumb-caption">{t('scanPageLabel', { n: pageNo })}</span>
                </button>
              </li>
            )
          })}
        </ul>

        {hasPages && (
          <div className="scan-page-toolbar" data-testid="scan-page-toolbar">
            <IconButton
              label={t('scanMovePrev')}
              disabled={safeIdx <= 0}
              onClick={() => onMovePage(safeIdx, safeIdx - 1)}
              icon={<ScanMovePrevIcon size={iconPx('m')} />}
              data-testid="scan-page-move-prev"
            />
            <IconButton
              label={t('scanMoveNext')}
              disabled={safeIdx >= pages.length - 1}
              onClick={() => onMovePage(safeIdx, safeIdx + 1)}
              icon={<ScanMoveNextIcon size={iconPx('m')} />}
              data-testid="scan-page-move-next"
            />
            <IconButton
              label={t('scanRotatePage')}
              onClick={() => onRotatePage(safeIdx)}
              icon={<ScanRotateIcon size={iconPx('m')} />}
              data-testid="scan-page-rotate"
            />
            <IconButton
              label={t('scanDeletePage')}
              onClick={() => onDeletePage(safeIdx)}
              icon={<ScanDeleteIcon size={iconPx('m')} />}
              data-testid="scan-page-delete"
            />
          </div>
        )}
      </section>

      <section className="scan-options-section">
        <div className="scan-field">
          <label htmlFor="scan-file-name-input" className="scan-field-label">
            {t('scanFileNameLabel')}
          </label>
          <input
            id="scan-file-name-input"
            type="text"
            className="mobile-input scan-filename-input"
            value={fileName}
            onChange={(e) => onChangeFileName(e.target.value)}
            data-testid="scan-filename-input"
          />
        </div>

        <div className="scan-field">
          <span className="scan-field-label">{t('scanFormatLabel')}</span>
          <ChoiceGroup
            label={t('scanFormatLabel')}
            options={formatOptions}
            value={format}
            onChange={onChangeFormat}
            layout="grid"
            tiles="normal"
            testId="scan-format-group"
          />
        </div>

        <div className="mobile-set-card">
          <SwitchRow
            title={t('scanOcrTitle')}
            hint={ocrHint}
            checked={ocrSwitchChecked}
            disabled={ocrSwitchDisabled}
            onChange={onChangeOcr}
            testId="scan-ocr-switch"
          />
        </div>

        {errorKey && (
          <InlineNotice tone="warning" message={t(errorKey)} testId="scan-review-error" />
        )}
      </section>

      <StickyActions testId="scan-review-actions">
        <Button variant="secondary" onClick={onCancel} data-testid="scan-review-cancel">
          {t('scanNoticeCancel')}
        </Button>
        <Button
          variant="primary"
          disabled={!hasPages}
          onClick={onCreate}
          data-testid="scan-review-create"
        >
          {t('scanCreate')}
        </Button>
      </StickyActions>
    </div>
  )
}
