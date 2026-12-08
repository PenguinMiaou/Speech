import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import type {
  AppConfig,
  HistoryEntry,
  DictionaryEntry,
  CorrectionRule,
  PlatformCapabilities,
  TranslationConfig,
  ContextFamily,
  FamilySceneAssignment,
  BrowserAccessStatus,
  BrowserTarget,
} from '../stores/appStore'

// Pipeline commands
export async function startRecording(): Promise<void> {
  return invoke('start_recording')
}

export async function stopRecording(): Promise<void> {
  return invoke('stop_recording')
}

export async function abortRecording(): Promise<void> {
  return invoke('abort_recording')
}

export async function setActiveTranslationTarget(code: string): Promise<TranslationConfig> {
  return invoke('set_active_translation_target', { code })
}

export type AppMatcherType = 'native_bundle_id' | 'native_executable' | 'exact_web_host'

export interface MappingCandidateView {
  generation: number
  matcherType: AppMatcherType
  displayValue: string
  suggestedLabel: string
  currentFamily: ContextFamily
  iconKey: string
}

export interface CustomAppMappingView {
  id: string
  label: string
  matcherType: AppMatcherType
  displayValue: string
  family: ContextFamily
  sceneId: string | null
  enabled: boolean
  iconKey: string
}

export interface SaveCustomAppMappingInput {
  candidateGeneration: number
  label: string
  family: ContextFamily
  sceneId: string | null
}

export interface UpdateCustomAppMappingInput {
  id: string
  label: string
  family: ContextFamily
  sceneId: string | null
  enabled: boolean
}

export async function getLatestMappingCandidate(): Promise<MappingCandidateView | null> {
  return invoke('get_latest_mapping_candidate')
}

export async function listCustomAppMappings(): Promise<CustomAppMappingView[]> {
  return invoke('list_custom_app_mappings')
}

export async function saveCustomAppMapping(
  input: SaveCustomAppMappingInput,
): Promise<CustomAppMappingView> {
  return invoke('save_custom_app_mapping', { input })
}

export async function updateCustomAppMapping(
  input: UpdateCustomAppMappingInput,
): Promise<CustomAppMappingView> {
  return invoke('update_custom_app_mapping', { input })
}

export async function setCustomAppMappingEnabled(id: string, enabled: boolean): Promise<void> {
  return invoke('set_custom_app_mapping_enabled', { id, enabled })
}

export async function deleteCustomAppMapping(id: string): Promise<void> {
  return invoke('delete_custom_app_mapping', { id })
}

export async function resetCustomAppMappings(): Promise<void> {
  return invoke('reset_custom_app_mappings')
}

export async function setFamilySceneAssignment(
  family: ContextFamily,
  sceneId: string | null,
): Promise<FamilySceneAssignment[]> {
  return invoke('set_family_scene_assignment', { input: { family, sceneId } })
}

export async function requestBrowserAccess(target: BrowserTarget): Promise<BrowserAccessStatus> {
  return invoke('request_browser_access', { target })
}

// Config commands
export async function getConfig(): Promise<AppConfig> {
  return invoke('get_config')
}

export async function updateConfig(config: AppConfig): Promise<void> {
  // Normal settings saves must never replay onboarding credentials.
  return invoke('update_config', { config: configWithoutProviderSecrets(config) })
}

export function configWithoutProviderSecrets(config: AppConfig): AppConfig {
  return { ...config, stt_api_key: '', stt_custom_api_key: '', llm_api_key: '' }
}

export async function saveOnboardingConfig(config: AppConfig): Promise<AppConfig> {
  if (config.stt_provider === 'custom-whisper' && config.stt_custom_api_key?.trim()) {
    await setCredential('stt', 'custom-whisper', config.stt_custom_api_key)
  } else if (
    config.stt_api_key?.trim() &&
    config.stt_provider !== 'custom-whisper' &&
    config.stt_provider !== 'apple-speech' &&
    config.stt_provider !== 'local-qwen3'
  ) {
    await setCredential('stt', config.stt_provider, config.stt_api_key)
  }
  if (config.llm_api_key?.trim()) {
    await setCredential('llm', config.llm_provider, config.llm_api_key)
  }
  const sanitized = configWithoutProviderSecrets(config)
  await updateConfig(sanitized)
  return getConfig()
}

export type RecordingLimitMode = 'auto' | 'custom'
export type SttTransport = 'fileUpload' | 'streaming' | 'localBuffered'
export type RecordingLimitSource = 'provider' | 'clientBuffer' | 'productSafety' | 'unknownUpstream'

export interface SttRecordingCapability {
  registryVersion: number
  providerId: string
  transport: SttTransport
  recommendedMaxSeconds: number
  hardMaxSeconds: number
  maxUploadBytes: number | null
  source: RecordingLimitSource
  explanationKey: string
}

export interface ResolvedSttRecordingLimit {
  capability: SttRecordingCapability
  mode: RecordingLimitMode
  requestedSeconds: number
  effectiveMaxSeconds: number
}

export async function getSttRecordingCapability(
  provider: string,
  mode: RecordingLimitMode,
  customSeconds: number,
): Promise<ResolvedSttRecordingLimit> {
  return invoke('get_stt_recording_capability', { provider, mode, customSeconds })
}

export type LlmModelCapability = 'certified' | 'best_effort' | 'unknown'

export interface CredentialStatus {
  namespace: string
  provider: string
  hasSecret: boolean
  updatedAt: string | null
  storage: 'unavailable' | 'os-vault' | 'session-only' | 'legacy-warning'
}

export async function getCredentialStatus(
  namespace: 'stt' | 'llm' | 'meeting_llm',
  provider: string,
): Promise<CredentialStatus> {
  return invoke('get_credential_status', { namespace, provider })
}

