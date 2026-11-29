import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as tauri from '../../lib/tauri'
import { toast } from '../../components/toast-service'
import { findSpeakerNames, initialMeeting, makeMinutes, useMeetingStore } from '../meetingStore'

vi.mock('../../lib/tauri')
vi.mock('../../components/toast-service', () => ({ toast: { error: vi.fn() } }))

const kept = {
  id: 'm-1',
  started_at: 1,
  transcript: 'S 1  00:00\num we ship friday\n\nS 2  00:05\nok',
  notes: 'a note',
  minutes: '',
  names: { 1: 'Ann' },
  people: ['Bo Chen', 'Ann'],
  title: 'Launch',
  duration_s: 9,
  times: [],
}
const options = { speakerLabel: 'S', modelId: null, languages: [] }

describe('minutes made of a kept meeting in one go', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useMeetingStore.setState(initialMeeting)
    // What is kept is what is read back, as on disk.
    let onDisk: tauri.MeetingRecord = { ...kept }
    vi.mocked(tauri.meetingGet).mockImplementation(async () => ({ ...onDisk }))
    vi.mocked(tauri.meetingSave).mockImplementation(async (meeting) => {
      onDisk = { ...meeting }
    })
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['We ship Friday.', 'OK.'])
    vi.mocked(tauri.meetingSpeakersCheck).mockImplementation(async (pieces) => pieces)
    vi.mocked(tauri.meetingMinutes).mockResolvedValue('# Decided\nShip Friday')
  })

  it('puts the words right, checks the speakers, writes the minutes and keeps it all', async () => {
    const steps: string[] = []
    const off = useMeetingStore.subscribe(({ making }) => {
      const step = making?.steps[making.at]
      if (step && steps[steps.length - 1] !== step) steps.push(step)
    })
    await makeMinutes('S', 'm-1', 'the template', null)
    off()
    expect(steps).toEqual(['words', 'speakers', 'minutes'])
    expect(tauri.transcribeFile).not.toHaveBeenCalled()
    expect(tauri.meetingPolish).toHaveBeenCalledWith(
      ['um we ship friday', 'ok'],
      expect.stringContaining('The meeting was held on 1970-01-01'),
      // Those who took part and the speakers' names, each once.
      ['Bo Chen', 'Ann'],
    )
    // The minutes are written of the words as put right, under the speakers' names.
    expect(tauri.meetingMinutes).toHaveBeenCalledWith(
      'Ann  00:00\nWe ship Friday.\n\nS 2  00:05\nOK.',
      'the template',
      'a note',
      false,
      '',
    )
    expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0]).toMatchObject({
      id: 'm-1',
      transcript: 'S 1  00:00\nWe ship Friday.\n\nS 2  00:05\nOK.',
      minutes: '# Decided\nShip Friday',
      title: 'Launch',
    })
    expect(useMeetingStore.getState().making).toBeNull()
  })

  it('still tidies up the words of a meeting only put right as it was recorded', async () => {
    vi.mocked(tauri.meetingGet).mockImplementationOnce(async () => ({
      ...kept,
      unpolished: { text: 'S 1  00:00\num we ship fryday\n\nS 2  00:05\nok', live: true },
    }))
    await makeMinutes('S', 'm-1', 'the template', null)
    expect(tauri.meetingPolish).toHaveBeenCalled()
    // What it changed is told against the words as first heard.
    expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].unpolished?.text).toContain('fryday')
  })

  it('keeps the words as heard for compare with a meeting that is not open', async () => {
    await makeMinutes('S', 'm-1', 'the template', null)
    expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].unpolished).toEqual({
      text: kept.transcript,
    })
  })

  it('keeps what was changed elsewhere in the meeting while its minutes were written', async () => {
    let edited: tauri.MeetingRecord = { ...kept }
    vi.mocked(tauri.meetingGet).mockImplementation(async () => ({ ...edited }))
    vi.mocked(tauri.meetingSave).mockImplementation(async (meeting) => {
      edited = { ...meeting }
    })
    vi.mocked(tauri.meetingMinutes).mockImplementation(async () => {
      // The user puts a note and a title in meanwhile.
      edited = { ...edited, notes: 'later note', title: 'Renamed' }
      return '# Decided'
    })
    await makeMinutes('S', 'm-1', 'the template', null)
    expect(edited).toMatchObject({ notes: 'later note', title: 'Renamed', minutes: '# Decided' })
  })

  it('writes the kept sound out anew first when asked to', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('S 1  00:00\nwe ship friday')
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['We ship Friday.'])
    const steps: string[] = []
    const off = useMeetingStore.subscribe(({ making }) => {
      const step = making?.steps[making.at]
      if (step && steps[steps.length - 1] !== step) steps.push(step)
    })
    await makeMinutes('S', 'm-1', 'the template', { audio: '/kept/m-1.wav', options })
    off()
    expect(steps).toEqual(['text', 'words', 'speakers', 'minutes'])
    expect(tauri.transcribeFile).toHaveBeenCalledWith('/kept/m-1.wav', options)
    expect(tauri.meetingPolish).toHaveBeenCalledWith(
      ['we ship friday'],
      expect.any(String),
      expect.any(Array),
    )
    expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0]).toMatchObject({
      transcript: 'S 1  00:00\nWe ship Friday.',
      minutes: '# Decided\nShip Friday',
      times: [],
    })
  })

  it('keeps the words that were put right when the minutes could not be written', async () => {
    vi.mocked(tauri.meetingMinutes).mockRejectedValue('llm_not_configured')
    useMeetingStore.setState({ id: 'm-1', text: kept.transcript })
    await makeMinutes('S', 'm-1', 'the template', null)
    expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0]).toMatchObject({
      transcript: 'S 1  00:00\nWe ship Friday.\n\nS 2  00:05\nOK.',
      minutes: '',
    })
    expect(useMeetingStore.getState().error).toBe('meeting.error.llm_not_configured')
    expect(useMeetingStore.getState().making).toBeNull()
  })

  it('writes minutes of the words as heard when they could not be put right', async () => {
    vi.mocked(tauri.meetingPolish).mockRejectedValue('timeout')
    useMeetingStore.setState({ id: 'm-1', text: kept.transcript })
    await makeMinutes('S', 'm-1', 'the template', null)
    expect(tauri.meetingMinutes).toHaveBeenCalledWith(
      'Ann  00:00\num we ship friday\n\nS 2  00:05\nok',
      'the template',
      'a note',
      false,
      '',
    )
    // The user is told that the text was not tidied up, and the minutes stand.
    expect(useMeetingStore.getState().error).toBe('meeting.polishFailed')
  })

  it('says what went wrong wherever the user is when the meeting is not open', async () => {
    vi.mocked(tauri.meetingMinutes).mockRejectedValue('timeout')
    useMeetingStore.setState({ id: 'm-2' })
    await makeMinutes('S', 'm-1', 'the template', null)
    expect(useMeetingStore.getState().error).toBeNull()
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('writes the minutes in the language last picked', async () => {
    localStorage.setItem('meeting.minutesLanguage', 'ja')
    await makeMinutes('S', 'm-1', 'the template', null)
    expect(vi.mocked(tauri.meetingMinutes).mock.lastCall?.[4]).toBe('ja')
    localStorage.removeItem('meeting.minutesLanguage')
  })

  it('shows its result in the meeting that is open', async () => {
    useMeetingStore.setState({ id: 'm-1', text: kept.transcript })
    await makeMinutes('S', 'm-1', 'the template', null)
    const now = useMeetingStore.getState()
    expect(now.text).toBe('S 1  00:00\nWe ship Friday.\n\nS 2  00:05\nOK.')
    expect(now.minutes).toBe('# Decided\nShip Friday')
    expect(now.unpolished).toEqual({ id: 'm-1', text: kept.transcript })
  })

  it('begins a paragraph anew where the words put right mark another subject', async () => {
    useMeetingStore.setState({ id: 'm-1', text: kept.transcript })
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['We ship Friday. ¶ Next the budget.', 'OK.'])
    await makeMinutes('S', 'm-1', 'the template', null)
    const split = 'S 1  00:00\nWe ship Friday.\n\nS 1  00:02\nNext the budget.\n\nS 2  00:05\nOK.'
    // Who said what is checked of the paragraphs as they now stand.
    expect(tauri.meetingSpeakersCheck).toHaveBeenCalledWith([
      { speaker: 1, text: 'We ship Friday.' },
      { speaker: 1, text: 'Next the budget.' },
      { speaker: 2, text: 'OK.' },
    ])
    expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0]).toMatchObject({ transcript: split })
    const now = useMeetingStore.getState()
    expect(now.text).toBe(split)
    expect(now.unpolished?.text).toBe(kept.transcript)
    expect(now.unpolished?.shaped?.split('\n')).toHaveLength(split.split('\n').length)
  })

  it('does one meeting at a time', async () => {
    const first = makeMinutes('S', 'm-1', 'the template', null)
    await makeMinutes('S', 'm-2', 'the template', null)
    await first
    expect(vi.mocked(tauri.meetingGet).mock.calls.every(([id]) => id === 'm-1')).toBe(true)
  })
})

