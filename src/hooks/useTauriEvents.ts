import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import { useAppStore } from '../stores/appStore'
import type {
  AppConfig,
  ContextProfileSummary,
  InsertResult,
  PipelineState,
  RecordingDeadlineSnapshot,
  VoiceMode,
} from '../stores/appStore'
import { getHistory, updateConfig as persistConfig } from '../lib/tauri'
import { nextActiveScene } from '../lib/scene-switch'
import { toast } from '../components/toast-service'
import { capsuleErrorKeyFromPayload, type PipelineErrorPayload } from '../lib/capsuleError'

type Unlisten = () => void | Promise<void>

interface RecordingDeadlineNotice {
  sessionId: number
  recordingKind: 'dictation' | 'ask'
  secondsRemaining?: number
  effectiveMaxSeconds: number
  providerId: string
  explanationKey: string
}

function formatDeadlineDuration(seconds: number, t: ReturnType<typeof useTranslation>['t']) {
  if (seconds === 60) return t('recordingLimits.durationMinute', { count: 1 })
  if (seconds > 0 && seconds % 60 === 0) {
    return t('recordingLimits.durationMinutes', { count: seconds / 60 })
  }
  return t('recordingLimits.durationSeconds', { count: seconds })
}

function safeUnlisten(unlisten: Unlisten) {
  try {
    Promise.resolve(unlisten()).catch(() => {})
  } catch {
    // Dev HMR can leave Tauri listener handles stale.
  }
}

/** The level below which the microphone hears nothing at all; as in the app's back end. */
const MIC_DEAD_LEVEL = 0.0005

/** Listens to the back end's events. `history` is false in a window that shows none, which
 * then does not read it again after each dictation. */