export async function readCredential(
  namespace: 'stt' | 'llm' | 'meeting_llm',
  provider: string,
): Promise<string | null> {
  return invoke('read_credential', { namespace, provider })
}

export async function setCredential(
  namespace: 'stt' | 'llm' | 'meeting_llm',
  provider: string,
  value: string,
): Promise<void> {
  return invoke('set_credential', { namespace, provider, value })
}

export async function clearCredential(namespace: 'stt' | 'llm', provider: string): Promise<void> {
  return invoke('clear_credential', { namespace, provider })
}

export async function migrateLegacyCredentials(): Promise<void> {
  return invoke('migrate_legacy_credentials')
}

export async function setCapsuleAutoHide(enabled: boolean): Promise<void> {
  return invoke('set_capsule_auto_hide', { enabled })
}

export interface InputDevice {
  id: string
  name: string
  is_default: boolean
}

export async function listInputDevices(): Promise<InputDevice[]> {
  return invoke('list_input_devices')
}

export async function getPlatformCapabilities(): Promise<PlatformCapabilities> {
  return invoke('get_platform_capabilities')
}

export async function getHotkeyRegistrationError(): Promise<string | null> {
  return invoke('get_hotkey_registration_error')
}

export interface HotkeyBindingStatus {
  value: string
  valid: boolean
}

export type HotkeyAdapter = 'tauriGlobalShortcut' | 'nativeHook' | 'unavailable'
export type HotkeyInstallState = 'starting' | 'installed' | 'failed' | 'disabled'
export type HotkeyRole =
  | 'dictation'
  | 'ask'
  | 'translate'
  | 'editSelection'
  | 'switchScene'
  | 'openApp'

export interface HotkeyStatusError {
  code: string
  message: string
}

export interface HotkeyRoleStatus {
  role: HotkeyRole | string
  index: number
  display: string
  backend: HotkeyAdapter
  valid: boolean
  conflictWith: { role: HotkeyRole | string; index: number } | null
  adapter: HotkeyAdapter
  state: HotkeyInstallState
  message: string | null
  lastError: HotkeyStatusError | null
}

export interface HotkeyCapability {
  platform: 'macos' | 'windows' | 'linux' | 'unknown' | string
  sessionType: 'wayland' | 'x11' | 'unknown' | string
  supportsGlobalHotkey: boolean
  supportsHoldMode: boolean
  supportsReleasedEdge: boolean
  supportsSideSpecificModifiers: boolean
  requiresAccessibilityPermission: boolean
  statusHint: string | null
}

export interface HotkeyStatus {
  dictation: HotkeyBindingStatus
  ask: HotkeyBindingStatus
  conflict: boolean
  registration_error: string | null
  roles: HotkeyRoleStatus[]
  capability: HotkeyCapability
}

export async function getHotkeyStatus(): Promise<HotkeyStatus> {
  return invoke('get_hotkey_status')
}

export type DiagnosticStatus = 'ok' | 'warning' | 'error' | 'notApplicable' | 'checking'

export interface DiagnosticRow {
  id: 'microphone' | 'accessibility' | 'hotkey' | 'clipboard' | 'insertion' | 'platform' | string
  status: DiagnosticStatus
  message: string
  action: string | null
  lastCheckedAt: string
}

export interface SystemDiagnosticsReport {
  checkedAt: string
  rows: DiagnosticRow[]
}

export async function getSystemDiagnostics(): Promise<SystemDiagnosticsReport> {
  return invoke('get_system_diagnostics')
}

/** A report to send when something goes wrong: shareable settings, checks and the newest log. */
export async function diagnosticReport(): Promise<string> {
  return invoke('diagnostic_report')
}

export interface SttProviderDiagnosticIssue {
  code: string
  message: string
}

export interface SttProviderDiagnostics {
  provider: string
  kind: 'localCompatible' | 'builtinLocal' | 'byokRemote' | 'unknown'
  endpoint: string | null
  model: string | null
  requiresApiKey: boolean
  apiKeyConfigured: boolean
  ready: boolean
  issues: SttProviderDiagnosticIssue[]
}

export async function getSttProviderDiagnostics(
  apiKey: string,
  provider: string,
  customBaseUrl?: string,
  customModel?: string,
  providerRegion?: string,
): Promise<SttProviderDiagnostics> {
  return invoke('get_stt_provider_diagnostics', {
    apiKey,
    provider,
    customBaseUrl,
    customModel,
    providerRegion,
  })
}

// Connection test
export async function testSttConnection(
  apiKey: string,
  provider: string,
  customBaseUrl?: string,
  customModel?: string,
  volcengineResourceId?: string,
  providerRegion?: string,
): Promise<boolean> {
  return invoke('test_stt_connection', {
    apiKey,
    provider,
    customBaseUrl,
    customModel,
    volcengineResourceId,
    providerRegion,
  })
}

// Latency benchmark — returns round-trip time in milliseconds
export async function benchSttConnection(
  apiKey: string,
  provider: string,
  customBaseUrl?: string,
  customModel?: string,
  volcengineResourceId?: string,
  providerRegion?: string,
): Promise<number> {
  return invoke('bench_stt_connection', {
    apiKey,
    provider,
    customBaseUrl,
    customModel,
    volcengineResourceId,
    providerRegion,
  })
}

export interface LlmBenchResult {
  latencyMs: number
  reasoningActive: boolean
}

export async function benchLlmConnection(
  apiKey: string,
  provider: string,
  baseUrl: string,
  model: string,
  apiFormat: string,
): Promise<LlmBenchResult> {
  return invoke('bench_llm_connection', { apiKey, provider, baseUrl, model, apiFormat })
}

