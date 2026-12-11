import { app, ipcMain, shell } from 'electron'
import { readAppSettings, writeAppSetting } from './app-settings'
import {
  MOBILE_APP_STORE_URL,
  MOBILE_STORE_CHANNELS,
  MOBILE_STORE_NOTICE_KEY,
  mobileStoreState,
  type MobileStoreState,
} from '../shared/mobile-store'

interface MobileStoreDeps {
  settingsPath: () => string
  lang: () => string
}

/** Home card and Settings → About row for the phone app (decision 0231) */
export function registerMobileStoreIpc(deps: MobileStoreDeps): void {
  const read = (): MobileStoreState =>
    mobileStoreState(
      app.getLocaleCountryCode(),
      deps.lang(),
      readAppSettings(deps.settingsPath())[MOBILE_STORE_NOTICE_KEY],
    )
  const markSeen = () => writeAppSetting(deps.settingsPath(), MOBILE_STORE_NOTICE_KEY, true)

  ipcMain.handle(MOBILE_STORE_CHANNELS.get, () => read())
  ipcMain.handle(MOBILE_STORE_CHANNELS.dismiss, () => markSeen())
  ipcMain.handle(MOBILE_STORE_CHANNELS.open, () => {
    markSeen()
    shell.openExternal(MOBILE_APP_STORE_URL).catch(() => {
      // no browser handler available; the QR code beside the button still works
    })
  })
}
