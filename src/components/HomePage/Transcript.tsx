import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Scissors, Trash2 } from 'lucide-react'
import { changes } from '../../lib/word-diff'
import { formatted, hasFormat, plainOf } from '../../lib/meeting-format'
import {
  charsSaid,
  secondsAt,
  secondsOf,
  speakerColor,
  transcriptLines,
  type Times,
} from '../../lib/meeting-text'

interface Props {
  text: string
  names: Record<number, string>
  speakerLabel: string
  label: string
  /** Given when the meeting's sound can be played: a time, or the words said then, jump to
   * that moment. Only a time also starts playing. */
  onSeek?: (seconds: number, play: boolean) => void
  /** Given when the words can be changed: called with the line and what it now says. */
  onEdit?: (line: number, before: string, after: string) => void
  /** Where the sound is, in seconds. Words said later than that are greyed. */
  position?: number
  /** When the words under each heading were said, in order. With these a click goes to
   * the word, and the paragraph being played shows how far the sound has got. */
  times?: Times[]
  /** The text as it was before it was put right. Where a line differs from it, what was
   * taken out is struck through and what was put in is marked. */
  before?: string
  /** Given when who speaks can be put right: called with the heading's line, the speaker
   * it now belongs to, and whether all that the speaker before said goes along. */
  onSpeaker?: (line: number, speaker: number, all: boolean) => void
  /** What the choice to take all a speaker said along is called. */
  allLabel?: string
  /** Given when a speaker can be named where they speak, with what that field is called. */
  onName?: (speaker: number, name: string) => void
  nameLabel?: string
  /** Given when a section can be taken out of the text: called with its heading's line
   * once the user has clicked twice, the second time to confirm, with what the button is
   * called each time. */
  onCut?: (line: number) => void
  cutLabel?: string
  cutConfirmLabel?: string
  /** Given when the text, and the sound with it, can be cut off from a section to the end:
   * called with that section's heading's line once the user has clicked twice. */
  onCutAfter?: (line: number) => void
  cutAfterLabel?: string
  cutAfterConfirmLabel?: string
}

/** The place in words set out in several pieces that was clicked, counted in their
 * characters, where the browser can tell. */
function clickedWithin(event: { clientX: number; clientY: number }, words: Node): number | null {
  const at = document.caretRangeFromPoint?.(event.clientX, event.clientY)
  if (!at || !words.contains(at.startContainer)) return null
  const before = document.createRange()
  before.selectNodeContents(words)
  before.setEnd(at.startContainer, at.startOffset)
  // Words struck through are no longer part of what is said.
  const said = before.cloneContents()
  said.querySelectorAll('del').forEach((gone) => gone.remove())
  return (said.textContent ?? '').length
}

/** The place in the words that was clicked, where the browser can tell. */
function clickedAt(event: { clientX: number; clientY: number }, words: Node): number | null {
  const at = document.caretRangeFromPoint?.(event.clientX, event.clientY)
  return at && words.contains(at.startContainer) ? at.startOffset : null
}

/** A meeting's text with each speaker's name in that speaker's colour, so that who speaks
 * stands apart from what is said. Selecting and copying gives the plain text. */