// LLM models
export async function fetchLlmModels(
  apiKey: string,
  provider: string,
  baseUrl: string,
  apiFormat: string,
): Promise<string[]> {
  return invoke('fetch_llm_models', { apiKey, provider, baseUrl, apiFormat })
}

// Hotkey
export async function updateHotkey(hotkey: string): Promise<void> {
  return invoke('update_hotkey', { hotkey })
}

export async function updateAskHotkey(hotkey: string): Promise<void> {
  return invoke('update_ask_hotkey', { hotkey })
}

export async function pauseHotkey(): Promise<void> {
  return invoke('pause_hotkey')
}

export async function resumeHotkey(): Promise<void> {
  return invoke('resume_hotkey')
}

// Ask Anything
export async function askAnything(question: string): Promise<string> {
  return invoke('ask_anything', { question: question.trim() })
}

export async function showAskWindow(): Promise<void> {
  return invoke('show_ask_window')
}

export async function startAskFlow(): Promise<void> {
  return invoke('start_ask_flow')
}

export type VoiceIntentKind =
  | 'dictate_insert'
  | 'draft_insert'
  | 'rewrite_selection'
  | 'translate_insert'
  | 'translate_selection'
  | 'ask_selection'
  | 'open_question'
  | 'search'

export type VoiceOutputPlacement =
  | 'insert_at_cursor'
  | 'replace_selection'
  | 'popup_answer'
  | 'open_url'

export type VoiceExecutionFallbackReason =
  | 'feature_disabled'
  | 'empty_output'
  | 'target_changed'
  | 'selection_lost'
  | 'focus_restore_failed'
  | 'output_failed'

export type AskResultOutput = 'popupAnswer' | 'openedSearch' | 'insertedText' | 'copiedFallback'

export interface AskDictationResult {
  question: string
  answer: string
  intent: VoiceIntentKind
  output: AskResultOutput
  usedSelectedText: boolean
  selectedTextTruncated: boolean
  searchProvider: string | null
  requestedPlacement: VoiceOutputPlacement
  actualPlacement: VoiceOutputPlacement | null
  fallbackReason: VoiceExecutionFallbackReason | null
}

export interface AskDictationStartResult {
  usedSelectedText: boolean
  selectedTextTruncated: boolean
}

export type PendingAskMessage =
  | { kind: 'result'; payload: AskDictationResult }
  | { kind: 'recordingStarted'; payload: AskDictationStartResult }
  | { kind: 'error'; payload: string }

export async function startAskDictation(): Promise<AskDictationStartResult> {
  return invoke('start_ask_dictation')
}

export async function stopAskDictation(): Promise<AskDictationResult> {
  return invoke('stop_ask_dictation')
}

export async function stopAskFlow(): Promise<void> {
  return invoke('stop_ask_flow')
}

export async function abortAskDictation(): Promise<void> {
  return invoke('abort_ask_dictation')
}

export async function takePendingAskMessage(): Promise<PendingAskMessage | null> {
  return invoke('take_pending_ask_message')
}

// History
export async function getHistory(limit: number, offset: number): Promise<HistoryEntry[]> {
  return invoke('get_history', { limit, offset })
}

export async function clearHistory(): Promise<void> {
  return invoke('clear_history')
}

export interface RestoreBackupResult {
  history: HistoryEntry[]
  dictionary: DictionaryEntry[]
  correctionRules: CorrectionRule[]
}

// Dictionary
export interface LayoutHabit {
  app: string
  habit: string
  changed: number
  kept: number
  active: boolean
}

export interface VoiceIsolationStatus {
  modelInstalled: boolean
  /** A download is running, perhaps started before this page was opened. */
  downloading: boolean
  hasSample: boolean
  /** The next dictation will be kept as the voice sample. */
  enrollmentPending: boolean
  /** Why the last recording was not kept: too_short, too_quiet or not_saved. */
  enrollmentError: string | null
  modelBytes: number
}

export async function voiceIsolationStatus(): Promise<VoiceIsolationStatus> {
  return invoke('voice_isolation_status')
}

export interface VoiceIsolationProgress {
  downloaded: number
  total: number
  bytesPerSec: number
}

export function onVoiceIsolationProgress(
  handler: (progress: VoiceIsolationProgress) => void,
): Promise<UnlistenFn> {
  return listen<VoiceIsolationProgress>('voice-isolation:progress', (event) =>
    handler(event.payload),
  )
}

export async function voiceIsolationInstall(): Promise<void> {
  return invoke('voice_isolation_install')
}

export async function voiceIsolationEnrollNext(wanted: boolean): Promise<void> {
  return invoke('voice_isolation_enroll_next', { wanted })
}

export async function voiceIsolationDeleteSample(): Promise<void> {
  return invoke('voice_isolation_delete_sample')
}

export async function listLayoutHabits(): Promise<LayoutHabit[]> {
  return invoke('list_layout_habits')
}

export async function forgetLayoutHabit(app: string, habit: string): Promise<void> {
  return invoke('forget_layout_habit', { app, habit })
}

export async function getDictionary(): Promise<DictionaryEntry[]> {
  return invoke('get_dictionary')
}

export async function addDictionaryEntry(
  word: string,
  pronunciation: string | null,
): Promise<void> {
  return invoke('add_dictionary_entry', { word, pronunciation })
}

export async function removeDictionaryEntry(id: number): Promise<void> {
  return invoke('remove_dictionary_entry', { id })
}

/** Forgets one way a dictionary word was misheard, keeping the word. */
export async function forgetMisheard(id: number): Promise<void> {
  return invoke('forget_misheard', { id })
}

