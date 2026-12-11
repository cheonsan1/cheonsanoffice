import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { normalizeAiSettings } from '@genoffice/ai-provider'
import { createDriveRunGuard, freeAiInUse, isFreeAi } from '../src/main/drive/drive-consent'

const settings = (provider: string, models: Record<string, string> = {}) =>
  normalizeAiSettings({
    provider,
    providers: Object.fromEntries(
      Object.entries(models).map(([id, model]) => [id, { apiKey: 'k', model }]),
    ),
  })

describe('freeAiInUse', () => {
  it('counts Gemini and a free OpenRouter model', () => {
    expect(freeAiInUse(settings('gemini', { gemini: 'gemini-3.5-flash-lite' }))).toBe(true)
    expect(freeAiInUse(settings('openrouter', { openrouter: 'google/gemma-4-31b-it:free' }))).toBe(
      true,
    )
  })

  it('does not count a paid OpenRouter model, a key provider, a subscription or auto', () => {
    expect(freeAiInUse(settings('openrouter', { openrouter: 'anthropic/claude-x' }))).toBe(false)
    expect(freeAiInUse(settings('anthropic', { anthropic: 'claude-x' }))).toBe(false)
    expect(freeAiInUse(settings('claude-code'))).toBe(false)
    expect(freeAiInUse(settings('auto'))).toBe(false)
  })

  it('reads a provider and model the same way', () => {
    expect(isFreeAi('gemini', '')).toBe(true)
    expect(isFreeAi('openrouter', 'x:free')).toBe(true)
    expect(isFreeAi('openrouter', 'x')).toBe(false)
    expect(isFreeAi('claude-code', '')).toBe(false)
  })
})

describe('Drive AI send guard', () => {
  const drivePath = 'drive-cache/shared.docx'
  const localPath = 'local.docx'

  function setup() {
    const guard = createDriveRunGuard({
      documentOf: (id) => (id === 1 ? drivePath : null),
      isDrivePath: (path) => path === drivePath,
      refusal: () => 'blocked',
    })
    const contents = Object.assign(new EventEmitter(), { id: 2, isDestroyed: () => false })
    return { ...guard, contents }
  }

  it('uses the same provider rule for Drive documents and generated tabs with Drive material', () => {
    const { check, trackMaterials, contents } = setup()
    trackMaterials(contents, [localPath, drivePath])

    for (const senderId of [1, contents.id]) {
      expect(check({ senderId, provider: 'gemini', model: '' })).toBe('blocked')
      expect(check({ senderId, provider: 'openrouter', model: 'x:free' })).toBe('blocked')
      expect(check({ senderId, provider: 'openrouter', model: 'x' })).toBeNull()
      expect(check({ senderId, provider: 'claude-code', model: '' })).toBeNull()
    }
    expect(check({ senderId: 3, provider: 'gemini', model: '' })).toBeNull()
  })

  it('allows local-only materials and forgets Drive material when its tab is destroyed', () => {
    const { check, trackMaterials, contents } = setup()
    const request = { senderId: contents.id, provider: 'gemini', model: '' }
    trackMaterials(contents, [localPath])
    expect(check(request)).toBeNull()
    trackMaterials(contents, [drivePath])
    expect(check(request)).toBe('blocked')
    contents.emit('destroyed')
    expect(check(request)).toBeNull()
  })
})
