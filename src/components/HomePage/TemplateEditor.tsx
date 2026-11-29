import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from 'lucide-react'
import {
  ASKS,
  PRESETS,
  asksIn,
  betterAsText,
  bodyOf,
  templateFrom,
  templateParts,
  toggled,
  type AskKind,
} from '../../lib/minutes-template'

const field =
  'rounded-md border border-border bg-bg-primary px-3 text-[13px] text-text-primary outline-none placeholder:text-text-tertiary focus:border-accent'

/** A part as it is edited: its heading, the ways of asking picked for it, and whatever
 * else is asked of it. `key` keeps it the same part while parts move. */
interface Part {
  key: number
  heading: string
  picked: AskKind[]
  other: string
}

/** Whether a part asks for something but has no heading to put it under. */
const headless = (part: Part) =>
  !part.heading.trim() && (part.picked.length > 0 || part.other.trim() !== '')

/** A minutes template edited as a form: its name, the title the minutes begin with, what
 * is asked of them as a whole and each part, with the common ways of asking at a press,
 * beside a sketch of the minutes it makes. It can be edited as the text it is kept as
 * instead. `onProblem` hears whether it can be kept as it stands. */
export function TemplateEditor({
  name,
  onName,
  text,
  onText,
  onProblem,
}: {
  name: string
  onName: (name: string) => void
  text: string
  onText: (text: string) => void
  onProblem: (problem: string | null) => void
}) {
  const { t } = useTranslation()
  const line = (kind: AskKind) => t(`meeting.templateHint${kind}`)
  const counter = useRef(0)
  const partsOf = (from: string) => {
    const parts = templateParts(from)
    return {
      title: parts.title,
      intro: parts.intro,
      parts: parts.sections.map((section) => ({
        key: counter.current++,
        heading: section.heading,
        ...asksIn(section.body, line),
      })),
    }
  }
  const [asText, setAsText] = useState(() => betterAsText(text))
  const [draft, setDraft] = useState(() => partsOf(text))
  /** A part just removed, with where it was, for it to be put back. */
  const [removed, setRemoved] = useState<{ part: Part; at: number } | null>(null)
  const [adding, setAdding] = useState(false)
  /** The control to be given the focus once the parts are drawn anew. */
  const [focusOn, setFocusOn] = useState<string | null>(null)
  const form = useRef<HTMLDivElement>(null)

  const problem = draft.parts.some(headless) ? 'meeting.templateHeadless' : null
  useEffect(() => onProblem(asText ? null : problem), [asText, problem, onProblem])
  useEffect(() => {
    if (!focusOn) return
    form.current?.querySelector<HTMLElement>(focusOn)?.focus()
    setFocusOn(null)
  }, [focusOn])

  const change = (next: typeof draft) => {
    setDraft(next)
    onText(
      templateFrom({
        title: next.title,
        intro: next.intro,
        sections: next.parts.map((part) => ({
          heading: part.heading,
          body: bodyOf(part.picked, part.other, line),
        })),
      }),
    )
  }
  const parts = (next: Part[]) => change({ ...draft, parts: next })
  const part = (key: number, changed: Partial<Part>) =>
    parts(draft.parts.map((each) => (each.key === key ? { ...each, ...changed } : each)))
  const move = (index: number, by: -1 | 1, button: 'up' | 'down') => {
    const next = [...draft.parts]
    ;[next[index], next[index + by]] = [next[index + by], next[index]]
    parts(next)
    // The focus goes with the part moved, or to the other way where it reached an end.
    const end = index + by === 0 || index + by === next.length - 1
    const key = next[index + by].key
    setFocusOn(
      `[data-part="${key}"] [data-move="${end ? (button === 'up' ? 'down' : 'up') : button}"]`,
    )
  }
  const add = (preset: (typeof PRESETS)[number] | null) => {
    const key = counter.current++
    parts([
      ...draft.parts,
      preset
        ? {
            key,
            heading: t(`meeting.templatePreset${preset.kind}`),
            picked: preset.asks,
            other: '',
          }
        : { key, heading: '', picked: [], other: '' },
    ])
    setAdding(false)
    setFocusOn(`[data-part="${key}"] input`)
  }

  return (
    <div ref={form} className="flex min-h-0 flex-1 flex-col gap-3 px-5 py-3">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={name}
          onChange={(event) => onName(event.target.value)}
          aria-label={t('meeting.templateName')}
          placeholder={t('meeting.templateName')}
          className={`h-9 min-w-0 flex-1 ${field}`}
        />
        <button
          type="button"
          disabled={!asText && problem !== null}
          onClick={() => {
            if (asText) setDraft(partsOf(text))
            setAsText(!asText)
          }}
          className="btn-quiet shrink-0"
        >
          {t(asText ? 'meeting.editAsForm' : 'meeting.editAsText')}
        </button>
      </div>
      {asText ? (
        <textarea
          value={text}
          onChange={(event) => onText(event.target.value)}
          rows={14}
          aria-label={t('meeting.templateText')}
          className={`min-h-0 flex-1 resize-y py-2.5 font-mono text-[12px] leading-relaxed ${field}`}
        />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_220px] grid-rows-[minmax(0,1fr)] gap-4">
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
            <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
              {t('meeting.templateTitle')}
              <input
                value={draft.title}
                onChange={(event) => change({ ...draft, title: event.target.value })}
                placeholder={name.trim() || t('meeting.defaultTemplateName')}
                className={`h-9 ${field}`}
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-text-secondary">
              {t('meeting.templateIntro')}
              <textarea
                value={draft.intro}
                onChange={(event) => change({ ...draft, intro: event.target.value })}
                rows={2}
                placeholder={t('meeting.templateIntroPlaceholder')}
                className={`resize-y py-2 leading-relaxed ${field}`}
              />
            </label>
            <div className="flex flex-col gap-2">
              <span className="text-[12px] text-text-secondary">
                {t('meeting.templateSections')}
              </span>
              <ol className="m-0 flex list-none flex-col gap-2 p-0">
                {draft.parts.map((each, index) => {
                  const number = index + 1
                  const wrong = headless(each)
                  return (
                    <li
                      key={each.key}
                      data-part={each.key}
                      className={`flex flex-col gap-2 rounded-md border bg-bg-primary p-2.5 ${wrong ? 'border-error' : 'border-border'}`}
                    >
                      <div className="flex items-center gap-1">
                        <input
                          value={each.heading}
                          onChange={(event) => part(each.key, { heading: event.target.value })}
                          aria-label={t('meeting.templateSectionNumber', { number })}
                          aria-invalid={wrong}
                          placeholder={t('meeting.templateSectionPlaceholder')}
                          className={`h-8 min-w-0 flex-1 font-medium ${field}`}
                        />
                        <button
                          type="button"
                          data-move="up"
                          disabled={index === 0}
                          onClick={() => move(index, -1, 'up')}
                          aria-label={t('meeting.moveSectionUpNumber', { number })}
                          title={t('meeting.moveSectionUp')}
                          className="btn-quiet px-1.5"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          data-move="down"
                          disabled={index === draft.parts.length - 1}
                          onClick={() => move(index, 1, 'down')}
                          aria-label={t('meeting.moveSectionDownNumber', { number })}
                          title={t('meeting.moveSectionDown')}
                          className="btn-quiet px-1.5"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const key = counter.current++
                            const next = [...draft.parts]
                            next.splice(index + 1, 0, { ...each, key, picked: [...each.picked] })
                            parts(next)
                            setFocusOn(`[data-part="${key}"] input`)
                          }}
                          aria-label={t('meeting.duplicateSectionNumber', { number })}
                          title={t('meeting.duplicateSection')}
                          className="btn-quiet px-1.5"
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRemoved({ part: each, at: index })
                            parts(draft.parts.filter((other) => other.key !== each.key))
                          }}
                          aria-label={t('meeting.removeSectionNumber', { number })}
                          title={t('meeting.removeSection')}
                          className="btn-quiet px-1.5 hover:text-error"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      {wrong && (
                        <span role="alert" className="text-[11px] text-error">
                          {t('meeting.templateHeadless')}
                        </span>
                      )}
                      {ASKS.map((group) => (
                        <div
                          key={group.group}
                          role="group"
                          aria-label={t(`meeting.templateAsk${group.group}`)}
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          <span className="w-[72px] shrink-0 text-[11px] text-text-tertiary">
                            {t(`meeting.templateAsk${group.group}`)}
                          </span>
                          {group.kinds.map((kind) => {
                            const on = each.picked.includes(kind)
                            return (
                              <button
                                key={kind}
                                type="button"
                                aria-pressed={on}
                                title={line(kind)}
                                onClick={() =>
                                  part(each.key, { picked: toggled(each.picked, kind) })
                                }
                                className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                  on
                                    ? 'border-accent bg-accent/10 text-accent'
                                    : 'border-border bg-transparent text-text-secondary hover:border-accent hover:text-accent'
                                }`}
                              >
                                {t(`meeting.templateOpt${kind}`)}
                              </button>
                            )
                          })}
                        </div>
                      ))}
                      <textarea
                        value={each.other}
                        onChange={(event) => part(each.key, { other: event.target.value })}
                        rows={each.other.includes('\n') ? 3 : 1}
                        aria-label={t('meeting.templateRequirementNumber', { number })}
                        placeholder={t('meeting.templateRequirementPlaceholder')}
                        className={`resize-y py-1.5 text-[12px] leading-relaxed ${field}`}
                      />
                    </li>
                  )
                })}
              </ol>
              {removed && (
                <div
                  role="status"
                  className="flex items-center gap-2 text-[12px] text-text-secondary"
                >
                  {t('meeting.sectionRemoved', {
                    name: removed.part.heading.trim() || t('meeting.templateSection'),
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...draft.parts]
                      next.splice(Math.min(removed.at, next.length), 0, removed.part)
                      parts(next)
                      setRemoved(null)
                    }}
                    className="cursor-pointer border-none bg-transparent p-0 text-[12px] text-accent hover:underline"
                  >
                    {t('common.undo')}
                  </button>
                </div>
              )}
              {adding ? (
                <div
                  role="group"
                  aria-label={t('meeting.addSection')}
                  className="flex flex-wrap gap-1.5"
                >
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.kind}
                      type="button"
                      onClick={() => add(preset)}
                      className="btn-quiet"
                    >
                      {t(`meeting.templatePreset${preset.kind}`)}
                    </button>
                  ))}
                  <button type="button" onClick={() => add(null)} className="btn-quiet">
                    {t('meeting.templatePresetBlank')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="btn-quiet flex items-center gap-1.5 self-start"
                >
                  <Plus size={13} />
                  {t('meeting.addSection')}
                </button>
              )}
            </div>
          </div>
          <Sketch
            title={draft.title.trim() || name.trim() || t('meeting.defaultTemplateName')}
            intro={draft.intro}
            parts={draft.parts}
          />
        </div>
      )}
    </div>
  )
}

/** The minutes the template makes, drawn roughly: the title, then each part with lines in
 * the form and length asked for, and what else it asks. */
function Sketch({ title, intro, parts }: { title: string; intro: string; parts: Part[] }) {
  const { t } = useTranslation()
  const bar = (width: string, key: number) => (
    <span key={key} className="h-[3px] rounded-full bg-border" style={{ width }} />
  )
  return (
    <aside
      aria-label={t('meeting.templatePreview')}
      className="flex min-h-0 flex-col gap-2.5 overflow-y-auto rounded-md border border-border bg-bg-primary px-3.5 py-3"
    >
      <span className="text-[11px] uppercase tracking-wide text-text-tertiary">
        {t('meeting.templatePreview')}
      </span>
      <span className="text-[14px] font-semibold text-text-primary">{title}</span>
      {intro.trim() && (
        <span className="whitespace-pre-wrap text-[11px] italic text-text-tertiary">
          {intro.trim()}
        </span>
      )}
      {parts
        .filter((each) => each.heading.trim())
        .map((each) => {
          const count = each.picked.includes('Short')
            ? 1
            : each.picked.includes('Detailed')
              ? 4
              : each.picked.includes('Brief')
                ? 2
                : 3
          const rows = Array.from({ length: count }, (_, at) => at)
          const widths = ['85%', '70%', '78%', '60%']
          return (
            <span key={each.key} className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold text-text-primary">
                {each.heading.trim()}
              </span>
              {rows.map((at) =>
                each.picked.includes('Checklist') ? (
                  <span key={at} className="flex items-center gap-1.5">
                    <span className="h-2 w-2 shrink-0 rounded-[2px] border border-text-tertiary" />
                    {bar(widths[at], at)}
                  </span>
                ) : each.picked.includes('Points') || each.picked.includes('ByPerson') ? (
                  <span key={at} className="flex items-center gap-1.5">
                    <span className="h-1 w-1 shrink-0 rounded-full bg-text-tertiary" />
                    {each.picked.includes('ByPerson') && (
                      <span className="h-[3px] w-3 shrink-0 rounded-full bg-text-tertiary" />
                    )}
                    {bar(widths[at], at)}
                  </span>
                ) : (
                  bar(widths[at], at)
                ),
              )}
              {each.other.trim() && (
                <span className="whitespace-pre-wrap text-[11px] italic text-text-tertiary">
                  {each.other.trim()}
                </span>
              )}
            </span>
          )
        })}
    </aside>
  )
}
