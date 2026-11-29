import { describe, expect, it } from 'vitest'

// Every component's source, as text.
const sources = import.meta.glob(['../**/*.tsx', '!../**/__tests__/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

/** Controls whose name is shown on them already: a choice showing what is chosen, a card
 * with its name beneath. */
const SHOWN = ['LogoSelect.tsx', 'LlmConnectionForm.tsx', 'TemplateGallery.tsx:card.label']

const OPENING = /<(button|a)\b((?:[^<>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*?)>/g

describe('hover tips', () => {
  it('are given to every button that shows only an icon', () => {
    const missing: string[] = []
    for (const [file, text] of Object.entries(sources)) {
      for (const match of text.matchAll(OPENING)) {
        const attributes = match[2]
        const label = /aria-label=(\{(?:[^{}]|\{[^{}]*\})*\}|"[^"]*")/.exec(attributes)?.[1]
        if (!label || /\btitle=/.test(attributes)) continue
        const end = text.indexOf(`</${match[1]}>`, match.index + match[0].length)
        const inside = text.slice(match.index + match[0].length, end)
        // Words of its own on the button are its tip.
        if (/\{t\(|>[^<{}\s][^<]*</.test(`>${inside}<`)) continue
        const where = `${file.split('/').pop()}:${label.replace(/[{}]/g, '')}`
        if (SHOWN.some((shown) => where.startsWith(shown) || where === shown)) continue
        missing.push(where)
      }
    }
    expect(missing).toEqual([])
  })
})
