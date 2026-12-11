import { describe, expect, it } from 'vitest'
import {
  COMMENTARY_CHANNELS,
  PANEL_MIN_WEB_WIDTH,
  PANEL_WEB_APPS,
  isPanelWebTab,
  panelWebApp,
} from '../src/shared/commentary-api'

/**
 * The panel's two commentary apps: which tabs the main process keeps a view
 * for, and the addresses it loads into them.
 */
describe('commentary apps in the right panel', () => {
  it('knows the two apps and nothing else', () => {
    expect(PANEL_WEB_APPS.map((app) => app.tab)).toEqual(['extractor', 'splitter'])
    expect(isPanelWebTab('extractor')).toBe(true)
    expect(isPanelWebTab('splitter')).toBe(true)
    expect(isPanelWebTab('bible')).toBe(false)
    expect(isPanelWebTab('https://example.test/')).toBe(false)
  })

  it('loads each app from its own address', () => {
    expect(panelWebApp('extractor')?.url).toBe('https://cheonsan1.github.io/commentary-extractor/')
    expect(panelWebApp('splitter')?.url).toBe(
      'https://commentary-splitter-pwa-dec8.cheonsan-4385.chatgpt.site/',
    )
    expect(panelWebApp('bible')).toBeNull()
  })

  it('keeps one channel each for the panel report, a reload and an insert', () => {
    expect(Object.values(COMMENTARY_CHANNELS)).toEqual([
      'commentary:set-view',
      'commentary:refresh',
      'commentary:insert-selection',
    ])
    expect(PANEL_MIN_WEB_WIDTH).toBeGreaterThan(0)
  })
})
