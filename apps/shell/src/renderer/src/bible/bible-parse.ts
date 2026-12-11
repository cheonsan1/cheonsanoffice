/**
 * Turns the publishers' pages into verse rows for the panel. The main process
 * only fetches (it has no DOM); the parsing happens here, where `DOMParser`
 * exists, and follows the structure the reading apps already rely on:
 *
 * - 대한성서공회: `<div id="tdBible1">` holds one `<span>` per verse whose first
 *   child is `<span class="number">`; footnotes sit in `<a class="comment">`
 *   and `<div class="D2">`.
 * - BibleHub: `<div class="chap">` holds paragraphs with `<span class="reftext">`
 *   marking each verse number and `<span class="footnote">` the notes.
 * - bolls.life: a JSON array of `{ verse, text }`.
 */
import type { BibleVerse, BibleVersionKey } from '../../../shared/bible-api'

export interface ParsedChapter {
  verses: BibleVerse[]
  /** a section heading the page prints above verse 1, when it has one */
  heading: string | null
}

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
}

function tidy(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function plainText(html: string): string {
  return tidy(
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&[a-z#0-9]+;/gi, (entity) => HTML_ENTITIES[entity.toLowerCase()] ?? entity),
  )
}

function hasClass(el: Element, name: string): boolean {
  return el.classList.contains(name)
}

function parseBolls(body: string): ParsedChapter {
  const rows: unknown = JSON.parse(body)
  if (!Array.isArray(rows)) throw new Error('bolls: not a list')
  const verses: BibleVerse[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const record = row as { verse?: unknown; text?: unknown }
    const verse = typeof record.verse === 'number' ? record.verse : Number(record.verse)
    const text = typeof record.text === 'string' ? plainText(record.text) : ''
    if (!Number.isInteger(verse) || verse < 1 || !text) continue
    verses.push({ verse, text })
  }
  return { verses, heading: null }
}

/** Move past the current element's whole subtree, to the next node after it. */
function skipSubtree(walker: TreeWalker): Node | null {
  const sibling = walker.nextSibling()
  if (sibling) return sibling
  let parent = walker.parentNode()
  while (parent) {
    const next = walker.nextSibling()
    if (next) return next
    parent = walker.parentNode()
  }
  return null
}

/**
 * Walk the chapter subtree in document order: a marker element starts a new
 * verse, skipped subtrees are notes and cross references, and the text between
 * them belongs to the verse being read.
 */
function walkVerses(
  root: Element,
  options: {
    isMarker: (el: Element) => boolean
    isSkipped: (el: Element) => boolean
    isHeading: (el: Element) => boolean
  },
): ParsedChapter {
  const verses: BibleVerse[] = []
  let heading: string | null = null
  let current: BibleVerse | null = null
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  )
  let node: Node | null = walker.currentNode
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (current) current.text += node.nodeValue ?? ''
      node = walker.nextNode()
      continue
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element
      if (options.isHeading(el)) {
        if (!heading && !current) heading = tidy(el.textContent ?? '')
        node = skipSubtree(walker)
        continue
      }
      if (options.isMarker(el)) {
        const number = Number.parseInt((el.textContent ?? '').trim(), 10)
        if (Number.isInteger(number) && number > 0 && (!current || number > current.verse)) {
          current = { verse: number, text: '' }
          verses.push(current)
        }
        node = skipSubtree(walker)
        continue
      }
      if (options.isSkipped(el)) {
        node = skipSubtree(walker)
        continue
      }
    }
    node = walker.nextNode()
  }
  const kept = verses
    .map((verse) => ({ verse: verse.verse, text: tidy(verse.text) }))
    .filter((verse) => verse.text.length > 0)
  return { verses: kept, heading: heading || null }
}

function parseBskorea(body: string): ParsedChapter {
  const doc = new DOMParser().parseFromString(body, 'text/html')
  const root = doc.querySelector('#tdBible1') ?? doc.querySelector('.bible_read')
  if (!root) throw new Error('bskorea: no chapter area')
  return walkVerses(root, {
    isMarker: (el) => el.tagName === 'SPAN' && hasClass(el, 'number'),
    isSkipped: (el) =>
      (el.tagName === 'A' && hasClass(el, 'comment')) ||
      hasClass(el, 'D2') ||
      el.tagName === 'SCRIPT' ||
      el.tagName === 'STYLE',
    isHeading: (el) => el.tagName === 'FONT' && hasClass(el, 'smallTitle'),
  })
}

function parseBiblehub(body: string): ParsedChapter {
  const doc = new DOMParser().parseFromString(body, 'text/html')
  const root = doc.querySelector('div.chap')
  if (!root) throw new Error('biblehub: no chapter area')
  return walkVerses(root, {
    isMarker: (el) => el.tagName === 'SPAN' && hasClass(el, 'reftext'),
    isSkipped: (el) =>
      hasClass(el, 'footnote') ||
      hasClass(el, 'crossref') ||
      hasClass(el, 'cross') ||
      hasClass(el, 'mainfootnotes') ||
      el.tagName === 'SUP' ||
      el.tagName === 'SCRIPT' ||
      el.tagName === 'STYLE',
    isHeading: (el) => el.tagName === 'P' && /heading|hdg/.test(el.className),
  })
}

/**
 * die-bibel.de (the German Bible Society: BHS, NA28) server-renders one
 * `<span class="verse … BHS.GEN.1.1" id="BHS.GEN.1.1">` per verse, holding
 * `<ibep-verse-text-renderer>` with the text. The id already carries the
 * verse number, so the markup needs no number walk — only the notes that can
 * sit inside a verse are dropped.
 */
function parseDiebibel(body: string, version: BibleVersionKey): ParsedChapter {
  const doc = new DOMParser().parseFromString(body, 'text/html')
  const verses: BibleVerse[] = []
  for (const el of Array.from(doc.querySelectorAll(`span.verse[id^="${version}."]`))) {
    const id = el.getAttribute('id') ?? ''
    const number = Number.parseInt(id.slice(id.lastIndexOf('.') + 1), 10)
    if (!Number.isInteger(number) || number < 1) continue
    const holder = el.querySelector('ibep-verse-text-renderer') ?? el
    for (const note of Array.from(
      holder.querySelectorAll('bible-f, .bible-f, bible-note, .bible-note, sup, .footnote'),
    )) {
      note.remove()
    }
    const text = tidy(holder.textContent ?? '')
    if (text) verses.push({ verse: number, text })
  }
  const heading = tidy(doc.querySelector('h1.bible-chapter-title')?.textContent ?? '')
  return { verses, heading: heading || null }
}

export function parseChapter(version: BibleVersionKey, body: string): ParsedChapter {
  if (version === 'HAN') return parseBolls(body)
  if (version === 'ESV') return parseBiblehub(body)
  if (version === 'BHS' || version === 'NA28') return parseDiebibel(body, version)
  return parseBskorea(body)
}
