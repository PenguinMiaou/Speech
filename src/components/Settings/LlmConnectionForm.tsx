import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, ChevronDown, Globe, Loader2, RefreshCw, XCircle } from 'lucide-react'
import {
  useAppStore,
  type AppConfig,
  type LlmApiFormat,
  type LlmProvider,
  type TestStatus,
} from '../../stores/appStore'
import { LLM_DEFAULT_CONFIG, llmProviderRequiresApiKey } from '../../lib/constants'
import {
  CUSTOM_LLM_PROVIDER,
  LLM_API_FORMATS,
  LLM_ENDPOINTS,
  chatModelsOnly,
  llmDefaultApiFormat,
  llmLogoForModel,
  llmProviderFromBaseUrl,
  type LlmEndpoint,
} from '../../lib/llm-endpoints'
import { benchLlmConnection, fetchLlmModels, readCredential, setCredential } from '../../lib/tauri'
import { LlmLogo } from './LlmLogo'
import { FIELD_CLASS, OPTION_CLASS, POPOVER_CLASS, useDismiss } from './shared/popover'

/** How many models are timed at once, and how many of a list at most. */
const TIMED_AT_ONCE = 4
const MOST_TIMED = 40

/** What timing a model came to: milliseconds, or that it did not answer. */
type Timing = number | 'failed'

function errorText(error: unknown): string | null {
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : null
}

/** The settings one connection form edits: the main service or the one meetings use. */
const FIELDS = {
  main: {
    provider: 'llm_provider',
    baseUrl: 'llm_base_url',
    apiFormat: 'llm_api_format',
    model: 'llm_model',
    namespace: 'llm',
  },
  meeting: {
    provider: 'meeting_llm_provider',
    baseUrl: 'meeting_llm_base_url',
    apiFormat: 'meeting_llm_api_format',
    model: 'meeting_llm_model',
    namespace: 'meeting_llm',
  },
} as const

type Connection = { provider: string; baseUrl: string; apiFormat: string; model: string }

/** Base URL, then API key, then model. The service is worked out from the URL. With
 * `meeting`, the service and model meetings use, apart from everyday dictation. */
