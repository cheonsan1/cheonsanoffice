import { readFileSync } from 'node:fs'
import * as CFB from 'cfb'
import { describe, expect, it } from 'vitest'
import { HwpDocument, initSync } from '@rhwp/core'
import { transformHwp5Password, hwp5PasswordKind } from '../src/main/hwp5-password'

initSync({
  module: readFileSync(new URL('../../../vendor/rhwp-core/rhwp_bg.wasm', import.meta.url)),
})

function entries(data: Buffer) {
  const file = CFB.read(data, { type: 'buffer' })
  return Object.fromEntries(
    file.FullPaths.flatMap((path, index) => {
      if (path.endsWith('/\u0001Sh33tJ5')) return []
      const entry = file.FileIndex[index]
      return entry?.type === 2 && entry.content
        ? [[path, Buffer.from(entry.content as Uint8Array)]]
        : []
    }),
  )
}

describe('HWP5 password envelope', () => {
  for (const name of [
    'nested-form.hwp',
    'memo-short-header-tail.hwp',
    'master-page-duplex-even-odd.hwp',
  ]) {
    it('preserves every stream and opens encrypted: ' + name, () => {
      const plain = readFileSync(new URL('./fixtures/' + name, import.meta.url))
      expect(hwp5PasswordKind(plain)).toBe('plain')
      const locked = transformHwp5Password(plain, 'sample secret', true)
      expect(hwp5PasswordKind(locked)).toBe('protected')
      expect(() => new HwpDocument(locked)).toThrow()
      expect(() => transformHwp5Password(locked, 'wrong', false)).toThrow()
      const original = new HwpDocument(plain)
      const unlocked = HwpDocument.openWithPassword(locked, 'sample secret')
      try {
        expect(unlocked.pageCount()).toBe(original.pageCount())
        expect(unlocked.getPageText(0)).toBe(original.getPageText(0))
        expect(entries(transformHwp5Password(locked, 'sample secret', false))).toEqual(
          entries(plain),
        )
      } finally {
        original.free()
        unlocked.free()
      }
    })
  }
})
