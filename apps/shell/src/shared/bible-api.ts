/**
 * The Bible panel beside editor tabs: five Korean/English versions read from
 * the publishers' own pages and quoted into the document that is on screen.
 *
 * Like the files panel (`file-panel-api.ts`), editor tabs are WebContentsViews
 * that paint above every bit of shell DOM, so the panel cannot float over a
 * document. The main process shrinks the views by the panel's width instead and
 * the shell renderer paints the panel in the strip of window that frees up on
 * the right. Both sides derive that width from `biblePanelInset`.
 *
 * No Electron, Node or DOM imports: the renderer, the main process and unit
 * tests all read this module.
 */

/** Width the panel opens at the first time, in unscaled CSS px. */
export const BIBLE_PANEL_DEFAULT_WIDTH = 340
/** Narrowest width a drag can leave, in unscaled CSS px. */
export const BIBLE_PANEL_MIN_WIDTH = 280
/** Widest width a drag can leave, in unscaled CSS px. */
export const BIBLE_PANEL_MAX_WIDTH = 560
/** Window width the document keeps whatever the panel asks for. */
export const BIBLE_PANEL_MIN_DOCUMENT_PX = 420

/** `app-settings.json` key holding `{ open, width }` */
export const BIBLE_PANEL_SETTINGS_KEY = 'biblePanel'

export interface BiblePanelState {
  open: boolean
  /** unscaled CSS px; the painted width is `biblePanelInset` */
  width: number
  /** interface scale (View menu); the panel chrome is zoomed by it */
  scale: number
}

export interface BiblePanelChoice {
  open: boolean
  width: number
}

export const DEFAULT_BIBLE_PANEL_CHOICE: BiblePanelChoice = {
  open: false,
  width: BIBLE_PANEL_DEFAULT_WIDTH,
}

export function clampBiblePanelWidth(width: unknown): number {
  if (typeof width !== 'number' || !Number.isFinite(width)) return BIBLE_PANEL_DEFAULT_WIDTH
  return Math.round(Math.min(BIBLE_PANEL_MAX_WIDTH, Math.max(BIBLE_PANEL_MIN_WIDTH, width)))
}

/** The stored choice, read defensively: a hand-edited or old file never breaks the layout. */
export function readBiblePanelChoice(raw: unknown): BiblePanelChoice {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_BIBLE_PANEL_CHOICE }
  }
  const value = raw as Record<string, unknown>
  return {
    open: value.open === true,
    width: clampBiblePanelWidth(value.width ?? BIBLE_PANEL_DEFAULT_WIDTH),
  }
}

/**
 * How many window px (DIP) the panel takes from the right of the document area.
 * Zero while closed. The scaled width is capped so the document keeps
 * BIBLE_PANEL_MIN_DOCUMENT_PX of a narrow window.
 */
export function biblePanelInset(
  state: Pick<BiblePanelState, 'open' | 'width' | 'scale'>,
  windowWidth: number,
): number {
  if (!state.open) return 0
  const scale = Number.isFinite(state.scale) && state.scale > 0 ? state.scale : 1
  const wanted = Math.round(clampBiblePanelWidth(state.width) * scale)
  const room = Math.max(0, Math.floor(windowWidth) - BIBLE_PANEL_MIN_DOCUMENT_PX)
  return Math.max(0, Math.min(wanted, room))
}

/**
 * One version as the panel offers it. `source` is the publisher page the text
 * is read from; the acceptance test on this repo's side is the same five
 * versions the reading apps already use, plus the two original-language
 * editions (BHS, NA28) that the panel picks by testament.
 */
export type BibleVersionKey = 'GAE' | 'SAENEW' | 'COGNEW' | 'HAN' | 'ESV' | 'BHS' | 'NA28'

export type BibleSource = 'bskorea' | 'bolls' | 'biblehub' | 'diebibel'

export interface BibleVersion {
  key: BibleVersionKey
  /** the chip on the panel, in the order the reading apps show them */
  name: string
  /** the short form used in a citation, e.g. `(개역개정)` */
  short: string
  source: BibleSource
  /** the publisher's own code for this version */
  code: string
  /** `en` versions are shown with the English book name in a citation */
  lang: 'ko' | 'en'
  /** an original-language edition: no translation chip, chosen by the book's testament */
  original?: boolean
  /** writing direction of the verses, for the panel and the quote */
  dir?: 'rtl' | 'ltr'
}

