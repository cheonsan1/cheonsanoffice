/**
 * Main-process side of the Bible panel beside editor tabs (see
 * shared/bible-api.ts for why the views make room rather than the panel
 * floating). The panel asks here for a chapter because the publishers' pages
 * carry no CORS headers for a renderer page; the main process fetches them the
 * same way the reading apps do, keeps each chapter on disk, and hands the raw
 * page to the renderer, which owns the DOM parsing.
 *
 * `[문서에 넣기]` lands here too: it types the quote into the active editor's
 * caret, and when that editor cannot take text that way it leaves the quote on
 * the clipboard instead.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, clipboard, ipcMain, net, type BrowserWindow, type WebContents } from 'electron'
import type { Lang } from '@genoffice/i18n'
import {
  BIBLE_BOOKS,
  BIBLE_CHANNELS,
  bibleBook,
  biblePanelInset,
  bibleVersion,
  bskoreaBookCode,
  clampBiblePanelWidth,
  isBibleVersionKey,
  readBiblePanelChoice,
  type BibleChapterPayload,
  type BibleChapterRequest,
  type BibleChapterResult,
  type BibleInsertResult,
  type BiblePanelChoice,
  type BiblePanelState,
  type BibleVersion,
} from '../shared/bible-api'
import type { TabKind } from '../shared/tabs-api'

/** how long one publisher page may take before the panel gives up on it */
const FETCH_TIMEOUT_MS = 20000
/** gap between two requests to the publishers, so a word search stays polite */
const FETCH_GAP_MS = 350
/** the largest page a chapter may be; anything bigger is treated as a block page */
const MAX_PAGE_BYTES = 4 * 1024 * 1024
/** a browser user agent: the publishers answer their own pages, not scrapers */
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

export interface BiblePanelDeps {
  settingsPath: () => string
  readSetting: (path: string) => unknown
  writeSetting: (path: string, value: unknown) => void
  shellWindow: () => BrowserWindow | null
  applyLayout: (choice: BiblePanelChoice) => void
  uiScale: () => number
  lang: () => Lang
  /** the document tab the panel should quote into; null on Home or with no view */
  activeEditor: () => { kind: TabKind; contents: WebContents } | null
}

let deps: BiblePanelDeps | null = null
let choice: BiblePanelChoice = readBiblePanelChoice(null)
let persistTimer: ReturnType<typeof setTimeout> | null = null

/** serial queue for publisher requests, so parallel word searches do not burst */
let queue: Promise<unknown> = Promise.resolve()
let lastFetchAt = 0

function delay(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(async () => {
    const wait = Math.max(0, lastFetchAt + FETCH_GAP_MS - Date.now())
    if (wait > 0) await delay(wait)
    try {
      return await run()
    } finally {
      lastFetchAt = Date.now()
    }
  })
  queue = next.catch(() => undefined)
  return next
}

export function biblePanelState(): BiblePanelState {
  return { ...choice, scale: deps?.uiScale() ?? 1 }
}

/** window px the panel takes from the right of the document area right now */
export function currentBiblePanelInset(windowWidth: number): number {
  return biblePanelInset(biblePanelState(), windowWidth)
}

function broadcast(): void {
  const win = deps?.shellWindow()
  if (win && !win.isDestroyed()) win.webContents.send(BIBLE_CHANNELS.changed, biblePanelState())
}

function persist(): void {
  if (!deps) return
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = null
  deps.writeSetting(deps.settingsPath(), { ...choice })
}

function apply(next: BiblePanelChoice, store: 'now' | 'later'): void {
  choice = { open: next.open, width: clampBiblePanelWidth(next.width) }
  deps?.applyLayout(choice)
  broadcast()
  if (store === 'now') persist()
  else {
    if (persistTimer) clearTimeout(persistTimer)
    // a drag sends a width every frame; the file is written once it settles
    persistTimer = setTimeout(persist, 400)
  }
}

export function setBiblePanelOpen(open: boolean): void {
  if (choice.open === open) return
  apply({ ...choice, open }, 'now')
}

export function toggleBiblePanel(): void {
  setBiblePanelOpen(!choice.open)
}

