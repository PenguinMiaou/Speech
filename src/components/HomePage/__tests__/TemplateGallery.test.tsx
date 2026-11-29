import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TemplateGallery } from '../TemplateGallery'
import * as tauri from '../../../lib/tauri'

vi.mock('../../../lib/tauri')
/** Removals offered to be undone; those still waiting at the end of a test are undone. */
const undoables = vi.hoisted(() => [] as { undo: () => void; commit: () => void; done: boolean }[])
vi.mock('../../toast-service', () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    undoable: (
      _text: string,
      { undo, commit, ms = 7000 }: { undo: () => void; commit: () => void; ms?: number },
    ) => {
      const entry = { undo, commit, done: false }
      undoables.push(entry)
      setTimeout(() => {
        if (entry.done) return
        entry.done = true
        commit()
      }, ms)
    },
  }),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const weekly = { name: 'Weekly', text: '# Done\n# Next' }
const confirm = vi.fn()
const close = vi.fn()

function Held({ run = false }: { run?: boolean }) {
  const [templates, setTemplates] = useState([weekly])
  const [chosen, setChosen] = useState('')
  return (
    <>
      <output>{chosen}</output>
      <TemplateGallery
        templates={templates}
        onTemplates={setTemplates}
        chosen={chosen}
        onChoose={setChosen}
        onClose={close}
        confirm={run ? { label: 'go', onConfirm: confirm } : undefined}
      />
    </>
  )
}

