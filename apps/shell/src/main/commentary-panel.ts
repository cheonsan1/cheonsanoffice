/**
 * Main-process side of the two commentary apps in the right panel (see
 * shared/commentary-api.ts for why they are WebContentsViews and not iframes).
 *
 * The renderer owns the panel's chrome and measures the strip the app may fill;
 * this module creates one view per app on first use, puts it exactly on that
 * strip, and takes it away again when the Bible tab, a closed panel or Home
 * takes the strip back. Both views stay alive once created, so the apps keep
 * their service worker cache and IndexedDB between visits.
 *
 * `[선택한 글 문서에 넣기]` reads the selection of the app on screen (or the
 * clipboard when nothing in it is chosen) and hands it to the same editor
 * insertion the Bible panel uses.
 */
import {
  WebContentsView,
  clipboard,
  ipcMain,
  shell,
  type BrowserWindow,
  type WebContents,
} from 'electron'
import { safeExternalUrl } from '@genoffice/electron-utils'
import {
  COMMENTARY_CHANNELS,
  PANEL_MIN_WEB_WIDTH,
  isPanelWebTab,
  panelWebApp,
  type CommentaryInsertResult,
  type PanelFrame,
  type PanelTab,
  type PanelViewState,
  type PanelWebTab,
} from '../shared/commentary-api'
import { insertIntoActiveTab } from './bible'

/** a strip shorter than this is a panel collapsing, not room for an app */
const PANEL_MIN_WEB_HEIGHT = 60

export interface CommentaryPanelDeps {
  shellWindow: () => BrowserWindow | null
}

let deps: CommentaryPanelDeps | null = null
const views = new Map<PanelWebTab, WebContentsView>()
let tab: PanelTab = 'bible'
let frame: PanelFrame | null = null
let visible = false
/** an editor view is covering the window (a slideshow): the panel steps aside */
let covered = false
/** the window whose close listener was installed, so a recreated shell re-hooks */
let hookedWindow: BrowserWindow | null = null

function shellWin(): BrowserWindow | null {
  const win = deps?.shellWindow() ?? null
  return win && !win.isDestroyed() ? win : null
}

/** the app view on screen, if the panel is showing one */
function shownView(): WebContentsView | null {
  if (!isPanelWebTab(tab)) return null
  return views.get(tab) ?? null
}

function external(target: string): void {
  const safe = safeExternalUrl(target)
  if (safe) void shell.openExternal(safe)
}

/** whether `url` stays inside the app the view was made for */
function insideApp(appUrl: string, url: string): boolean {
  try {
    return new URL(url).origin === new URL(appUrl).origin
  } catch {
    return false
  }
}