/** the interface scale changed: the painted width changes with it */
export function biblePanelScaleChanged(): void {
  broadcast()
}

/**
 * Read the stored choice and lay the views out with it. Call once the tab
 * manager exists and before the first editor view is shown.
 */
export function installBiblePanel(next: BiblePanelDeps): void {
  deps = next
  choice = readBiblePanelChoice(next.readSetting(next.settingsPath()))
  next.applyLayout(choice)
}

/** the publisher page a chapter is read from */
export function chapterUrl(version: BibleVersion, book: string, chapter: number): string {
  const entry = bibleBook(book)
  if (!entry) return ''
  if (version.source === 'bskorea') {
    return (
      'https://www.bskorea.or.kr/bible/korbibReadpage.php?version=' +
      `${version.code}&book=${bskoreaBookCode(entry.code)}&chap=${chapter}&sec=1`
    )
  }
  if (version.source === 'biblehub') {
    return `https://biblehub.com/${version.code}/${entry.hub}/${chapter}.htm`
  }
  // the German Bible Society prints BHS and NA28 itself, addressed by USFM book
  // code and chapter (`/en/bible/BHS/GEN.1`); the page carries the whole chapter
  // in its server-rendered markup
  if (version.source === 'diebibel') {
    return `https://www.die-bibel.de/en/bible/${version.code}/${entry.code}.${chapter}`
  }
  // bolls.life serves the Korean Revised Version (개역한글) as JSON, by book number
  const index = BIBLE_BOOKS.findIndex((row) => row.code === entry.code) + 1
  return `https://bolls.life/get-text/${version.code}/${index}/${chapter}/`
}

function cacheDir(): string {
  return join(app.getPath('userData'), 'bible-cache')
}

function cachePath(request: BibleChapterRequest): string {
  return join(cacheDir(), request.version, `${request.book}-${request.chapter}.txt`)
}

function readCache(request: BibleChapterRequest): string | null {
  try {
    const body = readFileSync(cachePath(request), 'utf8')
    return body.length > 0 ? body : null
  } catch {
    return null
  }
}

function writeCache(request: BibleChapterRequest, body: string): void {
  try {
    mkdirSync(join(cacheDir(), request.version), { recursive: true })
    writeFileSync(cachePath(request), body, 'utf8')
  } catch {
    // a read-only profile just means the chapter is fetched again next time
  }
}

async function fetchBody(url: string): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await net.fetch(url, {
      headers: {
        'user-agent': USER_AGENT,
        accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
        'accept-language': 'ko,en;q=0.8',
      },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`status ${response.status}`)
    const text = await response.text()
    if (text.length > MAX_PAGE_BYTES) throw new Error('page too large')
    return text
  } finally {
    clearTimeout(timer)
  }
}

/** one chapter from the cache, else the publisher's own page (never HTML from a search box) */
async function loadChapter(raw: unknown): Promise<BibleChapterResult> {
  if (!raw || typeof raw !== 'object') return { ok: false, failure: 'bad-request' }
  const request = raw as Partial<BibleChapterRequest>
  if (!isBibleVersionKey(request.version)) return { ok: false, failure: 'bad-request' }
  const book = typeof request.book === 'string' ? bibleBook(request.book) : null
  const chapter = typeof request.chapter === 'number' ? Math.trunc(request.chapter) : 0
  if (!book || !Number.isInteger(chapter) || chapter < 1 || chapter > book.chapters) {
    return { ok: false, failure: 'bad-request' }
  }
  const wanted: BibleChapterRequest = { version: request.version, book: book.code, chapter }
  const version = bibleVersion(wanted.version)
  const cached = readCache(wanted)
  if (cached) {
    const payload: BibleChapterPayload = {
      ...wanted,
      body: cached,
      url: chapterUrl(version, book.code, chapter),
      fetchedAt: Date.now(),
    }
    return { ok: true, payload, cached: true }
  }
  try {
    const body = await enqueue(() => fetchBody(chapterUrl(version, book.code, chapter)))
    if (!body.trim()) return { ok: false, failure: 'not-found' }
    writeCache(wanted, body)
    return {
      ok: true,
      cached: false,
      payload: {
        ...wanted,
        body,
        url: chapterUrl(version, book.code, chapter),
        fetchedAt: Date.now(),
      },
    }
  } catch {
    return { ok: false, failure: 'network' }
  }
}