export const BIBLE_VERSIONS: readonly BibleVersion[] = [
  { key: 'GAE', name: '개역개정', short: '개역개정', source: 'bskorea', code: 'GAE', lang: 'ko' },
  { key: 'SAENEW', name: '새번역', short: '새번역', source: 'bskorea', code: 'SAENEW', lang: 'ko' },
  {
    key: 'COGNEW',
    name: '공동번역',
    short: '공동번역',
    source: 'bskorea',
    code: 'COGNEW',
    lang: 'ko',
  },
  { key: 'HAN', name: '개역한글', short: '개역한글', source: 'bolls', code: 'KRV', lang: 'ko' },
  { key: 'ESV', name: 'ESV', short: 'ESV', source: 'biblehub', code: 'esv', lang: 'en' },
  {
    key: 'BHS',
    name: 'BHS',
    short: 'BHS',
    source: 'diebibel',
    code: 'BHS',
    lang: 'ko',
    original: true,
    dir: 'rtl',
  },
  {
    key: 'NA28',
    name: 'NA28',
    short: 'NA28',
    source: 'diebibel',
    code: 'NA28',
    lang: 'ko',
    original: true,
    dir: 'ltr',
  },
]

/** The five translation chips; the originals are reached through their own chip. */
export const BIBLE_TRANSLATIONS: readonly BibleVersion[] = BIBLE_VERSIONS.filter(
  (version) => !version.original,
)

/** The original-language editions, one per testament. */
export const BIBLE_ORIGINALS: readonly BibleVersion[] = BIBLE_VERSIONS.filter(
  (version) => version.original,
)

export function bibleVersion(key: BibleVersionKey): BibleVersion {
  return BIBLE_VERSIONS.find((version) => version.key === key) ?? BIBLE_VERSIONS[0]
}

export function isBibleVersionKey(value: unknown): value is BibleVersionKey {
  return BIBLE_VERSIONS.some((version) => version.key === value)
}

export function isOriginalVersion(key: BibleVersionKey): boolean {
  return bibleVersion(key).original === true
}

/**
 * The original-language edition a book of this testament is read in: the
 * Hebrew Bible (BHS) for the Old Testament, the Greek New Testament (NA28).
 */
export function originalVersionForTestament(testament: 'OT' | 'NT'): BibleVersionKey {
  return testament === 'NT' ? 'NA28' : 'BHS'
}

export interface BibleBook {
  /** USFM code, the name this repo's other Bible code already uses */
  code: string
  ko: string
  abbr: string
  en: string
  /** the path BibleHub uses for the book */
  hub: string
  testament: 'OT' | 'NT'
  chapters: number
}

