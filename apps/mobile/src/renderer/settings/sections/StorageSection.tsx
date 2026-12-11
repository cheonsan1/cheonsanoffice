// Owner: track T6 (storage: sizes, clearing temp files, recovery copies, received copies). Draws the AI result
// store rows that T7 owns below its own card.
import { useCallback, useEffect, useState } from 'react'
import {
  clearStorage,
  storageUsage,
  type AppPlatform,
  type ClearStorageKind,
  type StorageUsage,
} from '@genoffice/mobile-bridge/home'
import {
  clearSearchIndex,
  getSearchIndexStats,
  type SearchIndexStats,
} from '@genoffice/mobile-bridge/search'
import type { MobileAiSettingsSlot } from '../../ai/settingsSlot'
import { useActiveDocKey, useHomeRuntime } from '../../home/homeRuntime'
import { Button, SettingsGroup } from '../../ds'
import type { HomeHost } from '../../home/homeHost'
import { useMobileLocale } from '../../i18n'
import { AiStorageRows } from './AiSection'
import { formatBytes } from './homeSettingsModel'
import { SettingsConfirm } from './SettingsConfirm'
import './homeSettings.css'

export interface StorageSectionProps {
  readonly aiSlot?: MobileAiSettingsSlot
  readonly aiEnabled?: boolean
  readonly platform?: AppPlatform
}

export function StorageSection({ aiSlot, aiEnabled = false, platform }: StorageSectionProps) {
  const runtime = useHomeRuntime()
  // the document the app layer reports as open keeps its recovery copy when clearing
  const keepDocKey = useActiveDocKey() ?? undefined
  return (
    <>
      {runtime && <StorageCard host={runtime} activeDocKey={keepDocKey} platform={platform} />}
      <AiStorageRows slot={aiSlot} aiEnabled={aiEnabled} />
    </>
  )
}

function readUsage(raw: unknown): StorageUsage | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const num = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? value : null
  const recoveryBytes = num(record.recoveryBytes)
  const tempBytes = num(record.tempBytes)
  const backupBytes = num(record.backupBytes)
  if (recoveryBytes === null || tempBytes === null || backupBytes === null) return null
  const receivedBytes = num(record.receivedBytes)
  return receivedBytes === null
    ? { recoveryBytes, tempBytes, backupBytes }
    : { recoveryBytes, tempBytes, backupBytes, receivedBytes }
}

interface StorageCardProps {
  readonly host: HomeHost
  readonly activeDocKey?: string
  readonly platform?: AppPlatform
}

function StorageCard({ host, activeDocKey, platform }: StorageCardProps) {
  const { t, lang } = useMobileLocale()
  const client = host.client
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  const [indexStats, setIndexStats] = useState<SearchIndexStats | null>(null)
  const [pending, setPending] = useState<ClearStorageKind | 'searchIndex' | null>(null)
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    try {
      setUsage(readUsage(await storageUsage(client)))
    } catch {
      setUsage(null)
    }
    try {
      setIndexStats(await getSearchIndexStats(client))
    } catch {
      setIndexStats(null)
    }
  }, [client])

  useEffect(() => {
    void reload()
  }, [reload])

  const confirmClear = async () => {
    if (!pending || busy) return
    const kind = pending
    setBusy(true)
    try {
      const res: unknown =
        kind === 'searchIndex'
          ? await clearSearchIndex(client)
          : await clearStorage(
              client,
              kind,
              kind === 'recovery' || kind === 'received' ? activeDocKey : undefined,
            )
      setPending(null)
      const freed =
        res && typeof res === 'object' ? (res as { freedBytes?: unknown }).freedBytes : undefined
      if (typeof freed === 'number') {
        host.showToast(t('homeSetStorageCleared', { size: formatBytes(freed, lang) }))
      }
      await reload()
      // the home's recovery notice and recent list show what was just cleared
      if (kind === 'recovery' || kind === 'received') void host.refreshHome()
    } catch {
      setPending(null)
      host.showToast({ message: t('homeSetFailed'), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const cancel = useCallback(() => setPending(null), [])

  const sizeRow = (label: string, bytes: number | undefined) => (
    <div className="mobile-set-row">
      <span className="mobile-set-label">{label}</span>
      {bytes !== undefined && <span className="home-set-size">{formatBytes(bytes, lang)}</span>}
    </div>
  )

  return (
    <>
      <SettingsGroup title={t('homeSetStorageTitle')} testId="home-set-storage">
        {sizeRow(t('homeSetStorageRecovery'), usage?.recoveryBytes)}
        {sizeRow(t('homeSetStorageTemp'), usage?.tempBytes)}
        {sizeRow(t('homeSetStorageBackups'), usage?.backupBytes)}
        {usage?.receivedBytes !== undefined &&
          sizeRow(t('homeSetStorageReceived'), usage.receivedBytes)}
        {sizeRow(t('docSearchStorageIndex'), indexStats?.bytes)}
        <div className="mobile-row-actions home-set-block">
          <Button onClick={() => setPending('temp')} disabled={busy}>
            {t('homeSetStorageClearTemp')}
          </Button>
          <Button
            onClick={() => setPending('searchIndex')}
            disabled={busy}
            data-testid="home-set-storage-clear-search-index"
          >
            {t('docSearchStorageClearIndex')}
          </Button>
          {usage?.receivedBytes !== undefined && (
            <Button
              onClick={() => setPending('received')}
              disabled={busy}
              data-testid="home-set-storage-clear-received"
            >
              {t('homeSetStorageClearReceived')}
            </Button>
          )}
          <Button variant="danger" onClick={() => setPending('recovery')} disabled={busy}>
            {t('homeSetStorageClearRecovery')}
          </Button>
        </div>
      </SettingsGroup>
      <SettingsConfirm
        open={pending !== null}
        title={
          pending === 'recovery'
            ? t('homeSetStorageClearRecoveryTitle')
            : pending === 'received'
              ? t('homeSetStorageClearReceivedTitle')
              : pending === 'searchIndex'
                ? t('docSearchStorageClearIndexTitle')
                : t('homeSetStorageClearTempTitle')
        }
        body={
          pending === 'recovery'
            ? t('homeSetStorageClearRecoveryBody')
            : pending === 'received'
              ? t('homeSetStorageClearReceivedBody')
              : pending === 'searchIndex'
                ? t('docSearchStorageClearIndexBody')
                : t('homeSetStorageClearTempBody')
        }
        actionLabel={t('homeSetStorageClearAction')}
        busy={busy}
        platform={platform}
        onConfirm={() => void confirmClear()}
        onCancel={cancel}
      />
    </>
  )
}
