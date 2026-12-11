import type {
  PdfInputProblem,
  PdfOrganizePageSpec,
  PdfPickedFileKind,
  PdfToolAccept,
  PdfToolId,
  PdfToolInputKind,
  PdfToolOptions,
} from '@genoffice/pdf-ops/tool-ids'

import type { Lang } from '@genoffice/i18n'

/**
 * The PDF tools window: pick a task first, then the files it needs, then get
 * a new file. Every tool runs on the user's PC without AI and never writes
 * over its source. Plan: docs/plans/pdf-tools.md, decision 0030.
 *
 * Kept apart from pdf-tools-home-channels.ts: the shell preload and this
 * window's preload are separate bundle entries, and a module both import by
 * value would become a shared chunk a sandboxed preload cannot load.
 */
export const PDF_TOOLS_CHANNELS = {
  getInit: 'pdf-tools:get-init',
  pickInputs: 'pdf-tools:pick-inputs',
  dropInputs: 'pdf-tools:drop-inputs',
  releaseInputs: 'pdf-tools:release-inputs',
  unlockInput: 'pdf-tools:unlock-input',
  promoteResult: 'pdf-tools:promote-result',
  promoteInput: 'pdf-tools:promote-input',
  auditSpace: 'pdf-tools:audit-space',
  ocrAvailable: 'pdf-tools:ocr-available',
  renderThumbs: 'pdf-tools:render-thumbs',
  cancelThumbs: 'pdf-tools:cancel-thumbs',
  mixStatus: 'pdf-tools:mix-status',
  confirmSavePartial: 'pdf-tools:confirm-save-partial',
  openInEditorWithInput: 'pdf-tools:open-in-editor-with-input',
  run: 'pdf-tools:run',
  openResult: 'pdf-tools:open-result',
  revealResult: 'pdf-tools:reveal-result',
  openInEditor: 'pdf-tools:open-in-editor',
  openSplitInEditor: 'pdf-tools:open-split-in-editor',
  readBookmarks: 'pdf-tools:read-bookmarks',
  findBlankPages: 'pdf-tools:find-blank-pages',
  cancelFind: 'pdf-tools:cancel-find',
  /** stop a tool that reports progress (compress, batch, ocr, etc.) */
  cancelRun: 'pdf-tools:cancel-run',
  /** the task the PDF editor's ribbon asked for, taken once */
  takeStart: 'pdf-tools:take-start',
  /** main → window: a task from the ribbon is waiting */
  startReady: 'pdf-tools:start-ready',
  /** main → window: PdfProgressEvent while work runs */
  progress: 'pdf-tools:progress',
  close: 'pdf-tools:close',
} as const

export {
  PDF_TOOL_ANNOT_KINDS,
  PDF_TOOL_IDS,
  PDF_TOOL_MARGINS,
  PDF_TOOL_PAPERS,
  PDF_TOOL_SHEET_PAGES,
} from '@genoffice/pdf-ops/tool-ids'
export type {
  PdfCompressMode,
  PdfConvertFormat,
  PdfImageOptimize,
  PdfImageOrientation,
  PdfInputProblem,
  PdfOrganizePageSpec,
  PdfPickedFileKind,
  PdfToolAccept,
  PdfToolAnnotKind,
  PdfToolId,
  PdfToolInputKind,
  PdfToolMargin,
  PdfToolOptions,
  PdfToolPaper,
} from '@genoffice/pdf-ops/tool-ids'

/** Tools that need the PDF editor's view; their cards open the file in a PDF tab */
export const PDF_EDITOR_TOOL_IDS = ['stamps', 'crop', 'edit'] as const
export type PdfEditorToolId = (typeof PDF_EDITOR_TOOL_IDS)[number]