describe('names the meeting gives its speakers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useMeetingStore.setState({ ...initialMeeting, id: 'm-1' })
  })

  it('offers names only for speakers who have none, and names nobody itself', async () => {
    vi.mocked(tauri.meetingSpeakerNames).mockResolvedValue([
      { speaker: 1, name: 'Bob', quote: 'Bob, over to you' },
      { speaker: 2, name: 'Cleo', quote: 'thanks Cleo' },
    ])
    await findSpeakerNames('m-1', kept.transcript, 'S', { 1: 'Ann' })
    expect(tauri.meetingSpeakerNames).toHaveBeenCalledWith([
      { speaker: 1, text: 'um we ship friday' },
      { speaker: 2, text: 'ok' },
    ])
    expect(useMeetingStore.getState().namesFound).toEqual({
      id: 'm-1',
      list: [{ speaker: 2, name: 'Cleo', quote: 'thanks Cleo' }],
    })
    expect(useMeetingStore.getState().names).toEqual({})
  })

  it('asks nothing when every speaker has a name', async () => {
    await findSpeakerNames('m-1', kept.transcript, 'S', { 1: 'Ann', 2: 'Ben' })
    expect(tauri.meetingSpeakerNames).not.toHaveBeenCalled()
    expect(useMeetingStore.getState().namesFound).toBeNull()
  })

  it('offers nothing for a meeting that is no longer open', async () => {
    vi.mocked(tauri.meetingSpeakerNames).mockResolvedValue([
      { speaker: 2, name: 'Cleo', quote: 'thanks Cleo' },
    ])
    useMeetingStore.setState({ id: 'm-2' })
    await findSpeakerNames('m-1', kept.transcript, 'S', {})
    expect(useMeetingStore.getState().namesFound).toBeNull()
  })
})
