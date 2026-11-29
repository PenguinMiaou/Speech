/** A minutes template as the parts it is edited in: the title the minutes begin with, what
 * is asked of them as a whole, and each heading with what is asked of what goes under it.
 * Anything else written in a part, such as smaller headings, lists or code, stays in it as
 * written. */
export interface TemplateParts {
  title: string
  intro: string
  sections: { heading: string; body: string }[]
}

/** Lines without the blank ones at either end, and without trailing spaces; the first
 * line keeps its indentation. */
const trimmed = (lines: string[]) =>
  lines
    .join('\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/\s+$/, '')

/** The parts of a template written as markdown. A `##` inside a fenced code block is not a
 * heading. */
export function templateParts(text: string): TemplateParts {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const first = lines.findIndex((line) => line.trim() !== '')
  const title = first >= 0 ? /^#\s+(.*)$/.exec(lines[first].trim()) : null
  const rest = title ? lines.slice(first + 1) : lines
  const intro: string[] = []
  const sections: { heading: string; lines: string[] }[] = []
  let fenced = false
  for (const line of rest) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const heading = fenced ? null : /^##\s+(.*)$/.exec(line.trim())
    if (heading) sections.push({ heading: heading[1].trim(), lines: [] })
    else if (sections.length > 0) sections[sections.length - 1].lines.push(line)
    else intro.push(line)
  }
  return {
    title: title ? title[1].trim() : '',
    intro: trimmed(intro),
    sections: sections.map(({ heading, lines }) => ({ heading, body: trimmed(lines) })),
  }
}

/** A template written as markdown from its parts. Parts left without a heading are left
 * out; the editor does not let one with anything asked of it be kept. */
export function templateFrom(parts: TemplateParts): string {
  return [
    ...(parts.title.trim() ? [`# ${parts.title.trim()}`] : []),
    ...(parts.intro.trim() ? [parts.intro.replace(/\s+$/, '')] : []),
    ...parts.sections
      .filter((section) => section.heading.trim())
      .map((section) =>
        section.body.trim()
          ? `## ${section.heading.trim()}\n${section.body.replace(/^(?:[ \t]*\n)+|\s+$/g, '')}`
          : `## ${section.heading.trim()}`,
      ),
  ].join('\n\n')
}

/** Whether a template is better edited as text: it has no `##` parts for the form to show,
 * but other headings or code that the form would hide in one box. */
export function betterAsText(text: string): boolean {
  const parts = templateParts(text)
  return parts.sections.length === 0 && /^\s*(#{3,6}\s|```|~~~)/m.test(parts.intro)
}

/** The ways of asking for what goes under a heading, offered at a press, in groups: of the
 * form and the length one at a time, of what it must hold any. Each is a line of the
 * template, in the words of the interface language. */
export const ASKS = [
  { group: 'Form', one: true, kinds: ['Points', 'Prose', 'Checklist', 'ByPerson'] },
  { group: 'Length', one: true, kinds: ['Short', 'Brief', 'Detailed'] },
  { group: 'Include', one: false, kinds: ['Owner', 'Who', 'Figures'] },
] as const

export type AskKind = (typeof ASKS)[number]['kinds'][number]

const ALL_KINDS: AskKind[] = ASKS.flatMap((group) => [...group.kinds])

/** The ways of asking that `body` holds, as lines `line` gives for each, and the rest of
 * it as written. */
export function asksIn(
  body: string,
  line: (kind: AskKind) => string,
): { picked: AskKind[]; other: string } {
  const picked: AskKind[] = []
  const other: string[] = []
  for (const each of body.split('\n')) {
    const kind = ALL_KINDS.find((known) => line(known).trim() === each.trim())
    if (kind && each.trim() && !picked.includes(kind)) picked.push(kind)
    else other.push(each)
  }
  return { picked, other: trimmed(other) }
}

/** What is asked of a part: the ways picked, in the order offered, then the rest. */
export function bodyOf(picked: AskKind[], other: string, line: (kind: AskKind) => string) {
  return [
    ...ALL_KINDS.filter((kind) => picked.includes(kind)).map(line),
    ...(other.trim() ? [other.replace(/^(?:[ \t]*\n)+|\s+$/g, '')] : []),
  ].join('\n')
}

/** `picked` with `kind` turned on or off; turning on one of a group that is one at a time
 * turns off the others of it. */
export function toggled(picked: AskKind[], kind: AskKind): AskKind[] {
  if (picked.includes(kind)) return picked.filter((each) => each !== kind)
  const group = ASKS.find((each) => (each.kinds as readonly AskKind[]).includes(kind))!
  const kept = group.one
    ? picked.filter((each) => !(group.kinds as readonly AskKind[]).includes(each))
    : picked
  return [...kept, kind]
}

/** The parts commonly found in minutes, offered when a part is added: their heading and
 * the ways asked of them at first. */
export const PRESETS: { kind: string; asks: AskKind[] }[] = [
  { kind: 'Decisions', asks: ['Points'] },
  { kind: 'Actions', asks: ['Checklist', 'Owner'] },
  { kind: 'Discussion', asks: ['Points', 'Who'] },
  { kind: 'Risks', asks: ['Points'] },
  { kind: 'Questions', asks: ['Points'] },
  { kind: 'Next', asks: ['Short'] },
]
