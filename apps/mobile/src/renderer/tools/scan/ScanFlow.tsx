/**
 * Full-screen Document Scan layer (mobile v2 track V2, design doc 3.2).
 *
 * Orchestrates capability check -> optional Android first-use ML Kit notice -> OS document
 * scanner (or photo import fallback) -> review & output options -> processing (on-device OCR
 * + PDF/JPEG/text creation with screen kept awake) -> result sheet, with every layer wired to
 * `useBackLayer` and immediate temporary-session cleanup on close.
 */
import {
  checkScanCapability,
  discardScanSession,
  exportScanPagesZip,
  importScanImage,
  isScanOfflineModelError,
  isScanUnsupportedError,
  launchDocumentScanner,
  readScanPage,
  recognizeScanPageText,
  saveScanPageCopy,
  saveScanResultCopy,
  shareScanPage,
  shareScanResult,
  stageScanJpegOutput,
  type ScanCapability,
} from '@genoffice/mobile-bridge/scan'
import { bytesToBase64 } from '@genoffice/mobile-bridge/pdf-tools'
import { isMobileCommandError, type MobileDocFormat } from '@genoffice/mobile-bridge/transport'
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { IconBack } from '../../components/MobileIcons'
import { Button, IconButton, LinearProgress, Spinner, iconPx } from '../../ds'
import type { HomeHost } from '../../home/homeHost'
import { useKeepScreenOn } from '../../home/keepScreenOn'
import { getHomePrefs, updateHomePrefs } from '../../home/prefsStore'
import { useMobileLocale, type MobileStringKey } from '../../i18n'
import { useBackLayer } from '../../shell/backStack'
import { useEditorOpens } from '../env'
import { readScanImageInfo } from '../engine/scanOps'
import { ConfirmDialog } from '../flow/ConfirmDialog'
import { ScanNoticeSheet } from './ScanNoticeSheet'
import { ScanResultSheet } from './ScanResultSheet'
import { ScanReviewStep } from './ScanReviewStep'
import { ScanUnavailableView, type ScanFallbackKind } from './ScanUnavailableView'
import {
  buildScanOutput,
  defaultScanBaseName,
  sanitizeBaseName,
  zipScanFiles,
  type ScanOutputFormat,
  type ScanResultFile,
  type ScanReviewPage,
  type ScanRotation,
} from './scanEngine'
import { SCAN_MLKIT_NOTICE_TIP_ID, useScanEnv, type ScanFlowProps, type ScanPhase } from './scanEnv'
import './scan.css'

type HostWithCopy = HomeHost & {
  openUntitledCopy?(params: {
    format: MobileDocFormat
    name: string
    bytesBase64: string
  }): Promise<boolean | void>
}

type ConfirmState =
  | { readonly kind: 'stop' }
  | { readonly kind: 'discard-close' }
  | { readonly kind: 'discard-open'; readonly index: number }
  | { readonly kind: 'offline-ocr' }

const isCancelled = (err: unknown) => isMobileCommandError(err) && err.code === 'USER_CANCELLED'
const isPermissionDenied = (err: unknown) =>
  isMobileCommandError(err) && err.code === 'PERMISSION_DENIED'

function preferredOcrLangsFor(uiLang: string): string[] {
  const map: Record<string, string> = {
    ko: 'ko-KR',
    en: 'en-US',
    ja: 'ja-JP',
    zh: 'zh-Hans',
    'zh-TW': 'zh-Hant',
    de: 'de-DE',
    fr: 'fr-FR',
    es: 'es-ES',
    it: 'it-IT',
    pt: 'pt-BR',
    ru: 'ru-RU',
    vi: 'vi-VN',
  }
  const langs: string[] = []
  const primary = map[uiLang]
  if (primary) langs.push(primary)
  for (const fallback of ['ko-KR', 'en-US']) {
    if (!langs.includes(fallback)) langs.push(fallback)
  }
  return langs
}

