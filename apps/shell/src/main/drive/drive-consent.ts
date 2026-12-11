import { isOpenRouterFreeModel, type AiSettings } from '@genoffice/ai-provider'
import type { AiRunGuard } from '@genoffice/electron-utils/ai-run-guard'
import type { HandoffWebContents } from '@genoffice/electron-utils/generate-handoff'

/**
 * Whether a provider and model are a free connection (decision 0085). Free
 * tiers may use what they receive to improve their models and offer no way
 * to turn that off, and Google's Workspace policy forbids handing Drive data
 * to a service that trains on it, so Drive files are not given to them.
 * OpenRouter counts only on a `:free` model; a Gemini key carries no free
 * marker, so Gemini always counts.
 */
export function isFreeAi(provider: string, model: string | undefined): boolean {
  if (provider === 'gemini') return true
  return provider === 'openrouter' && isOpenRouterFreeModel(model)
}

/** Whether the AI the person chose is a free connection; `auto` never lands on one */
export function freeAiInUse(settings: Pick<AiSettings, 'provider' | 'providers'>): boolean {
  const provider = settings.provider
  if (provider !== 'gemini' && provider !== 'openrouter') return false
  return isFreeAi(provider, settings.providers[provider]?.model)
}

export function createDriveRunGuard(deps: {
  documentOf(senderId: number): string | null
  isDrivePath(path: string): boolean
  refusal(): string
}): {
  check: AiRunGuard
  trackMaterials(contents: HandoffWebContents, paths: readonly string[]): void
} {
  // The handoff is consumed before the first send, and its contents can remain
  // in the draft, conversation, or document when the provider changes later.
  const tabsWithDriveMaterial = new Set<number>()
  return {
    check({ senderId, provider, model }) {
      if (!isFreeAi(provider, model)) return null
      const path = deps.documentOf(senderId)
      return tabsWithDriveMaterial.has(senderId) || (path && deps.isDrivePath(path))
        ? deps.refusal()
        : null
    },
    trackMaterials(contents, paths) {
      const id = contents.id
      if (
        contents.isDestroyed() ||
        tabsWithDriveMaterial.has(id) ||
        !paths.some(deps.isDrivePath)
      ) {
        return
      }
      tabsWithDriveMaterial.add(id)
      contents.once('destroyed', () => tabsWithDriveMaterial.delete(id))
    },
  }
}
