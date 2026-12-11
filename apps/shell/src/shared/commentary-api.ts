/**
 * The two commentary web apps the right panel can hold next to the Bible: the
 * extractor that turns a commentary PDF into a chapter-by-chapter document and
 * the splitter that cuts one into preaching units.
 *
 * They are ordinary web apps with their own service worker and IndexedDB, so
 * the panel cannot host them in an <iframe> (their publishers send
 * X-Frame-Options and the storage would belong to this origin). The main
 * process instead puts each one in a WebContentsView of its own and positions
 * it exactly over the strip of the panel the shell renderer leaves empty — the
 * renderer measures that rectangle (`PanelFrame`) and reports it here, so the
 * interface scale, a panel resize and a window resize all land in one place.
 *
 * No Electron, Node or DOM imports: the renderer, the main process and the
 * preload all read this module.
 */
import type { BibleInsertResult } from './bible-api'

/** The three things the right panel can show, in tab order. */
export type PanelTab = 'bible' | 'extractor' | 'splitter'

/** The tabs the main process owns a view for. */
export type PanelWebTab = Exclude<PanelTab, 'bible'>

export interface PanelWebApp {
  tab: PanelWebTab
  /** where the app is served from */
  url: string
}

export const PANEL_WEB_APPS: readonly PanelWebApp[] = [
  { tab: 'extractor', url: 'https://cheonsan1.github.io/commentary-extractor/' },
  { tab: 'splitter', url: 'https://commentary-splitter-pwa-dec8.cheonsan-4385.chatgpt.site/' },
]

export function panelWebApp(tab: PanelTab): PanelWebApp | null {
  return PANEL_WEB_APPS.find((app) => app.tab === tab) ?? null
}

export function isPanelWebTab(value: unknown): value is PanelWebTab {
  return PANEL_WEB_APPS.some((app) => app.tab === value)
}

/** A rectangle in window px (DIP), the same space WebContentsView bounds use. */
export interface PanelFrame {
  x: number
  y: number
  width: number
  height: number
}

/** the narrowest strip worth putting an app in; anything less is a closed panel */
export const PANEL_MIN_WEB_WIDTH = 80

/**
 * What the renderer knows about the panel right now: which tab is chosen,
 * whether the panel is on screen at all (it hides on Home), and the rectangle
 * the app should fill — null while the Bible tab or a collapsed strip leaves
 * no room.
 */
export interface PanelViewState {
  tab: PanelTab
  visible: boolean
  frame: PanelFrame | null
}

export interface CommentaryPanelApi {
  /** send the panel's current tab and the measured rectangle of its web area */
  setView(state: PanelViewState): void
  /** reload the app in the panel, keeping its storage */
  refresh(): void
  /**
   * Put the text chosen in the app (or, with nothing chosen, what the
   * clipboard holds) into the active editor, exactly as the Bible panel's
   * [문서에 넣기] does.
   */
  insertSelection(): Promise<CommentaryInsertResult>
}

export interface CommentaryInsertResult {
  result: BibleInsertResult
  /** how many characters were handed over; 0 means there was nothing to insert */
  length: number
}

export const COMMENTARY_CHANNELS = {
  /** send: PanelViewState */
  setView: 'commentary:set-view',
  /** send: nothing (reloads the web tab on screen) */
  refresh: 'commentary:refresh',
  /** invoke: nothing → CommentaryInsertResult */
  insertSelection: 'commentary:insert-selection',
} as const