describe('TemplateGallery', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => {
    for (const entry of undoables.splice(0)) {
      if (entry.done) continue
      entry.done = true
      entry.undo()
    }
    cleanup()
  })

  it('lays out the templates that come with the app and the user’s own to pick from', () => {
    render(<Held />)
    expect(screen.getByRole('radio', { name: 'meeting.defaultTemplateName' })).toHaveProperty(
      'ariaChecked',
      'true',
    )
    expect(screen.getByRole('radio', { name: 'meeting.standupTemplateName' })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Weekly' }))
    expect(screen.getByRole('status').textContent).toBe('Weekly')
  })

  it('takes in a file as a template and picks it', async () => {
    vi.mocked(tauri.importMinutesTemplate).mockResolvedValue([
      weekly,
      { name: 'Retro', text: '# Went well' },
    ])
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.importTemplate' }))
    await screen.findByRole('radio', { name: 'Retro' })
    expect(screen.getByRole('status').textContent).toBe('Retro')
  })

  it('lets a template be written in the app and picks it', async () => {
    vi.mocked(tauri.saveMinutesTemplate).mockResolvedValue([
      weekly,
      { name: 'Mine', text: '# Topic' },
    ])
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.change(screen.getByLabelText('meeting.templateName'), { target: { value: 'Mine' } })
    // Pasted whole as text.
    fireEvent.click(screen.getByRole('button', { name: 'meeting.editAsText' }))
    fireEvent.change(screen.getByLabelText('meeting.templateText'), {
      target: { value: '# Topic' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.saveTemplate' }))
    await screen.findByRole('radio', { name: 'Mine' })
    expect(tauri.saveMinutesTemplate).toHaveBeenCalledWith('Mine', '# Topic')
    expect(screen.getByRole('status').textContent).toBe('Mine')
  })

  it('builds a template as a form: title, what is asked, parts in order', async () => {
    vi.mocked(tauri.saveMinutesTemplate).mockImplementation(async (name, text) => [
      weekly,
      { name, text },
    ])
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.change(screen.getByLabelText('meeting.templateName'), { target: { value: 'Retro' } })
    fireEvent.change(screen.getByLabelText('meeting.templateTitle'), {
      target: { value: 'Team retro' },
    })
    fireEvent.change(screen.getByLabelText('meeting.templateIntro'), {
      target: { value: 'Keep it short.' },
    })
    const parts = () => screen.getAllByLabelText('meeting.templateSectionNumber')
    const addPart = (kind: string) => {
      fireEvent.click(screen.getByRole('button', { name: 'meeting.addSection' }))
      fireEvent.click(screen.getByRole('button', { name: kind }))
    }
    // A part removed can be put back.
    addPart('meeting.templatePresetBlank')
    fireEvent.change(parts()[0], { target: { value: 'Gone' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.removeSectionNumber' }))
    expect(screen.queryAllByLabelText('meeting.templateSectionNumber')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'common.undo' }))
    expect(parts()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.removeSectionNumber' }))
    // A common part comes with its heading and the ways asked of it.
    addPart('meeting.templatePresetActions')
    expect(parts()[0]).toHaveProperty('value', 'meeting.templatePresetActions')
    addPart('meeting.templatePresetBlank')
    fireEvent.change(parts()[1], { target: { value: 'Went well' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'meeting.moveSectionUpNumber' })[1])
    // The ways of asking are turned on and off, of the form one at a time.
    const first = within(screen.getAllByRole('listitem')[0])
    fireEvent.click(first.getByRole('button', { name: 'meeting.templateOptPoints' }))
    fireEvent.click(first.getByRole('button', { name: 'meeting.templateOptProse' }))
    expect(first.getByRole('button', { name: 'meeting.templateOptPoints' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    fireEvent.click(first.getByRole('button', { name: 'meeting.templateOptProse' }))
    fireEvent.click(first.getByRole('button', { name: 'meeting.templateOptOwner' }))
    expect(
      screen.getByRole('complementary', { name: 'meeting.templatePreview' }).textContent,
    ).toContain('Team retro')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.saveTemplate' }))
    await screen.findByRole('radio', { name: 'Retro' })
    expect(tauri.saveMinutesTemplate).toHaveBeenCalledWith(
      'Retro',
      '# Team retro\n\nKeep it short.\n\n## Went well\nmeeting.templateHintOwner\n\n## meeting.templatePresetActions\nmeeting.templateHintChecklist\nmeeting.templateHintOwner',
    )
    expect(screen.getByRole('status').textContent).toBe('Retro')
  })

  it('will not keep a part that asks for something under no heading', () => {
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.change(screen.getByLabelText('meeting.templateName'), { target: { value: 'Retro' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.addSection' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.templatePresetBlank' }))
    fireEvent.change(screen.getByLabelText('meeting.templateRequirementNumber'), {
      target: { value: 'Only what was agreed' },
    })
    expect(screen.getByRole('alert').textContent).toBe('meeting.templateHeadless')
    expect(screen.getByRole('button', { name: 'meeting.saveTemplate' })).toHaveProperty(
      'disabled',
      true,
    )
    expect(screen.getByRole('button', { name: 'meeting.editAsText' })).toHaveProperty(
      'disabled',
      true,
    )
  })

  it('asks before changes not kept are lost', () => {
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.change(screen.getByLabelText('meeting.templateName'), { target: { value: 'Retro' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.back' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'settings.leaveStay' }))
    expect(screen.getByLabelText('meeting.templateName')).toHaveProperty('value', 'Retro')
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'settings.leaveDiscard' }))
    expect(close).toHaveBeenCalled()
  })

  it('removes one of the user’s own templates after a time in which it can be undone', async () => {
    vi.useFakeTimers()
    vi.mocked(tauri.removeMinutesTemplate).mockResolvedValue([])
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.removeTemplate Weekly' }))
    expect(screen.queryByRole('radio', { name: 'Weekly' })).toBeNull()
    expect(tauri.removeMinutesTemplate).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTime(8000))
    expect(tauri.removeMinutesTemplate).toHaveBeenCalledWith('Weekly')
    vi.useRealTimers()
  })

  it('edits one of the user’s own templates, renamed, with the rules learned for it', async () => {
    vi.mocked(tauri.saveMinutesTemplate).mockImplementation(async (name, text) => [
      weekly,
      { name, text },
    ])
    vi.mocked(tauri.removeMinutesTemplate).mockImplementation(async () => [
      { name: 'Weekly sync', text: '# Weekly sync\n\n## Next' },
    ])
    vi.mocked(tauri.minutesStyle).mockImplementation(async (text) =>
      text.startsWith('# Done') ? ['Short lines'] : [],
    )
    vi.mocked(tauri.minutesStyleSave).mockResolvedValue(['Short lines'])
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.editTemplate Weekly' }))
    expect(screen.getByLabelText('meeting.templateName')).toHaveProperty('value', 'Weekly')
    expect(screen.getByLabelText('meeting.templateTitle')).toHaveProperty('value', 'Done')
    fireEvent.change(screen.getByLabelText('meeting.templateName'), {
      target: { value: 'Weekly sync' },
    })
    fireEvent.change(screen.getByLabelText('meeting.templateTitle'), {
      target: { value: 'Weekly sync' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.saveTemplate' }))
    await screen.findByRole('radio', { name: 'Weekly sync' })
    expect(tauri.removeMinutesTemplate).toHaveBeenCalledWith('Weekly')
    expect(screen.queryByRole('radio', { name: 'Weekly' })).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Weekly sync')
    expect(tauri.minutesStyleSave).toHaveBeenCalledWith(expect.stringMatching(/^# Weekly sync/), [
      'Short lines',
    ])
  })

  it('gives a template left without a title its name as the title', async () => {
    vi.mocked(tauri.saveMinutesTemplate).mockImplementation(async (name, text) => [
      weekly,
      { name, text },
    ])
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.change(screen.getByLabelText('meeting.templateName'), { target: { value: 'Retro' } })
    fireEvent.change(screen.getByLabelText('meeting.templateIntro'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.addSection' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.templatePresetBlank' }))
    fireEvent.change(screen.getByLabelText('meeting.templateSectionNumber'), {
      target: { value: 'Went well' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.saveTemplate' }))
    await screen.findByRole('radio', { name: 'Retro' })
    expect(tauri.saveMinutesTemplate).toHaveBeenCalledWith('Retro', '# Retro\n\n## Went well')
  })

  it('will not keep a template under the name of another', () => {
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.change(screen.getByLabelText('meeting.templateName'), { target: { value: 'Weekly' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.saveTemplate' }))
    expect(screen.getByText('meeting.error.template_exists')).toBeTruthy()
    expect(tauri.saveMinutesTemplate).not.toHaveBeenCalled()
  })

  it('edits a template that comes with the app as a copy of the user’s own', async () => {
    vi.mocked(tauri.saveMinutesTemplate).mockImplementation(async (name, text) => [
      weekly,
      { name, text },
    ])
    render(<Held />)
    fireEvent.click(
      screen.getByRole('button', { name: 'meeting.editTemplate meeting.standupTemplateName' }),
    )
    expect(screen.getByLabelText('meeting.templateName')).toHaveProperty(
      'value',
      'meeting.templateCopy',
    )
    // Kept with Ctrl+S, under a title of its own.
    fireEvent.keyDown(screen.getByLabelText('meeting.templateName'), { key: 's', ctrlKey: true })
    await screen.findByRole('radio', { name: 'meeting.templateCopy' })
    expect(vi.mocked(tauri.saveMinutesTemplate).mock.lastCall?.[1]).toMatch(
      /^# meeting\.templateCopy\n/,
    )
    expect(tauri.removeMinutesTemplate).not.toHaveBeenCalled()
  })

  it('says why a template could not be kept', async () => {
    vi.mocked(tauri.saveMinutesTemplate).mockRejectedValue('template_unnamed')
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.saveTemplate' }))
    await screen.findByText('meeting.error.template_unnamed')
  })

  it('removes only the user’s own templates, never one that comes with the app', async () => {
    render(<Held />)
    fireEvent.click(screen.getByRole('radio', { name: 'Weekly' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.removeTemplate Weekly' }))
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'Weekly' })).toBeNull())
    expect(screen.getByRole('status').textContent).toBe('')
    expect(screen.queryByRole('button', { name: /meeting.removeTemplate meeting/ })).toBeNull()
  })

  it('keeps a removed template written again under its name before the time to undo is out', async () => {
    vi.useFakeTimers()
    vi.mocked(tauri.saveMinutesTemplate).mockImplementation(async (name, text) => [{ name, text }])
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.removeTemplate Weekly' }))
    cleanup()
    // Opened again, it is still shown as removed; a new one by that name is written.
    render(<Held />)
    expect(screen.queryByRole('radio', { name: 'Weekly' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.change(screen.getByLabelText('meeting.templateName'), { target: { value: 'Weekly' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.saveTemplate' }))
    await act(async () => vi.advanceTimersByTime(8000))
    // The new one is kept, not refused as taken by the one removed.
    expect(tauri.saveMinutesTemplate).toHaveBeenCalledWith('Weekly', expect.any(String))
    expect(screen.queryByText('meeting.error.template_exists')).toBeNull()
    expect(tauri.removeMinutesTemplate).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('asks before going to another page with changes not kept', () => {
    window.location.hash = '#/meeting'
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.change(screen.getByLabelText('meeting.templateName'), { target: { value: 'Retro' } })
    const routed = vi.fn()
    window.addEventListener('hashchange', routed)
    act(() => {
      window.dispatchEvent(
        new HashChangeEvent('hashchange', {
          oldURL: `${window.location.origin}/#/meeting`,
          newURL: `${window.location.origin}/#/settings`,
        }),
      )
    })
    expect(routed).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    window.removeEventListener('hashchange', routed)
  })

  it('counts a part asking for something under no heading as a change', () => {
    render(<Held />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.newTemplate' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.addSection' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.templatePresetBlank' }))
    fireEvent.change(screen.getByLabelText('meeting.templateRequirementNumber'), {
      target: { value: 'Only what was agreed' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.back' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
  })

  it('goes ahead with the picked template only when asked to', () => {
    render(<Held run />)
    fireEvent.click(screen.getByRole('radio', { name: 'Weekly' }))
    expect(confirm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'go' }))
    expect(confirm).toHaveBeenCalled()
  })

  it('closes without going ahead', () => {
    render(<Held run />)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.cancel' }))
    expect(close).toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })
})

describe('stillThere', () => {
  it('keeps a template that is still there and falls back where it is gone', async () => {
    const { stillThere, own } = await import('../TemplateGallery')
    expect(stillThere('Weekly', [weekly])).toBe('Weekly')
    expect(stillThere(own('standup'), [])).toBe(own('standup'))
    expect(stillThere('Weekly', [])).toBe('')
  })
})