export function LlmConnectionForm({ meeting = false }: { meeting?: boolean } = {}) {
  const { t } = useTranslation()
  const config = useAppStore((s) => s.config)
  const updateAppConfig = useAppStore((s) => s.updateConfig)
  const fields = meeting ? FIELDS.meeting : FIELDS.main
  const updateConfig = (values: Partial<Connection>) => {
    const patch: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(values)) {
      patch[fields[name as keyof Connection]] = value
    }
    updateAppConfig(patch as Partial<AppConfig>)
  }
  // The main form shares its test result and model list with the rest of the app; the
  // meeting form keeps its own.
  const sharedStatus = useAppStore((s) => s.llmTestStatus)
  const setSharedStatus = useAppStore((s) => s.setLlmTestStatus)
  const sharedLatency = useAppStore((s) => s.llmLatencyMs)
  const setSharedLatency = useAppStore((s) => s.setLlmLatencyMs)
  const sharedModels = useAppStore((s) => s.llmModels)
  const setSharedModels = useAppStore((s) => s.setLlmModels)
  const [ownStatus, setOwnStatus] = useState<TestStatus>('idle')
  const [ownLatency, setOwnLatency] = useState<number | null>(null)
  const [ownModels, setOwnModels] = useState<string[]>([])
  const testStatus = meeting ? ownStatus : sharedStatus
  const setTestStatus = meeting ? setOwnStatus : setSharedStatus
  const latencyMs = meeting ? ownLatency : sharedLatency
  const setLatencyMs = meeting ? setOwnLatency : setSharedLatency
  const models = meeting ? ownModels : sharedModels
  const setModels = meeting ? setOwnModels : setSharedModels
  const legacyKey = meeting ? '' : config.llm_api_key
  const [apiKey, setApiKey] = useState(legacyKey)
  const [fetching, setFetching] = useState(false)
  const [testError, setTestError] = useState<string | null>(null)
  const [reasoningActive, setReasoningActive] = useState(false)
  const [credentialError, setCredentialError] = useState<string | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const provider = config[fields.provider] as LlmProvider
  const baseUrl = config[fields.baseUrl]
  const chosenModel = config[fields.model]
  const apiFormat = (config[fields.apiFormat] as LlmApiFormat) || llmDefaultApiFormat(provider)
  const requiresApiKey = llmProviderRequiresApiKey(provider)
  const canReachService = Boolean(baseUrl.trim()) && (!requiresApiKey || Boolean(apiKey))

  useEffect(() => {
    let cancelled = false
    setApiKey(legacyKey)
    setCredentialError(null)
    // A meeting service with no key of its own uses the main key kept for the same service.
    const read = async () =>
      (await readCredential(fields.namespace, provider)) ||
      (meeting ? await readCredential('llm', provider) : null)
    read()
      .then((secret) => {
        if (!cancelled) setApiKey(secret || legacyKey)
      })
      .catch((error) => console.error('[credentials] failed to read LLM credential', error))
    return () => {
      cancelled = true
    }
  }, [legacyKey, provider, fields.namespace, meeting])

  const persistKey = useCallback(
    (value: string, delayMs = 350) => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null
        setCredential(fields.namespace, provider, value)
          .then(() => setCredentialError(null))
          .catch((error) => {
            setCredentialError(errorText(error) ?? String(error))
            console.error('[credentials] failed to save LLM credential', error)
          })
      }, delayMs)
    },
    [provider, fields.namespace],
  )

  const refreshModels = useCallback(async () => {
    setFetching(true)
    try {
      setModels(chatModelsOnly(await fetchLlmModels(apiKey, provider, baseUrl, apiFormat)))
    } catch {
      // Keep the current list. Clearing it would make the effect below fetch again at once.
    } finally {
      setFetching(false)
    }
  }, [apiFormat, apiKey, baseUrl, provider, setModels])

  useEffect(() => {
    if (!canReachService || models.length > 0) return
    fetchTimer.current = setTimeout(refreshModels, 500)
    return () => {
      if (fetchTimer.current) clearTimeout(fetchTimer.current)
      fetchTimer.current = null
    }
  }, [canReachService, models.length, refreshModels])

  // Times belong to one service, key and format, and are thrown away when any of them changes.
  const [timings, setTimings] = useState<Record<string, Timing>>({})
  const timed = useRef({ connection: '', asked: new Set<string>() })
  const connection = [provider, baseUrl, apiFormat, apiKey].join('\n')
  useEffect(() => {
    timed.current = { connection, asked: new Set() }
    setTimings({})
  }, [connection])

  const timeModel = useCallback(
    async (model: string) => {
      const round = timed.current
      if (round.connection !== connection || round.asked.has(model)) return
      round.asked.add(model)
      let timing: Timing = 'failed'
      try {
        timing = (await benchLlmConnection(apiKey, provider, baseUrl, model, apiFormat)).latencyMs
      } catch {
        // A model that does not answer is shown as such.
      }
      if (timed.current === round) setTimings((all) => ({ ...all, [model]: timing }))
    },
    [apiFormat, apiKey, baseUrl, connection, provider],
  )

  // The connection and model as they are now, for a test that comes back after either changed.
  const current = useRef({ connection, model: chosenModel })
  /** Counts the tests run, so that one left behind does not touch a newer one. */
  const testRun = useRef(0)
  current.current = { connection, model: chosenModel }

  const resetConnection = () => {
    setTestStatus('idle')
    setLatencyMs(null)
    setTestError(null)
    setReasoningActive(false)
  }

  const typeBaseUrl = (value: string) => {
    const next = llmProviderFromBaseUrl(value)
    updateConfig({
      provider: next,
      baseUrl: value,
      apiFormat: next === provider ? apiFormat : llmDefaultApiFormat(next),
    })
    setModels([])
    resetConnection()
  }

  const pickEndpoint = (endpoint: LlmEndpoint) => {
    updateConfig({
      provider: endpoint.provider,
      baseUrl: endpoint.baseUrl,
      model: endpoint.model,
      apiFormat: llmDefaultApiFormat(endpoint.provider),
    })
    setModels([])
    resetConnection()
  }

  const chooseFormat = (value: LlmApiFormat) => {
    updateConfig({ apiFormat: value })
    setModels([])
    resetConnection()
  }

  const handleTest = async () => {
    if (fetchTimer.current) clearTimeout(fetchTimer.current)
    setTestStatus('testing')
    setLatencyMs(null)
    setTestError(null)
    setReasoningActive(false)

    // What a test finds is of the connection it was asked for: one changed meanwhile is left
    // untested, and the test can be run again.
    const asked = connection
    const run = ++testRun.current
    const changed = () => {
      const moved = current.current.connection !== asked
      if (moved && testRun.current === run) setTestStatus('idle')
      return moved
    }
    let listed: string[] = []
    let fetchError: string | null = null
    setFetching(true)
    try {
      listed = chatModelsOnly(await fetchLlmModels(apiKey, provider, baseUrl, apiFormat))
      if (!changed()) setModels(listed)
    } catch (error) {
      fetchError = errorText(error) ?? t('settings.connectionFailed')
    } finally {
      setFetching(false)
    }
    if (changed()) return

    let model = chosenModel.trim()
    if (!model) {
      const preferred = LLM_DEFAULT_CONFIG[provider]?.model
      if (preferred && listed.includes(preferred)) {
        model = preferred
        updateConfig({ model: preferred })
      }
    }
    if (!model) {
      if (fetchError || listed.length === 0) {
        setTestError(fetchError ?? t('settings.llmNoModels'))
        setTestStatus('error')
      } else {
        setTestStatus('success')
      }
      return
    }

    // The model chosen, or the one the test filled in, unless another was picked meanwhile.
    const modelChanged = () => {
      const moved = ![chosenModel.trim(), model].includes(current.current.model.trim())
      if (moved && testRun.current === run) setTestStatus('idle')
      return moved
    }
    // A failed list says little on its own: some services have no model list at all.
    try {
      const result = await benchLlmConnection(apiKey, provider, baseUrl, model, apiFormat)
      if (changed() || modelChanged()) return
      setLatencyMs(result.latencyMs)
      setReasoningActive(result.reasoningActive)
      setTestStatus('success')
    } catch (error) {
      if (changed() || modelChanged()) return
      setTestError(errorText(error) ?? t('settings.connectionFailed'))
      setTestStatus('error')
    }
  }

  return (
    <div className="space-y-4">
      <div data-field="base-url">
        <FieldLabel>{t('settings.baseUrl')}</FieldLabel>
        <BaseUrlField value={baseUrl} onType={typeBaseUrl} onPick={pickEndpoint} />
      </div>

      <div data-field="api-format">
        <FieldLabel>{t('settings.llmApiFormat')}</FieldLabel>
        <div
          role="radiogroup"
          aria-label={t('settings.llmApiFormat')}
          className="grid grid-cols-3 gap-2"
        >
          {LLM_API_FORMATS.map(({ value, label, short, logo }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={value === apiFormat}
              aria-label={label}
              title={label}
              onClick={() => chooseFormat(value)}
              className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[12px] cursor-pointer ${
                value === apiFormat
                  ? 'border-accent bg-accent/10 text-text-primary'
                  : 'border-border bg-bg-secondary text-text-secondary'
              }`}
            >
              <LlmLogo id={logo} />
              <span className="min-w-0 truncate">{short}</span>
            </button>
          ))}
        </div>
      </div>

      <div data-field="api-key">
        <FieldLabel>{t('settings.apiKey')}</FieldLabel>
        <div className="flex gap-2">
          <input
            type="password"
            aria-label={t('settings.apiKey')}
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value)
              persistKey(e.target.value)
              resetConnection()
              setCredentialError(null)
            }}
            onBlur={() => persistKey(apiKey, 0)}
            placeholder={t(requiresApiKey ? 'settings.enterApiKey' : 'settings.apiKeyOptional')}
            className={`min-w-0 flex-1 px-3 py-2.5 ${FIELD_CLASS}`}
          />
          <button
            type="button"
            onClick={handleTest}
            disabled={!canReachService || testStatus === 'testing'}
            className="flex items-center gap-1.5 rounded-md border-none bg-accent px-4 py-2.5 text-[13px] text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
          >
            {testStatus === 'testing' && <Loader2 size={14} className="animate-spin" />}
            {t('settings.test')}
          </button>
        </div>
        {testStatus === 'success' && (
          <p className="mt-2 flex items-center gap-1 text-[12px] text-success">
            <CheckCircle2 size={13} />
            {latencyMs !== null ? `${latencyMs}ms` : t('settings.llmPickModel')}
          </p>
        )}
        {reasoningActive && (
          <p role="alert" className="mt-2 text-[12px] text-warning">
            {t('settings.llmReasoningActive')}
          </p>
        )}
        {(testStatus === 'error' || testError) && (
          <div className="mt-2 flex items-start gap-1 text-[12px] text-error">
            <XCircle size={13} className="mt-[1px] flex-shrink-0" />
            <span>{testError || t('settings.connectionFailed')}</span>
          </div>
        )}
        {testError && /^HTTP (502|503|504)\b/.test(testError) && (
          <p className="mt-1 ml-[17px] text-[12px] text-text-secondary">
            {t('settings.llmGatewayHint')}
          </p>
        )}
        <p
          className={`mt-1.5 text-[11px] ${credentialError ? 'text-error' : 'text-text-tertiary'}`}
        >
          {credentialError
            ? t('settings.credentialSaveFailed', { details: credentialError })
            : t('settings.storedLocally')}
        </p>
      </div>

      <div data-field="model">
        <FieldLabel>{t('settings.model')}</FieldLabel>
        <div className="flex gap-2">
          <ModelPicker
            value={chosenModel}
            models={models}
            timings={timings}
            onTime={canReachService ? timeModel : undefined}
            onChange={(model) => {
              updateConfig({ model })
              setLatencyMs(null)
              setTestError(null)
            }}
          />
          <button
            type="button"
            onClick={refreshModels}
            disabled={fetching || !canReachService}
            title={t('settings.fetchModels')}
            className="rounded-md border border-border bg-bg-secondary px-3 py-2.5 text-text-secondary cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RefreshCw size={14} className={fetching ? 'animate-spin' : ''} />
          </button>
        </div>
        {models.length > 0 && (
          <p className="mt-1 text-[11px] text-text-tertiary">
            {t('settings.modelsAvailable', { count: models.length })}
          </p>
        )}
      </div>

      {!meeting && (
        <div data-field="fallback-model">
          <label>
            <FieldLabel>{t('settings.fallbackModel')}</FieldLabel>
            <input
              type="text"
              value={config.llm_fallback_model}
              onChange={(event) => updateAppConfig({ llm_fallback_model: event.target.value })}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className={`w-full px-2.5 py-2 ${FIELD_CLASS}`}
            />
          </label>
          <p className="mt-1 text-[11px] text-text-tertiary">{t('settings.fallbackModelHint')}</p>
        </div>
      )}
    </div>
  )
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <p className="mb-1.5 text-[13px] font-medium text-text-secondary">{children}</p>
}

function BaseUrlField({
  value,
  onType,
  onPick,
}: {
  value: string
  onType: (value: string) => void
  onPick: (endpoint: LlmEndpoint) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  // The list narrows only to what is being typed; opened any other way it shows every service,
  // or a URL that matches none of them would open an empty list.
  const [typing, setTyping] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(rootRef, open, close)
  const showAll = (next: boolean) => {
    setTyping(false)
    setOpen(next)
  }

  const provider = llmProviderFromBaseUrl(value)
  const service = LLM_ENDPOINTS.find((endpoint) => endpoint.provider === provider)
  const query = value.trim().toLowerCase()
  const isListed = LLM_ENDPOINTS.some((endpoint) => endpoint.baseUrl === value.trim())
  const shown =
    !typing || !query || isListed
      ? LLM_ENDPOINTS
      : LLM_ENDPOINTS.filter(
          (endpoint) =>
            endpoint.baseUrl.includes(query) ||
            endpoint.provider.includes(query) ||
            t(endpoint.labelKey).toLowerCase().includes(query),
        )

  return (
    <div ref={rootRef} className="relative">
      <div className="absolute left-2.5 top-1/2 -translate-y-1/2">
        <LlmLogo id={provider === CUSTOM_LLM_PROVIDER ? null : provider} fallback={Globe} />
      </div>
      <input
        aria-label={t('settings.baseUrl')}
        value={value}
        onFocus={() => showAll(true)}
        onChange={(e) => {
          onType(e.target.value)
          setTyping(true)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false)
        }}
        placeholder="https://api.openai.com/v1"
        className={`w-full py-2.5 pl-10 pr-9 ${FIELD_CLASS}`}
      />
      <button
        type="button"
        aria-label={t('settings.llmChooseService')}
        aria-expanded={open}
        title={service ? t(service.labelKey) : undefined}
        onClick={() => showAll(!open)}
        className="absolute right-1 top-1 flex h-[calc(100%-8px)] w-8 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-text-tertiary hover:bg-bg-tertiary hover:text-text-primary"
      >
        <ChevronDown size={14} />
      </button>
      {open && shown.length > 0 && (
        <div role="listbox" className={POPOVER_CLASS}>
          {shown.map((endpoint) => (
            <button
              key={endpoint.provider}
              type="button"
              role="option"
              aria-selected={endpoint.baseUrl === value.trim()}
              onClick={() => {
                onPick(endpoint)
                setOpen(false)
              }}
              className={OPTION_CLASS}
            >
              <LlmLogo id={endpoint.provider} />
              <span className="flex-shrink-0">{t(endpoint.labelKey)}</span>
              <span className="min-w-0 truncate text-[11px] text-text-tertiary">
                {endpoint.baseUrl}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ModelPicker({
  value,
  models,
  timings,
  onTime,
  onChange,
}: {
  value: string
  models: string[]
  timings: Record<string, Timing>
  onTime?: (model: string) => Promise<void>
  onChange: (model: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => {
    setOpen(false)
    setQuery('')
    setActive(0)
  }, [])

  const typed = query.trim()
  const shown = typed
    ? models.filter((model) => model.toLowerCase().includes(typed.toLowerCase()))
    : models
  // A name typed that nothing listed matches is the model meant, also when the list is left
  // by a click elsewhere, not only on Enter: a service whose list cannot be fetched has none.
  const typedName = shown.length === 0 ? typed : ''
  const leave = useRef(close)
  leave.current = () => {
    if (typedName && typedName !== value) onChange(typedName)
    close()
  }
  const dismiss = useCallback(() => leave.current(), [])
  useDismiss(rootRef, open, dismiss)

  // Opening the list times the models in it, a few at a time, and closing it stops.
  const listed = shown.slice(0, MOST_TIMED).join('\n')
  useEffect(() => {
    if (!open || !onTime || !listed) return
    const waiting = listed.split('\n')
    let going = true
    const work = async () => {
      while (going && waiting.length > 0) await onTime(waiting.shift() as string)
    }
    for (let each = 0; each < TIMED_AT_ONCE; each++) void work()
    return () => {
      going = false
    }
  }, [open, onTime, listed])

  // Once every model in the list has its time, the list is put in order of them, quickest
  // first, and stays as it was listed until then so that it does not move under the pointer.
  const time = (model: string) => {
    const timing = timings[model]
    return typeof timing === 'number' ? timing : Infinity
  }
  const allTimed = Boolean(onTime) && shown.slice(0, MOST_TIMED).every((model) => model in timings)
  const ordered = allTimed ? [...shown].sort((a, b) => time(a) - time(b)) : shown
  const quickest = allTimed ? Math.min(...shown.map(time)) : Infinity

  const commit = (model: string) => {
    onChange(model)
    close()
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      close()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(index + 1, ordered.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const choice = ordered[active] ?? typed
      if (choice) commit(choice)
    }
  }

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1">
      <button
        type="button"
        aria-label={t('settings.model')}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className={`flex w-full items-center gap-2.5 px-2.5 py-2 cursor-pointer ${FIELD_CLASS}`}
      >
        <LlmLogo id={value ? llmLogoForModel(value) : null} />
        <span className={`min-w-0 flex-1 truncate text-left ${value ? '' : 'text-text-tertiary'}`}>
          {value || t('settings.llmChooseModel')}
        </span>
        <ChevronDown size={14} className="flex-shrink-0 text-text-tertiary" />
      </button>
      {open && (
        <div className={POPOVER_CLASS}>
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={handleKeyDown}
            placeholder={t('settings.modelSearchPlaceholder')}
            className={`mb-1 w-full px-2.5 py-1.5 ${FIELD_CLASS}`}
          />
          {shown.length > 0 ? (
            <div role="listbox">
              {ordered.map((model, index) => (
                <button
                  key={model}
                  type="button"
                  role="option"
                  aria-selected={model === value}
                  onClick={() => commit(model)}
                  onMouseEnter={() => setActive(index)}
                  className={`${OPTION_CLASS} ${index === active ? 'bg-bg-secondary' : ''}`}
                >
                  <LlmLogo id={llmLogoForModel(model)} />
                  <span className="min-w-0 flex-1 truncate text-left">{model}</span>
                  <ModelTiming
                    timing={timings[model]}
                    waiting={Boolean(onTime) && index < MOST_TIMED}
                    quickest={time(model) === quickest && quickest < Infinity}
                  />
                </button>
              ))}
            </div>
          ) : typedName ? (
            <div role="listbox">
              <button
                type="button"
                role="option"
                aria-selected={typedName === value}
                onClick={() => commit(typedName)}
                className={`${OPTION_CLASS} bg-bg-secondary`}
              >
                <LlmLogo id={llmLogoForModel(typedName)} />
                <span className="min-w-0 flex-1 truncate text-left">{typedName}</span>
                <span className="flex-shrink-0 text-[11px] text-text-tertiary">
                  {t('settings.modelUseTyped')}
                </span>
              </button>
            </div>
          ) : (
            <p className="px-2 py-1.5 text-[12px] text-text-tertiary">
              {t('settings.modelListEmpty')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function ModelTiming({
  timing,
  waiting,
  quickest,
}: {
  timing: Timing | undefined
  waiting: boolean
  quickest: boolean
}) {
  if (timing === undefined) {
    return waiting ? (
      <Loader2 size={11} className="flex-shrink-0 animate-spin text-text-tertiary" />
    ) : null
  }
  return (
    <span
      data-quickest={quickest || undefined}
      className={`flex-shrink-0 text-[11px] tabular-nums ${
        quickest ? 'font-medium text-success' : 'text-text-tertiary'
      }`}
    >
      {timing === 'failed' ? '—' : `${timing}ms`}
    </span>
  )
}