/**
 * Type `text` into the focused editing surface of `contents`. Editors whose
 * document is a contenteditable (Word, Markdown, HTML) take it at the caret; the
 * probe answers `no-target`/`no-focus` when there is nothing to type into.
 */
function insertScript(text: string): string {
  return `(() => {
  const text = ${JSON.stringify(text)};
  const editable = (el) => !!el && (el.isContentEditable === true || el.tagName === 'TEXTAREA' || el.tagName === 'INPUT');
  const selectors = ['.ProseMirror[contenteditable="true"]', '.cm-content[contenteditable="true"]', '.cm-content', '[contenteditable="true"]'];
  let target = null;
  for (const selector of selectors) {
    const el = document.querySelector(selector);
    if (el) { target = el; break; }
  }
  if (!target) return 'no-target';
  try { target.focus(); } catch { return 'no-focus'; }
  if (!editable(document.activeElement)) return 'no-focus';
  try { return document.execCommand('insertText', false, text) ? 'ok' : 'no-op'; } catch { return 'no-op'; }
})()`
}

/** editors that hold a plain text surface the script above can type into */
const TEXT_INSERT_KINDS: ReadonlySet<TabKind> = new Set<TabKind>(['docs', 'markdown', 'html'])

/**
 * Type `text` into the focused editing surface of the active document, or leave
 * it on the clipboard when that document cannot take it that way. Shared with
 * the commentary panel, whose [선택한 글 문서에 넣기] lands in the same editor.
 */
export async function insertIntoActiveTab(text: string): Promise<BibleInsertResult> {
  const target = deps?.activeEditor() ?? null
  if (!target || target.contents.isDestroyed()) {
    clipboard.writeText(text)
    return { ok: false, mode: 'none' }
  }
  const { kind, contents } = target
  if (TEXT_INSERT_KINDS.has(kind)) {
    try {
      const answer: unknown = await contents.executeJavaScript(insertScript(text), true)
      if (answer === 'ok') return { ok: true, mode: 'inserted' }
    } catch {
      // the page refused the probe: fall through to the clipboard
    }
  }
  // The Hangul editor keeps its document inside its own frames; the paste the
  // editor already answers puts the quote where its caret is.
  clipboard.writeText(text)
  if (kind === 'hwp') {
    try {
      contents.focus()
      contents.paste()
      return { ok: true, mode: 'pasted' }
    } catch {
      return { ok: true, mode: 'copied' }
    }
  }
  return { ok: true, mode: 'copied' }
}

function fromShell(sender: WebContents): boolean {
  const win = deps?.shellWindow()
  return !!win && !win.isDestroyed() && sender.id === win.webContents.id
}

export function registerBiblePanelIpc(): void {
  ipcMain.handle(BIBLE_CHANNELS.get, () => biblePanelState())
  ipcMain.on(BIBLE_CHANNELS.setOpen, (event, open: unknown) => {
    if (fromShell(event.sender) && typeof open === 'boolean') setBiblePanelOpen(open)
  })
  ipcMain.on(BIBLE_CHANNELS.setWidth, (event, width: unknown, commit: unknown) => {
    if (!fromShell(event.sender) || typeof width !== 'number' || !Number.isFinite(width)) return
    apply({ ...choice, width }, commit === true ? 'now' : 'later')
  })
  ipcMain.handle(BIBLE_CHANNELS.chapter, (event, request: unknown) =>
    fromShell(event.sender) ? loadChapter(request) : { ok: false, failure: 'bad-request' },
  )
  ipcMain.handle(BIBLE_CHANNELS.copy, (event, text: unknown): boolean => {
    if (!fromShell(event.sender) || typeof text !== 'string' || !text) return false
    clipboard.writeText(text)
    return true
  })
  ipcMain.handle(BIBLE_CHANNELS.insert, (event, text: unknown) => {
    if (!fromShell(event.sender) || typeof text !== 'string' || !text) {
      return { ok: false, mode: 'none' } satisfies BibleInsertResult
    }
    return insertIntoActiveTab(text)
  })
}
