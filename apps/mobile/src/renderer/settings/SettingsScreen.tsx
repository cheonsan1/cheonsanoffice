import type {
  HwpBackupEntry,
  MobileAiSettingsSnapshot,
  MobileAppPrefs,
  MobileAppPrefsPatch,
  MobileChatGptStatus,
  MobileRestoreTarget,
} from '@genoffice/mobile-bridge/transport'
import type { MobileAiSettingsSlot } from '../ai/settingsSlot'
import { useMobileLocale } from '../i18n'
import { useBackLayer } from '../shell/backStack'
import { IconBack, IeumAppIcon } from '../components/MobileIcons'
import { IconButton, iconPx } from '../ds'
import { useHomeRuntime } from '../home/homeRuntime'
import { AiEnabledRow, AiSection } from './sections/AiSection'
import { BackupsSection } from './sections/BackupsSection'
import { FoldersSection } from './sections/FoldersSection'
import { GeneralSection } from './sections/GeneralSection'
import { HelpSection } from './sections/HelpSection'
import { StorageSection } from './sections/StorageSection'
import { useAppInfo } from './sections/settingsHooks'

/** Shown in the about footer until the backend tells the real version (and in tests). */
const FALLBACK_VERSION = '0.1.0'

export interface SettingsContentProps {
  readonly prefs: MobileAppPrefs
  readonly aiSettings: MobileAiSettingsSnapshot
  readonly chatgptStatus: MobileChatGptStatus
  readonly backups: readonly HwpBackupEntry[]
  readonly onUpdatePrefs: (patch: MobileAppPrefsPatch) => void
  readonly onSelectProvider: (provider: string) => void
  readonly onValidateAndSaveKey: (params: {
    readonly provider: string
    readonly apiKey: string
    readonly freeOnly?: boolean
  }) => Promise<void>
  readonly onRemoveKey: (provider: string) => Promise<void>
  readonly onChatgptSignIn: (reconsent?: boolean) => Promise<void>
  readonly onChatgptSignOut: () => Promise<void>
  readonly onRestoreBackup: (backupId: string, target: MobileRestoreTarget) => Promise<void>
  readonly onDeleteBackup: (backupId: string) => Promise<void>
  readonly aiSlot?: MobileAiSettingsSlot
  /** Leaves the settings so the welcome guide can show. */
  readonly onReplayGuide: () => void
}

/** The settings themselves, drawn in the home's [Settings] tab and in `SettingsScreen`. */
export function SettingsContent({
  prefs,
  aiSettings,
  chatgptStatus,
  backups,
  onUpdatePrefs,
  onSelectProvider,
  onValidateAndSaveKey,
  onRemoveKey,
  onChatgptSignIn,
  onChatgptSignOut,
  onRestoreBackup,
  onDeleteBackup,
  aiSlot,
  onReplayGuide,
}: SettingsContentProps) {
  const { t } = useMobileLocale()
  // Sections that need a client are drawn only when the app layer put a runtime host in.
  const runtime = useHomeRuntime()
  const info = useAppInfo(runtime?.client ?? null)

  return (
    <div className="mobile-settings-content" data-testid="mobile-settings-screen">
      <GeneralSection prefs={prefs} onUpdatePrefs={onUpdatePrefs}>
        <AiEnabledRow prefs={prefs} onUpdatePrefs={onUpdatePrefs} />
      </GeneralSection>

      <AiSection
        prefs={prefs}
        aiSettings={aiSettings}
        chatgptStatus={chatgptStatus}
        onSelectProvider={onSelectProvider}
        onValidateAndSaveKey={onValidateAndSaveKey}
        onRemoveKey={onRemoveKey}
        onChatgptSignIn={onChatgptSignIn}
        onChatgptSignOut={onChatgptSignOut}
        slot={aiSlot}
      />

      {runtime && <FoldersSection host={runtime} platform={info?.platform} />}

      <BackupsSection
        backups={backups}
        onRestoreBackup={onRestoreBackup}
        onDeleteBackup={onDeleteBackup}
      />

      <StorageSection aiSlot={aiSlot} aiEnabled={prefs.aiEnabled} platform={info?.platform} />

      <HelpSection onClose={onReplayGuide} />

      <footer className="mobile-about-footer">
        <IeumAppIcon size={24} />
        <span className="mobile-about-name">{t('appTitle')}</span>
        <span className="mobile-about-ver">v{info?.version ?? FALLBACK_VERSION}</span>
      </footer>
    </div>
  )
}

export interface SettingsScreenProps extends Omit<SettingsContentProps, 'onReplayGuide'> {
  readonly onBack: () => void
}

/** The settings as a Back screen: opened over a document, or from a home without tabs. */
export function SettingsScreen({ onBack, ...content }: SettingsScreenProps) {
  const { t } = useMobileLocale()
  useBackLayer(true, onBack)
  return (
    <div className="mobile-page">
      <header className="mobile-appbar">
        <IconButton label={t('back')} icon={<IconBack size={iconPx('m')} />} onClick={onBack} />
        <h1 className="mobile-appbar-title">{t('settingsTitle')}</h1>
        <span className="mobile-header-spacer" aria-hidden="true" />
      </header>
      <main className="mobile-page-body mobile-settings-body">
        <SettingsContent {...content} onReplayGuide={onBack} />
      </main>
    </div>
  )
}
