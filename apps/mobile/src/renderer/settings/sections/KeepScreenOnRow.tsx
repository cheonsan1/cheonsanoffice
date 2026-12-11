// Owner: track T6. "Keep the screen on while reading" switch (spec 3.15).
import { SwitchRow } from '../../ds'
import { useHomeRuntime } from '../../home/homeRuntime'
import { updateHomePrefs } from '../../home/prefsStore'
import { useMobileLocale } from '../../i18n'
import { useSettingsPrefs } from './settingsHooks'

export function KeepScreenOnRow() {
  const { t } = useMobileLocale()
  const runtime = useHomeRuntime()
  const { prefs } = useSettingsPrefs()

  return (
    <SwitchRow
      title={t('homeSetKeepScreenOn')}
      hint={t('homeSetKeepScreenOnDesc')}
      checked={prefs.keepScreenOnWhileReading}
      onChange={(on) => {
        updateHomePrefs({ keepScreenOnWhileReading: on }).catch(() =>
          runtime?.showToast({ message: t('homeSetFailed'), tone: 'error' }),
        )
      }}
      testId="home-set-keep-screen-on"
    />
  )
}
