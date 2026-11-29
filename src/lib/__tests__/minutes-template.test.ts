import { describe, expect, it } from 'vitest'
import zh from '../../i18n/locales/zh.json'
import en from '../../i18n/locales/en.json'
import {
  asksIn,
  betterAsText,
  bodyOf,
  templateFrom,
  templateParts,
  toggled,
} from '../minutes-template'

const builtIn = (meeting: Record<string, unknown>) =>
  ['default', 'chapters', 'oneOnOne', 'interview', 'talk', 'standup'].map(
    (kind) => meeting[`${kind}Template`] as string,
  )

describe('a minutes template in parts', () => {
  it('reads every template that comes with the app and writes it back as it was', () => {
    for (const text of [...builtIn(zh.meeting), ...builtIn(en.meeting)]) {
      expect(text).toBeTruthy()
      expect(templateFrom(templateParts(text))).toBe(text)
    }
  })

  it('reads the title, what is asked of the whole, and each heading with what is asked', () => {
    expect(
      templateParts('# Weekly sync\nShort lines.\n\n## Decisions\n\n## Tasks\nOwner and date'),
    ).toEqual({
      title: 'Weekly sync',
      intro: 'Short lines.',
      sections: [
        { heading: 'Decisions', body: '' },
        { heading: 'Tasks', body: 'Owner and date' },
      ],
    })
  })

  it('keeps all else written in a template, in order', () => {
    const messy =
      'Notes for the writer first.\r\n\r\n\r\n## Plan\n### Later\n- one\n- two\n\n\n## Risks\n1. none'
    const parts = templateParts(messy)
    expect(parts.title).toBe('')
    expect(parts.intro).toBe('Notes for the writer first.')
    const again = templateFrom(parts)
    const words = (text: string) =>
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    expect(words(again)).toEqual(words(messy))
    expect(templateFrom(templateParts(again))).toBe(again)
  })

  it('leaves out a heading left empty', () => {
    expect(
      templateFrom({
        title: 'Sync',
        intro: '',
        sections: [
          { heading: ' ', body: 'lost' },
          { heading: 'Next', body: '' },
        ],
      }),
    ).toBe('# Sync\n\n## Next')
  })
})

describe('the ways of asking for a part', () => {
  const line = (kind: string) => `ask ${kind}`
  it('are read out of what is asked, the rest kept as written', () => {
    expect(asksIn('ask Owner\nOnly what was agreed\nask Points', line)).toEqual({
      picked: ['Owner', 'Points'],
      other: 'Only what was agreed',
    })
  })

  it('are written in the order offered, before the rest', () => {
    expect(bodyOf(['Owner', 'Points'], 'Only what was agreed', line)).toBe(
      'ask Points\nask Owner\nOnly what was agreed',
    )
  })

  it('of the form are one at a time, of what it holds any', () => {
    expect(toggled(['Points', 'Owner'], 'Prose')).toEqual(['Owner', 'Prose'])
    expect(toggled(['Owner'], 'Who')).toEqual(['Owner', 'Who'])
    expect(toggled(['Owner', 'Who'], 'Owner')).toEqual(['Who'])
  })
})

describe('a template with more than parts', () => {
  it('keeps a code block whole, with its indentation and the headings in it', () => {
    const text = '# T\n\n## Example\n    indented first\n```\n## not a part\n```'
    const parts = templateParts(text)
    expect(parts.sections).toHaveLength(1)
    expect(templateFrom(parts)).toBe(text)
  })

  it('is edited as text where the form would hide its headings', () => {
    expect(betterAsText('# T\n### Smaller\nwords')).toBe(true)
    expect(betterAsText('# T\n## Part')).toBe(false)
  })
})