/** One picked file, as the window may see it: an opaque id, never the path */
export interface PdfToolInput {
  id: string
  kind: PdfPickedFileKind
  name: string
  /** 1 for a picture; 0 while a document is pending conversion */
  pages: number
  size: number
  encrypted?: boolean
  unlocked?: boolean
  unsavedWarning?: boolean
  hasTextLayer?: boolean
  mixState?: 'pending' | 'converting' | 'ready' | 'error'
  mixError?: string
  thumb?: string | null
}

export interface PdfPickResult {
  inputs: PdfToolInput[]
  rejected: { name: string; problem: PdfInputProblem }[]
}

export type PdfToolError =
  | 'no-input'
  | 'need-two'
  | 'missing'
  | 'too-large'
  | 'range'
  | 'same-as-source'
  | 'unsaved-target'
  | 'busy'
  | 'no-text'
  | 'need-background'
  | 'need-even'
  | 'no-annots'
  | 'no-kinds'
  | 'all-pages'
  | 'not-found'
  | 'none-chosen'
  | 'not-smaller'
  | 'password-empty'
  | 'password-same'
  | 'password-long'
  | 'wrong-password'
  | 'no-ocr-engine'
  | 'no-ocr-changes'
  | 'no-embedded-images'
  | 'invalid-target-size'
  | 'mix-converting'
  | 'mix-failed'
  | 'empty-organize'
  | 'no-bookmarks'
  | 'invalid-size'
  | 'failed'

export interface PdfToolRunRequest {
  tool: PdfToolId
  /** ids from pickInputs/dropInputs, in the order the user arranged them */
  inputIds: string[]
  options: PdfToolOptions
  /** overlay: the id of the PDF picked as the background */
  backgroundId?: string
  /** interleave: even-pages PDF input id */
  evenId?: string
  /** organize: full or selected page descriptors to assemble */
  organizePlan?: PdfOrganizePageSpec[]
}

export interface PdfBatchItemOutcome {
  inputId: string
  name: string
  status: 'ok' | 'target-not-met' | 'skipped' | 'failed'
  outputs?: { id: string; name: string; size: number }[]
  reason?: PdfToolError | 'unlocked-missing'
  achievedBytes?: number
  targetBytes?: number
}

export interface PdfSpaceAudit {
  totalBytes: number
  imagesBytes: number
  fontsBytes: number
  contentBytes: number
  otherBytes: number
  duplicateImageCount: number
  duplicateImageSavableBytes: number
}

export interface PdfProgressEvent {
  done: number
  total: number
  fileDone?: number
  fileTotal?: number
  currentName?: string
}

export type PdfToolRunResult =
  | {
      ok: true
      outputs: { id: string; name: string; size: number }[]
      notice?: 'unlocked-unencrypted'
      ocrSummary?: { ocredPages: number; skippedPages: number }
      batch?: PdfBatchItemOutcome[]
      /** 1-based pages that exceeded maxSize on their own */
      oversizedPages?: number[]
    }
  | {
      ok: false
      targetMissed: true
      pendingId: string
      achievedBytes: number
      targetBytes: number
      originalBytes: number
    }
  | { ok: false; canceled: true; savedCount?: number }
  | { ok: false; error: PdfToolError }

export interface PdfBookmarkItem {
  title: string
  level: number
  /** 1-based page number */
  page: number
}

export type PdfBookmarksResult =
  | { ok: true; bookmarks: PdfBookmarkItem[] }
  | { ok: false; error: 'no-input' | 'missing' | 'failed' }

/** A page that may be blank, for the user to look at before anything is removed */
export interface PdfBlankCandidate {
  /** 1-based */
  page: number
  /** draws nothing at all, or white but for specks */
  reason: 'empty' | 'nearly-white'
  /** a PNG data URL of the page; null past the candidates that get one */
  thumb: string | null
}

export type PdfBlankPagesResult =
  | { ok: true; pageCount: number; candidates: PdfBlankCandidate[] }
  | { ok: false; canceled: true }
  | { ok: false; error: 'no-input' | 'missing' | 'busy' | 'failed' }