export async function updateDictionaryEntry(
  id: number,
  word: string,
  pronunciation: string | null,
): Promise<void> {
  return invoke('update_dictionary_entry', { id, word, pronunciation })
}

export async function getCorrectionRules(): Promise<CorrectionRule[]> {
  return invoke('get_correction_rules')
}

export async function addCorrectionRule(pattern: string, replacement: string): Promise<void> {
  return invoke('add_correction_rule', { pattern, replacement })
}

export async function removeCorrectionRule(id: number): Promise<void> {
  return invoke('remove_correction_rule', { id })
}

export async function setCorrectionRuleEnabled(id: number, enabled: boolean): Promise<void> {
  return invoke('set_correction_rule_enabled', { id, enabled })
}

/** Whether a correction is replaced as soon as the words are recognized. */
export async function setCorrectionRuleDirect(id: number, direct: boolean): Promise<void> {
  return invoke('set_correction_rule_direct', { id, direct })
}

export async function updateCorrectionRule(
  id: number,
  pattern: string,
  replacement: string,
  enabled: boolean,
): Promise<void> {
  return invoke('update_correction_rule', { id, pattern, replacement, enabled })
}

export type DictionaryImportFormat = 'txt' | 'csv' | 'json'

export interface DictionaryImportRowError {
  row: number
  code: string
}

export interface DictionaryImportReport {
  accepted: number
  skippedDuplicates: number
  skippedInvalid: number
  errors: DictionaryImportRowError[]
}

export async function previewDictionaryImport(
  bytes: number[],
  format: DictionaryImportFormat,
): Promise<DictionaryImportReport> {
  return invoke('preview_dictionary_import', { bytes, format })
}

export async function commitDictionaryImport(
  bytes: number[],
  format: DictionaryImportFormat,
): Promise<DictionaryImportReport> {
  return invoke('commit_dictionary_import', { bytes, format })
}

export async function exportDictionaryJson(): Promise<string> {
  return invoke('export_dictionary_json')
}

export async function exportDictionaryCsv(): Promise<string> {
  return invoke('export_dictionary_csv')
}

// Auto-start
export async function setAutoStart(enabled: boolean): Promise<void> {
  return invoke('set_auto_start', { enabled })
}

// macOS Accessibility permission
export async function checkAccessibilityPermission(): Promise<boolean> {
  return invoke('check_accessibility_permission')
}

export async function requestAccessibilityPermission(): Promise<boolean> {
  return invoke('request_accessibility_permission')
}

