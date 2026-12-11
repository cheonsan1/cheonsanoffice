// The annotation list (spec 3.7): highlights, underlines, squiggles, strikeouts and
// notes, saved or pending, anyone's. Pen drawings, shapes, text boxes, signatures and
// form fields are not listed; nothing on a page marked for deletion shows. Rows run in
// page order, top to bottom within a page; a linked highlight + note is one row.
import type { MarkupType } from '../../../../../../../pdf/src/shared/ipc'
import {
  loadSavedAnnots,
  type PageSavedAnnots,
} from '../../../../../../../pdf/src/renderer/annotation-catalog'
import { quadToRect } from '../../../../../../../pdf/src/renderer/annotations'
import type { NoteThreadItem } from '../../../../../../../pdf/src/renderer/note-threads'
import type { Rgb } from '../../../../../../../pdf/src/renderer/selection-colors'
import type { EditSnapshot, Op } from '../../edit/types'
import type { PdfOpenedDocument } from '../../view'
import {
  deleteMarkupOps,
  liveSavedMarkups,
  markupColorOf,
  markupTypeOf,
  type MarkupMatch,
  type MarkupWorld,
} from './markupOps'
import { shownAuthor } from './authorName'
import { findNoteLinks } from './noteLink'
import { NOTE_DEFAULT_COLOR, noteDeleteOps, pageThreads } from './noteOps'
import { runPdfPoint, textRunsOf, type PdfTextStyleLike, type TextRun } from './textRuns'

/** What the list reads of one page (see `createAnnotListLoader`). */
export interface AnnotListPage {
  readonly saved: PageSavedAnnots
  /** The page's text runs; undefined while not read (rows then carry no text). */
  readonly runs: readonly TextRun[] | undefined
  /** /T of the saved annotations by object number (markups have none in PageSavedAnnots). */
  readonly authors: ReadonlyMap<number, string>
}

export interface AnnotListRow {
  /** Stable key: 'm:S<objNum>' / 'm:P<id>' for markups, 'n:<thread key>' for notes. */
  readonly id: string
  readonly pageIndex: number
  readonly kind: MarkupType | 'note'
  readonly color: Rgb
  /** The marked text; null for notes, area highlights and pages whose text is not read. */
  readonly text: string | null
  /** A one-quad highlight over no text: shown as a picture area. */
  readonly area: boolean
  /** The note's text (a linked note, a markup's own comment, or a plain note). */
  readonly noteContents?: string
  readonly author?: string
  /** A highlight + note pair shown as one row. */
  readonly linked: boolean
  /** PDF-space bounds for scrolling to the item: [x1, y1, x2, y2]. */
  readonly rect: [number, number, number, number]
  /** The markup of the row, if any. */
  readonly markup?: MarkupMatch
  /** The note thread root of the row (a linked note or a plain note). */
  readonly note?: NoteThreadItem
  /** Replies to a commented saved markup (the comment itself lives on the markup). */
  readonly commentReplies?: readonly NoteThreadItem[]
}

export interface AnnotListInput {
  readonly edits: EditSnapshot
  /** Pages read so far, by original page index. */
  readonly pages: ReadonlyMap<number, AnnotListPage>
  /** Pages marked for deletion (default: the edits' deleted pages). */
  readonly deletedPages?: ReadonlySet<number>
  /** Display order of original pages (default: the edits' page order, else ascending). */
  readonly pageOrder?: readonly number[]
}

const boundsOf = (quads: readonly number[][]): [number, number, number, number] => {
  const rects = quads.map((q) => quadToRect([...q]))
  return [
    Math.min(...rects.map((r) => r[0])),
    Math.min(...rects.map((r) => r[1])),
    Math.max(...rects.map((r) => r[2])),
    Math.max(...rects.map((r) => r[3])),
  ]
}

const inside = (r: readonly number[], x: number, y: number): boolean =>
  x >= r[0]! && x <= r[2]! && y >= r[1]! && y <= r[3]!

