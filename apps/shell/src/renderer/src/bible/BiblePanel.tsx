import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { Params } from '@genoffice/i18n'
import {
  BIBLE_BOOKS,
  BIBLE_TRANSLATIONS,
  bibleBook,
  bibleVersion,
  isBibleVersionKey,
  isOriginalVersion,
  originalVersionForTestament,
  type BibleApi,
  type BibleInsertResult,
  type BiblePanelState,
  type BibleVerse,
  type BibleVersionKey,
} from '../../../shared/bible-api'
import type { CommentaryPanelApi, PanelTab } from '../../../shared/commentary-api'
import { bibleText, type BibleStringKey } from '../i18n/strings-bible'
import { useI18n } from '../locale'
import { composeQuote, parseReference, referenceLabel } from './bible-model'
import { parseChapter } from './bible-parse'
import './bible-panel.css'

declare global {
  interface Window {
    aiOfficeBible: BibleApi
    aiOfficeCommentary: CommentaryPanelApi
  }
}

interface BiblePanelProps {
  state: BiblePanelState
  /** painted width in window px (DIP); the views end left of it */
  inset: number
  /** the tab strip's painted height */
  top: number
  /** window content width, for the resizer */
  viewportWidth: number
  /** window content height */
  viewportHeight: number
  /** hidden while Home is on screen; the panel keeps its state meanwhile */
  hidden: boolean
}

type LoadStatus = 'loading' | 'ready' | 'error'
type FindMode = 'reference' | 'word'

interface SearchHit {
  bookCode: string
  chapter: number
  verse: number
  text: string
}

/** verses shown after a word search, so a common word does not flood the list */
const MAX_HITS = 200
const TOAST_MS = 2600