export async function prepareImportedPhoto(
  file: File,
): Promise<{ bytes: Uint8Array; width: number; height: number; thumbBase64: string }> {
  const raw = new Uint8Array(await file.arrayBuffer())
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return { bytes: raw, width: 1240, height: 1754, thumbBase64: '' }
  }
  try {
    const bitmap = await createImageBitmap(file)
    try {
      const maxEdge = 2480
      const longest = Math.max(bitmap.width, bitmap.height)
      const scale = longest > maxEdge ? maxEdge / longest : 1
      const w = Math.max(1, Math.round(bitmap.width * scale))
      const h = Math.max(1, Math.round(bitmap.height * scale))

      let jpegBytes = raw
      const isJpeg =
        file.type === 'image/jpeg' || (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xd8)
      const imageInfo = isJpeg ? readScanImageInfo(raw) : null
      const needsExifBake = (imageInfo?.orientation ?? 1) !== 1
      if (!isJpeg || scale < 1 || needsExifBake) {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, w, h)
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.88),
          )
          if (blob) jpegBytes = new Uint8Array(await blob.arrayBuffer())
        }
      }

      const thumbMax = 320
      const tScale = Math.min(1, thumbMax / Math.max(bitmap.width, bitmap.height))
      const tw = Math.max(1, Math.round(bitmap.width * tScale))
      const th = Math.max(1, Math.round(bitmap.height * tScale))
      let thumbBase64 = ''
      const tCanvas = document.createElement('canvas')
      tCanvas.width = tw
      tCanvas.height = th
      const tCtx = tCanvas.getContext('2d')
      if (tCtx) {
        tCtx.drawImage(bitmap, 0, 0, tw, th)
        const tBlob = await new Promise<Blob | null>((resolve) =>
          tCanvas.toBlob(resolve, 'image/jpeg', 0.8),
        )
        if (tBlob) thumbBase64 = bytesToBase64(new Uint8Array(await tBlob.arrayBuffer()))
      }
      return { bytes: jpegBytes, width: w, height: h, thumbBase64 }
    } finally {
      bitmap.close()
    }
  } catch {
    return { bytes: raw, width: 1240, height: 1754, thumbBase64: '' }
  }
}

function nextRotation(rot: ScanRotation): ScanRotation {
  return ((rot + 90) % 360) as ScanRotation
}

function formatOfResultFile(file: ScanResultFile): MobileDocFormat | null {
  if (file.mime === 'application/pdf') return 'pdf'
  if (file.mime === 'text/plain') return 'txt'
  if (file.mime === 'text/markdown') return 'md'
  return null
}