export function Transcript({
  text,
  names,
  speakerLabel,
  label,
  onSeek,
  onEdit,
  position,
  times,
  before,
  onSpeaker,
  allLabel,
  onName,
  nameLabel,
  onCut,
  onCutAfter,
  cutAfterLabel,
  cutAfterConfirmLabel,
  cutLabel,
  cutConfirmLabel,
}: Props) {
  // Read again only when the text changes, not as the recording plays.
  const lines = useMemo(() => transcriptLines(text, speakerLabel), [text, speakerLabel])
  const was = useMemo(
    () => (before === undefined ? [] : transcriptLines(before, speakerLabel)),
    [before, speakerLabel],
  )
  const earlier = (index: number) => {
    const line = was.length === lines.length ? was[index] : undefined
    return line && 'text' in line ? line.text : undefined
  }
  const called = (speaker: number) =>
    names[speaker]?.trim() || (speaker > 0 ? `${speakerLabel} ${speaker}` : speakerLabel)
  // The heading whose speaker is being put right, and whether all they said goes along.
  // The line set out with strong words and counted points that is being changed, and
  // so shows as it is written.
  const [raw, setRaw] = useState<number | null>(null)
  const [choosing, setChoosing] = useState<number | null>(null)
  const [all, setAll] = useState(false)
  // The heading whose section is to be taken out once the user confirms.
  const [cutting, setCutting] = useState<number | null>(null)
  const [cuttingAfter, setCuttingAfter] = useState<number | null>(null)
  /** The first heading's line: the text cannot be cut off from there, which would leave
   * nothing. */
  const firstHeading = lines.findIndex((line) => !('text' in line))
  const numbers = [
    ...new Set(lines.flatMap((line) => ('text' in line || !line.speaker ? [] : [line.speaker]))),
  ].sort((a, b) => a - b)
  // Who spoke just before each heading, by the name shown.
  let last: string | null = null
  const goesOn = lines.map((line) => {
    if ('text' in line || line.speaker === null) return false
    const name = called(line.speaker)
    const same = name === last
    last = name
    return same
  })
  const headings = lines.filter((line) => !('text' in line)).length
  // The times belong to the words right under each heading, while they answer the
  // headings one for one.
  let order = -1
  const timed = lines.map((line, index) => {
    if (!('text' in line)) order += 1
    const under = index > 0 && !('text' in lines[index - 1])
    return under && times?.length === headings ? times[order] : undefined
  })
  const root = useRef<HTMLDivElement>(null)
  // The paragraph being played, and how many of its characters have been said.
  let playing: { line: number; said: number } | null = null
  if (position !== undefined && position > 0) {
    lines.forEach((line, index) => {
      if (!('text' in line) || !timed[index]) return
      // Words set out are counted as they show, without their marks.
      const shown = hasFormat(line.text) ? plainOf(line.text) : line.text
      const said = charsSaid(timed[index], shown.length, position)
      const begun = (timed[index]?.marks[0]?.[1] ?? Infinity) <= position * 1000
      if (said !== null && begun) playing = { line: index, said }
    })
  }
  const { line: playingLine, said: playingSaid } = playing ?? { line: -1, said: 0 }
  useEffect(() => {
    // The words still to come are marked without touching the text, which may be in
    // the middle of being changed.
    const marks = globalThis.CSS?.highlights
    if (!marks || typeof Highlight === 'undefined') return
    // A line is one piece of text, or several where it is set out with strong words
    // and counted points.
    const line = root.current?.querySelector(
      `[data-line="${playingLine}"], [data-set-out="${playingLine}"]`,
    )
    const pieces: Node[] = []
    const walk = line ? document.createTreeWalker(line, NodeFilter.SHOW_TEXT) : null
    for (let piece = walk?.nextNode(); piece; piece = walk?.nextNode()) pieces.push(piece)
    let before = 0
    const from = pieces.find((piece) => {
      const length = piece.textContent?.length ?? 0
      if (before + length > playingSaid) return true
      before += length
      return false
    })
    const last = pieces[pieces.length - 1]
    if (!from || !last) {
      marks.delete('ahead')
      return
    }
    const ahead = document.createRange()
    ahead.setStart(from, playingSaid - before)
    ahead.setEnd(last, last.textContent?.length ?? 0)
    marks.set('ahead', new Highlight(ahead))
    return () => void marks.delete('ahead')
  }, [playingLine, playingSaid, text])
  // When each line was said: the time in the heading above it.
  let said: number | null = null
  const starts = lines.map((line) => {
    if (!('text' in line)) said = secondsOf(line.time)
    return said
  })
  const words = (line: { text: string }, index: number) => {
    const start = starts[index]
    if (line.text.trim() === '' || (!onEdit && start === null)) return line.text
    const old = earlier(index)
    const ahead = start !== null && position !== undefined && position > 0 && start > position
    if (raw !== index && old !== undefined && old !== line.text) {
      const plain = plainOf(line.text)
      return (
        <span
          data-line={index}
          onClick={(event) => {
            if (start === null || window.getSelection()?.isCollapsed === false) return
            const at = clickedWithin(event, event.currentTarget)
            const exact = at === null ? null : secondsAt(timed[index], plain.length, at)
            onSeek?.(exact ?? start, false)
          }}
          onDoubleClick={onEdit ? () => setRaw(index) : undefined}
          className={ahead ? 'text-text-tertiary' : undefined}
        >
          {changes(plainOf(old), plainOf(line.text)).map((part, at) =>
            part.kind === 'gone' ? (
              <del key={at} className="select-none text-text-tertiary line-through">
                {part.text}
              </del>
            ) : part.kind === 'new' ? (
              <ins
                key={at}
                className="rounded-xs bg-accent/20 font-medium text-accent no-underline"
              >
                {part.text}
              </ins>
            ) : (
              part.text
            ),
          )}
        </span>
      )
    }
    if (raw !== index && hasFormat(line.text)) {
      const plain = plainOf(line.text)
      return (
        <span
          data-set-out={index}
          onClick={(event) => {
            if (start === null || window.getSelection()?.isCollapsed === false) return
            const at = clickedWithin(event, event.currentTarget)
            const exact = at === null ? null : secondsAt(timed[index], plain.length, at)
            onSeek?.(exact ?? start, false)
          }}
          onDoubleClick={onEdit ? () => setRaw(index) : undefined}
          className={ahead ? 'text-text-tertiary' : undefined}
        >
          {formatted(line.text).map((run, at) => (
            <Fragment key={at}>
              {run.fresh && at > 0 && <br />}
              {run.strong ? <strong className="font-semibold">{run.text}</strong> : run.text}
            </Fragment>
          ))}
        </span>
      )
    }
    return (
      <span
        ref={raw === index ? (words) => words?.focus() : undefined}
        contentEditable={onEdit ? 'plaintext-only' : undefined}
        suppressContentEditableWarning
        spellCheck={false}
        data-line={index}
        onClick={(event) => {
          // Dragging over words selects them; only a plain click moves the sound.
          if (start === null || window.getSelection()?.isCollapsed === false) return
          const at = clickedAt(event, event.currentTarget)
          const exact = at === null ? null : secondsAt(timed[index], line.text.length, at)
          onSeek?.(exact ?? start, false)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          }
        }}
        onBlur={(event) => {
          if (raw === index) setRaw(null)
          if (!onEdit) return
          const after = (event.currentTarget.textContent ?? '').trim()
          if (after && after !== line.text) onEdit(index, line.text, after)
          else event.currentTarget.textContent = line.text
        }}
        className={`rounded-xs outline-none transition-colors focus:bg-bg-secondary ${
          ahead ? 'text-text-tertiary' : ''
        }`}
      >
        {line.text}
      </span>
    )
  }
  return (
    <div
      ref={root}
      role={onEdit ? 'group' : 'textbox'}
      aria-readonly={onEdit ? undefined : 'true'}
      aria-multiline="true"
      aria-label={label}
      tabIndex={onEdit ? undefined : 0}
      className="select-text whitespace-pre-wrap text-[14px] leading-relaxed text-text-primary outline-none"
    >
      {lines.map((line, index) => (
        <Fragment key={index}>
          {index > 0 && '\n'}
          {'text' in line ? (
            words(line, index)
          ) : (
            <span className="group/section" data-speaker={line.speaker ?? undefined}>
              {line.speaker !== null && !goesOn[index] && (
                <>
                  {onSpeaker ? (
                    <span className="relative">
                      <button
                        type="button"
                        aria-expanded={choosing === index}
                        onDoubleClick={() => {
                          setAll(false)
                          setChoosing(choosing === index ? null : index)
                        }}
                        className="cursor-pointer border-none bg-transparent p-0 font-medium"
                        style={{ color: speakerColor(line.speaker) }}
                      >
                        {called(line.speaker)}
                      </button>
                      {choosing === index && (
                        <span
                          role="menu"
                          className="absolute left-0 top-full z-20 mt-1 flex min-w-[168px] select-none flex-col whitespace-nowrap rounded-md border border-border bg-bg-elevated py-1 text-[13px] shadow-lg"
                        >
                          {onName && line.speaker > 0 && (
                            <input
                              autoFocus
                              aria-label={nameLabel}
                              placeholder={nameLabel}
                              defaultValue={names[line.speaker] ?? ''}
                              onKeyDown={(event) => {
                                if (event.key === 'Escape') setChoosing(null)
                                if (event.key !== 'Enter' || line.speaker === null) return
                                onName(line.speaker, event.currentTarget.value.trim())
                                setChoosing(null)
                              }}
                              className="mx-2 mb-1 rounded-sm border border-border bg-bg-primary px-2 py-1 text-[13px] text-text-primary outline-none focus:border-accent"
                            />
                          )}
                          {[...numbers, (numbers[numbers.length - 1] ?? 0) + 1]
                            .filter((number) => number !== line.speaker)
                            .map((number) => (
                              <button
                                key={number}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setChoosing(null)
                                  onSpeaker(index, number, all)
                                }}
                                className="cursor-pointer border-none bg-transparent px-3 py-1.5 text-left font-medium hover:bg-bg-secondary"
                                style={{ color: speakerColor(number) }}
                              >
                                {called(number)}
                              </button>
                            ))}
                          {allLabel && (
                            <button
                              type="button"
                              role="menuitemcheckbox"
                              aria-checked={all}
                              onClick={() => setAll(!all)}
                              className="flex cursor-pointer items-center gap-2 border-x-0 border-b-0 border-t border-border bg-transparent px-3 py-1.5 text-left text-text-secondary hover:bg-bg-secondary"
                            >
                              <span
                                className={`h-3 w-3 rounded-xs border border-border ${all ? 'bg-accent' : ''}`}
                              />
                              {allLabel}
                            </button>
                          )}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="font-medium" style={{ color: speakerColor(line.speaker) }}>
                      {called(line.speaker)}
                    </span>
                  )}
                  {'  '}
                </>
              )}
              {onSeek ? (
                <button
                  type="button"
                  onClick={() => onSeek(secondsOf(line.time), true)}
                  className="cursor-pointer border-none bg-transparent p-0 text-[12px] tabular-nums text-text-tertiary hover:text-accent"
                >
                  {line.time}
                </button>
              ) : (
                <span className="text-[12px] tabular-nums text-text-tertiary">{line.time}</span>
              )}
              {onCut && (
                <button
                  type="button"
                  onClick={() => {
                    if (cutting !== index) return setCutting(index)
                    setCutting(null)
                    onCut(index)
                  }}
                  onBlur={() => setCutting((now) => (now === index ? null : now))}
                  aria-label={cutting === index ? cutConfirmLabel : cutLabel}
                  title={cutting === index ? cutConfirmLabel : cutLabel}
                  className={`ml-2 inline-flex cursor-pointer items-center gap-1 rounded-xs border-none bg-transparent p-0 align-middle text-[12px] ${
                    cutting === index
                      ? 'text-error'
                      : 'text-text-tertiary opacity-0 hover:text-error focus:opacity-100 group-hover/section:opacity-100'
                  }`}
                >
                  <Trash2 size={12} />
                  {cutting === index && cutConfirmLabel}
                </button>
              )}
              {onCutAfter && index !== firstHeading && (
                <button
                  type="button"
                  onClick={() => {
                    if (cuttingAfter !== index) return setCuttingAfter(index)
                    setCuttingAfter(null)
                    onCutAfter(index)
                  }}
                  onBlur={() => setCuttingAfter((now) => (now === index ? null : now))}
                  aria-label={cuttingAfter === index ? cutAfterConfirmLabel : cutAfterLabel}
                  title={cuttingAfter === index ? cutAfterConfirmLabel : cutAfterLabel}
                  className={`ml-2 inline-flex cursor-pointer items-center gap-1 rounded-xs border-none bg-transparent p-0 align-middle text-[12px] ${
                    cuttingAfter === index
                      ? 'text-error'
                      : 'text-text-tertiary opacity-0 hover:text-error focus:opacity-100 group-hover/section:opacity-100'
                  }`}
                >
                  <Scissors size={12} />
                  {cuttingAfter === index && cutAfterConfirmLabel}
                </button>
              )}
            </span>
          )}
        </Fragment>
      ))}
    </div>
  )
}