/** The 66 books, in canonical order, with their chapter counts. */
export const BIBLE_BOOKS: readonly BibleBook[] = [
  {
    code: 'GEN',
    ko: '창세기',
    abbr: '창',
    en: 'Genesis',
    hub: 'genesis',
    testament: 'OT',
    chapters: 50,
  },
  {
    code: 'EXO',
    ko: '출애굽기',
    abbr: '출',
    en: 'Exodus',
    hub: 'exodus',
    testament: 'OT',
    chapters: 40,
  },
  {
    code: 'LEV',
    ko: '레위기',
    abbr: '레',
    en: 'Leviticus',
    hub: 'leviticus',
    testament: 'OT',
    chapters: 27,
  },
  {
    code: 'NUM',
    ko: '민수기',
    abbr: '민',
    en: 'Numbers',
    hub: 'numbers',
    testament: 'OT',
    chapters: 36,
  },
  {
    code: 'DEU',
    ko: '신명기',
    abbr: '신',
    en: 'Deuteronomy',
    hub: 'deuteronomy',
    testament: 'OT',
    chapters: 34,
  },
  {
    code: 'JOS',
    ko: '여호수아',
    abbr: '수',
    en: 'Joshua',
    hub: 'joshua',
    testament: 'OT',
    chapters: 24,
  },
  {
    code: 'JDG',
    ko: '사사기',
    abbr: '삿',
    en: 'Judges',
    hub: 'judges',
    testament: 'OT',
    chapters: 21,
  },
  { code: 'RUT', ko: '룻기', abbr: '룻', en: 'Ruth', hub: 'ruth', testament: 'OT', chapters: 4 },
  {
    code: '1SA',
    ko: '사무엘상',
    abbr: '삼상',
    en: '1 Samuel',
    hub: '1_samuel',
    testament: 'OT',
    chapters: 31,
  },
  {
    code: '2SA',
    ko: '사무엘하',
    abbr: '삼하',
    en: '2 Samuel',
    hub: '2_samuel',
    testament: 'OT',
    chapters: 24,
  },
  {
    code: '1KI',
    ko: '열왕기상',
    abbr: '왕상',
    en: '1 Kings',
    hub: '1_kings',
    testament: 'OT',
    chapters: 22,
  },
  {
    code: '2KI',
    ko: '열왕기하',
    abbr: '왕하',
    en: '2 Kings',
    hub: '2_kings',
    testament: 'OT',
    chapters: 25,
  },
  {
    code: '1CH',
    ko: '역대상',
    abbr: '대상',
    en: '1 Chronicles',
    hub: '1_chronicles',
    testament: 'OT',
    chapters: 29,
  },
  {
    code: '2CH',
    ko: '역대하',
    abbr: '대하',
    en: '2 Chronicles',
    hub: '2_chronicles',
    testament: 'OT',
    chapters: 36,
  },
  { code: 'EZR', ko: '에스라', abbr: '스', en: 'Ezra', hub: 'ezra', testament: 'OT', chapters: 10 },
  {
    code: 'NEH',
    ko: '느헤미야',
    abbr: '느',
    en: 'Nehemiah',
    hub: 'nehemiah',
    testament: 'OT',
    chapters: 13,
  },
  {
    code: 'EST',
    ko: '에스더',
    abbr: '에',
    en: 'Esther',
    hub: 'esther',
    testament: 'OT',
    chapters: 10,
  },
  { code: 'JOB', ko: '욥기', abbr: '욥', en: 'Job', hub: 'job', testament: 'OT', chapters: 42 },
  {
    code: 'PSA',
    ko: '시편',
    abbr: '시',
    en: 'Psalms',
    hub: 'psalms',
    testament: 'OT',
    chapters: 150,
  },
  {
    code: 'PRO',
    ko: '잠언',
    abbr: '잠',
    en: 'Proverbs',
    hub: 'proverbs',
    testament: 'OT',
    chapters: 31,
  },
  {
    code: 'ECC',
    ko: '전도서',
    abbr: '전',
    en: 'Ecclesiastes',
    hub: 'ecclesiastes',
    testament: 'OT',
    chapters: 12,
  },
  {
    code: 'SNG',
    ko: '아가',
    abbr: '아',
    en: 'Song of Songs',
    hub: 'songs',
    testament: 'OT',
    chapters: 8,
  },
  {
    code: 'ISA',
    ko: '이사야',
    abbr: '사',
    en: 'Isaiah',
    hub: 'isaiah',
    testament: 'OT',
    chapters: 66,
  },
  {
    code: 'JER',
    ko: '예레미야',
    abbr: '렘',
    en: 'Jeremiah',
    hub: 'jeremiah',
    testament: 'OT',
    chapters: 52,
  },
  {
    code: 'LAM',
    ko: '예레미야애가',
    abbr: '애',
    en: 'Lamentations',
    hub: 'lamentations',
    testament: 'OT',
    chapters: 5,
  },
  {
    code: 'EZK',
    ko: '에스겔',
    abbr: '겔',
    en: 'Ezekiel',
    hub: 'ezekiel',
    testament: 'OT',
    chapters: 48,
  },
  {
    code: 'DAN',
    ko: '다니엘',
    abbr: '단',
    en: 'Daniel',
    hub: 'daniel',
    testament: 'OT',
    chapters: 12,
  },
  {
    code: 'HOS',
    ko: '호세아',
    abbr: '호',
    en: 'Hosea',
    hub: 'hosea',
    testament: 'OT',
    chapters: 14,
  },
  { code: 'JOL', ko: '요엘', abbr: '욜', en: 'Joel', hub: 'joel', testament: 'OT', chapters: 3 },
  { code: 'AMO', ko: '아모스', abbr: '암', en: 'Amos', hub: 'amos', testament: 'OT', chapters: 9 },
  {
    code: 'OBA',
    ko: '오바댜',
    abbr: '옵',
    en: 'Obadiah',
    hub: 'obadiah',
    testament: 'OT',
    chapters: 1,
  },
  { code: 'JON', ko: '요나', abbr: '욘', en: 'Jonah', hub: 'jonah', testament: 'OT', chapters: 4 },
  { code: 'MIC', ko: '미가', abbr: '미', en: 'Micah', hub: 'micah', testament: 'OT', chapters: 7 },
  { code: 'NAM', ko: '나훔', abbr: '나', en: 'Nahum', hub: 'nahum', testament: 'OT', chapters: 3 },
  {
    code: 'HAB',
    ko: '하박국',
    abbr: '합',
    en: 'Habakkuk',
    hub: 'habakkuk',
    testament: 'OT',
    chapters: 3,
  },
  {
    code: 'ZEP',
    ko: '스바냐',
    abbr: '습',
    en: 'Zephaniah',
    hub: 'zephaniah',
    testament: 'OT',
    chapters: 3,
  },
  {
    code: 'HAG',
    ko: '학개',
    abbr: '학',
    en: 'Haggai',
    hub: 'haggai',
    testament: 'OT',
    chapters: 2,
  },
  {
    code: 'ZEC',
    ko: '스가랴',
    abbr: '슥',
    en: 'Zechariah',
    hub: 'zechariah',
    testament: 'OT',
    chapters: 14,
  },
  {
    code: 'MAL',
    ko: '말라기',
    abbr: '말',
    en: 'Malachi',
    hub: 'malachi',
    testament: 'OT',
    chapters: 4,
  },
  {
    code: 'MAT',
    ko: '마태복음',
    abbr: '마',
    en: 'Matthew',
    hub: 'matthew',
    testament: 'NT',
    chapters: 28,
  },
  {
    code: 'MRK',
    ko: '마가복음',
    abbr: '막',
    en: 'Mark',
    hub: 'mark',
    testament: 'NT',
    chapters: 16,
  },
  {
    code: 'LUK',
    ko: '누가복음',
    abbr: '눅',
    en: 'Luke',
    hub: 'luke',
    testament: 'NT',
    chapters: 24,
  },
  {
    code: 'JHN',
    ko: '요한복음',
    abbr: '요',
    en: 'John',
    hub: 'john',
    testament: 'NT',
    chapters: 21,
  },
  {
    code: 'ACT',
    ko: '사도행전',
    abbr: '행',
    en: 'Acts',
    hub: 'acts',
    testament: 'NT',
    chapters: 28,
  },
  {
    code: 'ROM',
    ko: '로마서',
    abbr: '롬',
    en: 'Romans',
    hub: 'romans',
    testament: 'NT',
    chapters: 16,
  },
  {
    code: '1CO',
    ko: '고린도전서',
    abbr: '고전',
    en: '1 Corinthians',
    hub: '1_corinthians',
    testament: 'NT',
    chapters: 16,
  },
  {
    code: '2CO',
    ko: '고린도후서',
    abbr: '고후',
    en: '2 Corinthians',
    hub: '2_corinthians',
    testament: 'NT',
    chapters: 13,
  },
  {
    code: 'GAL',
    ko: '갈라디아서',
    abbr: '갈',
    en: 'Galatians',
    hub: 'galatians',
    testament: 'NT',
    chapters: 6,
  },
  {
    code: 'EPH',
    ko: '에베소서',
    abbr: '엡',
    en: 'Ephesians',
    hub: 'ephesians',
    testament: 'NT',
    chapters: 6,
  },
  {
    code: 'PHP',
    ko: '빌립보서',
    abbr: '빌',
    en: 'Philippians',
    hub: 'philippians',
    testament: 'NT',
    chapters: 4,
  },
  {
    code: 'COL',
    ko: '골로새서',
    abbr: '골',
    en: 'Colossians',
    hub: 'colossians',
    testament: 'NT',
    chapters: 4,
  },
  {
    code: '1TH',
    ko: '데살로니가전서',
    abbr: '살전',
    en: '1 Thessalonians',
    hub: '1_thessalonians',
    testament: 'NT',
    chapters: 5,
  },
  {
    code: '2TH',
    ko: '데살로니가후서',
    abbr: '살후',
    en: '2 Thessalonians',
    hub: '2_thessalonians',
    testament: 'NT',
    chapters: 3,
  },
  {
    code: '1TI',
    ko: '디모데전서',
    abbr: '딤전',
    en: '1 Timothy',
    hub: '1_timothy',
    testament: 'NT',
    chapters: 6,
  },
  {
    code: '2TI',
    ko: '디모데후서',
    abbr: '딤후',
    en: '2 Timothy',
    hub: '2_timothy',
    testament: 'NT',
    chapters: 4,
  },
  {
    code: 'TIT',
    ko: '디도서',
    abbr: '딛',
    en: 'Titus',
    hub: 'titus',
    testament: 'NT',
    chapters: 3,
  },
  {
    code: 'PHM',
    ko: '빌레몬서',
    abbr: '몬',
    en: 'Philemon',
    hub: 'philemon',
    testament: 'NT',
    chapters: 1,
  },
  {
    code: 'HEB',
    ko: '히브리서',
    abbr: '히',
    en: 'Hebrews',
    hub: 'hebrews',
    testament: 'NT',
    chapters: 13,
  },
  {
    code: 'JAS',
    ko: '야고보서',
    abbr: '약',
    en: 'James',
    hub: 'james',
    testament: 'NT',
    chapters: 5,
  },
  {
    code: '1PE',
    ko: '베드로전서',
    abbr: '벧전',
    en: '1 Peter',
    hub: '1_peter',
    testament: 'NT',
    chapters: 5,
  },
  {
    code: '2PE',
    ko: '베드로후서',
    abbr: '벧후',
    en: '2 Peter',
    hub: '2_peter',
    testament: 'NT',
    chapters: 3,
  },
  {
    code: '1JN',
    ko: '요한1서',
    abbr: '요일',
    en: '1 John',
    hub: '1_john',
    testament: 'NT',
    chapters: 5,
  },
  {
    code: '2JN',
    ko: '요한2서',
    abbr: '요이',
    en: '2 John',
    hub: '2_john',
    testament: 'NT',
    chapters: 1,
  },
  {
    code: '3JN',
    ko: '요한3서',
    abbr: '요삼',
    en: '3 John',
    hub: '3_john',
    testament: 'NT',
    chapters: 1,
  },
  { code: 'JUD', ko: '유다서', abbr: '유', en: 'Jude', hub: 'jude', testament: 'NT', chapters: 1 },
  {
    code: 'REV',
    ko: '요한계시록',
    abbr: '계',
    en: 'Revelation',
    hub: 'revelation',
    testament: 'NT',
    chapters: 22,
  },
]

