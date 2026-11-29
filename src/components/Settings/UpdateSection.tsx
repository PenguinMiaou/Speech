import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useAppStore } from '../../stores/appStore'
import { formatBytes } from '../../lib/format-bytes'
import { onUpdateProgress, updateCheck, updateDownload, updateRestart } from '../../lib/tauri'
import { autoCheckEnabled, setAutoCheckEnabled } from '../../lib/update'
import { Toggle } from './shared/Toggle'

const BUTTON =
  'rounded-md border border-border bg-bg-secondary px-3 py-2 text-[13px] text-text-primary transition-colors hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-50'

/** Asks for a newer release and installs it: only changed files where that is possible. */
export function UpdateSection() {
  const { t } = useTranslation()
  const status = useAppStore((s) => s.updateStatus)
  const setStatus = useAppStore((s) => s.setUpdateStatus)
  // Kept outside the page, so that leaving the settings and coming back shows it still going.
  const { busy, progress, failed } = useAppStore((s) => s.updateJob)
  const [auto, setAuto] = useState(autoCheckEnabled)

  const check = () => {
    if (useAppStore.getState().updateJob.busy) return
    const job = useAppStore.getState().setUpdateJob
    job({ busy: 'checking', failed: false })
    updateCheck()
      .then(setStatus)
      .catch(() => job({ failed: true }))
      .finally(() => job({ busy: null }))
  }

  // The new files are in place after this; the running app is the old one until it restarts.
  const download = () => {
    if (useAppStore.getState().updateJob.busy) return
    const job = useAppStore.getState().setUpdateJob
    job({ busy: 'downloading', progress: null, failed: false })
    // Its progress is heard while the settings are left too.
    const listening = Promise.resolve(onUpdateProgress((progress) => job({ progress }))).catch(
      () => undefined,
    )
    updateDownload()
      .then(updateCheck)
      .then(setStatus)
      .catch(() => job({ failed: true }))
      .finally(() => {
        job({ busy: null })
        void listening.then((stop) => stop?.())
      })
  }

  const canPatch = status?.available && status.patchBytes !== null
  // Nothing left to download: the new version is on disk and waits for a restart.
  const ready = canPatch && status.patchBytes === 0
  const percent =
    progress && progress.total > 0 ? Math.round((progress.downloaded / progress.total) * 100) : 0

  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {!ready && (
          <button type="button" className={BUTTON} disabled={busy !== null} onClick={check}>
            {t(busy === 'checking' ? 'settings.update.checking' : 'settings.update.check')}
          </button>
        )}
        {canPatch && !ready && (
          <button type="button" className={BUTTON} disabled={busy !== null} onClick={download}>
            {busy === 'downloading'
              ? t('settings.update.installing')
              : t('settings.update.install', {
                  version: status.latest,
                  size: formatBytes(status.patchBytes ?? 0),
                })}
          </button>
        )}
        {ready && (
          <button type="button" className={BUTTON} onClick={() => void updateRestart()}>
            {t('settings.update.restart')}
          </button>
        )}
        {/* Also the way out when the update could not be put in place from here. */}
        {status?.available && (status.patchBytes === null || failed) && (
          <button type="button" className={BUTTON} onClick={() => openUrl(status.releaseUrl)}>
            {t('settings.update.openPage', { version: status.latest })}
          </button>
        )}
      </div>
      {busy === 'downloading' && progress && progress.total > 0 && (
        <div className="space-y-1">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 overflow-hidden rounded-full bg-border"
          >
            <div className="h-full bg-accent transition-all" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-[12px] text-text-tertiary">
            {formatBytes(progress.downloaded)} / {formatBytes(progress.total)}
          </p>
        </div>
      )}
      {failed ? (
        <p className="text-[12px] text-error">{t('settings.update.failed')}</p>
      ) : ready ? (
        <p className="text-[12px] text-text-secondary">
          {t('settings.update.ready', { version: status.latest })}
        </p>
      ) : status && !status.available ? (
        <p className="text-[12px] text-text-tertiary">
          {t('settings.update.upToDate', { version: status.current })}
        </p>
      ) : null}
      <Toggle
        checked={auto}
        onChange={(enabled) => {
          setAuto(enabled)
          setAutoCheckEnabled(enabled)
        }}
        label={t('settings.update.auto')}
      />
    </div>
  )
}
