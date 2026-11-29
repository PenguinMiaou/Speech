import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FilePlus2, FileUp, Pencil, Trash2, X } from 'lucide-react'
import { useDismiss } from '../../hooks/useDismiss'
import {
  importMinutesTemplate,
  minutesStyle,
  minutesStyleSave,
  removeMinutesTemplate,
  saveMinutesTemplate,
  type MinutesTemplate,
} from '../../lib/tauri'
import { templateFrom, templateParts } from '../../lib/minutes-template'
import { TemplateEditor } from './TemplateEditor'
import { UnsavedLeaveDialog } from '../Settings/UnsavedLeaveDialog'
import { toast } from '../toast-service'

/** The general template that comes with the app. */
export const BUILT_IN = ''
// The templates that come with the app besides the general one. No file can carry these
// names, so they cannot collide with a template of the user's own.
export const OWN = ['chapters', 'oneOnOne', 'interview', 'talk', 'standup']
export const own = (kind: string) => `\u0000${kind}`
export const ownKind = (chosen: string) => OWN.find((kind) => own(kind) === chosen)

const KNOWN_ERRORS = [
  'template_too_large',
  'template_empty',
  'template_unreadable',
  'template_unnamed',
  'template_exists',
  'template_remove',
]

/** The user's own templates removed, while the time to undo it is not out. */
const removing = new Set<string>()

const LAST_TEMPLATE = 'meeting.template'

/** The template picked last, kept on this computer; the general one at first. */
export function lastTemplate(): string {
  try {
    return localStorage.getItem(LAST_TEMPLATE) ?? BUILT_IN
  } catch {
    return BUILT_IN
  }
}

/** Keeps `chosen` as the template picked last. */
export function rememberTemplate(chosen: string) {
  try {
    localStorage.setItem(LAST_TEMPLATE, chosen)
  } catch {
    // Picked all the same, only not remembered.
  }
}

/** `chosen` while it is still a template, else the general one: a template of the user's
 * own may have been renamed or removed elsewhere since it was picked. */
export function stillThere(chosen: string, templates: MinutesTemplate[]): string {
  return chosen === BUILT_IN || ownKind(chosen) || templates.some((entry) => entry.name === chosen)
    ? chosen
    : BUILT_IN
}

/** What the chosen template says, in the words of `t` for one that comes with the app. */
export function templateText(
  t: (key: string) => string,
  templates: MinutesTemplate[],
  chosen: string,
): string {
  return (
    templates.find((entry) => entry.name === chosen)?.text ??
    t(`meeting.${ownKind(chosen) ?? 'default'}Template`)
  )
}

/** A template as a small page: its headings as words, the rest as lines. */
function Page({ text }: { text: string }) {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 9)
  return (
    <span
      aria-hidden
      className="flex aspect-[3/4] w-full flex-col gap-[5px] overflow-hidden rounded-sm border border-border bg-bg-primary px-2.5 py-3"
    >
      {lines.map((line, index) => {
        const heading = /^#{1,4} (.*)$/.exec(line)
        return heading ? (
          <span
            key={index}
            className="truncate text-[11px] font-semibold leading-[1.2] text-text-primary"
          >
            {heading[1]}
          </span>
        ) : (
          <span
            key={index}
            className="h-[3px] shrink-0 rounded-full bg-border"
            style={{ width: `${55 + ((line.length * 7) % 40)}%` }}
          />
        )
      })}
    </span>
  )
}

/** The minutes templates laid out to pick from, the way a word processor offers new
 * documents: the ones that come with the app, the user's own, and two ways to add one,
 * from a file or written here. With `confirm`, picking is followed by going ahead. */