/** A task opened from the PDF editor's ribbon or promoted from another tool */
export interface PdfToolsStart {
  tool: PdfToolId
  inputs: PdfToolInput[]
  rejected: PdfPickResult['rejected']
}

export type PdfToolsTheme = 'light' | 'dark' | 'system'

export interface PdfToolsInit {
  lang: Lang
  theme: PdfToolsTheme
}

export interface PdfMixStatusEvent {
  inputId: string
  state: 'pending' | 'converting' | 'ready' | 'error'
  pages?: number
  thumb?: string | null
  error?: string
}

export interface PdfRenderThumbsResultOk {
  ok: true
  pageCount: number
  thumbs: { page: number; widthPt: number; heightPt: number; thumb: string }[]
}

export type PdfRenderThumbsResult =
  PdfRenderThumbsResultOk | { ok: false; canceled?: true; error?: PdfToolError }

export interface PdfToolsWindowApi {
  getInit(): Promise<PdfToolsInit>
  onThemeChanged(handler: (theme: PdfToolsTheme) => void): () => void
  /** a main-process open dialog; the window gets ids, never paths */
  pickInputs(
    multi: boolean,
    kind?: PdfToolInputKind,
    accept?: PdfToolAccept,
  ): Promise<PdfPickResult>
  /** drag-and-drop: preload resolves File -> path via webUtils.getPathForFile, main returns opaque ids */
  dropInputs(files: File[], kind?: PdfToolInputKind, accept?: PdfToolAccept): Promise<PdfPickResult>
  /** release removed or abandoned input ids so main clears cached passwords, bytes, and mix temp PDFs */
  releaseInputs(ids: string[]): Promise<void>
  unlockInput(
    inputId: string,
    password: string,
  ): Promise<
    { ok: true; pages: number } | { ok: false; error: 'wrong-password' | 'missing' | 'failed' }
  >
  promoteResult(
    outputId: string,
    nextTool: PdfToolId,
  ): Promise<{ ok: true; start: PdfToolsStart } | { ok: false; error: PdfToolError }>
  promoteInput(
    inputId: string,
    nextTool: PdfToolId,
  ): Promise<{ ok: true; start: PdfToolsStart } | { ok: false; error: PdfToolError }>
  auditSpace(
    inputId: string,
  ): Promise<{ ok: true; audit: PdfSpaceAudit } | { ok: false; error: PdfToolError }>
  ocrAvailable(): Promise<{ available: boolean; platform: string }>
  renderThumbs(inputId: string, startPage: number, endPage: number): Promise<PdfRenderThumbsResult>
  cancelThumbs(): Promise<void>
  onMixStatus(handler: (ev: PdfMixStatusEvent) => void): () => void
  confirmSavePartial(pendingId: string, save: boolean): Promise<PdfToolRunResult>
  run(request: PdfToolRunRequest): Promise<PdfToolRunResult>
  openResult(id: string): Promise<void>
  revealResult(id: string): Promise<void>
  /** pick a PDF and open it in a PDF editor tab */
  openInEditor(): Promise<void>
  /** open an already-picked PDF input in a PDF editor tab */
  openInEditorWithInput(inputId: string): Promise<void>
  /** open a picked PDF in the editor and immediately launch the visual Split dialog */
  openSplitInEditor(inputId: string): Promise<void>
  /** read document bookmarks for a picked PDF */
  readBookmarks(inputId: string): Promise<PdfBookmarksResult>
  /** look for blank pages in a picked PDF, in a process of its own */
  findBlankPages(inputId: string): Promise<PdfBlankPagesResult>
  cancelFind(): Promise<void>
  cancelRun(): Promise<void>
  onProgress(handler: (done: number, total: number, detail?: PdfProgressEvent) => void): () => void
  /** the task the editor's ribbon opened this window on, once; null when none waits */
  takeStart(): Promise<PdfToolsStart | null>
  onStartReady(handler: () => void): () => void
  close(): Promise<void>
}

export interface PdfToolsHomeApi {
  open(): Promise<void>
}