export function BiblePanel({
  state,
  inset,
  top,
  viewportWidth,
  viewportHeight,
  hidden,
}: BiblePanelProps) {
  const { lang } = useI18n()
  const tx = useCallback(
    (key: BibleStringKey, params?: Params) => bibleText(lang, key, params),
    [lang],
  )
  const scale = state.scale > 0 ? state.scale : 1

  const [panelTab, setPanelTab] = useState<PanelTab>('bible')
  const [versionKey, setVersionKey] = useState<BibleVersionKey>('GAE')
  const [bookCode, setBookCode] = useState('JHN')
  const [chapter, setChapter] = useState(3)
  const [verses, setVerses] = useState<BibleVerse[]>([])
  const [heading, setHeading] = useState<string | null>(null)
  const [status, setStatus] = useState<LoadStatus>('loading')
  const [reloadToken, setReloadToken] = useState(0)
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const anchorRef = useRef<number | null>(null)
  const [includeNumbers, setIncludeNumbers] = useState(true)
  const [includeCitation, setIncludeCitation] = useState(true)
  const [mode, setMode] = useState<FindMode>('reference')
  const [reference, setReference] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** the strip a commentary app fills; measured, never painted by this renderer */
  const webBodyRef = useRef<HTMLDivElement>(null)
  const searchToken = useRef(0)
  /** a verse to open and select once the chapter it belongs to has loaded */
  const pendingVerse = useRef<{ chapter: number; verse: number } | null>(null)

  const book = bibleBook(bookCode) ?? BIBLE_BOOKS[42]
  const version = bibleVersion(versionKey)
  const original = isOriginalVersion(versionKey)

  // The app views are Electron children that paint above this DOM: the panel
  // hands the main process the rectangle they should fill, from the element
  // that keeps the space, and takes it back by reporting nothing while the
  // Bible tab or a closed panel owns the strip.
  useEffect(() => {
    const commentary = window.aiOfficeCommentary
    if (!commentary) return
    if (panelTab === 'bible') {
      commentary.setView({ tab: 'bible', visible: false, frame: null })
      return
    }
    const node = webBodyRef.current
    if (!node) return
    const report = (): void => {
      const rect = node.getBoundingClientRect()
      commentary.setView({
        tab: panelTab,
        visible: !hidden,
        frame: hidden
          ? null
          : { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      })
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(node)
    window.addEventListener('resize', report)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
    }
  }, [panelTab, hidden, inset])

  const showToast = useCallback((text: string) => {
    setToast(text)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [])

  // one chapter: the main process answers from its cache or the publisher page
  useEffect(() => {
    let alive = true
    setStatus('loading')
    void window.aiOfficeBible.chapter({ version: versionKey, book: bookCode, chapter }).then(
      (result) => {
        if (!alive) return
        if (!result.ok) {
          setVerses([])
          setStatus('error')
          return
        }
        try {
          const parsed = parseChapter(versionKey, result.payload.body)
          setVerses(parsed.verses)
          setHeading(parsed.heading)
          setStatus(parsed.verses.length > 0 ? 'ready' : 'error')
          const pending = pendingVerse.current
          if (pending && pending.chapter === chapter) {
            pendingVerse.current = null
            setSelected(new Set([pending.verse]))
            anchorRef.current = pending.verse
            window.setTimeout(() => {
              listRef.current
                ?.querySelector(`[data-verse="${pending.verse}"]`)
                ?.scrollIntoView({ block: 'center' })
            }, 0)
          } else {
            setSelected(new Set())
            anchorRef.current = null
          }
        } catch {
          setVerses([])
          setStatus('error')
        }
      },
      () => {
        if (alive) {
          setVerses([])
          setStatus('error')
        }
      },
    )
    return () => {
      alive = false
    }
  }, [versionKey, bookCode, chapter, reloadToken])

  useEffect(() => {
    setReference(`${book.ko} ${chapter}`)
  }, [book.ko, chapter])

  const goTo = useCallback((nextBook: string, nextChapter: number) => {
    const target = bibleBook(nextBook)
    if (!target) return
    const clamped = Math.min(Math.max(1, nextChapter), target.chapters)
    setBookCode(target.code)
    setChapter(clamped)
    // the original edition follows the testament: a New Testament book is read
    // in NA28 even when a psalm was open a moment ago
    setVersionKey((current) =>
      isOriginalVersion(current) ? originalVersionForTestament(target.testament) : current,
    )
  }, [])

  /** the 원어 chip: BHS for an Old Testament book, NA28 for a New Testament one */
  const pickOriginal = useCallback(() => {
    setVersionKey(originalVersionForTestament(book.testament))
  }, [book.testament])

  const stepChapter = useCallback(
    (delta: number) => {
      const next = chapter + delta
      if (next < 1) return
      if (next > book.chapters) return
      setChapter(next)
    },
    [chapter, book.chapters],
  )

  const onReferenceSubmit = useCallback(() => {
    const parsed = parseReference(reference)
    if (!parsed) {
      showToast(tx('badReference'))
      return
    }
    goTo(parsed.book.code, parsed.chapter)
  }, [reference, goTo, showToast, tx])

  const onVerseClick = (event: { shiftKey: boolean }, verse: number) => {
    if (event.shiftKey && anchorRef.current !== null) {
      const from = Math.min(anchorRef.current, verse)
      const to = Math.max(anchorRef.current, verse)
      const next = new Set<number>()
      for (let number = from; number <= to; number += 1) next.add(number)
      setSelected(next)
      return
    }
    const next = new Set(selected)
    if (next.has(verse)) next.delete(verse)
    else next.add(verse)
    anchorRef.current = verse
    setSelected(next)
  }

  const pickedVerses = useMemo(
    () => verses.filter((verse) => selected.has(verse.verse)),
    [verses, selected],
  )

  const quote = useMemo(
    () => composeQuote(version, book, chapter, pickedVerses, { includeNumbers, includeCitation }),
    [version, book, chapter, pickedVerses, includeNumbers, includeCitation],
  )

  const onCopy = useCallback(() => {
    if (!quote) {
      showToast(tx('emptySelection'))
      return
    }
    void window.aiOfficeBible.copy(quote).then(
      (ok) => showToast(ok ? tx('copied') : tx('unsupported')),
      () => showToast(tx('unsupported')),
    )
  }, [quote, showToast, tx])

  const onInsert = useCallback(() => {
    if (!quote) {
      showToast(tx('emptySelection'))
      return
    }
    void window.aiOfficeBible.insert(quote).then(
      (result: BibleInsertResult) => {
        if (result.mode === 'inserted') showToast(tx('inserted'))
        else if (result.mode === 'pasted') showToast(tx('pasted'))
        else showToast(tx('unsupported'))
      },
      () => showToast(tx('unsupported')),
    )
  }, [quote, showToast, tx])

  /** the commentary apps' [선택한 글 문서에 넣기] */
  const onInsertSelection = useCallback(() => {
    const commentary = window.aiOfficeCommentary
    if (!commentary) {
      showToast(tx('unsupported'))
      return
    }
    void commentary.insertSelection().then(
      ({ result, length }) => {
        if (length === 0) showToast(tx('pickTextFirst'))
        else if (result.mode === 'inserted' || result.mode === 'pasted') showToast(tx('inserted'))
        else showToast(tx('unsupported'))
      },
      () => showToast(tx('unsupported')),
    )
  }, [showToast, tx])

  // ── word search: the whole book, one cached chapter at a time ──
  const runSearch = useCallback(() => {
    const needle = query.trim()
    if (!needle) return
    searchToken.current += 1
    const token = searchToken.current
    setHits([])
    setProgress({ done: 0, total: book.chapters })
    const found: SearchHit[] = []
    const lower = needle.toLowerCase()
    void (async () => {
      for (let number = 1; number <= book.chapters; number += 1) {
        if (searchToken.current !== token) return
        const result = await window.aiOfficeBible.chapter({
          version: versionKey,
          book: book.code,
          chapter: number,
        })
        if (searchToken.current !== token) return
        if (result.ok) {
          try {
            const parsed = parseChapter(versionKey, result.payload.body)
            for (const verse of parsed.verses) {
              if (verse.text.toLowerCase().includes(lower)) {
                found.push({
                  bookCode: book.code,
                  chapter: number,
                  verse: verse.verse,
                  text: verse.text,
                })
                if (found.length >= MAX_HITS) break
              }
            }
            setHits([...found])
          } catch {
            // a page that did not parse is a gap, not the end of the search
          }
        }
        setProgress({ done: number, total: book.chapters })
        if (found.length >= MAX_HITS) break
      }
      if (searchToken.current === token) setProgress({ done: book.chapters, total: book.chapters })
    })()
  }, [book, query, versionKey])

  const openHit = useCallback(
    (hit: SearchHit) => {
      setMode('reference')
      // the chapter loads through the effect above; the verse is selected there
      pendingVerse.current = { chapter: hit.chapter, verse: hit.verse }
      goTo(hit.bookCode, hit.chapter)
    },
    [goTo],
  )

  // ── resize: the panel's left edge, the one strip of it the document never covers ──
  const dragRef = useRef<{ pointerId: number; frame: number | null; width: number } | null>(null)
  const widthAt = (clientX: number) => (viewportWidth - clientX) / scale
  const onResizeDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { pointerId: event.pointerId, frame: null, width: widthAt(event.clientX) }
  }
  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    drag.width = widthAt(event.clientX)
    if (drag.frame === null) {
      drag.frame = requestAnimationFrame(() => {
        const current = dragRef.current
        if (!current) return
        current.frame = null
        window.aiOfficeBible.setWidth(current.width, false)
      })
    }
  }
  const endResize = (event: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (drag.frame !== null) cancelAnimationFrame(drag.frame)
    dragRef.current = null
    window.aiOfficeBible.setWidth(commit ? widthAt(event.clientX) : drag.width, true)
  }

  const onPanelKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    window.aiOfficeBible.setOpen(false)
  }

  const oldTestament = BIBLE_BOOKS.filter((entry) => entry.testament === 'OT')
  const newTestament = BIBLE_BOOKS.filter((entry) => entry.testament === 'NT')

  const selectionLabel = pickedVerses.length
    ? referenceLabel(book, chapter, pickedVerses)
    : `${book.ko} ${chapter}장`

  // the panel's three faces: the Bible the shell paints, and the two commentary
  // apps the main process puts in the strip measured below
  const panelTabs: Array<{ tab: PanelTab; emoji: string; label: string }> = [
    { tab: 'bible', emoji: '📖', label: tx('tabBible') },
    { tab: 'extractor', emoji: '📚', label: tx('tabExtractor') },
    { tab: 'splitter', emoji: '📑', label: tx('tabSplitter') },
  ]
  const activePanelTab = panelTabs.find((entry) => entry.tab === panelTab) ?? panelTabs[0]

  return (
    <aside
      className="bible-panel"
      aria-label={tx('panelTitle')}
      hidden={hidden}
      style={{ top, width: inset, height: Math.max(0, viewportHeight - top) }}
      onKeyDown={onPanelKey}
    >
      <div
        className="bible-panel-inner"
        style={{
          zoom: scale,
          width: inset / scale,
          height: Math.max(0, viewportHeight - top) / scale,
        }}
      >
        <header className="bp-head">
          <span className="bp-title">
            <span aria-hidden="true">{activePanelTab.emoji}</span> {activePanelTab.label}
          </span>
          <button
            className="bp-icon-btn"
            title={tx('hidePanel')}
            aria-label={tx('hidePanel')}
            onClick={() => window.aiOfficeBible.setOpen(false)}
          >
            ×
          </button>
        </header>

        <div className="bp-tabs" role="tablist" aria-label={tx('panelTitle')}>
          {panelTabs.map((entry) => (
            <button
              key={entry.tab}
              role="tab"
              aria-selected={entry.tab === panelTab}
              className={`bp-tab${entry.tab === panelTab ? ' active' : ''}`}
              onClick={() => setPanelTab(entry.tab)}
            >
              <span aria-hidden="true">{entry.emoji}</span> {entry.label}
            </button>
          ))}
        </div>

        {panelTab === 'bible' && (
          <>
            <div className="bp-versions" role="tablist" aria-label={tx('versionLabel')}>
              {BIBLE_TRANSLATIONS.map((entry) => (
                <button
                  key={entry.key}
                  role="tab"
                  aria-selected={entry.key === versionKey}
                  className={`bp-chip${entry.key === versionKey ? ' active' : ''}`}
                  onClick={() => {
                    if (isBibleVersionKey(entry.key)) setVersionKey(entry.key)
                  }}
                >
                  {entry.name}
                </button>
              ))}
              {/* one chip for both originals: the book's testament decides which */}
              <button
                role="tab"
                aria-selected={original}
                className={`bp-chip bp-chip-original${original ? ' active' : ''}`}
                onClick={pickOriginal}
              >
                {tx('original')}
              </button>
            </div>

            <div className="bp-modes" role="tablist">
              <button
                role="tab"
                aria-selected={mode === 'reference'}
                className={`bp-mode${mode === 'reference' ? ' active' : ''}`}
                onClick={() => setMode('reference')}
              >
                {tx('byReference')}
              </button>
              <button
                role="tab"
                aria-selected={mode === 'word'}
                className={`bp-mode${mode === 'word' ? ' active' : ''}`}
                onClick={() => setMode('word')}
              >
                {tx('byWord')}
              </button>
            </div>

            <div className="bp-picker">
              {mode === 'reference' ? (
                <>
                  <div className="bp-picker-row">
                    <select
                      className="bp-book"
                      aria-label={tx('bookLabel')}
                      value={bookCode}
                      onChange={(event) => goTo(event.target.value, 1)}
                    >
                      <optgroup label="구약">
                        {oldTestament.map((entry) => (
                          <option key={entry.code} value={entry.code}>
                            {entry.ko}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="신약">
                        {newTestament.map((entry) => (
                          <option key={entry.code} value={entry.code}>
                            {entry.ko}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <div className="bp-chapter">
                      <button
                        className="bp-icon-btn"
                        title={tx('prevChapter')}
                        aria-label={tx('prevChapter')}
                        disabled={chapter <= 1}
                        onClick={() => stepChapter(-1)}
                      >
                        ‹
                      </button>
                      <span className="bp-chapter-value">
                        {chapter}
                        <span className="bp-chapter-unit">{tx('chapterLabel')}</span>
                      </span>
                      <button
                        className="bp-icon-btn"
                        title={tx('nextChapter')}
                        aria-label={tx('nextChapter')}
                        disabled={chapter >= book.chapters}
                        onClick={() => stepChapter(1)}
                      >
                        ›
                      </button>
                    </div>
                  </div>
                  <div className="bp-picker-row">
                    <input
                      className="bp-ref-input"
                      value={reference}
                      placeholder={tx('referencePlaceholder')}
                      aria-label={tx('byReference')}
                      onChange={(event) => setReference(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return
                        if (event.key === 'Enter') onReferenceSubmit()
                      }}
                    />
                    <button className="bp-small-btn" onClick={onReferenceSubmit}>
                      {tx('byReference')}
                    </button>
                  </div>
                </>
              ) : (
                <div className="bp-picker-row">
                  <input
                    className="bp-ref-input"
                    value={query}
                    placeholder={tx('searchPlaceholder')}
                    aria-label={tx('searchPlaceholder')}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return
                      if (event.key === 'Enter') runSearch()
                    }}
                  />
                  <button className="bp-small-btn" onClick={runSearch}>
                    {tx('byWord')}
                  </button>
                </div>
              )}
            </div>

            {/* which original edition the verses below are in */}
            {original && (
              <div className="bp-original-badge" dir="ltr">
                <span className="bp-original-label">{versionKey}</span>
                <span className="bp-original-script">
                  {versionKey === 'BHS' ? tx('originalHebrew') : tx('originalGreek')}
                </span>
              </div>
            )}

            <div className="bp-body" ref={listRef}>
              {mode === 'reference' ? (
                status === 'loading' ? (
                  <p className="bp-hint">{tx('loading')}</p>
                ) : status === 'error' ? (
                  <div className="bp-hint">
                    <p>{tx('loadFailed')}</p>
                    <button
                      className="bp-small-btn"
                      onClick={() => setReloadToken((token) => token + 1)}
                    >
                      {tx('retry')}
                    </button>
                  </div>
                ) : (
                  <>
                    {heading && <p className="bp-heading">{heading}</p>}
                    <ul className="bp-verses" aria-label={`${book.ko} ${chapter}`}>
                      {verses.map((verse) => (
                        <li key={verse.verse}>
                          <button
                            data-verse={verse.verse}
                            className={`bp-verse${selected.has(verse.verse) ? ' selected' : ''}`}
                            aria-pressed={selected.has(verse.verse)}
                            onClick={(event) => onVerseClick(event, verse.verse)}
                          >
                            <span className="bp-verse-no">{verse.verse}</span>
                            <span
                              className={`bp-verse-text${original ? ' bp-original-text' : ''}`}
                              dir={version.dir ?? 'ltr'}
                              lang={
                                versionKey === 'BHS'
                                  ? 'he'
                                  : versionKey === 'NA28'
                                    ? 'grc'
                                    : undefined
                              }
                            >
                              {verse.text}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )
              ) : hits === null || progress.done < progress.total ? (
                <p className="bp-hint">
                  {hits === null && progress.total === 0
                    ? tx('searchPlaceholder')
                    : tx('searching', { done: progress.done, total: progress.total })}
                </p>
              ) : hits.length === 0 ? (
                <p className="bp-hint">{tx('noResults')}</p>
              ) : (
                <ul className="bp-hits">
                  {hits.map((hit) => (
                    <li key={`${hit.bookCode}-${hit.chapter}-${hit.verse}`}>
                      <button className="bp-hit" onClick={() => openHit(hit)}>
                        <span className="bp-hit-ref">
                          {bibleBook(hit.bookCode)?.abbr ?? hit.bookCode} {hit.chapter}:{hit.verse}
                        </span>
                        <span className="bp-hit-text">{hit.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <footer className="bp-foot">
              <label className="bp-check">
                <input
                  type="checkbox"
                  checked={includeNumbers}
                  onChange={(event) => setIncludeNumbers(event.target.checked)}
                />
                {tx('verseNumber')}
              </label>
              <label className="bp-check">
                <input
                  type="checkbox"
                  checked={includeCitation}
                  onChange={(event) => setIncludeCitation(event.target.checked)}
                />
                {tx('citation')}
              </label>
              <div className="bp-selection" title={selectionLabel}>
                {selectionLabel}
              </div>
              <div className="bp-actions">
                <button className="bp-btn" onClick={onCopy}>
                  {tx('copy')}
                </button>
                {/*
                 * The one filled button in this panel: quoting into the document is
                 * what the panel is open for. DESIGN.md allows one per window.
                 */}
                <button
                  className="bp-btn primary"
                  onClick={onInsert}
                  disabled={pickedVerses.length === 0}
                >
                  {tx('insert')}
                </button>
              </div>
            </footer>
          </>
        )}

        {panelTab !== 'bible' && (
          <>
            {/* the strip below belongs to a WebContentsView; these two buttons
             * are the only shell chrome over it */}
            <div className="bp-web-tools">
              <button className="bp-small-btn" onClick={() => window.aiOfficeCommentary?.refresh()}>
                {tx('refresh')}
              </button>
              <button className="bp-small-btn" onClick={onInsertSelection}>
                {tx('insertSelection')}
              </button>
              {/* the app itself paints above the panel's DOM, so its status
               * line has to sit in this row */}
              {toast && (
                <span className="bp-web-status" role="status">
                  {toast}
                </span>
              )}
            </div>
            <div className="bp-web-body" ref={webBodyRef} />
          </>
        )}

        {toast && panelTab === 'bible' && (
          <div className="bp-toast" role="status">
            {toast}
          </div>
        )}
      </div>

      <div
        className="bible-panel-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={tx('resizePanel')}
        title={tx('resizePanel')}
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={(event) => endResize(event, true)}
        onPointerCancel={(event) => endResize(event, false)}
        onLostPointerCapture={(event) => endResize(event, false)}
      />
    </aside>
  )
}
