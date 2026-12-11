import { isMobileCommandError } from '@genoffice/mobile-bridge/transport'
import type { MobileStringKey } from '../../../i18n/strings'

const OPEN_ERRORS: Readonly<Record<string, MobileStringKey>> = {
  'mobile.format.notOpenable': 'formatNotOpenable',
  'mobile.format.legacyDoc': 'docxReadLegacy',
  'mobile.docx.tooLarge': 'docxReadTooLarge',
  'mobile.docx.encrypted': 'docxReadEncrypted',
}

export function documentOpenErrorKey(error: unknown): MobileStringKey | undefined {
  return isMobileCommandError(error) ? OPEN_ERRORS[error.messageKey] : undefined
}