export function useTauriEvents({ history = true }: { history?: boolean } = {}) {
  const { t } = useTranslation()
  // The setters never change: they are taken once, so that the many events this hears, such
  // as the microphone level many times a second, do not render the window again.
  const {
    setAudioVolume,
    setPartialTranscript,
    setFinalTranscript,
    appendPolishedChunk,
    setPipelineState,
    setRecordingDeadline,
    setActiveVoiceMode,
    setTargetApp,
    setLastInsertResult,
    setLastContext,
    setPipelineError,
    setAccessibilityTrusted,
    setHistory,
    applyPersistedConfigPatch,
    setHotkeyRegistrationError,
  } = useAppStore.getState()

  useEffect(() => {
    let cancelled = false
    const unlisteners: Unlisten[] = []

    function addListener<T>(event: string, handler: (payload: T) => void) {
      listen<T>(event, (e) => handler(e.payload))
        .then((unlisten) => {
          if (cancelled) {
            safeUnlisten(unlisten)
          } else {
            unlisteners.push(unlisten)
          }
        })
        .catch((err) => {
          console.error(`Failed to register listener for "${event}":`, err)
        })
    }

    addListener<number>('audio:volume', (volume) => {
      setAudioVolume(volume)
      // The microphone hears something after all.
      if (volume > MIC_DEAD_LEVEL && useAppStore.getState().micSilent) {
        useAppStore.getState().setMicSilent(false)
      }
    })
    addListener<null>('audio:silent', () => {
      useAppStore.getState().setMicSilent(true)
      toast(t('capsule.errors.micSilent'), 'info')
    })
    addListener<string>('stt:partial', setPartialTranscript)
    addListener<string>('stt:final', setFinalTranscript)
    addListener<string>('llm:chunk', appendPolishedChunk)
    addListener<PipelineState>('pipeline:state', (state) => {
      setPipelineState(state)
      if (state === 'preparing' || state === 'idle') {
        setRecordingDeadline(null)
      }
      // The words shown are of this dictation only.
      if (state === 'preparing') setPartialTranscript('')
      if (state === 'preparing' || state === 'recording' || state === 'ask_recording') {
        // Clear any previous error when starting a new pipeline run
        setPipelineError(null)
      }
      if (state === 'idle' && history) {
        // Don't clear pipelineError here — CapsuleError auto-resets after 2.5s.
        // Clearing here would swallow errors from failed start() calls that
        // transition Recording → Idle in rapid succession.
        // The newest entries are read again; older ones loaded with "load more" stay.
        getHistory(200, 0)
          .then((newest) => {
            const shown = useAppStore.getState().history
            const seen = new Set(newest.map((entry) => entry.id))
            setHistory([...newest, ...shown.filter((entry) => !seen.has(entry.id))])
          })
          .catch((err) => {
            console.error('Failed to refresh history:', err)
          })
      }
    })
    addListener<RecordingDeadlineSnapshot>('recording:deadline', setRecordingDeadline)
    addListener<RecordingDeadlineNotice>('recording:deadline-warning', (payload) => {
      toast(
        t('recordingLimits.deadlineWarning', {
          seconds: payload.secondsRemaining ?? 10,
        }),
        'info',
      )
    })
    addListener<RecordingDeadlineNotice>('recording:deadline-reached', (payload) => {
      toast(
        t('recordingLimits.deadlineReached', {
          duration: formatDeadlineDuration(payload.effectiveMaxSeconds, t),
          reason: t(payload.explanationKey),
        }),
        'info',
      )
    })
    addListener<VoiceMode | null>('pipeline:voice_mode', setActiveVoiceMode)
    addListener<string>('pipeline:target_app', setTargetApp)
    addListener<InsertResult>('pipeline:insert_result', setLastInsertResult)
    addListener<ContextProfileSummary>('pipeline:context', setLastContext)
    addListener<PipelineErrorPayload>('pipeline:error', (payload) => {
      const capsuleErrorKey = capsuleErrorKeyFromPayload(payload)
      setPipelineError(t(`capsule.errors.${capsuleErrorKey}`))
      if (capsuleErrorKey === 'accessibility_required') {
        setAccessibilityTrusted(false)
      }
    })
    addListener<{ code: string; details?: string }>('pipeline:warning', (payload) => {
      const message = t(`errors.${payload.code}`, { details: payload.details ?? '' })
      toast(message, 'info')
    })
    addListener<string[]>('dictionary:learned', (words) => {
      useAppStore.getState().setCapsuleNotice(t('capsule.learned', { words: words.join(', ') }))
    })
    addListener<string>('hotkey:registration-failed', (payload) => {
      setHotkeyRegistrationError(payload)
    })
    addListener<void>('hotkey:registration-recovered', () => {
      setHotkeyRegistrationError(null)
    })
    addListener<Partial<AppConfig>>('config:patch', (patch) => {
      applyPersistedConfigPatch(patch)
      if (patch.ui_language) {
        i18n.changeLanguage(patch.ui_language)
        localStorage.setItem('ui_language', patch.ui_language)
      }
    })

    // The switch-scene hotkey: each of the user's scenes in turn, then none.
    addListener<string>('hotkey:role', (role) => {
      if (role !== 'switchScene') return
      const { config, savedConfig, setConfig, setSavedConfig } = useAppStore.getState()
      if (config.custom_scenes.length === 0) return
      const active_scene = nextActiveScene(config.custom_scenes, config.active_scene)
      const saved = { ...(savedConfig ?? config), active_scene }
      setConfig({ ...config, active_scene })
      setSavedConfig(saved)
      Promise.resolve(persistConfig(saved)).catch(() => {})
      toast(
        active_scene
          ? i18n.t('scenes.switchedTo', { name: active_scene.name })
          : i18n.t('scenes.switchedOff'),
        'info',
      )
    })

    addListener<void>('tray:settings', () => {
      window.location.hash = '#/settings'
    })
    addListener<void>('tray:history', () => {
      window.location.hash = '#/history'
    })
    addListener<string>('navigate', (hash) => {
      window.location.hash = hash
    })
    addListener<void>('tray:about', () => {
      window.location.hash = '#/settings'
    })

    return () => {
      cancelled = true
      unlisteners.forEach(safeUnlisten)
    }
  }, [
    setAudioVolume,
    setPartialTranscript,
    setFinalTranscript,
    appendPolishedChunk,
    setPipelineState,
    setRecordingDeadline,
    setActiveVoiceMode,
    setTargetApp,
    setLastInsertResult,
    setLastContext,
    setPipelineError,
    setAccessibilityTrusted,
    setHistory,
    applyPersistedConfigPatch,
    setHotkeyRegistrationError,
    t,
    history,
  ])
}