export async function waitForAccessibilityPermission({
  timeoutMs = 60_000,
  intervalMs = 1_000,
}: {
  timeoutMs?: number
  intervalMs?: number
} = {}): Promise<boolean> {
  const deadline = Date.now() + timeoutMs

  while (true) {
    const trusted = await checkAccessibilityPermission()
    if (trusted || Date.now() >= deadline) return trusted
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

// First-run setup state. A new key, so anyone who finished the old onboarding sees this setup once.
export async function loadOnboardingCompleted(): Promise<boolean> {
  try {
    const { load } = await import('@tauri-apps/plugin-store')
    const store = await load('settings.json')
    const val = await store.get<boolean>('setup_completed')
    return val === true
  } catch {
    return false
  }
}

export async function saveOnboardingCompleted(): Promise<void> {
  try {
    const { load } = await import('@tauri-apps/plugin-store')
    const store = await load('settings.json')
    await store.set('setup_completed', true)
  } catch (e) {
    console.error('Failed to persist onboarding state:', e)
  }
}

export interface LocalModelStatus {
  id: string
  size_bytes: number
  recommended: boolean
  installed: boolean
  installing: boolean
  partial_bytes: number
}

export interface LocalSttProgress {
  model_id: string
  phase: 'downloading' | 'verifying' | 'testing' | 'ready' | 'failed' | 'cancelled'
  downloaded: number
  total: number
  bytes_per_sec: number
  error_code: string | null
  /** What exactly went wrong, as the program reported it. */
  error_detail?: string | null
}

export function listLocalModels(): Promise<LocalModelStatus[]> {
  return invoke('local_stt_list_models')
}

export function installLocalModel(modelId: string): Promise<void> {
  return invoke('local_stt_install_model', { modelId })
}

export function cancelLocalInstall(modelId: string): Promise<void> {
  return invoke('local_stt_cancel_install', { modelId })
}

export function deleteLocalModel(modelId: string): Promise<void> {
  return invoke('local_stt_delete_model', { modelId })
}

export function onLocalSttProgress(
  handler: (progress: LocalSttProgress) => void,
): Promise<UnlistenFn> {
  return listen<LocalSttProgress>('local-stt:progress', (event) => handler(event.payload))
}

export interface UpdateStatus {
  current: string
  latest: string
  available: boolean
  /** Bytes to download to update in place; null where the release is installed as a whole. */
  patchBytes: number | null
  releaseUrl: string
}

export async function updateCheck(): Promise<UpdateStatus> {
  return invoke('update_check')
}

export interface UpdateProgress {
  downloaded: number
  total: number
}

/** Downloads the changed program files and puts them in place. The app keeps running. */
export async function updateDownload(): Promise<void> {
  return invoke('update_download')
}

export function onUpdateProgress(handler: (progress: UpdateProgress) => void): Promise<UnlistenFn> {
  return listen<UpdateProgress>('update:progress', (event) => handler(event.payload))
}

/** Restarts into the version that was downloaded. */
export async function updateRestart(): Promise<void> {
  return invoke('update_restart')
}

export interface TokenUsageSpan {
  input: number
  output: number
  requests: number
}

export interface TokenUsageSummary {
  today: TokenUsageSpan
  last30Days: TokenUsageSpan
  total: TokenUsageSpan
}

/** Tokens the polish model reported using, counted on this machine. */
export async function tokenUsageSummary(): Promise<TokenUsageSummary> {
  return invoke('token_usage_summary')
}

export interface Snippet {
  id: number
  phrase: string
  text: string
}

export async function listSnippets(): Promise<Snippet[]> {
  return invoke('list_snippets')
}

/** Saves a phrase that, said by itself, enters `text` as written. */
export async function addSnippet(phrase: string, text: string): Promise<void> {
  return invoke('add_snippet', { phrase, text })
}

export async function removeSnippet(id: number): Promise<void> {
  return invoke('remove_snippet', { id })
}

export interface FileTranscribeProgress {
  /** 'speakers' while finding who spoke when, then 'text'. */
  stage: 'speakers' | 'text'
  done: number
  total: number
}

export interface TranscribeOptions {
  /** The word that names a speaker. When set, the text is written out by speaker. */
  speakerLabel: string | null
  modelId: string | null
  /** The languages spoken, as ISO codes: three at most, none to let the model tell. */
  languages: string[]
}

/** Turns an audio or video file into text with the speech model on this machine. */
/** Lets the file that is being transcribed be; `transcribeFile` then fails with `stopped`. */
export function transcribeFileStop(): Promise<void> {
  return invoke('transcribe_file_stop')
}

export async function transcribeFile(path: string, options: TranscribeOptions): Promise<string> {
  return invoke('transcribe_file', { path, ...options })
}

/** One paragraph of a meeting being recorded. `speaker` is null when speakers are not
 * told apart and 0 for a voice too short to tell. */
export interface MeetingSegment {
  speaker: number | null
  start_ms: number
  text: string
  /** Where the words end; absent in what older versions wrote down. */
  end_ms?: number
  /** True for words said into the microphone while the computer played next to nothing,
   * null or absent when that cannot be told. */
  mine?: boolean | null
}

export function meetingRecordStart(
  inputDevice: string,
  bySpeaker: boolean,
  systemSound: boolean,
  modelId: string | null,
  languages: string[],
): Promise<void> {
  return invoke('meeting_record_start', {
    inputDevice,
    bySpeaker,
    systemSound,
    modelId,
    languages,
  })
}

/** Pauses the meeting recording or goes on with it. Nothing said during a pause is kept. */
export function meetingRecordPause(paused: boolean): Promise<boolean> {
  return invoke('meeting_record_pause', { paused })
}

/** Changes the languages the meeting being recorded is held in. */
export function meetingLanguages(languages: string[]): Promise<void> {
  return invoke('meeting_languages', { languages })
}

/** `waiting` is the seconds recorded and not yet recognized. */
export function meetingRecordLevel(): Promise<{
  seconds: number
  volume: number
  waiting: number
  paused?: boolean
  /** The minutes with nothing said after which the recording paused itself, while it is
   * paused for that. */
  quiet_paused?: number | null
} | null> {
  return invoke('meeting_record_level')
}

/** Resolves once the rest of the recording has been recognized, or dropped, with the
 * path of the audio kept on disk. */
export function meetingRecordStop(discard: boolean): Promise<string | null> {
  return invoke('meeting_record_stop', { discard })
}

/** Asks where to put a copy of the latest meeting's audio. False when the dialog is closed. */
/** Where the sound of a meeting is kept, if it still is. */
export function meetingAudio(id: string): Promise<string | null> {
  return invoke('meeting_audio', { id })
}

/** Gives the recording that has just ended to the meeting written from it. */
export function meetingAudioKeep(id: string): Promise<string | null> {
  return invoke('meeting_audio_keep', { id })
}

/** Cuts the sound of a meeting off at `endMs` from its start. */
/** Puts back the sound a meeting had before its last cut; false where none is kept. */
export function meetingAudioCutUndo(id: string): Promise<boolean> {
  return invoke('meeting_audio_cut_undo', { id })
}

/** Lets the sound from before a meeting's last cut go: the cut stands. */
export function meetingAudioCutKeep(id: string): Promise<void> {
  return invoke('meeting_audio_cut_keep', { id })
}

export function meetingAudioTrim(id: string, endMs: number): Promise<void> {
  return invoke('meeting_audio_trim', { id, endMs })
}

export function meetingAudioDelete(id: string): Promise<void> {
  return invoke('meeting_audio_delete', { id })
}

/** Asks where to put a copy of a meeting's sound and writes it there, in the kind of file
 * it is kept as: FLAC once packed, WAV before. */
export async function saveMeetingAudio(
  id: string,
  suggestedName: string,
  kept: string,
): Promise<boolean> {
  const { save } = await import('@tauri-apps/plugin-dialog')
  const extension = kept.toLowerCase().endsWith('.flac') ? 'flac' : 'wav'
  const path = await save({
    defaultPath: `${suggestedName.replace(/\.wav$/i, '')}.${extension}`,
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
  })
  if (!path) return false
  await invoke('meeting_audio_save', { id, path })
  return true
}

/** The address the page plays a kept sound file from. */
export function audioSource(path: string): string {
  return convertFileSrc(path)
}

/** Told when a meeting's sound kept from before has been packed, with where it is now. */
export function onMeetingAudioPacked(
  handler: (packed: { id: string; path: string }) => void,
): Promise<UnlistenFn> {
  return listen<{ id: string; path: string }>('meeting:audio-packed', (event) =>
    handler(event.payload),
  )
}

export function onMeetingSegment(handler: (segment: MeetingSegment) => void): Promise<UnlistenFn> {
  return listen<MeetingSegment>('meeting:segment', (event) => handler(event.payload))
}

export function onMeetingError(handler: (error: string) => void): Promise<UnlistenFn> {
  return listen<string>('meeting:error', (event) => handler(event.payload))
}

/** The translation being written now, as far as it has got. */
export function onMeetingTranslating(handler: (text: string) => void): Promise<UnlistenFn> {
  return listen<string>('meeting:translating', (event) => handler(event.payload))
}

/** A recording that was cut short the last time the app ran: what was written down of it
 * and how long its sound is. Null when there is none. It is handed over only once. */
export function meetingRecover(): Promise<{ segments: MeetingSegment[]; seconds: number } | null> {
  return invoke('meeting_recover')
}

/** Shows the app's log file in the file manager. */
export function logReveal(): Promise<void> {
  return invoke('log_reveal')
}

/** A guess at the words being said now, replaced by the settled words when they come. */
export function onMeetingInterim(handler: (text: string) => void): Promise<UnlistenFn> {
  return listen<string>('meeting:interim', (event) => handler(event.payload))
}

/** Names of the speakers in the meeting in hand whose voices were remembered earlier. */
export function onMeetingNames(
  handler: (names: Record<string, string>) => void,
): Promise<UnlistenFn> {
  return listen<Record<string, string>>('meeting:names', (event) => handler(event.payload))
}

/** Remembers a speaker's voice under a name, so the same person gets it in later meetings.
 * Resolves with all remembered names. */
/** Remembers a speaker's voice under `name`: of the kept meeting `meeting` where it is
 * given, or else of the meeting in hand. */
export function rememberSpeaker(
  speaker: number,
  name: string,
  meeting?: string,
): Promise<string[]> {
  return invoke('speaker_remember', { speaker, name, meeting: meeting ?? null })
}

/** Keeps the voices of the meeting in hand with the kept meeting `id`. */
export function speakerVoicesKeep(id: string): Promise<void> {
  return invoke('speaker_voices_keep', { id })
}

/** The surplus speakers of the meeting in hand and whom each is taken for, when it had
 * `most` people. `said` is how much each speaker said. */
export function speakerFewer(
  said: Record<number, number>,
  most: number,
): Promise<[number, number][]> {
  return invoke('speaker_fewer', { said, most })
}

/** Learns from the names a meeting ended with: each named speaker's voice becomes one
 * more sample of that person. */
export function speakerConfirm(names: Record<number, string>): Promise<string[]> {
  return invoke('speaker_confirm', { names })
}

export function speakerVoices(): Promise<string[]> {
  return invoke('speaker_voices')
}

export function forgetSpeaker(name: string): Promise<string[]> {
  return invoke('speaker_forget', { name })
}

/** A past meeting as it is kept on this machine. */
export interface MeetingRecord {
  id: string
  started_at: number
  transcript: string
  notes: string
  minutes: string
  names: Record<number, string>
  title?: string
  duration_s?: number
  /** When the words under each heading were said, in order. */
  times?: { end_ms: number; chars: number; marks: [number, number][] }[]
  /** The terms a model was unsure how to spell, each the way it is now written. */
  terms?: MeetingTerm[]
  /** What the meeting said before it was tidied, to compare with and to go back to. */
  /** The folder it is kept in; empty or absent when in none. */
  folder?: string
  /** The people the user said took part, as their names are to be written. */
  people?: string[]
  unpolished?: {
    text: string
    shaped?: string
    times?: { end_ms: number; chars: number; marks: [number, number][] }[]
    /** Whether the words were only put right as the meeting went on, not tidied up. */
    live?: boolean
  } | null
  /** The questions asked of it and their answers, the newest first. */
  answers?: MeetingAnswer[]
  /** Its chapters and what each speaker said, once they were asked for. */
  overview?: MeetingOverview | null
}

/** One topic of a meeting, from the second it began at. */
export interface MeetingChapter {
  at_s: number
  title: string
  summary: string
}

/** What one speaker, by their number in the transcript, said over the meeting. */
export interface MeetingSpeakerSummary {
  speaker: number
  summary: string
}

/** The chapters of a meeting and what each speaker said; `chars` is how long the text was
 * when they were made. */
export interface MeetingOverview {
  chars: number
  chapters: MeetingChapter[]
  speakers: MeetingSpeakerSummary[]
}

/** A question asked of a meeting, the answer it got, and when, in milliseconds. */
export interface MeetingAnswer {
  question: string
  answer: string
  at: number
}

/** The questions the user keeps to ask of any meeting. */
export function meetingQuestions(): Promise<string[]> {
  return invoke('meeting_questions')
}

/** Keeps the questions to ask of any meeting; resolves with what is now kept. */
export function meetingQuestionsSave(questions: string[]): Promise<string[]> {
  return invoke('meeting_questions_save', { questions })
}

export interface MeetingSummary {
  id: string
  started_at: number
  preview: string
  has_minutes: boolean
  title?: string
  duration_s?: number
  has_audio?: boolean
  /** The folder it is kept in; empty or absent when in none. */
  folder?: string
}

/** A meeting that holds what was looked for, with the words around the place found. */
export interface MeetingFound {
  id: string
  started_at: number
  title: string
  duration_s: number
  found: string
}

/** The meetings that hold every word of `query`, in their text, notes, minutes or title. */
export function meetingsSearch(query: string): Promise<MeetingFound[]> {
  return invoke('meetings_search', { query })
}

/** Answers a question from the newest meetings together, with the polish model. */
export function meetingsAsk(question: string): Promise<string> {
  return invoke('meetings_ask', { question })
}

/** Past meetings, the newest first. */
export function meetingsList(): Promise<MeetingSummary[]> {
  return invoke('meetings_list')
}

export function meetingGet(id: string): Promise<MeetingRecord> {
  return invoke('meeting_get', { id })
}

export function meetingSave(meeting: MeetingRecord): Promise<void> {
  return invoke('meeting_save', { meeting })
}

/** Puts a meeting in a folder, or in none where `folder` is empty. */
export function meetingFolder(id: string, folder: string): Promise<void> {
  return invoke('meeting_folder', { id, folder })
}

export function meetingDelete(id: string): Promise<void> {
  return invoke('meeting_delete', { id })
}

export interface MinutesTemplate {
  name: string
  text: string
}

/** Writes minutes after `template` with the language model chosen in the settings.
 * `notes` is what the user typed during the meeting. */
/** The rules learned for writing minutes after the template that `text` names, or that
 * the minutes in `text` follow. */
export function minutesStyle(text: string): Promise<string[]> {
  return invoke('minutes_style', { text })
}

/** Keeps the rules for the template that `text` names as the user left them. */
export function minutesStyleSave(text: string, rules: string[]): Promise<string[]> {
  return invoke('minutes_style_save', { text, rules })
}

/** Learns from how the user changed minutes how they want them written; resolves with the
 * rules now kept for their template. */
export function minutesLearn(before: string, after: string): Promise<string[]> {
  return invoke('minutes_learn', { before, after })
}

export function meetingMinutes(
  transcript: string,
  template: string,
  notes: string,
  full = false,
  language = '',
): Promise<string> {
  return invoke('meeting_minutes', { transcript, template, notes, full, language })
}

/** The chapters of a meeting and what each speaker said. `transcript` keeps the speakers'
 * numbers in its headings, which begin with `label`; `names` are the names given them. */
export function meetingOverview(
  transcript: string,
  label: string,
  names: Record<number, string>,
  language = '',
): Promise<MeetingOverview> {
  return invoke('meeting_overview', { transcript, label, names, language })
}

/** Answers a question about a meeting with the language model chosen in the settings. */
export function meetingAsk(transcript: string, question: string): Promise<string> {
  return invoke('meeting_ask', { transcript, question })
}

/** Translates one piece of a meeting with the language model chosen in the settings. */
export function meetingTranslate(text: string, target: string): Promise<string> {
  return invoke('meeting_translate', { text, target })
}

/** Puts the words of a whole meeting right with the polish model. `pieces` is what each
 * person said; as many come back, in the same order. */
/** `calendar` is the day the meeting was held and the days around it, by which a day
 * named from that day ("next Wednesday") can be given its date. */
/** The pieces of a meeting with their words put right. `people` are those the user said
 * took part, as their names are to be written. */
export function meetingPolish(
  pieces: string[],
  calendar?: string,
  people: string[] = [],
): Promise<string[]> {
  return invoke('meeting_polish', { pieces, calendar: calendar ?? null, people })
}

/** What was just said in a meeting being recorded, with only its misheard words put
 * right. `before` is what was said just before, for its sense. */
export function meetingCorrect(
  pieces: string[],
  people: string[],
  before: string,
): Promise<string[]> {
  return invoke('meeting_correct', { pieces, people, before })
}

/** How far putting a meeting right has got: the words first, then who said them. */
export interface MeetingPolishing {
  step: 'words' | 'speakers'
  done: number
  total: number
}

export function onMeetingPolishing(
  handler: (progress: MeetingPolishing) => void,
): Promise<UnlistenFn> {
  return listen<MeetingPolishing>('meeting:polishing', (event) => handler(event.payload))
}

/** A term the polish model could not be sure how to spell: the spelling it chose and the
 * other ways the meeting writes it. */
export interface MeetingTerm {
  spelling: string
  others: string[]
}

/** A meeting app, or a browser, found taking sound from the microphone. */
export interface MeetingApp {
  name: string
  id: string
  /** A browser holds the microphone for many things besides meetings. */
  browser: boolean
  /** Found by taking and playing sound at once, not by its name: a call in any program. */
  call: boolean
}

/** Calls `handler` when a meeting is found going on, once for each meeting. */
export function onMeetingDetected(handler: (found: MeetingApp) => void): Promise<UnlistenFn> {
  return listen<MeetingApp>('meeting:detected', (event) => handler(event.payload))
}

/** The meeting the offer window is asking about, if any. */
export function meetingOfferCurrent(): Promise<MeetingApp | null> {
  return invoke('meeting_offer_current')
}

/** Takes up the offer to record a meeting found going on: the main window comes forward
 * and begins recording. */
export function meetingOfferTake(): Promise<void> {
  return invoke('meeting_offer_take')
}

/** Lets the offer to record a meeting go. */
export function meetingOfferDismiss(): Promise<void> {
  return invoke('meeting_offer_dismiss')
}

/** Calls `handler` when the user asked, from the capsule, for the meeting to be recorded. */
export function onMeetingRecordAsked(handler: () => void): Promise<UnlistenFn> {
  return listen('meeting:record-asked', () => handler())
}

export function onMeetingTerms(handler: (terms: MeetingTerm[]) => void): Promise<UnlistenFn> {
  return listen<MeetingTerm[]>('meeting:terms', (event) => handler(event.payload))
}

/** Checks who said what by the sense of it, with the polish model. As many pieces come
 * back, in the same order, with every word kept. */
/** A name the transcript itself gives a speaker, with the words that give it. */
export interface SpeakerNameFound {
  speaker: number
  name: string
  quote: string
}

/** The names the transcript gives its speakers, for the user to take or leave. */
export function meetingSpeakerNames(
  pieces: { speaker: number; text: string }[],
): Promise<SpeakerNameFound[]> {
  return invoke('meeting_speaker_names', { pieces })
}

export function meetingSpeakersCheck(
  pieces: { speaker: number; text: string }[],
): Promise<{ speaker: number; text: string }[]> {
  return invoke('meeting_speakers_check', { pieces })
}

/** The folder, of `folders`, a meeting belongs in, picked by the polish model; null where
 * none clearly fits, no model is set up or the suggestion is turned off. */
export function meetingFolderPick(
  title: string,
  transcript: string,
  folders: { name: string; titles: string[] }[],
): Promise<string | null> {
  return invoke('meeting_folder_pick', { title, transcript, folders })
}

/** A title for a meeting, written by the polish model from what was said. Empty when no
 * model is set up. */
export function meetingTitle(transcript: string): Promise<string> {
  return invoke('meeting_title', { transcript })
}

/** Learns the words the user corrected in a meeting's text. Returns the words learned. */
export function meetingLearn(before: string, after: string): Promise<string[]> {
  return invoke('meeting_learn', { before, after })
}

export function minutesTemplates(): Promise<MinutesTemplate[]> {
  return invoke('minutes_templates')
}

/** Asks for a text file and adds it as a template. Null when the dialog is closed. */
export async function importMinutesTemplate(): Promise<MinutesTemplate[] | null> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const picked = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Markdown / Text', extensions: ['md', 'markdown', 'txt'] }],
  })
  if (typeof picked !== 'string') return null
  return invoke('minutes_template_import', { path: picked })
}