/** The characters whose middles lie in one of the quads, in content order. */
export function markupText(quads: readonly number[][], runs: readonly TextRun[]): string {
  const rects = quads.map((q) => quadToRect([...q]))
  let text = ''
  for (const run of runs) {
    const n = run.str.length
    let piece = ''
    for (let i = 0; i < n; i++) {
      const [x, y] = runPdfPoint(run, ((i + 0.5) * run.width) / n, run.ascent - run.height / 2)
      if (rects.some((r) => inside(r, x, y))) piece += run.str[i]
    }
    if (piece) text += (text && run !== runs[0] ? ' ' : '') + piece
  }
  return text.replace(/\s+/g, ' ').trim()
}

/** Whether any text run's box meets the rectangle. */
function touchesText(rect: readonly number[], runs: readonly TextRun[]): boolean {
  return runs.some((run) => {
    const corners = [
      runPdfPoint(run, 0, run.ascent),
      runPdfPoint(run, run.width, run.ascent),
      runPdfPoint(run, 0, run.ascent - run.height),
      runPdfPoint(run, run.width, run.ascent - run.height),
    ]
    const xs = corners.map((c) => c[0])
    const ys = corners.map((c) => c[1])
    return (
      Math.max(...xs) > rect[0]! &&
      Math.min(...xs) < rect[2]! &&
      Math.max(...ys) > rect[1]! &&
      Math.min(...ys) < rect[3]!
    )
  })
}

const markupKey = (m: MarkupMatch): string =>
  'pending' in m ? `m:P${m.pending.id}` : `m:S${m.saved.objNum}`

/** An author worth listing: not empty and not the PC default name (authorName.ts). */
const nonEmpty = (s: string | undefined): string | undefined => shownAuthor(s) ?? undefined

function pageRows(
  edits: EditSnapshot,
  pageIndex: number,
  page: AnnotListPage | undefined,
): AnnotListRow[] {
  const world: MarkupWorld = { edits, saved: () => page?.saved.markups ?? [] }
  const markups: MarkupMatch[] = [
    ...edits.markups.filter((m) => m.pageIndex === pageIndex).map((m) => ({ pending: m })),
    ...liveSavedMarkups(world, pageIndex).map((a) => ({ saved: a })),
  ]
  const roots = pageThreads(edits, pageIndex, page?.saved.notes ?? [])
  const comments = new Map<number, NoteThreadItem>()
  const plainNotes: NoteThreadItem[] = []
  for (const root of roots) {
    if (root.saved && root.saved.type !== 'note') comments.set(root.saved.objNum, root)
    else plainNotes.push(root)
  }
  const links = findNoteLinks(markups, plainNotes)
  const linkedNote = new Map(links.map((l) => [l.markup, l.note]))
  const linkedNotes = new Set(links.map((l) => l.note))
  const runs = page?.runs

  const rows: AnnotListRow[] = markups.map((m) => {
    const quads = 'pending' in m ? m.pending.quads : m.saved.quads
    const rect = boundsOf(quads)
    const kind = markupTypeOf(m)
    const area =
      kind === 'highlight' && quads.length === 1 && runs !== undefined && !touchesText(rect, runs)
    const note = linkedNote.get(m)
    const comment = 'saved' in m ? comments.get(m.saved.objNum) : undefined
    const author = 'saved' in m ? nonEmpty(page?.authors.get(m.saved.objNum)) : undefined
    const noteContents = note?.contents ?? comment?.contents
    return {
      id: markupKey(m),
      pageIndex,
      kind,
      color: [...markupColorOf(m)] as Rgb,
      text: area || runs === undefined ? null : markupText(quads, runs),
      area,
      ...(noteContents !== undefined ? { noteContents } : {}),
      ...((author ?? nonEmpty(note?.author ?? comment?.author))
        ? { author: author ?? nonEmpty(note?.author ?? comment?.author) }
        : {}),
      linked: note !== undefined,
      rect,
      markup: m,
      ...(note ? { note } : {}),
      ...(comment && comment.replies.length > 0 ? { commentReplies: comment.replies } : {}),
    }
  })
  for (const note of plainNotes) {
    if (linkedNotes.has(note)) continue
    const [x, y] = note.at
    const noteAuthor = nonEmpty(note.author)
    rows.push({
      id: `n:${note.key}`,
      pageIndex,
      kind: 'note',
      color: [...(note.color ?? NOTE_DEFAULT_COLOR)] as Rgb,
      text: null,
      area: false,
      noteContents: note.contents,
      ...(noteAuthor ? { author: noteAuthor } : {}),
      linked: false,
      rect: [x, y - 18, x + 20, y],
      note,
    })
  }
  return rows.sort((a, b) => b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0])
}

