// Owner: track T6 (help: how-to articles, replay first run, feedback, what's new, new version).
import { useCallback, useState } from 'react'
import type { AppPlatform } from '@genoffice/mobile-bridge/home'
import { IconChevronRight } from '../../components/MobileIcons'
import { Sheet } from '../../components/Sheet'
import { iconPx, ListRow, SettingsGroup } from '../../ds'
import { useMobileLocale } from '../../i18n'
import { HELP_ARTICLES, type HelpArticle } from '../../home/help/articles'
import { AccessGuide } from '../../home/help/AccessGuide'
import { useDeviceDocsAccess } from '../../home/help/deviceDocs'
import { FeedbackDialog } from '../../home/help/FeedbackDialog'
import { HelpArticleSheet } from '../../home/help/HelpArticleSheet'
import { openPrivacyPolicy, useAppInfo } from '../../home/help/feedback'
import { latestWhatsNewEntry, WHATS_NEW_ENTRIES } from '../../home/help/whatsNew'
import { WhatsNewSheet } from '../../home/help/WhatsNewSheet'
import { useHomeRuntime } from '../../home/homeRuntime'
import type { HomeHost } from '../../home/homeHost'
import { checkAppUpdateNow } from '../../home/appUpdate'
import { updateHomePrefs } from '../../home/prefsStore'
import './homeSettings.css'

export interface HelpSectionProps {
  /** Closes the settings screen (the same way as its back button). */
  readonly onClose: () => void
}

export function HelpSection({ onClose }: HelpSectionProps) {
  const { t, lang } = useMobileLocale()
  const runtime = useHomeRuntime()
  const info = useAppInfo(runtime?.client ?? null)
  const [article, setArticle] = useState<HelpArticle | null>(null)
  const [accessOpen, setAccessOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)

  const closeArticle = useCallback(() => setArticle(null), [])
  const closeAccess = useCallback(() => setAccessOpen(false), [])
  const closeFeedback = useCallback(() => setFeedbackOpen(false), [])
  const closeWhatsNew = useCallback(() => setWhatsNewOpen(false), [])

  // The app layer shows the first run as soon as the home is visible again (spec 3.13).
  const replayFirstRun = async () => {
    try {
      await updateHomePrefs({ firstRunDone: false })
    } catch {
      runtime?.showToast({ message: t('homeHelpReplayFailed'), tone: 'error' })
      return
    }
    onClose()
  }

  const openPrivacy = async () => {
    if (!runtime?.client) return
    try {
      await openPrivacyPolicy(runtime.client, lang)
    } catch {
      runtime.showToast({ message: t('homeHelpFeedbackOpenFailed'), tone: 'error' })
    }
  }

  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const checkUpdate = async () => {
    if (!runtime?.client || checkingUpdate) return
    setCheckingUpdate(true)
    try {
      await checkAppUpdateNow(runtime.client, t, runtime.showToast)
    } finally {
      setCheckingUpdate(false)
    }
  }

  const latest = latestWhatsNewEntry(info?.version ?? null, WHATS_NEW_ENTRIES)
  const chevron = <IconChevronRight size={iconPx('s')} className="mobile-chevron" />

  return (
    <>
      <SettingsGroup title={t('homeHelpSection')} testId="settings-help-section">
        {HELP_ARTICLES.map((item) => (
          <ListRow
            key={item.id}
            variant="settings"
            title={t(item.titleKey)}
            trailing={chevron}
            onPress={() => setArticle(item)}
            testId={`home-help-article-${item.id}`}
          />
        ))}
        <ListRow
          variant="settings"
          title={t('homeHelpAccessTitle')}
          trailing={chevron}
          onPress={() => setAccessOpen(true)}
          hasPopup="dialog"
          testId="home-help-access"
        />
        <ListRow
          variant="settings"
          title={t('homeHelpReplay')}
          onPress={() => void replayFirstRun()}
          testId="home-help-replay"
        />
        <ListRow
          variant="settings"
          title={t('homeHelpFeedback')}
          trailing={chevron}
          onPress={() => setFeedbackOpen(true)}
          hasPopup="dialog"
          testId="home-help-feedback"
        />
        <ListRow
          variant="settings"
          title={t('homeHelpWhatsNew')}
          trailing={chevron}
          onPress={() => setWhatsNewOpen(true)}
          hasPopup="dialog"
          testId="home-help-whats-new"
        />
        <ListRow
          variant="settings"
          title={t('homeUpdateCheck')}
          subtitle={info?.version}
          onPress={() => void checkUpdate()}
          disabled={checkingUpdate || !runtime?.client}
          testId="home-help-update-check"
        />
        <ListRow
          variant="settings"
          title={t('homeHelpPrivacy')}
          trailing={chevron}
          onPress={() => void openPrivacy()}
          testId="home-help-privacy"
        />
      </SettingsGroup>

      <HelpArticleSheet article={article} onClose={closeArticle} />
      <Sheet
        open={accessOpen}
        title={t('homeHelpAccessTitle')}
        closeLabel={t('homeHelpClose')}
        onClose={closeAccess}
        testId="home-help-access-sheet"
      >
        <HelpAccessGuide runtime={runtime} platform={info?.platform} />
      </Sheet>
      <FeedbackDialog open={feedbackOpen} onClose={closeFeedback} />
      <WhatsNewSheet open={whatsNewOpen} entries={latest ? [latest] : []} onClose={closeWhatsNew} />
    </>
  )
}

/** The access guide of Help, with the whole-device documents action where the device has it. */
function HelpAccessGuide({
  runtime,
  platform,
}: {
  readonly runtime: HomeHost | null
  readonly platform?: AppPlatform
}) {
  const { t } = useMobileLocale()
  const deviceDocs = useDeviceDocsAccess(runtime?.client ?? null, {
    onGranted: () => void runtime?.refreshHome(),
    onError: () => runtime?.showToast({ message: t('homeSetFailed'), tone: 'error' }),
  })
  return <AccessGuide platform={platform} deviceDocs={deviceDocs} />
}