/** Keeps a template written in the app under `name` and resolves with all templates. */
export function saveMinutesTemplate(name: string, text: string): Promise<MinutesTemplate[]> {
  return invoke('minutes_template_save', { name, text })
}

export function removeMinutesTemplate(name: string): Promise<MinutesTemplate[]> {
  return invoke('minutes_template_remove', { name })
}

export interface SpeakerModelsStatus {
  installed: boolean
  downloading: boolean
  total_bytes: number
}

export function speakerModelsStatus(): Promise<SpeakerModelsStatus> {
  return invoke('speaker_models_status')
}

export function installSpeakerModels(): Promise<void> {
  return invoke('speaker_models_install')
}

export function onSpeakerModelsProgress(
  handler: (progress: { downloaded: number; total: number }) => void,
): Promise<UnlistenFn> {
  return listen<{ downloaded: number; total: number }>('speakers:download-progress', (event) =>
    handler(event.payload),
  )
}

export function wordTimesStatus(): Promise<SpeakerModelsStatus> {
  return invoke('word_times_status')
}

export function installWordTimes(): Promise<void> {
  return invoke('word_times_install')
}

export function onWordTimesProgress(
  handler: (progress: { downloaded: number; total: number }) => void,
): Promise<UnlistenFn> {
  return listen<{ downloaded: number; total: number }>('times:download-progress', (event) =>
    handler(event.payload),
  )
}