/** The rows of the list, in page order and top to bottom within a page. */
export function collectAnnotList(input: AnnotListInput): AnnotListRow[] {
  const { edits } = input
  const deleted = input.deletedPages ?? edits.deleted
  const pageSet = new Set<number>(input.pages.keys())
  for (const m of edits.markups) pageSet.add(m.pageIndex)
  for (const d of edits.drawings) if (d.input.kind === 'note') pageSet.add(d.input.pageIndex)
  const order = input.pageOrder ?? edits.order
  const rank = new Map<number, number>()
  order?.forEach((p, i) => rank.set(p, i))
  const pages = [...pageSet]
    .filter((p) => !deleted.has(p))
    .sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || a - b)
  return pages.flatMap((p) => pageRows(edits, p, input.pages.get(p)))
}

/** The ops deleting what a row stands for (a pair or a thread goes whole). */
export function annotListDeleteOps(row: AnnotListRow): Op[] {
  if (row.markup) {
    return [
      ...deleteMarkupOps(row.markup),
      ...(row.note ? noteDeleteOps(row.note) : []),
      ...(row.commentReplies ?? []).flatMap(noteDeleteOps),
    ]
  }
  return row.note ? noteDeleteOps(row.note) : []
}

/** The PDF.js annotation fields the author reader needs. */
interface PdfJsAuthorData {
  readonly id?: string
  readonly titleObj?: { readonly str?: string } | null
  readonly title?: string
}

/** /T of each saved annotation of a page by object number, from PDF.js `getAnnotations`. */
export function authorsOf(annots: readonly unknown[]): Map<number, string> {
  const out = new Map<number, string>()
  for (const raw of annots) {
    const a = raw as PdfJsAuthorData
    const objNum = typeof a.id === 'string' ? /^(\d+)R$/.exec(a.id) : null
    const author = a.titleObj?.str ?? a.title ?? ''
    if (objNum && author) out.set(Number(objNum[1]), author)
  }
  return out
}

export interface AnnotListLoader {
  /** A page already read, if any. */
  page(pageIndex: number): AnnotListPage | undefined
  /** Read one page (once; concurrent callers share the read). */
  load(pageIndex: number): Promise<AnnotListPage>
}

/**
 * Reads pages for the list lazily, one page at a time: the saved markups and notes
 * (PC `loadSavedAnnots`), the authors, and the text runs. Independent of the
 * highlighter tool's run cache, which drops its runs when the tool goes off.
 */
export function createAnnotListLoader(proxy: PdfOpenedDocument['proxy']): AnnotListLoader {
  const done = new Map<number, AnnotListPage>()
  const loads = new Map<number, Promise<AnnotListPage>>()
  return {
    page: (pageIndex) => done.get(pageIndex),
    load(pageIndex) {
      const have = done.get(pageIndex)
      if (have) return Promise.resolve(have)
      let load = loads.get(pageIndex)
      if (!load) {
        load = (async () => {
          const savedLoad = loadSavedAnnots(proxy, pageIndex)
          let runs: readonly TextRun[] = []
          let authors = new Map<number, string>()
          try {
            const page = await proxy.getPage(pageIndex + 1)
            const [content, annots] = await Promise.all([
              page.getTextContent().catch(() => null),
              page.getAnnotations().catch(() => [] as unknown[]),
            ])
            if (content) {
              runs = textRunsOf(
                content.items,
                content.styles as Record<string, PdfTextStyleLike | undefined>,
              )
            }
            authors = authorsOf(annots as unknown[])
          } catch {
            // an unreadable page lists its annotations without text or authors
          }
          const result: AnnotListPage = { saved: await savedLoad, runs, authors }
          done.set(pageIndex, result)
          return result
        })()
        loads.set(pageIndex, load)
      }
      return load
    },
  }
}