export default function ScanFlowScreen({ host, onClose }: ScanFlowProps) {
  const { t, lang } = useMobileLocale()
  const env = useScanEnv()
  const editorOpens = useEditorOpens()
  const copyHost = host as HostWithCopy

  const mountedRef = useRef(true)
  const closedRef = useRef(false)
  const hostRef = useRef(host)
  hostRef.current = host
  const envRef = useRef(env)
  envRef.current = env
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const tRef = useRef(t)
  tRef.current = t

  const sessionIdRef = useRef<string | null>(null)
  const nextPageKeyRef = useRef(1)
  const abortRef = useRef<AbortController | null>(null)
  const photoInputRef = useRef<HTMLInputElement | null>(null)
  const pendingPhotoModeRef = useRef<{ bypassMlKit: boolean } | null>(null)

  const [phase, setPhase] = useState<ScanPhase>(env.initialPhase ?? 'checking')
  const [capability, setCapability] = useState<ScanCapability | null>(env.initialCapability ?? null)
  const [fallbackReason, setFallbackReason] = useState<ScanFallbackKind>(
    env.initialFallback ?? 'unsupportedPlatform',
  )
  const [mlKitBypassed, setMlKitBypassed] = useState(false)
  const [pages, setPages] = useState<readonly ScanReviewPage[]>(env.initialPages ?? [])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [fileName, setFileName] = useState(() => defaultScanBaseName(t('scanDefaultNamePrefix')))
  const [format, setFormat] = useState<ScanOutputFormat>('pdf')
  const [ocrEnabled, setOcrEnabled] = useState(true)
  const [reviewError, setReviewError] = useState<MobileStringKey | null>(null)
  const [progress, setProgress] = useState<{
    readonly stage: 'ocr' | 'build'
    readonly done: number
    readonly total: number
  }>(env.initialProgress ?? { stage: 'ocr', done: 0, total: 1 })
  const [results, setResults] = useState<readonly ScanResultFile[] | null>(
    env.initialResults ?? null,
  )
  const [handled, setHandled] = useState<ReadonlySet<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)

  useKeepScreenOn(host.client, phase === 'processing')

  const cleanupSession = useCallback(() => {
    const sid = sessionIdRef.current
    sessionIdRef.current = null
    if (!sid) return
    const curHost = hostRef.current
    const discard = envRef.current.discardSession ?? ((h, id) => discardScanSession(h.client, id))
    void discard(curHost, sid).catch(() => undefined)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    closedRef.current = false
    return () => {
      mountedRef.current = false
      closedRef.current = true
      abortRef.current?.abort()
      cleanupSession()
    }
  }, [cleanupSession])

  const closeCleanly = useCallback(() => {
    closedRef.current = true
    abortRef.current?.abort()
    cleanupSession()
    onCloseRef.current()
  }, [cleanupSession])

  const pagesRef = useRef(pages)
  pagesRef.current = pages

  const startNativeScan = useCallback(
    async (cap: ScanCapability, append: boolean) => {
      if (!cap.scannerSupported) {
        setFallbackReason(cap.unavailableReason ?? 'unsupportedPlatform')
        setPhase(pagesRef.current.length > 0 ? 'review' : 'unavailable')
        return
      }
      setPhase('scanning')
      const curHost = hostRef.current
      const launch =
        envRef.current.launchScanner ?? ((h, opts) => launchDocumentScanner(h.client, opts))
      try {
        const res = await launch(curHost, {
          ...(append && sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}),
        })
        if (!mountedRef.current || closedRef.current) {
          const discard =
            envRef.current.discardSession ?? ((h, id) => discardScanSession(h.client, id))
          void discard(hostRef.current, res.sessionId).catch(() => undefined)
          return
        }
        sessionIdRef.current = res.sessionId
        const added: ScanReviewPage[] = res.pages.map((p) => ({
          id: `scan-p-${nextPageKeyRef.current++}`,
          pageId: p.pageId,
          width: p.width,
          height: p.height,
          rotation: 0,
          thumbBase64: p.thumbBase64,
        }))
        if (added.length === 0) {
          if (pagesRef.current.length === 0) closeCleanly()
          else setPhase('review')
          return
        }
        setPages((prev) => (append ? [...prev, ...added] : added))
        setSelectedIndex(append ? pagesRef.current.length : 0)
        setReviewError(null)
        setResults(null)
        setPhase('review')
      } catch (err) {
        if (!mountedRef.current) return
        if (isCancelled(err)) {
          if (pagesRef.current.length === 0) closeCleanly()
          else setPhase('review')
          return
        }
        if (isPermissionDenied(err)) {
          setFallbackReason('permissionDenied')
          setPhase(pagesRef.current.length > 0 ? 'review' : 'unavailable')
          return
        }
        if (isScanOfflineModelError(err)) {
          setFallbackReason('offlineScanner')
          setPhase(pagesRef.current.length > 0 ? 'review' : 'unavailable')
          return
        }
        if (isScanUnsupportedError(err)) {
          setFallbackReason(cap.unavailableReason ?? 'unsupportedPlatform')
          setPhase(pagesRef.current.length > 0 ? 'review' : 'unavailable')
          return
        }
        hostRef.current.showToast({ message: tRef.current('scanErrFailed'), tone: 'error' })
        if (pagesRef.current.length === 0) closeCleanly()
        else setPhase('review')
      }
    },
    [closeCleanly],
  )

  // Initial capability check runs once per mount unless a preview/test supplied an initial phase.
  useEffect(() => {
    if (envRef.current.initialPhase) return
    let cancelled = false
    const check = envRef.current.checkCapability ?? ((h) => checkScanCapability(h.client))
    void check(hostRef.current)
      .then((cap) => {
        if (cancelled || !mountedRef.current) return
        setCapability(cap)
        setOcrEnabled(cap.ocrSupported)
        const seenNotice = getHomePrefs().tipsSeen.includes(SCAN_MLKIT_NOTICE_TIP_ID)
        if (cap.usesMlKit && !seenNotice) {
          setPhase('notice')
          return
        }
        if (!cap.scannerSupported) {
          setFallbackReason(cap.unavailableReason ?? 'unsupportedPlatform')
          setPhase('unavailable')
          return
        }
        void startNativeScan(cap, false)
      })
      .catch(() => {
        if (cancelled || !mountedRef.current) return
        setFallbackReason('unsupportedPlatform')
        setPhase('unavailable')
      })
    return () => {
      cancelled = true
    }
  }, [startNativeScan])

  const ocrAllowed = Boolean(capability?.ocrSupported) && !mlKitBypassed
  const canScanMore = Boolean(capability?.scannerSupported) && !mlKitBypassed
  const ios15LatinOnly =
    capability?.platform === 'ios' && capability.ocrSupported && !capability.koreanOcrSupported

  const ingestPickedPhotos = useCallback(
    async (files: readonly File[], bypassMlKit: boolean) => {
      if (files.length === 0) {
        if (pagesRef.current.length === 0 && phase === 'notice') closeCleanly()
        return
      }
      const nextBypass = mlKitBypassed || bypassMlKit
      if (nextBypass) {
        setMlKitBypassed(true)
        setOcrEnabled(false)
        setFormat((cur) => (cur === 'txt' || cur === 'md' ? 'pdf' : cur))
      }
      const canUseNativeSession = Boolean(capability?.ocrSupported) && !nextBypass
      const importFn = env.importImage ?? ((h, payload) => importScanImage(h.client, payload))
      const added: ScanReviewPage[] = []
      try {
        for (const file of files) {
          if (!mountedRef.current || closedRef.current) return
          const prepared = await prepareImportedPhoto(file)
          if (!mountedRef.current || closedRef.current) return
          if (canUseNativeSession) {
            const imported = await importFn(host, {
              ...(sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}),
              bytes: prepared.bytes,
              width: prepared.width,
              height: prepared.height,
              thumbBase64: prepared.thumbBase64,
            })
            if (!mountedRef.current || closedRef.current) {
              const discard =
                envRef.current.discardSession ?? ((h, id) => discardScanSession(h.client, id))
              void discard(hostRef.current, imported.sessionId).catch(() => undefined)
              return
            }
            sessionIdRef.current = imported.sessionId
            added.push({
              id: `scan-p-${nextPageKeyRef.current++}`,
              pageId: imported.page.pageId,
              width: imported.page.width,
              height: imported.page.height,
              rotation: 0,
              thumbBase64: imported.page.thumbBase64,
            })
          } else {
            const localId = `inline-${nextPageKeyRef.current++}.jpg`
            added.push({
              id: `scan-p-${nextPageKeyRef.current++}`,
              pageId: localId,
              width: prepared.width,
              height: prepared.height,
              rotation: 0,
              thumbBase64: prepared.thumbBase64,
              inlineBytes: prepared.bytes,
            })
          }
        }
      } catch {
        if (mountedRef.current && !closedRef.current) {
          host.showToast({ message: t('scanErrImportFailed'), tone: 'error' })
        }
        return
      }
      if (!mountedRef.current || closedRef.current || added.length === 0) return
      const prevLen = pagesRef.current.length
      setPages((prev) => [...prev, ...added])
      setSelectedIndex(prevLen)
      setReviewError(null)
      setResults(null)
      setPhase('review')
    },
    [capability?.ocrSupported, closeCleanly, env.importImage, host, mlKitBypassed, phase, t],
  )

  const openPhotoPicker = useCallback(
    async (bypassMlKit: boolean) => {
      if (env.pickPhotos) {
        const picked = await env.pickPhotos()
        if (!mountedRef.current) return
        if (!picked || picked.length === 0) {
          if (pagesRef.current.length === 0 && phase === 'notice') closeCleanly()
          return
        }
        await ingestPickedPhotos(picked, bypassMlKit)
        return
      }
      pendingPhotoModeRef.current = { bypassMlKit }
      const input = photoInputRef.current
      if (input) {
        input.value = ''
        input.click()
      }
    },
    [closeCleanly, env, ingestPickedPhotos, phase],
  )

  const handlePhotoInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files ? Array.from(event.target.files) : []
    const mode = pendingPhotoModeRef.current ?? { bypassMlKit: false }
    pendingPhotoModeRef.current = null
    void ingestPickedPhotos(list, mode.bypassMlKit)
  }

  const handleNoticeStart = useCallback(async () => {
    const prefs = getHomePrefs()
    if (!prefs.tipsSeen.includes(SCAN_MLKIT_NOTICE_TIP_ID)) {
      await updateHomePrefs(
        { tipsSeen: [...prefs.tipsSeen, SCAN_MLKIT_NOTICE_TIP_ID] },
        host.client,
      ).catch(() => undefined)
    }
    if (!mountedRef.current) return
    const cap = capability ?? {
      platform: 'android',
      scannerSupported: false,
      ocrSupported: false,
      koreanOcrSupported: false,
      usesMlKit: true,
      unavailableReason: 'unsupportedPlatform',
    }
    void startNativeScan(cap, false)
  }, [capability, host.client, startNativeScan])

  const runBuild = useCallback(
    async (overrideOcrEnabled?: boolean) => {
      if (pages.length === 0) return
      if (abortRef.current && !abortRef.current.signal.aborted) return
      const controller = new AbortController()
      abortRef.current = controller
      setReviewError(null)
      setConfirm(null)
      const effectiveOcr =
        overrideOcrEnabled !== undefined
          ? overrideOcrEnabled
          : format === 'txt' || format === 'md'
            ? true
            : format === 'pdf' && ocrAllowed && ocrEnabled
      setProgress({ stage: effectiveOcr ? 'ocr' : 'build', done: 0, total: pages.length })
      setPhase('processing')

      const envReadPage = env.readPage
      const envRecognizePage = env.recognizePage
      const envBuildOutput = env.buildOutput
      const readFn = envReadPage ?? ((h, sid, pid) => readScanPage(h.client, sid, pid))
      const ocrFn =
        envRecognizePage ??
        ((h, sid, pid, langs) => recognizeScanPageText(h.client, sid, pid, langs))
      const builder = envBuildOutput ?? buildScanOutput

      const stageJpegFn =
        env.stageJpegOutput ?? ((h, payload) => stageScanJpegOutput(h.client, payload))
      const canStageJpeg =
        format === 'jpeg' &&
        Boolean(sessionIdRef.current) &&
        (Boolean(env.stageJpegOutput) || (!env.saveCopy && !env.share))

      const outcome = await builder({
        baseName: fileName,
        format,
        ocrEnabled: effectiveOcr,
        pages,
        preferredLangs: preferredOcrLangsFor(lang),
        readPageBytes: async (page) => {
          if (page.inlineBytes) return page.inlineBytes
          const sid = sessionIdRef.current
          if (!sid) throw new Error('missing scan session')
          return readFn(host, sid, page.pageId)
        },
        recognizePage: async (page, preferredLangs) => {
          if (page.inlineBytes) return []
          const sid = sessionIdRef.current
          if (!sid) return []
          return ocrFn(host, sid, page.pageId, preferredLangs)
        },
        ...(canStageJpeg
          ? {
              stageJpeg: async (page, rotatedBytes) => {
                const sid = sessionIdRef.current
                if (!sid) throw new Error('missing scan session')
                return stageJpegFn(host, {
                  sessionId: sid,
                  ...(rotatedBytes ? { bytes: rotatedBytes } : { sourcePageId: page.pageId }),
                })
              },
            }
          : {}),
        isOfflineOcrError: isScanOfflineModelError,
        onProgress: (stage, done, total) => {
          if (
            mountedRef.current &&
            !closedRef.current &&
            !controller.signal.aborted &&
            abortRef.current === controller
          ) {
            setProgress({ stage, done, total })
          }
        },
        signal: controller.signal,
      })

      const isStale = controller.signal.aborted || abortRef.current !== controller
      if (abortRef.current === controller) abortRef.current = null
      if (!mountedRef.current || closedRef.current || isStale) return

      if (outcome.ok) {
        setResults(outcome.files)
        setHandled(new Set())
        setPhase('result')
        return
      }
      if (outcome.reason === 'cancelled') {
        setPhase('review')
        return
      }
      if (outcome.reason === 'no-text') {
        setReviewError('scanErrNoText')
        setPhase('review')
        return
      }
      if (outcome.reason === 'offline-ocr') {
        setPhase('review')
        if (format === 'pdf') {
          setConfirm({ kind: 'offline-ocr' })
        } else {
          setReviewError('scanOfflineOcrMessage')
        }
        return
      }
      setReviewError(outcome.reason === 'too-large' ? 'scanErrTooLarge' : 'scanErrFailed')
      setPhase('review')
    },
    [env, fileName, format, host, lang, ocrAllowed, ocrEnabled, pages],
  )

  const unhandledCount = () =>
    results ? results.filter((_, index) => !handled.has(index)).length : 0

  const canOpenResult = (file: ScanResultFile) => {
    const fmt = formatOfResultFile(file)
    if (!fmt || !copyHost.openUntitledCopy) return false
    return fmt === 'pdf' ? editorOpens('pdf') : editorOpens('markdown')
  }

  const openResult = async (index: number) => {
    setConfirm(null)
    const file = results?.[index]
    const open = copyHost.openUntitledCopy
    const fmt = file ? formatOfResultFile(file) : null
    if (!file || !open || !fmt) return
    try {
      const opened = await open.call(copyHost, {
        format: fmt,
        name: file.name,
        bytesBase64: bytesToBase64(file.bytes),
      })
      if (opened !== false && mountedRef.current) closeCleanly()
    } catch (err) {
      if (!isCancelled(err)) host.showToast({ message: t('scanErrFailed'), tone: 'error' })
    }
  }

  const askOpenResult = (index: number) => {
    const otherUnhandled = results?.some((_, i) => i !== index && !handled.has(i)) ?? false
    if (otherUnhandled) setConfirm({ kind: 'discard-open', index })
    else void openResult(index)
  }

  const markHandled = (indices: readonly number[]) => {
    setHandled((prev) => {
      const next = new Set(prev)
      for (const i of indices) next.add(i)
      return next
    })
  }

  const handleShare = async (file: ScanResultFile, indices: readonly number[]) => {
    setBusy(true)
    try {
      const sid = sessionIdRef.current
      if (file.stagedPageId && sid) {
        const sharePageFn = env.sharePage ?? ((h, payload) => shareScanPage(h.client, payload))
        const res = await sharePageFn(host, {
          sessionId: sid,
          pageId: file.stagedPageId,
          name: file.name,
        })
        if (res.ok !== false) markHandled(indices)
      } else {
        const shareFn = env.share ?? ((h, payload) => shareScanResult(h.client, payload))
        const res = await shareFn(host, file)
        if (res.ok !== false) markHandled(indices)
      }
    } catch (err) {
      if (!isCancelled(err)) host.showToast({ message: t('scanErrShareFailed'), tone: 'error' })
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const handleSave = async (file: ScanResultFile, indices: readonly number[]) => {
    setBusy(true)
    try {
      const sid = sessionIdRef.current
      if (file.stagedPageId && sid) {
        const savePageFn = env.savePageCopy ?? ((h, payload) => saveScanPageCopy(h.client, payload))
        await savePageFn(host, {
          sessionId: sid,
          pageId: file.stagedPageId,
          name: file.name,
        })
      } else {
        const saveFn = env.saveCopy ?? ((h, payload) => saveScanResultCopy(h.client, payload))
        await saveFn(host, file)
      }
      markHandled(indices)
      host.showToast(t('scanSavedToast'))
    } catch (err) {
      if (!isCancelled(err)) host.showToast({ message: t('scanErrSaveFailed'), tone: 'error' })
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const makeZip = async (): Promise<ScanResultFile | null> => {
    if (!results) return null
    setBusy(true)
    try {
      return await zipScanFiles(results, fileName)
    } catch {
      host.showToast({ message: t('scanErrFailed'), tone: 'error' })
      return null
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const handleZipExport = async (mode: 'save' | 'share') => {
    if (!results || results.length === 0) return
    const sid = sessionIdRef.current
    if (sid && results.every((f) => Boolean(f.stagedPageId))) {
      setBusy(true)
      try {
        const exportZipFn =
          env.exportPagesZip ?? ((h, payload) => exportScanPagesZip(h.client, payload))
        const zipName = `${sanitizeBaseName(fileName, 'Scan')}.zip`
        await exportZipFn(host, {
          sessionId: sid,
          entries: results.map((f) => ({ pageId: f.stagedPageId!, entryName: f.name })),
          name: zipName,
          mode,
        })
        markHandled(allIndices())
        if (mode === 'save') host.showToast(t('scanSavedToast'))
      } catch (err) {
        if (!isCancelled(err)) {
          host.showToast({
            message: t(mode === 'save' ? 'scanErrSaveFailed' : 'scanErrShareFailed'),
            tone: 'error',
          })
        }
      } finally {
        if (mountedRef.current) setBusy(false)
      }
      return
    }
    const zip = await makeZip()
    if (!zip) return
    if (mode === 'save') await handleSave(zip, allIndices())
    else await handleShare(zip, allIndices())
  }

  const allIndices = () => (results ? results.map((_, idx) => idx) : [])

  const requestCloseResult = () => {
    if (unhandledCount() > 0) setConfirm({ kind: 'discard-close' })
    else closeCleanly()
  }

  const handleAppBarBack = () => {
    if (phase === 'processing') {
      setConfirm({ kind: 'stop' })
      return
    }
    if (phase === 'result') {
      requestCloseResult()
      return
    }
    if (phase === 'review' && pagesRef.current.length > 0) {
      setConfirm({ kind: 'discard-close' })
      return
    }
    closeCleanly()
  }

  useBackLayer(true, handleAppBarBack)

  const movePage = (from: number, to: number) => {
    if (from === to || to < 0 || to >= pages.length) return
    setPages((prev) => {
      const copy = [...prev]
      const [moved] = copy.splice(from, 1)
      if (!moved) return prev
      copy.splice(to, 0, moved)
      return copy
    })
    setSelectedIndex(to)
  }

  const rotatePage = (index: number) => {
    setPages((prev) =>
      prev.map((page, i) =>
        i === index ? { ...page, rotation: nextRotation(page.rotation) } : page,
      ),
    )
  }

  const deletePage = (index: number) => {
    setPages((prev) => prev.filter((_, i) => i !== index))
    setSelectedIndex((cur) => Math.max(0, Math.min(cur, pages.length - 2)))
  }

  const pct =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0

  return (
    <div className="pdf-tools-flow scan-flow" data-testid="scan-flow">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        className="scan-hidden-input"
        onChange={handlePhotoInputChange}
        data-testid="scan-photo-input"
      />

      <header className="mobile-appbar">
        <IconButton
          onClick={handleAppBarBack}
          label={t('back')}
          icon={<IconBack size={iconPx('m')} />}
          data-testid="scan-back-btn"
        />
        <h1 className="mobile-appbar-title">{t('scanTitle')}</h1>
        <span className="mobile-header-spacer" aria-hidden="true" />
      </header>

      <main className="pdf-tools-flow-body scan-flow-body">
        {(phase === 'checking' || phase === 'scanning') && (
          <div className="scan-loading" data-testid="scan-loading">
            <Spinner label={t('scanTitle')} />
          </div>
        )}

        {phase === 'unavailable' && (
          <ScanUnavailableView
            reason={fallbackReason}
            onImportPhotos={() => void openPhotoPicker(false)}
            onRetry={
              capability ? () => void startNativeScan(capability, pages.length > 0) : undefined
            }
          />
        )}

        {(phase === 'review' || phase === 'result') && (
          <ScanReviewStep
            pages={pages}
            selectedIndex={selectedIndex}
            fileName={fileName}
            format={format}
            ocrEnabled={ocrEnabled}
            ocrAllowed={ocrAllowed}
            ios15LatinOnly={ios15LatinOnly}
            mlKitBypassed={mlKitBypassed}
            canScanMore={canScanMore}
            errorKey={reviewError}
            onSelectPage={setSelectedIndex}
            onMovePage={movePage}
            onRotatePage={rotatePage}
            onDeletePage={deletePage}
            onScanMore={() => capability && void startNativeScan(capability, true)}
            onImportPhotos={() => void openPhotoPicker(mlKitBypassed)}
            onChangeFileName={setFileName}
            onChangeFormat={(next) => {
              setFormat(next)
              setReviewError(null)
            }}
            onChangeOcr={setOcrEnabled}
            onCancel={closeCleanly}
            onCreate={() => void runBuild()}
          />
        )}

        {phase === 'processing' && (
          <div className="pdf-tools-running scan-processing" data-testid="scan-processing">
            <p className="pdf-tools-running-label" role="status">
              {progress.stage === 'ocr'
                ? t('scanProcessingOcr', {
                    done: Math.min(progress.done + 1, progress.total),
                    total: progress.total,
                  })
                : t('scanProcessingBuild')}
            </p>
            <LinearProgress value={pct} label={t('scanTitle')} />
            <div className="pdf-tools-step-actions">
              <Button
                variant="secondary"
                onClick={() => setConfirm({ kind: 'stop' })}
                data-testid="scan-stop-btn"
              >
                {t('scanStop')}
              </Button>
            </div>
          </div>
        )}
      </main>

      <ScanNoticeSheet
        open={phase === 'notice'}
        onStartScan={() => void handleNoticeStart()}
        onImportPhotos={() => void openPhotoPicker(true)}
        onCancel={closeCleanly}
      />

      {phase === 'result' && results && (
        <ScanResultSheet
          files={results}
          busy={busy}
          canScanMore={canScanMore}
          canOpen={canOpenResult}
          onOpen={askOpenResult}
          onShare={(index) => void handleShare(results[index]!, [index])}
          onSave={(index) => void handleSave(results[index]!, [index])}
          onZipShare={() => void handleZipExport('share')}
          onZipSave={() => void handleZipExport('save')}
          onScanMore={() => {
            setResults(null)
            if (capability) void startNativeScan(capability, true)
          }}
          onClose={requestCloseResult}
        />
      )}

      {confirm?.kind === 'stop' && (
        <ConfirmDialog
          testId="scan-stop-confirm"
          message={t('scanStopConfirm')}
          cancelLabel={t('scanContinue')}
          actionLabel={t('scanStop')}
          danger
          onCancel={() => setConfirm(null)}
          onAction={() => {
            const active = abortRef.current
            abortRef.current = null
            active?.abort()
            setConfirm(null)
            setPhase('review')
          }}
        />
      )}

      {(confirm?.kind === 'discard-close' || confirm?.kind === 'discard-open') && (
        <ConfirmDialog
          testId="scan-discard-confirm"
          message={t('scanDiscardConfirm')}
          cancelLabel={t('scanNoticeCancel')}
          actionLabel={t('scanDiscardClose')}
          danger
          onCancel={() => setConfirm(null)}
          onAction={() => {
            setConfirm(null)
            if (confirm.kind === 'discard-open') void openResult(confirm.index)
            else closeCleanly()
          }}
        />
      )}

      {confirm?.kind === 'offline-ocr' && (
        <ConfirmDialog
          testId="scan-offline-ocr-confirm"
          message={t('scanOfflineOcrMessage')}
          cancelLabel={t('scanNoticeCancel')}
          actionLabel={t('scanCreateWithoutOcr')}
          onCancel={() => setConfirm(null)}
          onAction={() => {
            setOcrEnabled(false)
            void runBuild(false)
          }}
        />
      )}
    </div>
  )
}