/** Hears a kept meeting again on this machine for when its words were said: for the
 * words under each heading, the places in them whose time was found. */
export function meetingWordTimes(
  id: string,
  spans: { start_ms: number; end_ms: number; text: string }[],
): Promise<[number, number][][]> {
  return invoke('meeting_word_times', { id, spans })
}

const MEDIA_EXTENSIONS = [
  'm4a',
  'mp3',
  'wav',
  'flac',
  'ogg',
  'aac',
  'mp4',
  'mov',
  'mkv',
  'webm',
  'm4v',
]

/** Asks for audio or video files. Empty when the dialog is closed without one. */
export async function pickMediaFile(): Promise<string[]> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const picked = await open({
    multiple: true,
    directory: false,
    filters: [{ name: 'Audio / Video', extensions: MEDIA_EXTENSIONS }],
  })
  if (typeof picked === 'string') return [picked]
  return Array.isArray(picked) ? picked : []
}

/** Asks where to save `text` and writes it there. False when the dialog is closed.
 * `subtitles` are other ways to write it, by the file ending they are chosen with. */
export async function saveTextFile(
  text: string,
  suggestedName: string,
  subtitles?: Record<string, () => string>,
  plain?: string,
): Promise<boolean> {
  const { save } = await import('@tauri-apps/plugin-dialog')
  const endings = Object.keys(subtitles ?? {})
  const path = await save({
    defaultPath: suggestedName,
    // Saved under a .docx name, the text is written as a Word document.
    filters: [
      { name: 'Text', extensions: ['txt', 'md'] },
      { name: 'Word', extensions: ['docx'] },
      ...(endings.length > 0 ? [{ name: 'Subtitles', extensions: endings }] : []),
    ],
  })
  if (!path) return false
  const ending = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  // Only Markdown keeps the marks around what is strong.
  const words = ending === 'md' ? text : (plain ?? text)
  await invoke('save_text_file', { path, text: subtitles?.[ending]?.() ?? words })
  return true
}

export function onFileTranscribeProgress(
  handler: (progress: FileTranscribeProgress) => void,
): Promise<UnlistenFn> {
  return listen<FileTranscribeProgress>('file-transcribe:progress', (event) =>
    handler(event.payload),
  )
}

/** The text of the file being transcribed, as far as it is written out. */
export function onFileTranscribeWritten(handler: (text: string) => void): Promise<UnlistenFn> {
  return listen<string>('file-transcribe:written', (event) => handler(event.payload))
}

/** Files dropped on this window, as paths on disk. */
export async function onFileDropped(handler: (paths: string[]) => void): Promise<UnlistenFn> {
  const { getCurrentWebview } = await import('@tauri-apps/api/webview')
  return getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type === 'drop') handler(event.payload.paths)
  })
}

export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text)
}
