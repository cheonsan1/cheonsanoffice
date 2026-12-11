// Documents other apps send: what the wait and a failed open look like (cold start included).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MobileCommandError,
  type MobileClient,
  type MobileDocSession,
} from '@genoffice/mobile-bridge/transport'
import {
  incomingErrorKey,
  incomingOpeningName,
  receiveIncomingDocument,
  resetIncomingForTest,
} from '../src/renderer/home/incoming'
import { OpeningOverlay } from '../src/renderer/home/layer/OpeningOverlay'
import { MobileLocaleProvider } from '../src/renderer/i18n'

const session = (name: string) => ({ sessionId: name, name }) as unknown as MobileDocSession
const clientOf = (...queue: (MobileDocSession | null | Error)[]) =>
  ({
    consumePendingOpenIntent: async () => {
      const next = queue.shift() ?? null
      if (next instanceof Error) throw next
      return next
    },
  }) as unknown as MobileClient
const refusal = (code: string) =>
  new MobileCommandError({ code, messageKey: 'mobile.fs.x' } as never)

beforeEach(() => resetIncomingForTest())
afterEach(() => resetIncomingForTest())

describe('receiveIncomingDocument', () => {
  it('names the document while it opens and forgets it after', async () => {
    let during: string | null = null
    await receiveIncomingDocument(
      clientOf(session('a.hwpx')),
      async () => {
        during = incomingOpeningName()
      },
      () => {},
    )
    expect(during).toBe('a.hwpx')
    expect(incomingOpeningName()).toBeNull()
  })

  it('opens a file that arrives while another one opens, one after the other', async () => {
    const client = clientOf(session('a'), session('b'))
    const order: string[] = []
    const open = async (s: MobileDocSession) => {
      order.push(`start ${s.name}`)
      await Promise.resolve()
      order.push(`end ${s.name}`)
    }
    await Promise.all([
      receiveIncomingDocument(client, open, () => {}),
      receiveIncomingDocument(client, open, () => {}),
    ])
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b'])
  })

  it('reports an open that fails and keeps taking later files', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = vi.fn()
    const client = clientOf(session('a'), session('b'))
    await receiveIncomingDocument(client, () => Promise.reject(new Error('studio')), report)
    expect(report).toHaveBeenCalledWith('incomingOpenFailed')
    expect(error).toHaveBeenCalled()
    const open = vi.fn(async () => {})
    await receiveIncomingDocument(client, open, report)
    expect(open).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })

  it('tells a denied read from other failures and says nothing about a cancel', () => {
    expect(incomingErrorKey(refusal('PERMISSION_DENIED'))).toBe('incomingUnreadable')
    expect(incomingErrorKey(refusal('INTERNAL_ERROR'))).toBe('incomingOpenFailed')
    expect(incomingErrorKey(refusal('USER_CANCELLED'))).toBeUndefined()
  })
})

describe('opening overlay', () => {
  let root: Root
  let host: HTMLElement
  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })
  const overlay = () => host.querySelector('[data-testid="home-run-opening"]')

  it('shows the announced name from the first screen until the start-up take settles', async () => {
    act(() =>
      root.render(
        <MobileLocaleProvider lang="en">
          <OpeningOverlay />
        </MobileLocaleProvider>,
      ),
    )
    expect(overlay()).toBeNull()
    act(() => {
      ;(window as { __ieumIncomingPending?: string }).__ieumIncomingPending = 'plan.hwpx'
      window.dispatchEvent(new CustomEvent('ieum:incoming-pending'))
    })
    expect(overlay()?.textContent).toContain('plan.hwpx')
    await act(() =>
      receiveIncomingDocument(
        clientOf(),
        async () => {},
        () => {},
      ),
    )
    expect(overlay()).toBeNull()
  })
})