const BOOK_BY_CODE = new Map(BIBLE_BOOKS.map((book) => [book.code, book]))

export function bibleBook(code: string): BibleBook | null {
  return BOOK_BY_CODE.get(code) ?? null
}

/** The book code the 대한성서공회 pages use — lowercase USFM, with Jonah spelled `jnh`. */
export function bskoreaBookCode(code: string): string {
  return code === 'JON' ? 'jnh' : code.toLowerCase()
}

export interface BibleChapterPayload {
  version: BibleVersionKey
  book: string
  chapter: number
  /** raw publisher payload: an HTML page, or the JSON bolls.life serves */
  body: string
  /** where the text came from, for the source line under the list */
  url: string
  fetchedAt: number
}

export interface BibleChapterRequest {
  version: BibleVersionKey
  book: string
  chapter: number
}

export type BibleFetchFailure = 'network' | 'not-found' | 'too-large' | 'bad-request'

export type BibleChapterResult =
  | { ok: true; payload: BibleChapterPayload; cached: boolean }
  | { ok: false; failure: BibleFetchFailure }

export interface BibleVerse {
  verse: number
  text: string
}

export interface BibleInsertResult {
  ok: boolean
  /**
   * `inserted` — typed into the editor at its caret;
   * `pasted` — pasted into the tab's last focused spot (the Hangul editor);
   * `copied` — the tab cannot take the text, so it is on the clipboard.
   */
  mode: 'inserted' | 'pasted' | 'copied' | 'none'
}

export interface BibleApi {
  get(): Promise<BiblePanelState>
  setOpen(open: boolean): void
  /** live width during a drag (unscaled CSS px); `commit` stores it */
  setWidth(width: number, commit: boolean): void
  onChanged(handler: (state: BiblePanelState) => void): () => void
  /** one chapter, from the on-disk cache when it is there */
  chapter(request: BibleChapterRequest): Promise<BibleChapterResult>
  /** copy the composed quote without touching any editor */
  copy(text: string): Promise<boolean>
  /** put the composed quote into the active editor, or the clipboard */
  insert(text: string): Promise<BibleInsertResult>
}

export const BIBLE_CHANNELS = {
  /** invoke: BiblePanelState */
  get: 'bible:get',
  /** send: boolean */
  setOpen: 'bible:set-open',
  /** send: number, boolean */
  setWidth: 'bible:set-width',
  /** push: BiblePanelState */
  changed: 'bible:changed',
  /** invoke: BibleChapterRequest → BibleChapterResult */
  chapter: 'bible:chapter',
  /** invoke: string → boolean */
  copy: 'bible:copy',
  /** invoke: string → BibleInsertResult */
  insert: 'bible:insert',
} as const