export function TemplateGallery({
  templates,
  onTemplates,
  chosen,
  onChoose,
  onClose,
  confirm,
  children,
}: {
  templates: MinutesTemplate[]
  onTemplates: (all: MinutesTemplate[]) => void
  chosen: string
  onChoose: (name: string) => void
  onClose: () => void
  confirm?: { label: string; onConfirm: () => void; disabled?: boolean; title?: string }
  /** What else is asked before going ahead, shown beside the buttons. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const [error, setError] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  /** The user's own template being edited, by the name and text it had; null for a new
   * one. */
  const [original, setOriginal] = useState<MinutesTemplate | null>(null)
  /** Counts the times the editor was opened, so that each begins anew. */
  const [opened, setOpened] = useState(0)
  /** The name and text the editor began with, to tell whether anything was changed. */
  const [started, setStarted] = useState({ name: '', text: '' })
  /** Why what is being written cannot be kept as it stands, if it cannot. */
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Where the user asked to go with changes not yet kept, while asked what to do. */
  const [leaving, setLeaving] = useState<'close' | 'back' | null>(null)
  // The user's own templates removed but not yet for good are kept outside the gallery,
  // which may be closed and opened again before the time to undo it is out.
  const [, shownAgain] = useState(0)
  // A part asking for something under no heading is a change too, though the text written
  // leaves it out.
  const changed = writing && (name !== started.name || text !== started.text || problem !== null)
  /** Where the app was asked to go while changes were not kept, and whether to let it. */
  const awayTo = useRef<string | null>(null)
  const letGo = useRef(false)
  useEffect(() => {
    if (!changed) return
    // Going to another page would close the gallery: it is held back, and the user asked.
    const holdBack = (event: HashChangeEvent) => {
      if (letGo.current) return
      event.stopImmediatePropagation()
      window.history.replaceState(window.history.state, '', event.oldURL)
      awayTo.current = new URL(event.newURL).hash || '#/'
      setLeaving('close')
    }
    window.addEventListener('hashchange', holdBack, true)
    return () => window.removeEventListener('hashchange', holdBack, true)
  }, [changed])
  const edit = (from: MinutesTemplate | null, startName: string, startText: string) => {
    setError(null)
    setProblem(null)
    setOriginal(from)
    setName(startName)
    setText(startText)
    setStarted({ name: startName, text: startText })
    setOpened((count) => count + 1)
    setWriting(true)
  }
  /** Goes back to the templates, or closes, asking first where changes would be lost. */
  const leave = (to: 'close' | 'back') => {
    if (changed) setLeaving(to)
    else if (to === 'close') onClose()
    else setWriting(false)
  }
  const gone = (to: 'close' | 'back' | null) => {
    setLeaving(null)
    setWriting(false)
    if (to === 'close') onClose()
    const away = awayTo.current
    awayTo.current = null
    if (to === 'close' && away) {
      letGo.current = true
      window.location.hash = away
    }
  }

  const fail = (reason: unknown) => {
    const code = KNOWN_ERRORS.find((known) => String(reason).includes(known))
    setError(`meeting.error.${code ?? 'template_unreadable'}`)
  }
  /** Takes the templates as they now are and picks the one that was not there before. */
  const added = (all: MinutesTemplate[] | null, wanted?: string) => {
    if (!all) return
    const known = new Set(templates.map((entry) => entry.name))
    onTemplates(all)
    const fresh = all.find((entry) => entry.name === wanted) ?? all.find((e) => !known.has(e.name))
    if (fresh) onChoose(fresh.name)
  }
  const add = () => {
    setError(null)
    Promise.resolve(importMinutesTemplate())
      .then((all) => added(all))
      .catch(fail)
  }
  /** Keeps the template written, under a new name too, and the rules learned for it under
   * its new title. */
  const save = async (then: 'close' | 'back' | null = 'back') => {
    if (saving || problem) return
    setError(null)
    const wanted = name.trim()
    const taken = templates.some((entry) => entry.name === wanted && !removing.has(entry.name))
    if (wanted !== original?.name && taken) {
      setError('meeting.error.template_exists')
      setLeaving(null)
      return
    }
    // A template removed and written again under its name is no longer to be removed.
    removing.delete(wanted)
    // Minutes begin with the title, which the rules learned for a template go by: one
    // left without takes the template's name, as the preview showed.
    const parts = templateParts(text)
    const kept = parts.title.trim() || !wanted ? text : templateFrom({ ...parts, title: wanted })
    setSaving(true)
    try {
      let all = await saveMinutesTemplate(name, kept)
      if (original) {
        if (original.name !== wanted) all = await removeMinutesTemplate(original.name)
        await keepRules(original.text, kept)
      }
      onTemplates(all ?? [])
      onChoose(wanted)
      gone(then)
    } catch (reason) {
      setLeaving(null)
      fail(reason)
    } finally {
      setSaving(false)
    }
  }
  /** Removes one of the user's own templates, after a time in which it can be undone. */
  const remove = (name: string) => {
    const show = () => {
      removing.delete(name)
      shownAgain((count) => count + 1)
    }
    removing.add(name)
    shownAgain((count) => count + 1)
    if (chosen === name) onChoose(BUILT_IN)
    toast.undoable(t('meeting.templateRemoved', { name }), {
      label: t('common.undo'),
      undo: show,
      commit: () => {
        // Undone, or written again since: it stays.
        if (!removing.has(name)) return
        void Promise.resolve(removeMinutesTemplate(name))
          .then((all) => onTemplates(all ?? []))
          .catch(() => toast.error(t('meeting.error.template_remove')))
          .finally(show)
      },
    })
  }

  const cards = [
    { value: BUILT_IN, label: t('meeting.defaultTemplateName'), mine: false },
    ...OWN.map((kind) => ({
      value: own(kind),
      label: t(`meeting.${kind}TemplateName`),
      mine: false,
    })),
    ...templates
      .filter((entry) => !removing.has(entry.name))
      .map((entry) => ({ value: entry.name, label: entry.name, mine: true })),
  ]
  const tile =
    'flex aspect-[3/4] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-sm border border-dashed border-border bg-transparent text-[12px] text-text-secondary transition-colors hover:border-accent hover:text-accent'

  const dialog = useRef<HTMLDivElement>(null)
  // Escape closes it; a press outside is the backdrop's. Both ask first where changes
  // would be lost.
  useDismiss(leaving === null, () => leave('close'), dialog, false)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-5">
      <div className="fixed inset-0" onClick={() => leave('close')} />
      <div
        ref={dialog}
        onKeyDown={(event) => {
          if (writing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault()
            void save()
          }
        }}
        role="dialog"
        aria-modal="true"
        aria-label={t('meeting.template')}
        className={`relative z-10 flex max-h-[86vh] w-full flex-col rounded-lg border border-border bg-bg-secondary shadow-float ${writing ? 'max-w-[880px]' : 'max-w-[720px]'}`}
      >
        <div className="flex items-center justify-between px-5 pb-1 pt-4">
          <h3 className="m-0 text-[15px] font-semibold text-text-primary">
            {t(
              writing
                ? original
                  ? 'meeting.editTemplate'
                  : 'meeting.newTemplate'
                : 'meeting.template',
            )}
          </h3>
          <button
            type="button"
            onClick={() => leave('close')}
            aria-label={t('meeting.cancel')}
            title={t('meeting.cancel')}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-sm border-none bg-transparent text-text-tertiary hover:text-text-primary"
          >
            <X size={15} />
          </button>
        </div>
        {writing ? (
          <TemplateEditor
            key={opened}
            name={name}
            onName={setName}
            text={text}
            onText={setText}
            onProblem={setProblem}
          />
        ) : (
          <div
            role="radiogroup"
            aria-label={t('meeting.template')}
            className="grid min-h-0 grid-cols-5 gap-x-4 gap-y-4 overflow-y-auto px-5 py-3"
          >
            <button
              type="button"
              onClick={() =>
                // A new template begins from the one picked, with a title of its own.
                edit(null, '', retitled(templateText(t, templates, chosen), ''))
              }
              className={tile}
            >
              <FilePlus2 size={22} strokeWidth={1.5} />
              {t('meeting.newTemplate')}
            </button>
            <button type="button" onClick={add} className={tile}>
              <FileUp size={22} strokeWidth={1.5} />
              {t('meeting.importTemplate')}
            </button>
            {cards.map((card) => {
              const picked = card.value === chosen
              return (
                <div key={card.value} className="group relative">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={picked}
                    aria-label={card.label}
                    onClick={() => onChoose(card.value)}
                    onDoubleClick={confirm?.disabled ? undefined : confirm?.onConfirm}
                    className="flex w-full cursor-pointer flex-col gap-1.5 border-none bg-transparent p-0 text-left"
                  >
                    <span
                      className={`relative block w-full rounded-md transition-shadow ${
                        picked
                          ? 'shadow-[0_0_0_2px_var(--color-accent)]'
                          : 'hover:shadow-[0_0_0_1px_var(--color-border)]'
                      }`}
                    >
                      <Page text={templateText(t, templates, card.value)} />
                      {picked && (
                        <span className="absolute bottom-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white">
                          <Check size={11} strokeWidth={3} />
                        </span>
                      )}
                    </span>
                    <span
                      className={`truncate text-[12px] ${
                        picked ? 'font-medium text-text-primary' : 'text-text-secondary'
                      }`}
                    >
                      {card.label}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${t('meeting.editTemplate')} ${card.label}`}
                    title={t('meeting.editTemplate')}
                    onClick={() => {
                      const kept = templateText(t, templates, card.value)
                      if (card.mine) edit({ name: card.value, text: kept }, card.value, kept)
                      else {
                        // A copy goes by a title of its own, so that it learns rules of its own.
                        const copy = t('meeting.templateCopy', { name: card.label })
                        edit(null, copy, retitled(kept, copy))
                      }
                    }}
                    className={`absolute top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-sm border-none bg-bg-secondary text-text-tertiary opacity-0 transition-opacity hover:text-accent focus-visible:opacity-100 group-hover:opacity-100 ${card.mine ? 'right-7' : 'right-1.5'}`}
                  >
                    <Pencil size={12} />
                  </button>
                  {card.mine && (
                    <button
                      type="button"
                      aria-label={`${t('meeting.removeTemplate')} ${card.label}`}
                      title={t('meeting.removeTemplate')}
                      onClick={() => remove(card.value)}
                      className="absolute right-1.5 top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-sm border-none bg-bg-secondary text-text-tertiary opacity-0 transition-opacity hover:text-error focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {error && <p className="m-0 px-5 text-[12px] text-error">{t(error)}</p>}
        <div className="flex items-center gap-2 px-5 pb-4 pt-2">
          <div className="min-w-0 flex-1">{!writing && children}</div>
          {writing ? (
            <>
              <button type="button" onClick={() => leave('back')} className="btn-quiet">
                {t('meeting.back')}
              </button>
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving || problem !== null}
                title={problem ? t(problem) : undefined}
                className="btn-record"
              >
                {t(saving ? 'common.saving' : 'meeting.saveTemplate')}
              </button>
            </>
          ) : (
            confirm && (
              <button
                type="button"
                onClick={confirm.onConfirm}
                disabled={confirm.disabled}
                title={confirm.title}
                className="btn-record"
              >
                {confirm.label}
              </button>
            )
          )}
        </div>
      </div>
      {leaving && (
        <UnsavedLeaveDialog
          saving={saving}
          body={t('meeting.templateUnsaved')}
          onSave={() => void save(leaving)}
          onDiscard={() => gone(leaving)}
          onStay={() => {
            awayTo.current = null
            setLeaving(null)
          }}
        />
      )}
    </div>
  )
}

/** `text` with the title `title`; none where it is empty. */
function retitled(text: string, title: string) {
  return templateFrom({ ...templateParts(text), title })
}

/** Keeps the rules learned for a template, which go by its title, when its title changes. */
async function keepRules(before: string, after: string) {
  try {
    const rules = await minutesStyle(before)
    if (rules.length > 0 && (await minutesStyle(after)).length === 0) {
      await minutesStyleSave(after, rules)
    }
  } catch {
    // The template is kept all the same; the rules are learned again as minutes are put right.
  }
}
