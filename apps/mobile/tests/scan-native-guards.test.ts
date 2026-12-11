import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const PLUGIN_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src-tauri',
  'plugins',
  'tauri-plugin-ieum-mobile',
)

const ANDROID_PLUGIN_DIR = resolve(
  PLUGIN_ROOT,
  'android/src/main/java/com/ieumoffice/mobile/plugin',
)
const IOS_PLUGIN_PATH = resolve(PLUGIN_ROOT, 'ios/Sources/IeumScanPlugin.swift')

describe('Android ML Kit temp URI deletion guard (source contract)', () => {
  it('defines a dedicated predicate restricting deletion to file: URIs inside cacheDir or filesDir', () => {
    const guardPath = resolve(ANDROID_PLUGIN_DIR, 'ScanTempUriGuard.kt')
    expect(existsSync(guardPath)).toBe(true)
    const guardKt = readFileSync(guardPath, 'utf8')

    expect(guardKt).toContain('fun resolveOwnedTempFile(')
    expect(guardKt).toContain('fun isOwnedAppTempFileUri(')
    expect(guardKt).toContain('fun deleteIfOwnedTempUri(')
    expect(guardKt).toContain('"file"')
    expect(guardKt).toContain('canonicalFile')
    expect(guardKt).toContain('File.separator')
    expect(guardKt).toContain('cacheDir')
    expect(guardKt).toContain('filesDir')
  })

  it('cleans up copied ML Kit page.imageUri and scanResult.pdf uri via ScanTempUriGuard', () => {
    const runtimeKt = readFileSync(resolve(ANDROID_PLUGIN_DIR, 'MlKitScanRuntime.kt'), 'utf8')
    expect(runtimeKt).toContain('ScanTempUriGuard.deleteIfOwnedTempUri(')
    expect(runtimeKt).toContain('page.imageUri')
    expect(runtimeKt).toContain('scanResult.pdf?.uri')
  })
})

describe('iOS IeumScanPlugin presentation guard (source contract)', () => {
  it('presents from the topmost presentedViewController and rejects if presentation fails', () => {
    const swift = readFileSync(IOS_PLUGIN_PATH, 'utf8')
    expect(swift).toContain('presentedViewController')
    expect(swift).toContain('topmostPresenter')
    expect(swift).toContain('presenter.presentedViewController !== controller')
    expect(swift).toContain('takePendingInvoke()')
    expect(swift).toContain('unable to present document scanner')
  })
})
