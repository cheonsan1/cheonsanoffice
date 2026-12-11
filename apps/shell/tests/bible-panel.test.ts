import { describe, expect, it } from 'vitest'
import {
  BIBLE_BOOKS,
  DEFAULT_BIBLE_PANEL_CHOICE,
  biblePanelInset,
  clampBiblePanelWidth,
  readBiblePanelChoice,
} from '../src/shared/bible-api'
import { composeQuote, parseReference } from '../src/renderer/src/bible/bible-model'
import { bibleVersion } from '../src/shared/bible-api'

/**
 * The two pure halves of the Bible panel: where the panel takes its width from
 * (shared with the main process) and what a typed reference and a picked set of
 * verses turn into.
 */

describe('bible panel geometry', () => {
  it('takes no room while closed', () => {
    expect(biblePanelInset({ ...DEFAULT_BIBLE_PANEL_CHOICE, scale: 1 }, 1400)).toBe(0)
  })

  it('keeps the document a minimum width on a narrow window', () => {
    const inset = biblePanelInset({ open: true, width: 560, scale: 1 }, 800)
    expect(inset).toBe(800 - 420)
  })

  it('clamps a stored width into the drag limits and survives a hand-edited file', () => {
    expect(clampBiblePanelWidth(10)).toBe(280)
    expect(clampBiblePanelWidth(5000)).toBe(560)
    expect(readBiblePanelChoice({ open: 'yes', width: 'wide' })).toEqual({
      open: false,
      width: 340,
    })
  })
})

describe('reference parsing', () => {
  it('reads a Korean book name with a chapter and verse', () => {
    const reference = parseReference('요한복음 3:16')
    expect(reference?.book.code).toBe('JHN')
    expect(reference?.chapter).toBe(3)
    expect(reference?.verseFrom).toBe(16)
    expect(reference?.verseTo).toBe(16)
  })

  it('reads an abbreviation, a verse range and a whole chapter', () => {
    expect(parseReference('시 23')?.book.code).toBe('PSA')
    expect(parseReference('시 23')?.verseFrom).toBeNull()
    const range = parseReference('창세기 1:1-5')
    expect(range?.verseFrom).toBe(1)
    expect(range?.verseTo).toBe(5)
    expect(parseReference('요 3장 16절')?.verseFrom).toBe(16)
  })

  it('reads an English name and a numbered book', () => {
    expect(parseReference('John 3:16')?.book.code).toBe('JHN')
    expect(parseReference('1 Samuel 3:1')?.book.code).toBe('1SA')
  })

  it('refuses text it could not place', () => {
    expect(parseReference('없는책 3:16')).toBeNull()
    expect(parseReference('요한복음 99')).toBeNull()
  })
})

describe('quote composition', () => {
  const version = bibleVersion('GAE')
  const book = BIBLE_BOOKS.find((entry) => entry.code === 'JHN')!
  const verses = [
    { verse: 16, text: '하나님이 세상을 이처럼 사랑하사' },
    { verse: 17, text: '하나님이 그 아들을 세상에 보내신 것은' },
  ]

  it('writes the reference line, then the numbered verses', () => {
    const quote = composeQuote(version, book, 3, verses, {
      includeNumbers: true,
      includeCitation: true,
    })
    expect(quote).toBe(
      '요한복음 3:16-17 (개역개정)\n16 하나님이 세상을 이처럼 사랑하사\n17 하나님이 그 아들을 세상에 보내신 것은',
    )
  })

  it('drops the numbers and the reference when both are unticked', () => {
    const quote = composeQuote(version, book, 3, verses, {
      includeNumbers: false,
      includeCitation: false,
    })
    expect(quote).toBe('하나님이 세상을 이처럼 사랑하사 하나님이 그 아들을 세상에 보내신 것은')
  })

  it('names an English version by its English book name', () => {
    const quote = composeQuote(
      bibleVersion('ESV'),
      book,
      3,
      [{ verse: 16, text: 'For God so loved the world' }],
      { includeNumbers: false, includeCitation: true },
    )
    expect(quote.split('\n')[0]).toBe('John 3:16 (ESV)')
  })
})
