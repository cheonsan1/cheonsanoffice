/**
 * Reading a typed reference and composing the quote the panel copies or
 * quotes into a document. Kept apart from the panel so the two pure pieces
 * (what the user typed, what lands in the document) can be read on their own.
 */
import {
  BIBLE_BOOKS,
  type BibleBook,
  type BibleVerse,
  type BibleVersion,
} from '../../../shared/bible-api'

function normName(value: string): string {
  return value.replace(/[\s._]/g, '').toLowerCase()
}

const ALIAS = new Map<string, string>()

function addAlias(name: string, code: string): void {
  const key = normName(name)
  if (key) ALIAS.set(key, code)
}

for (const book of BIBLE_BOOKS) {
  for (const name of [book.code, book.ko, book.abbr, book.en, book.hub]) addAlias(name, book.code)
}

const EXTRA: Record<string, string> = {
  출애굽: 'EXO',
  시: 'PSA',
  시편: 'PSA',
  psalm: 'PSA',
  ps: 'PSA',
  아가서: 'SNG',
  songofsolomon: 'SNG',
  song: 'SNG',
  애가: 'LAM',
  요한일서: '1JN',
  요한이서: '2JN',
  요한삼서: '3JN',
  계시록: 'REV',
  창: 'GEN',
  창세: 'GEN',
  신약: '',
  마태: 'MAT',
  마가: 'MRK',
  누가: 'LUK',
  요한: 'JHN',
  사도: 'ACT',
  고전: '1CO',
  고후: '2CO',
  살전: '1TH',
  살후: '2TH',
  딤전: '1TI',
  딤후: '2TI',
  벧전: '1PE',
  벧후: '2PE',
  요일: '1JN',
  요이: '2JN',
  요삼: '3JN',
  jhn: 'JHN',
  mt: 'MAT',
  mk: 'MRK',
  lk: 'LUK',
  jn: 'JHN',
}

for (const [name, code] of Object.entries(EXTRA)) {
  if (code) addAlias(name, code)
}

export function findBook(name: string): BibleBook | null {
  const code = ALIAS.get(normName(name))
  return code ? (BIBLE_BOOKS.find((book) => book.code === code) ?? null) : null
}

export interface BibleReference {
  book: BibleBook
  chapter: number
  /** null when the reference names a whole chapter */
  verseFrom: number | null
  verseTo: number | null
}

/**
 * `요한복음 3:16`, `요 3장 16절`, `창 1`, `John 3:16-21`, `시 23` — the forms a
 * person types into the reference box.
 */
export function parseReference(raw: string): BibleReference | null {
  const text = raw.trim()
  if (!text) return null
  // the book part runs up to the first digit; a leading digit belongs to books
  // such as 1 Samuel, so it only counts when a letter follows it
  const match =
    /^(\D.{0,30}?|[1-3]\s*[^\s\d].{0,30}?)\s*(\d{1,3})\s*(?:[:장]\s*(\d{1,3})\s*(?:[-~]\s*(\d{1,3}))?\s*절?)?$/.exec(
      text,
    )
  if (!match) return null
  const book = findBook(match[1] ?? '')
  if (!book) return null
  const chapter = Number.parseInt(match[2] ?? '', 10)
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > book.chapters) return null
  const from = match[3] ? Number.parseInt(match[3], 10) : null
  const to = match[4] ? Number.parseInt(match[4], 10) : from
  if (from !== null && (!Number.isInteger(from) || from < 1)) return null
  if (to !== null && (!Number.isInteger(to) || to < (from ?? 1))) return null
  return { book, chapter, verseFrom: from, verseTo: to }
}

/** the verse span a citation names: one verse, a run, or a list of picks */
export function referenceLabel(
  book: BibleBook,
  chapter: number,
  verses: readonly BibleVerse[],
): string {
  const numbers = verses.map((verse) => verse.verse).sort((a, b) => a - b)
  if (numbers.length === 0) return `${book.ko} ${chapter}장`
  const contiguous = numbers.every(
    (number, index) => index === 0 || number === numbers[index - 1] + 1,
  )
  if (numbers.length === 1) return `${book.ko} ${chapter}:${numbers[0]}`
  if (contiguous) return `${book.ko} ${chapter}:${numbers[0]}-${numbers[numbers.length - 1]}`
  return `${book.ko} ${chapter}:${numbers.join(',')}`
}

export interface QuoteOptions {
  includeNumbers: boolean
  includeCitation: boolean
}

/**
 * What the two buttons hand over: the picked verses, with or without their
 * numbers, and with or without the reference line above them. An original
 * edition cites the way a study Bible does — `창 1:1, BHS` — because the
 * edition, not a translation, is what the reader has to look up.
 */
export function composeQuote(
  version: BibleVersion,
  book: BibleBook,
  chapter: number,
  verses: readonly BibleVerse[],
  options: QuoteOptions,
): string {
  const picked = [...verses].sort((a, b) => a.verse - b.verse)
  if (picked.length === 0) return ''
  const lines: string[] = []
  if (options.includeCitation) {
    const numbers = picked.map((verse) => verse.verse)
    const contiguous = numbers.every(
      (number, index) => index === 0 || number === numbers[index - 1] + 1,
    )
    const span =
      numbers.length === 1
        ? `${chapter}:${numbers[0]}`
        : contiguous
          ? `${chapter}:${numbers[0]}-${numbers[numbers.length - 1]}`
          : `${chapter}:${numbers.join(',')}`
    if (version.original) lines.push(`${book.abbr} ${span}, ${version.short}`)
    else {
      const name = version.lang === 'en' ? book.en : book.ko
      lines.push(`${name} ${span} (${version.short})`)
    }
  }
  if (options.includeNumbers) {
    for (const verse of picked) lines.push(`${verse.verse} ${verse.text}`)
  } else {
    lines.push(picked.map((verse) => verse.text).join(' '))
  }
  return lines.join('\n')
}