function createView(next: PanelWebTab): WebContentsView | null {
  const app = panelWebApp(next)
  if (!app) return null
  const view = new WebContentsView({
    webPreferences: {
      // a partition of its own keeps the apps' PWA storage in one place that
      // survives restarts, apart from any page the shell itself loads
      partition: 'persist:commentary',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  view.setVisible(false)
  // The apps link out to publishers and their own manuals; a link is for the
  // browser, not for a panel that would lose the place the reader was at.
  view.webContents.setWindowOpenHandler(({ url }) => {
    external(url)
    return { action: 'deny' }
  })
  view.webContents.on('will-navigate', (event, url) => {
    if (insideApp(app.url, url)) return
    event.preventDefault()
    external(url)
  })
  view.webContents.on('render-process-gone', () => {
    // the next visit builds a fresh view; the storage stays in the partition.
    // A crash while the app is on screen is rebuilt right away, so the panel
    // does not go blank until the tab is picked again.
    if (views.get(next) === view) views.delete(next)
    if (!view.webContents.isDestroyed()) view.webContents.close()
    if (tab === next && visible) ensureView(next)
    layoutPanelApps()
  })
  void view.webContents.loadURL(app.url)
  return view
}

function ensureView(next: PanelWebTab): WebContentsView | null {
  const existing = views.get(next)
  if (existing && !existing.webContents.isDestroyed()) return existing
  const win = shellWin()
  if (!win) return null
  const view = createView(next)
  if (!view) return null
  views.set(next, view)
  win.contentView.addChildView(view)
  return view
}

/** clamp a measured strip to the window, so a stale frame never lands off-screen */
function clampFrame(win: BrowserWindow, wanted: PanelFrame): PanelFrame | null {
  const { width, height } = win.getContentBounds()
  const x = Math.max(0, Math.min(Math.round(wanted.x), width))
  const y = Math.max(0, Math.min(Math.round(wanted.y), height))
  const w = Math.min(Math.round(wanted.width), width - x)
  const h = Math.min(Math.round(wanted.height), height - y)
  if (w < PANEL_MIN_WEB_WIDTH || h < PANEL_MIN_WEB_HEIGHT) return null
  return { x, y, width: w, height: h }
}

/**
 * Put the app on the strip the renderer measured — or take every app view off
 * the window. Called on each panel report, and again when the window is
 * restored or an editor view starts covering the window.
 */
export function layoutPanelApps(): void {
  const current = shownView()
  for (const [key, view] of views) {
    if (key !== tab) view.setVisible(false)
  }
  const win = shellWin()
  if (!win || !current || covered || !visible || !frame) {
    current?.setVisible(false)
    return
  }
  if (win.isMinimized()) {
    current.setVisible(false)
    return
  }
  const bounds = clampFrame(win, frame)
  if (!bounds) {
    current.setVisible(false)
    return
  }
  current.setBounds(bounds)
  current.setVisible(true)
}

/** an editor view took the whole window (slideshow) or gave it back */
export function setPanelAppsCovered(next: boolean): void {
  if (covered === next) return
  covered = next
  layoutPanelApps()
}

function sanitizeState(raw: unknown): PanelViewState | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<PanelViewState>
  const nextTab: PanelTab =
    value.tab === 'bible' || isPanelWebTab(value.tab) ? (value.tab as PanelTab) : 'bible'
  const nextFrame =
    value.frame &&
    typeof value.frame.x === 'number' &&
    typeof value.frame.y === 'number' &&
    typeof value.frame.width === 'number' &&
    typeof value.frame.height === 'number'
      ? {
          x: value.frame.x,
          y: value.frame.y,
          width: value.frame.width,
          height: value.frame.height,
        }
      : null
  return { tab: nextTab, visible: value.visible === true, frame: nextFrame }
}

function fromShell(sender: WebContents): boolean {
  const win = shellWin()
  return !!win && !win.isDestroyed() && sender.id === win.webContents.id
}

export async function readPanelSelection(view: WebContentsView): Promise<string> {
  try {
    const answer: unknown = await view.webContents.executeJavaScript(
      '(() => { const selection = window.getSelection(); return selection ? selection.toString() : "" })()',
      true,
    )
    return typeof answer === 'string' ? answer : ''
  } catch {
    return ''
  }
}

/**
 * Hand the chosen text to the active editor. A commentary page is read far more
 * often than it is navigated away from, so the selection of the view on screen
 * is what "선택한 글" means; a reader who copied instead still gets it from the
 * clipboard, and with neither the panel says there was nothing to insert.
 */
export async function insertPanelSelection(): Promise<CommentaryInsertResult> {
  const view = visible ? shownView() : null
  let text = view && !view.webContents.isDestroyed() ? (await readPanelSelection(view)).trim() : ''
  if (!text) text = clipboard.readText().trim()
  if (!text) return { result: { ok: false, mode: 'none' }, length: 0 }
  const result = await insertIntoActiveTab(text)
  return { result, length: text.length }
}

/** the app on screen, reloaded where it stands (its storage is kept) */
export function reloadPanelApp(): void {
  const view = shownView()
  if (!view || view.webContents.isDestroyed()) return
  view.webContents.reload()
}

function hookWindow(win: BrowserWindow): void {
  if (hookedWindow === win) return
  hookedWindow = win
  win.on('resize', () => layoutPanelApps())
  win.on('restore', () => layoutPanelApps())
  win.on('closed', () => {
    for (const view of views.values()) {
      if (!view.webContents.isDestroyed()) view.webContents.close()
    }
    views.clear()
    hookedWindow = null
  })
}

export function installCommentaryPanel(next: CommentaryPanelDeps): void {
  deps = next
  const win = shellWin()
  if (win) hookWindow(win)
}

export function registerCommentaryPanelIpc(): void {
  ipcMain.on(COMMENTARY_CHANNELS.setView, (event, state: unknown) => {
    if (!fromShell(event.sender)) return
    const parsed = sanitizeState(state)
    if (!parsed) return
    tab = parsed.tab
    visible = parsed.visible
    frame = parsed.frame
    if (visible && isPanelWebTab(tab) && frame) ensureView(tab)
    layoutPanelApps()
  })
  ipcMain.on(COMMENTARY_CHANNELS.refresh, (event) => {
    if (!fromShell(event.sender)) return
    reloadPanelApp()
  })
  ipcMain.handle(COMMENTARY_CHANNELS.insertSelection, (event) => {
    if (!fromShell(event.sender)) {
      return { result: { ok: false, mode: 'none' }, length: 0 } satisfies CommentaryInsertResult
    }
    return insertPanelSelection()
  })
}
