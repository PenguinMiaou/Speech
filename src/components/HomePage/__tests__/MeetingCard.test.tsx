import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MeetingCard, useGoing } from '../MeetingCard'
import { toast } from '../../toast-service'
import { useAppStore } from '../../../stores/appStore'
import * as tauri from '../../../lib/tauri'
import { initialMeeting, useMeetingStore } from '../../../stores/meetingStore'

vi.mock('../../../lib/tauri')
/** The changes offered to be undone, newest last, to undo or let stand. */
const undoables = vi.hoisted(() => [] as { text: string; undo: () => void; commit: () => void }[])
vi.mock('../../toast-service', () => {
  const toast = Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    undoable: vi.fn((text: string, options: { undo: () => void; commit: () => void }) => {
      let settled = false
      const once = (then: () => void) => () => {
        if (settled) return
        settled = true
        then()
      }
      const entry = { text, undo: once(options.undo), commit: once(options.commit) }
      undoables.push(entry)
      return entry.commit
    }),
  })
  return { toast, UNDO_MS: 7000 }
})
beforeEach(() => {
  undoables.length = 0
  useGoing.setState({ meetings: [], sounds: [] })
})
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(' ')}` : key,
  }),
}))

let drop: (paths: string[]) => void = () => {}
let report: (progress: tauri.FileTranscribeProgress) => void = () => {}
let hear: (segment: tauri.MeetingSegment) => void = () => {}
let write: (text: string) => void = () => {}
let tidied: (progress: tauri.MeetingPolishing) => void = () => {}
let ask: (terms: tauri.MeetingTerm[]) => void = () => {}
let name: (names: Record<string, string>) => void = () => {}

function installed(speakers: boolean) {
  vi.mocked(tauri.speakerModelsStatus).mockResolvedValue({
    installed: speakers,
    downloading: false,
    total_bytes: 34_000_000,
  })
}

async function ready() {
  render(<MeetingCard />)
  await waitFor(() => expect(tauri.onFileDropped).toHaveBeenCalled())
  await waitFor(() => expect(tauri.speakerModelsStatus).toHaveBeenCalled())
}

describe('MeetingCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(tauri.speakerFewer).mockReset()
    window.localStorage.clear()
    useMeetingStore.setState(initialMeeting)
    vi.mocked(tauri.onFileDropped).mockImplementation(async (handler) => {
      drop = handler
      return () => {}
    })
    vi.mocked(tauri.onFileTranscribeProgress).mockImplementation(async (handler) => {
      report = handler
      return () => {}
    })
    vi.mocked(tauri.onMeetingSegment).mockImplementation(async (handler) => {
      hear = handler
      return () => {}
    })
    vi.mocked(tauri.onMeetingPolishing).mockImplementation(async (handler) => {
      tidied = handler
      return () => {}
    })
    vi.mocked(tauri.onMeetingTerms).mockImplementation(async (handler) => {
      ask = handler
      return () => {}
    })
    vi.mocked(tauri.onFileTranscribeWritten).mockImplementation(async (handler) => {
      write = handler
      return () => {}
    })
    vi.mocked(tauri.onMeetingError).mockResolvedValue(() => {})
    vi.mocked(tauri.onMeetingInterim).mockResolvedValue(() => {})
    vi.mocked(tauri.onMeetingNames).mockImplementation(async (handler) => {
      name = handler
      return () => {}
    })
    vi.mocked(tauri.speakerVoices).mockResolvedValue([])
    vi.mocked(tauri.meetingsList).mockResolvedValue([])
    vi.mocked(tauri.meetingTitle).mockResolvedValue('')
    vi.mocked(tauri.meetingSave).mockResolvedValue()
    vi.mocked(tauri.meetingAudioKeep).mockResolvedValue('/data/meetings/m.wav')
    vi.mocked(tauri.meetingAudio).mockResolvedValue(null)
    vi.mocked(tauri.audioSource).mockImplementation((path) => path)
    vi.mocked(tauri.minutesTemplates).mockResolvedValue([])
    vi.mocked(tauri.onSpeakerModelsProgress).mockResolvedValue(() => {})
    vi.mocked(tauri.listLocalModels).mockResolvedValue([])
    installed(false)
  })
  afterEach(cleanup)

  it('shows progress, then the text of a dropped file', async () => {
    let finish: (text: string) => void = () => {}
    vi.mocked(tauri.transcribeFile).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await ready()

    act(() => drop(['/tmp/talk.m4a']))
    expect(tauri.transcribeFile).toHaveBeenCalledWith('/tmp/talk.m4a', {
      speakerLabel: null,
      modelId: null,
      languages: [],
    })
    act(() => report({ stage: 'text', done: 3, total: 12 }))
    expect(screen.getByText('meeting.working 25')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25')

    await act(async () => finish('first line\nsecond line'))
    expect(screen.getByLabelText('meeting.result').textContent).toBe('first line\nsecond line')
  })

  it('names a meeting after what was said in it, unless the user named it', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('we went through the budget')
    vi.mocked(tauri.meetingTitle).mockResolvedValue('Budget review')
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we went through the budget')
    await waitFor(() =>
      expect((screen.getByLabelText('meeting.titlePlaceholder') as HTMLInputElement).value).toBe(
        'Budget review',
      ),
    )
    expect(tauri.meetingTitle).toHaveBeenCalledWith('we went through the budget')
    expect(vi.mocked(tauri.meetingSave).mock.calls.slice(-1)[0]?.[0].title).toBe('Budget review')
  })

  it('offers the folder the model picks for a meeting just kept, and puts it there on yes', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('the weekly plan')
    vi.mocked(tauri.meetingTitle).mockResolvedValue('Plan for June')
    vi.mocked(tauri.meetingsList).mockImplementation(async () => [
      ...(useMeetingStore.getState().id
        ? [
            {
              id: useMeetingStore.getState().id as string,
              started_at: 1_700_000_100_000,
              preview: 'the weekly plan',
              title: 'Plan for June',
              has_minutes: false,
            },
          ]
        : []),
      {
        id: 'm-old',
        started_at: 1_700_000_000_000,
        preview: 'may',
        title: 'Plan for May',
        folder: 'Weekly',
        has_minutes: false,
      },
    ])
    vi.mocked(tauri.meetingFolderPick).mockResolvedValue('Weekly')
    vi.mocked(tauri.meetingFolder).mockResolvedValue()
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    const offer = await screen.findByRole('status')
    expect(offer.textContent).toContain('meeting.folderOffer Plan for June Weekly')
    expect(tauri.meetingFolderPick).toHaveBeenCalledWith('Plan for June', 'the weekly plan', [
      { name: 'Weekly', titles: ['Plan for May'] },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'meeting.folderOfferYes' }))
    const id = useMeetingStore.getState().id
    await waitFor(() => expect(tauri.meetingFolder).toHaveBeenCalledWith(id, 'Weekly'))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('says so when a meeting could not be saved or moved, instead of saying nothing', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('the plan')
    vi.mocked(tauri.meetingSave).mockRejectedValue(new Error('disk full'))
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('the plan')
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  })

  it('shows the text of a file as far as it is written out', async () => {
    let finish: (text: string) => void = () => {}
    vi.mocked(tauri.transcribeFile).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await ready()
    act(() => drop(['/tmp/talk.m4a']))
    act(() => write('the first minute'))
    expect(screen.getByText('the first minute')).toBeTruthy()
    await act(async () => finish('the first minute and the rest'))
    await screen.findByText('the first minute and the rest')
    expect(screen.queryByText('the first minute')).toBeNull()
  })

  it('shows that the sound goes to the recognizer chosen in the settings when that is away', async () => {
    const config = useAppStore.getState().config
    useAppStore.setState({ config: { ...config, stt_provider: 'groq-whisper' } })
    await ready()
    expect(screen.getByLabelText('meeting.heardAway')).toBeTruthy()
    act(() => useAppStore.setState({ config }))
    expect(screen.queryByLabelText('meeting.heardAway')).toBeNull()
  })

  it('names a failure of the recognizer chosen in the settings', async () => {
    vi.mocked(tauri.transcribeFile).mockReset()
    vi.mocked(tauri.transcribeFile).mockRejectedValue('stt_invalid_key')
    await ready()
    act(() => drop(['/tmp/talk.m4a']))
    await waitFor(() =>
      expect(useMeetingStore.getState().error).toBe('meeting.error.stt_invalid_key'),
    )
  })

  it('keeps what was written of a file that could not be finished, and says it failed', async () => {
    let fail: (reason: string) => void = () => {}
    vi.mocked(tauri.transcribeFile).mockReset()
    vi.mocked(tauri.transcribeFile).mockReturnValue(new Promise((_, reject) => (fail = reject)))
    vi.mocked(tauri.meetingSave).mockClear()
    await ready()
    act(() => drop(['/tmp/one.mp3']))
    act(() => write('the first minute'))
    await act(async () => fail('local speech worker timed out'))
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].transcript).toBe('the first minute'),
    )
    expect(useMeetingStore.getState().error).toBe('meeting.error.failed')
  })

  it('stops writing a file out when asked, and keeps what is written so far', async () => {
    let fail: (reason: string) => void = () => {}
    vi.mocked(tauri.transcribeFile).mockReset()
    vi.mocked(tauri.transcribeFile).mockReturnValue(new Promise((_, reject) => (fail = reject)))
    vi.mocked(tauri.transcribeFileStop).mockResolvedValue()
    vi.mocked(tauri.meetingSave).mockClear()
    await ready()
    act(() => drop(['/tmp/one.mp3', '/tmp/two.mp3']))
    act(() => write('the first minute'))
    fireEvent.click(screen.getByLabelText('meeting.stopFile'))
    expect(tauri.transcribeFileStop).toHaveBeenCalled()
    await act(async () => fail('stopped'))
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].transcript).toBe('the first minute'),
    )
    // The files that waited are let be, and nothing is called a failure.
    expect(tauri.transcribeFile).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(useMeetingStore.getState().error).toBeNull()
  })

  it('turns several dropped files into text one after another, each a meeting of its own', async () => {
    const done: ((text: string) => void)[] = []
    vi.mocked(tauri.transcribeFile).mockReset()
    vi.mocked(tauri.transcribeFile).mockImplementation(
      () => new Promise<string>((resolve) => done.push(resolve)),
    )
    vi.mocked(tauri.meetingSave).mockClear()
    await ready()
    act(() => drop(['/tmp/one.mp3', '/tmp/two.mp3']))
    expect(vi.mocked(tauri.transcribeFile)).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('meeting.waiting').textContent).toBe('1')
    await act(async () => done[0]('first text'))
    await waitFor(() => expect(vi.mocked(tauri.transcribeFile)).toHaveBeenCalledTimes(2))
    expect(vi.mocked(tauri.transcribeFile).mock.calls[1][0]).toBe('/tmp/two.mp3')
    await act(async () => done[1]('second text'))
    await screen.findByText('second text')
    const saved = vi.mocked(tauri.meetingSave).mock.calls.map(([meeting]) => meeting.transcript)
    expect(saved).toEqual(expect.arrayContaining(['first text', 'second text']))
  })

  it('goes on with the files that wait after the page was left and shown again', async () => {
    const done: ((text: string) => void)[] = []
    vi.mocked(tauri.transcribeFile).mockReset()
    vi.mocked(tauri.transcribeFile).mockImplementation(
      () => new Promise<string>((resolve) => done.push(resolve)),
    )
    await ready()
    act(() => drop(['/tmp/one.mp3', '/tmp/two.mp3']))
    cleanup()
    await ready()
    // The file that waits is still shown, and one given now waits behind it.
    expect(screen.getByLabelText('meeting.waiting').textContent).toBe('1')
    act(() => drop(['/tmp/three.mp3']))
    expect(screen.getByLabelText('meeting.waiting').textContent).toBe('2')
    await act(async () => done[0]('first text'))
    await waitFor(() => expect(tauri.transcribeFile).toHaveBeenCalledTimes(2))
    await act(async () => done[1]('second text'))
    await waitFor(() => expect(tauri.transcribeFile).toHaveBeenCalledTimes(3))
    expect(vi.mocked(tauri.transcribeFile).mock.calls.map(([path]) => path)).toEqual([
      '/tmp/one.mp3',
      '/tmp/two.mp3',
      '/tmp/three.mp3',
    ])
    await act(async () => done[2]('third text'))
    await screen.findByText('third text')
  })

  it('leaves no files waiting when minutes write a meeting out anew', async () => {
    await ready()
    act(() =>
      useMeetingStore.setState({
        making: { id: 'm-1', steps: ['text', 'minutes'], at: 0, within: 0, since: Date.now() },
      }),
    )
    act(() => drop(['/tmp/one.mp3', '/tmp/two.mp3']))
    expect(toast.error).toHaveBeenCalledWith('meeting.waitTranscribing')
    expect(tauri.transcribeFile).not.toHaveBeenCalled()
    expect(useMeetingStore.getState().fileQueue).toEqual([])
  })

  it('goes on with the next file when one cannot be turned into text, and says so', async () => {
    vi.mocked(tauri.transcribeFile).mockReset()
    vi.mocked(tauri.transcribeFile)
      .mockRejectedValueOnce('file_not_audio')
      .mockResolvedValueOnce('second text')
    await ready()
    act(() => drop(['/tmp/one.txt', '/tmp/two.mp3']))
    await screen.findByText('second text')
    expect(screen.getByText('meeting.error.someFailed')).toBeTruthy()
  })

  it('transcribes a file picked with the button', async () => {
    vi.mocked(tauri.pickMediaFile).mockResolvedValue(['/tmp/picked.mp4'])
    vi.mocked(tauri.transcribeFile).mockResolvedValue('picked text')
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.chooseFile' }))
    await screen.findByText('picked text')
    expect(vi.mocked(tauri.transcribeFile).mock.calls[0][0]).toBe('/tmp/picked.mp4')
  })

  it('names the speakers without being asked once the models are there', async () => {
    installed(true)
    vi.mocked(tauri.transcribeFile).mockResolvedValue('text')
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'meeting.speakers' }).getAttribute('aria-checked'),
      ).toBe('true'),
    )
    act(() => drop(['/tmp/a.mp3']))
    expect(tauri.transcribeFile).toHaveBeenCalledWith('/tmp/a.mp3', {
      speakerLabel: 'meeting.speakerLabel',
      modelId: null,
      languages: [],
    })
    act(() => report({ stage: 'speakers', done: 0, total: 0 }))
    expect(screen.getByText('meeting.findingSpeakers')).toBeTruthy()
    const state = (step: string) => screen.getByLabelText(step).getAttribute('data-state')
    expect(state('meeting.stepRead')).toBe('done')
    expect(state('meeting.stepSpeakers')).toBe('now')
    expect(state('meeting.stepText')).toBe('next')
  })

  it('still knows how far the file has got after another page was open', async () => {
    vi.mocked(tauri.transcribeFile).mockReturnValue(new Promise(() => {}))
    const { unmount } = render(<MeetingCard />)
    await waitFor(() => expect(tauri.speakerModelsStatus).toHaveBeenCalled())
    act(() => drop(['/tmp/a.mp3']))
    unmount()
    act(() => report({ stage: 'speakers', done: 0, total: 0 }))
    act(() => write('meeting.speakerLabel 1  00:00\nso far'))
    render(<MeetingCard />)
    expect(screen.getByText('meeting.findingSpeakers')).toBeTruthy()
    expect(screen.getByText('so far')).toBeTruthy()
  })

  it('shows how long the file has been worked on', async () => {
    vi.mocked(tauri.transcribeFile).mockReturnValue(new Promise(() => {}))
    await ready()
    vi.useFakeTimers()
    try {
      act(() => drop(['/tmp/a.mp3']))
      expect(screen.getByRole('timer').textContent).toBe('00:00')
      act(() => void vi.advanceTimersByTime(65_000))
      expect(screen.getByRole('timer').textContent).toBe('01:05')
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves speakers alone once the user has switched that off', async () => {
    installed(true)
    window.localStorage.setItem('meeting.speakers', '0')
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    expect(tauri.meetingRecordStart).toHaveBeenCalledWith('', false, false, null, [])
  })

  it('records in the languages the user names, three at most, and remembers them', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    for (const code of ['en', 'zh', 'ja']) {
      fireEvent.change(screen.getByLabelText('meeting.addLanguage'), { target: { value: code } })
    }
    expect(screen.queryByLabelText('meeting.addLanguage')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.removeLanguage 日本語' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    expect(tauri.meetingRecordStart).toHaveBeenCalledWith('', false, false, null, ['en', 'zh'])
    expect(window.localStorage.getItem('meeting.languages')).toBe('en,zh')
  })

  it('takes another language while the meeting is being recorded', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingLanguages).mockResolvedValue()
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    fireEvent.change(screen.getByLabelText('meeting.addLanguage'), { target: { value: 'en' } })
    expect(tauri.meetingLanguages).toHaveBeenCalledWith(['en'])
  })

  it('says so when the microphone hears nothing at all, and not when it hears the room', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('meeting.micSilent')
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({
      seconds: 10,
      volume: 0.002,
      waiting: 0,
    })
    await waitFor(() => expect(screen.queryByText('meeting.micSilent')).toBeNull(), {
      timeout: 2000,
    })
  })

  it('begins recording when asked from the offer window, once its settings are in', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 1, volume: 0.1, waiting: 0 })
    useMeetingStore.setState({ recordAsked: true })
    await ready()
    await screen.findByRole('button', { name: 'meeting.stop' })
    expect(tauri.meetingRecordStart).toHaveBeenCalledTimes(1)
    expect(useMeetingStore.getState().recordAsked).toBe(false)
  })

  it('settles who spoke when a recording ends', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue(null)
    vi.mocked(tauri.speakerFewer).mockResolvedValue([[2, 1]])
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    act(() => hear({ speaker: 1, start_ms: 0, text: 'hello there' }))
    act(() => hear({ speaker: 2, start_ms: 5_000, text: 'ok' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    await waitFor(() => expect(tauri.meetingSave).toHaveBeenCalled())
    expect(vi.mocked(tauri.meetingSave).mock.calls[0][0].transcript).toBe(
      'meeting.speakerLabel 1  00:00\nhello there\n\nmeeting.speakerLabel 1  00:05\nok',
    )
    expect(tauri.speakerFewer).toHaveBeenCalledWith({ 1: 10, 2: 2 }, 0)
  })

  it('takes corrections while the meeting is still being recorded', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue(null)
    vi.mocked(tauri.meetingLearn).mockResolvedValue(['Tauri'])
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    act(() => hear({ speaker: 1, start_ms: 0, text: 'we use Tori' }))
    const words = screen.getByText('we use Tori')
    fireEvent.focus(words)
    // What the same speaker says meanwhile does not move the words being changed.
    act(() => hear({ speaker: 1, start_ms: 5_000, text: 'for the app' }))
    expect(words.textContent).toBe('we use Tori')
    words.textContent = 'we use Tauri'
    fireEvent.blur(words)
    expect(tauri.meetingLearn).toHaveBeenCalledWith('we use Tori', 'we use Tauri')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    await waitFor(() => expect(tauri.meetingSave).toHaveBeenCalled())
    expect(vi.mocked(tauri.meetingSave).mock.calls[0][0].transcript).toBe(
      'meeting.speakerLabel 1  00:00\nwe use Tauri\n\nmeeting.speakerLabel 1  00:05\nfor the app',
    )
  })

  it('pauses the recording and goes on with it', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordPause).mockResolvedValue(true)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.pauseRecording' }))
    expect(tauri.meetingRecordPause).toHaveBeenLastCalledWith(true)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.resume' }))
    expect(tauri.meetingRecordPause).toHaveBeenLastCalledWith(false)
    expect(screen.getByRole('button', { name: 'meeting.pauseRecording' })).toBeTruthy()
  })

  it('keeps the moment of a note taken during the meeting out of sight, to find it in the sound', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 65, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue('/data/meeting-recording.wav')
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const { container } = render(<MeetingCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.record' }))
    await screen.findByText('01:05')
    act(() => hear({ speaker: null, start_ms: 0, text: 'what was said' }))
    fireEvent.change(screen.getByLabelText('meeting.notes'), { target: { value: 'budget' } })
    // The note shows as typed; its moment is kept with it.
    expect((screen.getByLabelText('meeting.notes') as HTMLTextAreaElement).value).toBe('budget')
    expect(useMeetingStore.getState().notes).toBe('[01:05] budget')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    fireEvent.click(await screen.findByRole('button', { name: /budget/ }))
    expect(container.querySelector('audio')?.currentTime).toBe(65)
    play.mockRestore()
  })

  it('takes corrections to the text of a meeting that has ended', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('meeting.speakerLabel 1  00:00\nwe use Tori')
    vi.mocked(tauri.meetingLearn).mockResolvedValue([])
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    const words = await screen.findByText('we use Tori')
    words.textContent = 'we use Tauri'
    fireEvent.blur(words)
    expect(tauri.meetingLearn).toHaveBeenCalledWith('we use Tori', 'we use Tauri')
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.calls.slice(-1)[0]?.[0].transcript).toBe(
        'meeting.speakerLabel 1  00:00\nwe use Tauri',
      ),
    )
  })

  it('tidies up the whole text when asked, and puts it back', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nwe use tori\n\nmeeting.speakerLabel 2  00:04\nok',
    )
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['We use Tauri.', 'OK.'])
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we use tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    expect(vi.mocked(tauri.meetingPolish).mock.lastCall?.[0]).toEqual(['we use tori', 'ok'])
    await waitFor(() =>
      expect(useMeetingStore.getState().text).toBe(
        'meeting.speakerLabel 1  00:00\nWe use Tauri.\n\nmeeting.speakerLabel 2  00:04\nOK.',
      ),
    )
    // The tidied text is shown as it now reads; what changed is shown when asked for:
    // the words taken out struck through, the new ones marked. Asked again, it goes.
    expect(document.querySelector('del')).toBeNull()
    const compare = screen.getByRole('button', { name: 'meeting.compare' })
    fireEvent.click(compare)
    expect(compare.getAttribute('aria-pressed')).toBe('true')
    expect([...document.querySelectorAll('del')].map((gone) => gone.textContent)).toContain('tori')
    fireEvent.click(compare)
    expect(document.querySelector('del')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.more' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.unpolish' }))
    await screen.findByText('we use tori')
  })

  it('shows how far the tidying has got, the words first and then who said them', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('meeting.speakerLabel 1  00:00\nwe use tori')
    vi.mocked(tauri.meetingPolish).mockReturnValue(new Promise(() => {}))
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we use tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    const now = () =>
      screen.getByRole('progressbar', { name: 'meeting.polish' }).getAttribute('aria-valuenow')
    act(() => tidied({ step: 'words', done: 1, total: 2 }))
    expect(now()).toBe('25')
    act(() => tidied({ step: 'speakers', done: 1, total: 2 }))
    expect(now()).toBe('75')
    // Each step is a node: the one that is over is ticked, the one going on is marked.
    const state = (step: string) => screen.getByLabelText(step).getAttribute('data-state')
    expect(state('meeting.stepWords')).toBe('done')
    expect(state('meeting.stepSpeakers')).toBe('now')
  })

  const two = [
    { id: 'm-1', started_at: 2, preview: 'first words', has_minutes: false },
    { id: 'm-2', started_at: 1, preview: 'other words', has_minutes: true },
  ]
  const record = {
    id: 'm-1',
    started_at: 1,
    transcript: 'first words',
    notes: '',
    minutes: '',
    names: {},
    title: '',
    duration_s: 9,
    times: [],
  }

  it('makes minutes of a meeting in the list in one go, after the template picked', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue(two)
    vi.mocked(tauri.meetingGet).mockResolvedValue(record)
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['First words.'])
    vi.mocked(tauri.meetingMinutes).mockResolvedValue('the minutes')
    await ready()
    await screen.findByText('first words')
    fireEvent.click(screen.getAllByRole('button', { name: 'meeting.minutes' })[0])
    const gallery = within(await screen.findByRole('dialog'))
    // Nothing begins before the template is confirmed.
    expect(tauri.meetingGet).not.toHaveBeenCalled()
    // Without kept sound there is nothing to write out anew.
    expect(gallery.queryByRole('checkbox', { name: 'meeting.againFirst' })).toBeNull()
    fireEvent.click(gallery.getByRole('radio', { name: 'meeting.standupTemplateName' }))
    fireEvent.click(gallery.getByRole('button', { name: 'meeting.minutes' }))
    await waitFor(() =>
      expect(tauri.meetingMinutes).toHaveBeenCalledWith(
        'First words.',
        'meeting.standupTemplate',
        '',
        false,
        '',
      ),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(tauri.transcribeFile).not.toHaveBeenCalled()
    await waitFor(() => expect(tauri.meetingsList).toHaveBeenCalledTimes(2))
  })

  it('does not tidy up again for the minutes the words of a meeting tidied up before', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue(two)
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      ...record,
      unpolished: { text: 'frist words' },
    })
    vi.mocked(tauri.meetingPolish).mockReset()
    vi.mocked(tauri.meetingMinutes).mockResolvedValue('the minutes')
    await ready()
    await screen.findByText('first words')
    fireEvent.click(screen.getAllByRole('button', { name: 'meeting.minutes' })[0])
    const gallery = within(await screen.findByRole('dialog'))
    fireEvent.click(gallery.getByRole('button', { name: 'meeting.minutes' }))
    await waitFor(() => expect(tauri.meetingMinutes).toHaveBeenCalled())
    expect(vi.mocked(tauri.meetingMinutes).mock.calls[0][0]).toBe('first words')
    expect(tauri.meetingPolish).not.toHaveBeenCalled()
  })

  it('writes the kept sound out anew first where that is left ticked', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue(two)
    vi.mocked(tauri.meetingGet).mockResolvedValue(record)
    vi.mocked(tauri.meetingAudio).mockResolvedValue('/data/meetings/m-1.wav')
    vi.mocked(tauri.transcribeFile).mockResolvedValue('heard anew')
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['Heard anew.'])
    vi.mocked(tauri.meetingMinutes).mockResolvedValue('the minutes')
    await ready()
    await screen.findByText('first words')
    fireEvent.click(screen.getAllByRole('button', { name: 'meeting.minutes' })[0])
    const gallery = within(await screen.findByRole('dialog'))
    const again = (await gallery.findByRole('checkbox', {
      name: 'meeting.againFirst',
    })) as HTMLInputElement
    expect(again.checked).toBe(true)
    fireEvent.click(gallery.getByRole('button', { name: 'meeting.minutes' }))
    await waitFor(() => expect(tauri.meetingMinutes).toHaveBeenCalled())
    expect(vi.mocked(tauri.transcribeFile).mock.calls[0][0]).toBe('/data/meetings/m-1.wav')
    expect(vi.mocked(tauri.meetingMinutes).mock.calls[0][0]).toBe('Heard anew.')
  })

  it('reads the list in the order chosen, and renames or removes a folder', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      {
        id: 'm-1',
        started_at: 2,
        preview: 'short one',
        has_minutes: false,
        duration_s: 60,
        folder: 'Weekly',
      },
      {
        id: 'm-2',
        started_at: 1,
        preview: 'long one',
        has_minutes: false,
        duration_s: 600,
        folder: 'Weekly',
      },
    ])
    vi.mocked(tauri.meetingFolder).mockResolvedValue()
    await ready()
    await screen.findByText('short one')
    const titles = () =>
      (screen.getByRole('list', { name: 'meeting.pastList' }).textContent ?? '').match(
        /(short|long) one/g,
      )
    expect(titles()).toEqual(['short one', 'long one'])
    fireEvent.change(screen.getByLabelText('meeting.order'), { target: { value: 'longest' } })
    expect(titles()).toEqual(['long one', 'short one'])

    fireEvent.click(screen.getByRole('button', { name: 'Weekly' }))
    // Escape leaves the name as it was, though the field loses focus as it goes.
    fireEvent.click(screen.getByRole('button', { name: 'meeting.renameFolder' }))
    const dropped = screen.getByLabelText('meeting.renameFolder')
    fireEvent.change(dropped, { target: { value: 'Dropped' } })
    // Chromium blurs the field as it is taken away, after the key is handled.
    const blurAfter = () => dropped.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    document.addEventListener('keydown', blurAfter, { once: true })
    fireEvent.keyDown(dropped, { key: 'Escape' })
    expect(tauri.meetingFolder).not.toHaveBeenCalledWith('m-1', 'Dropped')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.renameFolder' }))
    const name = screen.getByLabelText('meeting.renameFolder')
    fireEvent.change(name, { target: { value: 'Planning' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    await waitFor(() => expect(tauri.meetingFolder).toHaveBeenCalledWith('m-1', 'Planning'))
    expect(tauri.meetingFolder).toHaveBeenCalledWith('m-2', 'Planning')

    // The list read back still has the old name here; it is chosen again to remove it.
    vi.mocked(tauri.meetingFolder).mockClear()
    fireEvent.click(await screen.findByRole('button', { name: 'Weekly' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.removeFolder' }))
    await waitFor(() => expect(tauri.meetingFolder).toHaveBeenCalledWith('m-1', ''))
    act(() => undoables[undoables.length - 1].undo())
    await waitFor(() => expect(tauri.meetingFolder).toHaveBeenCalledWith('m-1', 'Weekly'))
  })

  it('says when no meeting matches the search', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue(two)
    vi.mocked(tauri.meetingsSearch).mockResolvedValue([])
    await ready()
    await screen.findByText('first words')
    fireEvent.change(screen.getByLabelText('meeting.search'), { target: { value: 'nothing' } })
    expect(await screen.findByText('meeting.noMatches')).toBeTruthy()
  })

  it('shows in the list which step of making minutes a meeting is at', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue(two)
    await ready()
    await screen.findByText('first words')
    act(() =>
      useMeetingStore.setState({
        making: {
          id: 'm-1',
          steps: ['text', 'words', 'speakers', 'minutes'],
          at: 1,
          within: 0.5,
          since: Date.now() - 60_000,
        },
      }),
    )
    const bar = screen.getByRole('progressbar', { name: 'meeting.minutes' })
    expect(bar.getAttribute('aria-valuenow')).toBe('38')
    const steps = [...bar.querySelectorAll('[data-state]')]
    expect(steps.map((step) => step.getAttribute('data-state'))).toEqual([
      'done',
      'now',
      'next',
      'next',
    ])
    // While one meeting is at it, no other can be begun.
    for (const button of screen.getAllByRole('button', { name: 'meeting.minutes' }))
      expect((button as HTMLButtonElement).disabled).toBe(true)
  })

  it('opens the templates from the list, to look at, add to or take from', async () => {
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.template' }))
    const gallery = within(await screen.findByRole('dialog'))
    expect(gallery.getByRole('button', { name: 'meeting.newTemplate' })).toBeTruthy()
    expect(gallery.queryByRole('button', { name: 'meeting.minutes' })).toBeNull()
  })

  it('shows in the list how far a meeting that is being tidied has got', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1, preview: 'first words', has_minutes: false },
      { id: 'm-2', started_at: 2, preview: 'other words', has_minutes: false },
    ])
    await ready()
    await screen.findByText('first words')
    act(() =>
      useMeetingStore.setState({
        tidying: { id: 'm-1', fraction: 0.4, since: Date.now() - 60_000, steps: 2 },
      }),
    )
    const bars = screen.getAllByRole('progressbar', { name: 'meeting.polish' })
    expect(bars).toHaveLength(1)
    expect(bars[0].getAttribute('aria-valuenow')).toBe('40')
    // A minute for two fifths: a minute and a half to go.
    expect(screen.getByText('01:30')).toBeTruthy()
  })

  it('puts right who said what after the words, keeping every word', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nit is done so you\n\nmeeting.speakerLabel 2  00:04\nkeep a copy',
    )
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['It is done. So you', 'keep a copy?'])
    vi.mocked(tauri.meetingSpeakersCheck).mockResolvedValue([
      { speaker: 1, text: 'It is done.' },
      { speaker: 2, text: 'So you keep a copy?' },
    ])
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('it is done so you')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    await waitFor(() =>
      expect(useMeetingStore.getState().text).toBe(
        'meeting.speakerLabel 1  00:00\nIt is done.\n\nmeeting.speakerLabel 2  00:04\nSo you keep a copy?',
      ),
    )
    expect(tauri.meetingSpeakersCheck).toHaveBeenCalledWith([
      { speaker: 1, text: 'It is done. So you' },
      { speaker: 2, text: 'keep a copy?' },
    ])
  })

  it('gives a paragraph to another speaker when its name is chosen anew', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nok',
    )
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('hello')
    fireEvent.doubleClick(screen.getByRole('button', { name: 'meeting.speakerLabel 2' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.speakerLabel 1' }))
    expect(screen.getByLabelText('meeting.result').textContent).toBe(
      'meeting.speakerLabel 1  00:00\nhello\n\n00:04\nok',
    )
  })

  it('takes a section out of the text once the user confirms', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nprivate aside\n\nmeeting.speakerLabel 1  00:09\nback to it',
    )
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('private aside')
    fireEvent.click(screen.getAllByRole('button', { name: 'meeting.cut' })[1])
    // The first click only asks.
    expect(screen.getByText('private aside')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.cutConfirm' }))
    expect(useMeetingStore.getState().text).toBe(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 1  00:09\nback to it',
    )
    expect(screen.queryByText('private aside')).toBeNull()
  })

  it('cuts the text and the recording off from a section to the end once confirmed', async () => {
    const transcript =
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nthe point\n\nmeeting.speakerLabel 1  01:30\nlong after, forgotten'
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'forgotten', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript,
      notes: '',
      minutes: '',
      names: {},
      duration_s: 3600,
    })
    vi.mocked(tauri.meetingAudio).mockResolvedValue('/data/meetings/m-1.wav')
    vi.mocked(tauri.meetingAudioTrim).mockResolvedValue()
    await ready()
    fireEvent.click(await screen.findByText('forgotten'))
    await screen.findByText('long after, forgotten')
    // The first section cannot be cut from, which would leave nothing.
    expect(screen.getAllByRole('button', { name: 'meeting.cutAfter' })).toHaveLength(2)
    fireEvent.click(screen.getAllByRole('button', { name: 'meeting.cutAfter' })[1])
    expect(screen.getByText('long after, forgotten')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.cutAfterConfirmSound' }))
    await waitFor(() =>
      expect(useMeetingStore.getState().text).toBe(
        'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nthe point',
      ),
    )
    expect(useMeetingStore.getState().text).toBe(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nthe point',
    )
    expect(useMeetingStore.getState().duration).toBe(90)
    await waitFor(() => expect(tauri.meetingAudioTrim).toHaveBeenCalledWith('m-1', 90_000))
    await waitFor(() =>
      expect(tauri.meetingSave).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'm-1', duration_s: 90 }),
      ),
    )
  })

  it('cuts the meeting off where the player stands, once confirmed', async () => {
    const transcript =
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nthe point\n\nmeeting.speakerLabel 1  01:30\nlong after, forgotten'
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'forgotten', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript,
      notes: '',
      minutes: '',
      names: {},
      duration_s: 3600,
    })
    vi.mocked(tauri.meetingAudio).mockResolvedValue('/data/meetings/m-1.flac')
    vi.mocked(tauri.meetingAudioTrim).mockResolvedValue()
    const { container } = render(<MeetingCard />)
    fireEvent.click(await screen.findByText('forgotten'))
    await screen.findByText('long after, forgotten')
    // At the start there is nothing to cut from: it would leave no text.
    const cutHere = await screen.findByRole('button', { name: /meeting.cutFromHere/ })
    expect((cutHere as HTMLButtonElement).disabled).toBe(true)
    const player = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(player, 'currentTime', { value: 70, configurable: true })
    fireEvent.timeUpdate(player)
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: /meeting.cutFromHere/ }) as HTMLButtonElement).disabled,
      ).toBe(false),
    )
    fireEvent.click(screen.getByRole('button', { name: /meeting.cutFromHere/ }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.cutFromHereConfirm' }))
    await waitFor(() => expect(tauri.meetingAudioTrim).toHaveBeenCalledWith('m-1', 70_000))
    await waitFor(() =>
      expect(useMeetingStore.getState().text).toBe(
        'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nthe point',
      ),
    )
    expect(useMeetingStore.getState().duration).toBe(70)

    // Undone: the sound, the text and the length are as they were.
    vi.mocked(tauri.meetingAudioCutUndo).mockResolvedValue(true)
    act(() => undoables[undoables.length - 1].undo())
    await waitFor(() => expect(useMeetingStore.getState().text).toBe(transcript))
    expect(tauri.meetingAudioCutUndo).toHaveBeenCalledWith('m-1')
    expect(useMeetingStore.getState().duration).toBe(3600)
    expect(tauri.meetingAudioCutKeep).not.toHaveBeenCalled()
  })

  it('goes back to the list when the meetings page is chosen again in the sidebar', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'the plan', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'meeting.speakerLabel 1  00:00\nthe plan',
      notes: '',
      minutes: '',
      names: {},
    })
    await ready()
    fireEvent.click(await screen.findByText('the plan'))
    await screen.findByRole('button', { name: 'meeting.all' })
    act(() => {
      window.dispatchEvent(new CustomEvent('nav:again', { detail: 'meeting' }))
    })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'meeting.all' })).toBeNull())
    expect(useMeetingStore.getState().id).toBeNull()
  })

  it('closes its menus on Escape or a press outside, and shows a tick once copied', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('the plan')
    vi.mocked(tauri.copyText).mockResolvedValue()
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('the plan')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.more' }))
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.more' }))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'meeting.copy' }))
    await screen.findByRole('button', { name: 'common.copied' })
    expect(tauri.copyText).toHaveBeenCalledWith('the plan')
  })

  it('leaves the text as it is when the recording cannot be cut', async () => {
    const transcript =
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nthe point\n\nmeeting.speakerLabel 1  01:30\nlong after, forgotten'
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'forgotten', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript,
      notes: '',
      minutes: '',
      names: {},
      duration_s: 3600,
    })
    vi.mocked(tauri.meetingAudio).mockResolvedValue('/data/meetings/m-1.wav')
    vi.mocked(tauri.meetingAudioTrim).mockRejectedValue('in use')
    await ready()
    fireEvent.click(await screen.findByText('forgotten'))
    await screen.findByText('long after, forgotten')
    fireEvent.click(screen.getAllByRole('button', { name: 'meeting.cutAfter' })[1])
    fireEvent.click(screen.getByRole('button', { name: 'meeting.cutAfterConfirmSound' }))
    await screen.findByText('meeting.error.trim')
    expect(useMeetingStore.getState().text).toBe(transcript)
  })

  it('cuts off the silence a recording ran on after the last words, keeping the text', async () => {
    const transcript = 'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nbye'
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'bye', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript,
      notes: '',
      minutes: '',
      names: {},
      duration_s: 3600,
      times: [
        { end_ms: 3_000, chars: 5, marks: [] },
        { end_ms: 7_000, chars: 3, marks: [] },
      ],
    })
    vi.mocked(tauri.meetingAudio).mockResolvedValue('/data/meetings/m-1.wav')
    vi.mocked(tauri.meetingAudioTrim).mockResolvedValue()
    await ready()
    fireEvent.click(await screen.findByText('bye'))
    fireEvent.click(await screen.findByRole('button', { name: /meeting.cutSilentTail/ }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.cutSilentTailConfirm' }))
    await waitFor(() => expect(tauri.meetingAudioTrim).toHaveBeenCalledWith('m-1', 10_000))
    await waitFor(() => expect(useMeetingStore.getState().duration).toBe(10))
    expect(useMeetingStore.getState().text).toBe(transcript)
    expect(screen.queryByRole('button', { name: /meeting.cutSilentTail/ })).toBeNull()
  })

  it('shows when the recording paused itself after minutes with nothing said', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordPause).mockResolvedValue(true)
    const level = { seconds: 9, volume: 0.5, waiting: 0, paused: false, quiet_paused: null }
    vi.mocked(tauri.meetingRecordLevel).mockImplementation(() => Promise.resolve({ ...level }))
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    expect(screen.queryByText(/meeting.quietPaused/)).toBeNull()
    // The recording pauses itself, also while this page is not open; the page shows it.
    Object.assign(level, { paused: true, quiet_paused: 10 })
    const notice = await screen.findByRole('alert', {}, { timeout: 2000 })
    expect(notice.textContent).toContain('meeting.quietPaused')
    Object.assign(level, { paused: false, quiet_paused: null })
    fireEvent.click(within(notice).getByRole('button', { name: 'meeting.resume' }))
    expect(tauri.meetingRecordPause).toHaveBeenLastCalledWith(false)
    expect(screen.queryByText(/meeting.quietPaused/)).toBeNull()
  })

  it('offers the names the meeting gives its speakers and names one only when taken', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nWang, what do you think?\n\nmeeting.speakerLabel 2  00:04\nfine by me',
    )
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('fine by me')
    const id = useMeetingStore.getState().id ?? ''
    act(() =>
      useMeetingStore.setState({
        namesFound: { id, list: [{ speaker: 2, name: 'Wang', quote: 'Wang, what do you think' }] },
      }),
    )
    const offered = within(screen.getByRole('group', { name: 'meeting.namesFound' }))
    expect(offered.getByText('“Wang, what do you think”')).toBeDefined()
    expect(useMeetingStore.getState().names[2]).toBeUndefined()
    fireEvent.click(offered.getByRole('button', { name: 'meeting.nameTake' }))
    expect(useMeetingStore.getState().names[2]).toBe('Wang')
    expect(screen.queryByRole('group', { name: 'meeting.namesFound' })).toBeNull()
  })

  it('takes the surplus speakers for the most alike when told how many people met', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nok\n\nmeeting.speakerLabel 3  00:08\nyes',
    )
    vi.mocked(tauri.speakerFewer).mockImplementation((_, most) =>
      Promise.resolve(most === 2 ? [[3, 1]] : []),
    )
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('hello')
    act(() => useMeetingStore.setState({ voicesAtHand: true }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.people 3' }))
    const people = screen.getByRole('spinbutton', { name: 'meeting.people 3' })
    fireEvent.change(people, { target: { value: '2' } })
    fireEvent.keyDown(people, { key: 'Enter' })
    await waitFor(() =>
      expect(screen.getByLabelText('meeting.result').textContent).toBe(
        'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nok\n\nmeeting.speakerLabel 1  00:08\nyes',
      ),
    )
    expect(tauri.speakerFewer).toHaveBeenCalledWith({ 1: 5, 2: 2, 3: 3 }, 2)
  })

  it('shows the number of people as plain words where the voices are not at hand', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nok',
    )
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('hello')
    act(() => useMeetingStore.setState({ voicesAtHand: false }))
    expect(screen.queryByRole('button', { name: 'meeting.people 2' })).toBeNull()
    expect(screen.getByText('meeting.people 2')).toBeTruthy()
  })

  it('takes a speaker who said next to nothing for the one they sound like', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nok\n\nmeeting.speakerLabel 3  00:08\nyes',
    )
    vi.mocked(tauri.speakerFewer).mockResolvedValue([[3, 1]])
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('hello')
    expect(screen.getByLabelText('meeting.result').textContent).toBe(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nok\n\nmeeting.speakerLabel 1  00:08\nyes',
    )
    expect(tauri.speakerFewer).toHaveBeenCalledWith({ 1: 5, 2: 2, 3: 3 }, 0)
  })

  it('asks once how the terms it was unsure of are written, and writes them that way', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('we use Tori and tori')
    vi.mocked(tauri.meetingPolish).mockImplementation(async () => {
      ask([{ spelling: 'Tauri', others: ['Tori', 'tori'] }])
      return ['We use Tori and tori.']
    })
    vi.mocked(tauri.addDictionaryEntry).mockResolvedValue()
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we use Tori and tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    const term = await screen.findByRole('textbox', { name: 'Tori, tori' })
    expect((term as HTMLInputElement).value).toBe('Tauri')
    fireEvent.change(term, { target: { value: 'Tauri 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.termsApply' }))
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].transcript).toBe(
        'We use Tauri 2 and Tauri 2.',
      ),
    )
    expect(tauri.addDictionaryEntry).toHaveBeenCalledWith('Tauri 2', null)
    expect(screen.queryByRole('textbox', { name: 'Tori, tori' })).toBeNull()
  })

  it('lets the question about the terms be put away', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('we use Tori')
    vi.mocked(tauri.meetingPolish).mockImplementation(async () => {
      ask([{ spelling: 'Tauri', others: ['Tori'] }])
      return ['We use Tori.']
    })
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we use Tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    await screen.findByRole('textbox', { name: 'Tori' })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.termsSkip' }))
    expect(screen.queryByRole('textbox', { name: 'Tori' })).toBeNull()
    expect(tauri.addDictionaryEntry).not.toHaveBeenCalled()
  })

  it('offers the ways a term was written to pick from, and shows where it was said', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('we use Tori and tori')
    vi.mocked(tauri.meetingPolish).mockImplementation(async () => {
      ask([{ spelling: 'Tauri', others: ['Tori', 'tori'] }])
      return ['We use Tori and tori.']
    })
    vi.mocked(tauri.addDictionaryEntry).mockResolvedValue()
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we use Tori and tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    const term = await screen.findByRole('textbox', { name: 'Tori, tori' })
    const asked = screen.getByRole('form', { name: 'meeting.terms' })
    expect(asked.textContent).toContain('We use Tori and tori.')
    expect(asked.textContent).toContain('meeting.termsHint')
    fireEvent.click(within(asked).getByRole('button', { name: 'tori' }))
    expect((term as HTMLInputElement).value).toBe('tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.termsApply' }))
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].transcript).toBe(
        'We use tori and tori.',
      ),
    )
  })

  it('offers the words of the dictionary written nearly as a term was heard', async () => {
    useAppStore.setState({ dictionary: [{ id: 1, word: 'Torii', pronunciation: null }] })
    vi.mocked(tauri.transcribeFile).mockResolvedValue('we use Tori')
    vi.mocked(tauri.meetingPolish).mockImplementation(async () => {
      ask([{ spelling: 'Tauri', others: ['Tori'] }])
      return ['We use Tori.']
    })
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we use Tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    const term = await screen.findByRole('textbox', { name: 'Tori' })
    fireEvent.click(screen.getByRole('button', { name: 'Torii' }))
    expect((term as HTMLInputElement).value).toBe('Torii')
    useAppStore.setState({ dictionary: [] })
  })

  it('brings the question about the terms back after it was put away, and keeps it with the meeting', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('we use Tori')
    vi.mocked(tauri.meetingPolish).mockImplementation(async () => {
      ask([{ spelling: 'Tauri', others: ['Tori'] }])
      return ['We use Tori.']
    })
    vi.mocked(tauri.addDictionaryEntry).mockResolvedValue()
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we use Tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    await screen.findByRole('textbox', { name: 'Tori' })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.termsSkip' }))
    expect(screen.queryByRole('textbox', { name: 'Tori' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.terms' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.termsApply' }))
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].terms).toEqual([
        { spelling: 'Tauri', others: ['Tori'] },
      ]),
    )
    // Settled once, it can still be asked about again, with the way it was written before.
    fireEvent.click(screen.getByRole('button', { name: 'meeting.terms' }))
    expect((screen.getByRole('textbox', { name: 'Tori' }) as HTMLInputElement).value).toBe('Tauri')
  })

  it('copies and saves the words without the marks around what is strong', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('we **ship Friday**')
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('ship Friday')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.copy' }))
    expect(tauri.copyText).toHaveBeenCalledWith('we ship Friday')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.save' }))
    expect(tauri.saveTextFile).toHaveBeenCalledWith(
      'we **ship Friday**',
      'meeting.fileName',
      undefined,
      'we ship Friday',
    )
  })

  it('copies and saves a speaker’s name once while they go on', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 1  00:04\nthere\n\nmeeting.speakerLabel 2  00:08\nok',
    )
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('hello')
    const joined =
      'meeting.speakerLabel 1  00:00\nhello\nthere\n\nmeeting.speakerLabel 2  00:08\nok'
    fireEvent.click(screen.getByRole('button', { name: 'meeting.copy' }))
    expect(tauri.copyText).toHaveBeenCalledWith(joined)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.save' }))
    expect(vi.mocked(tauri.saveTextFile).mock.lastCall?.[0]).toBe(joined)
  })

  it('says so when the text could not be tidied up', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('hello')
    vi.mocked(tauri.meetingPolish).mockRejectedValue('llm_not_configured')
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('hello')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    await screen.findByText('meeting.error.llm_not_configured')
    expect(screen.getByText('hello')).toBeTruthy()
  })

  it('tidies up a recording as it ends when that is switched on', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue(null)
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['What was said.'])
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    fireEvent.click(screen.getByRole('switch', { name: 'meeting.polishAfter' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    act(() => hear({ speaker: null, start_ms: 0, text: 'what was said' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    await waitFor(() => expect(useMeetingStore.getState().text).toContain('What was said.'))
    expect(vi.mocked(tauri.meetingPolish).mock.lastCall?.[0]).toEqual(['what was said'])
    expect(window.localStorage.getItem('meeting.polishAfter')).toBe('1')
  })

  it('downloads the model that times words the first time exact times are switched on', async () => {
    let finish: () => void = () => {}
    vi.mocked(tauri.wordTimesStatus).mockResolvedValue({
      installed: false,
      downloading: false,
      total_bytes: 239_549_735,
    })
    vi.mocked(tauri.onWordTimesProgress).mockResolvedValue(() => {})
    vi.mocked(tauri.installWordTimes).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    const toggle = screen.getByRole('switch', { name: 'meeting.wordTimes' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(tauri.installWordTimes).toHaveBeenCalled()
    expect(screen.getByText(/meeting.downloadingModel/)).toBeTruthy()
    await act(async () => finish())
    expect(toggle.getAttribute('aria-checked')).toBe('true')
  })

  it('downloads the speaker models the first time speakers are switched on', async () => {
    let finish: () => void = () => {}
    vi.mocked(tauri.installSpeakerModels).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    const toggle = screen.getByRole('switch', { name: 'meeting.speakers' })
    fireEvent.click(toggle)
    expect(tauri.installSpeakerModels).toHaveBeenCalled()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/meeting.downloadingSpeakers/)).toBeTruthy()
    await act(async () => finish())
    expect(toggle.getAttribute('aria-checked')).toBe('true')
  })

  it('still shows the speaker models downloading after the page was left, and turns them on when done', async () => {
    let finish: () => void = () => {}
    vi.mocked(tauri.installSpeakerModels).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    fireEvent.click(screen.getByRole('switch', { name: 'meeting.speakers' }))
    cleanup()
    vi.mocked(tauri.speakerModelsStatus).mockResolvedValue({
      installed: false,
      downloading: true,
      total_bytes: 34_000_000,
    })
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    expect(screen.getByText(/meeting.downloadingSpeakers/)).toBeTruthy()
    installed(true)
    await act(async () => finish())
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'meeting.speakers' }).getAttribute('aria-checked'),
      ).toBe('true'),
    )
    expect(screen.queryByText(/meeting.downloadingSpeakers/)).toBeNull()
    expect(tauri.installSpeakerModels).toHaveBeenCalledTimes(1)
  })

  it('shows what is said while the meeting is recorded, by speaker', async () => {
    installed(true)
    window.localStorage.setItem('meeting.speakers', '1')
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 75, volume: 0.2, waiting: 0 })
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'meeting.speakers' }).getAttribute('aria-checked'),
      ).toBe('true'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByText('01:15')
    expect(tauri.meetingRecordStart).toHaveBeenCalledWith('', true, false, null, [])
    expect(screen.getByRole('log').textContent).toBe('meeting.listening')
    act(() => hear({ speaker: 1, start_ms: 0, text: 'good morning' }))
    act(() => hear({ speaker: 2, start_ms: 31_000, text: 'morning' }))
    const live = screen.getByRole('log').textContent
    expect(live).toContain('meeting.speakerLabel 1  00:00good morning')
    expect(live).toContain('meeting.speakerLabel 2  00:31morning')
  })

  it('stays where the user scrolled up to while more is said, until asked back', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    const log = screen.getByRole('log')
    let height = 1000
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height })
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 300 })
    act(() => hear({ speaker: null, start_ms: 0, text: 'first' }))
    expect(log.scrollTop).toBe(1000)
    log.scrollTop = 200
    fireEvent.scroll(log)
    height = 1400
    act(() => hear({ speaker: null, start_ms: 9_000, text: 'second' }))
    expect(log.scrollTop).toBe(200)
    const back = screen.getByRole('button', { name: 'nav.toNewest' })
    log.scrollTo = ((options: ScrollToOptions) => {
      log.scrollTop = options.top ?? 0
    }) as typeof log.scrollTo
    fireEvent.click(back)
    expect(log.scrollTop).toBe(1400)
    act(() => hear({ speaker: null, start_ms: 12_000, text: 'third' }))
    expect(screen.queryByRole('button', { name: 'nav.toNewest' })).toBeNull()
  })

  it('keeps the text and the audio when the recording is stopped', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 40, volume: 0, waiting: 8 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue('/data/meeting-recording.wav')
    vi.mocked(tauri.transcribeFile).mockResolvedValue('the whole meeting again')
    vi.mocked(tauri.saveMeetingAudio).mockResolvedValue(true)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    act(() => hear({ speaker: null, start_ms: 0, text: 'what was said' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    await screen.findByText('what was said')
    expect(tauri.meetingRecordStop).toHaveBeenCalledWith(false)
    // The recording goes with the meeting, and from then on it can be played and saved.
    await screen.findByRole('button', { name: 'meeting.play' })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.more' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.saveAudio' }))
    expect(tauri.saveMeetingAudio).toHaveBeenCalledWith(
      expect.stringMatching(/^m-\d+$/),
      'meeting.audioFileName',
      expect.any(String),
    )
    fireEvent.click(screen.getByRole('button', { name: 'meeting.more' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.again' }))
    await screen.findByText('the whole meeting again')
    expect(vi.mocked(tauri.transcribeFile).mock.calls[0][0]).toBe('/data/meetings/m.wav')
    // It is the same meeting written out anew: one record, and its sound stays with it.
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].transcript).toBe(
        'the whole meeting again',
      ),
    )
    const saved = vi.mocked(tauri.meetingSave).mock.calls.map(([meeting]) => meeting.id)
    expect(new Set(saved).size).toBe(1)
    expect(screen.getByRole('button', { name: 'meeting.play' })).toBeTruthy()
  })

  it('leaves a meeting as it was when writing it out anew fails', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 40, volume: 0, waiting: 8 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue('/data/meeting-recording.wav')
    vi.mocked(tauri.transcribeFile).mockRejectedValue('busy')
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    act(() => hear({ speaker: null, start_ms: 0, text: 'what was said' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    await screen.findByRole('button', { name: 'meeting.play' })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.more' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.again' }))
    await screen.findByText('meeting.error.busy')
    expect(screen.getByText('what was said')).toBeTruthy()
  })

  it('goes on recording while another page is open', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    cleanup()
    act(() => hear({ speaker: null, start_ms: 0, text: 'said while away' }))
    render(<MeetingCard />)
    expect(screen.getByRole('log').textContent).toBe('00:00said while away')
    expect(screen.getByRole('button', { name: 'meeting.stop' })).toBeTruthy()
  })

  it('gives a speaker a name everywhere in the text', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nhi',
    )
    vi.mocked(tauri.copyText).mockResolvedValue()
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    fireEvent.change(await screen.findByLabelText('meeting.speakerLabel 2'), {
      target: { value: 'Ann' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.copy' }))
    expect(tauri.copyText).toHaveBeenCalledWith(
      'meeting.speakerLabel 1  00:00\nhello\n\nAnn  00:04\nhi',
    )
  })

  it('remembers the voice of a speaker who is given a name', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('meeting.speakerLabel 1  00:00\nhello')
    vi.mocked(tauri.rememberSpeaker).mockResolvedValue(['Ann'])
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    const input = await screen.findByLabelText('meeting.speakerLabel 1')
    fireEvent.change(input, { target: { value: 'Ann' } })
    fireEvent.blur(input)
    expect(tauri.rememberSpeaker).toHaveBeenCalledWith(1, 'Ann', undefined)
    fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    await screen.findByText('meeting.voices 1')
  })

  it('learns a name put right in a meeting opened again from the voices kept with it', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'hello talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'meeting.speakerLabel 1  00:00\nhello',
      notes: '',
      minutes: '',
      names: { 1: 'Ann' },
    })
    vi.mocked(tauri.rememberSpeaker).mockResolvedValue(['Ann', 'Bo'])
    await ready()
    fireEvent.click(await screen.findByText('hello talk'))
    const input = await screen.findByLabelText('meeting.speakerLabel 1')
    fireEvent.change(input, { target: { value: 'Bo' } })
    fireEvent.blur(input)
    expect(tauri.rememberSpeaker).toHaveBeenCalledWith(1, 'Bo', 'm-1')
  })

  it('names a speaker whose voice was remembered, unless the user typed a name', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  00:04\nhi',
    )
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    fireEvent.change(await screen.findByLabelText('meeting.speakerLabel 2'), {
      target: { value: 'Typed' },
    })
    act(() => name({ 1: 'Ann', 2: 'Bo' }))
    expect(screen.getByLabelText('meeting.result').textContent).toBe(
      'Ann  00:00\nhello\n\nTyped  00:04\nhi',
    )
    // A name is set in its speaker's colour, apart from the words.
    expect(within(screen.getByLabelText('meeting.result')).getByText('Ann').style.color).toBe(
      'var(--speaker-1)',
    )
    expect(within(screen.getByLabelText('meeting.result')).getByText('Typed').style.color).toBe(
      'var(--speaker-2)',
    )
  })

  it('learns the names a meeting ends with, but not from a past meeting', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('meeting.speakerLabel 1  00:00\nhello')
    vi.mocked(tauri.speakerConfirm).mockResolvedValue(['Ann'])
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByLabelText('meeting.speakerLabel 1')
    act(() => name({ 1: 'Ann' }))
    fireEvent.blur(screen.getByLabelText('meeting.notes'))
    await waitFor(() => expect(tauri.speakerConfirm).toHaveBeenCalledWith({ 1: 'Ann' }))
    vi.mocked(tauri.speakerConfirm).mockClear()
    act(() => useMeetingStore.setState({ voicesAtHand: false }))
    fireEvent.blur(screen.getByLabelText('meeting.notes'))
    await waitFor(() => expect(tauri.meetingSave).toHaveBeenCalledTimes(3))
    expect(tauri.speakerConfirm).not.toHaveBeenCalled()
  })

  it("records the computer's own sound too when that is switched on", async () => {
    vi.mocked(tauri.meetingRecordStart).mockRejectedValue('system_audio_unsupported')
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    fireEvent.click(screen.getByRole('switch', { name: 'meeting.systemSound' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    expect(tauri.meetingRecordStart).toHaveBeenCalledWith('', false, true, null, [])
    await screen.findByText('meeting.error.system_audio_unsupported')
    expect(window.localStorage.getItem('meeting.systemSound')).toBe('1')
  })

  it('forgets a remembered voice', async () => {
    vi.mocked(tauri.speakerVoices).mockResolvedValue(['Ann', 'Bo'])
    vi.mocked(tauri.forgetSpeaker).mockResolvedValue(['Bo'])
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    await screen.findByText('meeting.voices 2')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.forgetVoice Ann' }))
    await waitFor(() => expect(screen.queryByText('Ann')).toBeNull())
    expect(tauri.forgetSpeaker).toHaveBeenCalledWith('Ann')
  })

  it('keeps a meeting among the past meetings once it has text', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('hello')
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('hello')
    await waitFor(() => expect(tauri.meetingSave).toHaveBeenCalled())
    const saved = vi.mocked(tauri.meetingSave).mock.calls[0][0]
    expect(saved.transcript).toBe('hello')
    expect(saved.id).toMatch(/^m-\d+$/)
  })

  it('finds past meetings by what was said in them', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'budget talk', has_minutes: false },
      { id: 'm-2', started_at: 1_700_000_100_000, preview: 'hiring plan', has_minutes: false },
    ])
    vi.mocked(tauri.meetingsSearch).mockResolvedValue([
      {
        id: 'm-2',
        started_at: 1_700_000_100_000,
        title: 'Weekly',
        duration_s: 60,
        found: '…we need two more engineers…',
      },
    ])
    await ready()
    expect(await screen.findByText('budget talk')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('meeting.search'), { target: { value: 'engineers' } })

    expect(await screen.findByText('…we need two more engineers…')).toBeTruthy()
    expect(tauri.meetingsSearch).toHaveBeenCalledWith('engineers')
    expect(screen.queryByText('budget talk')).toBeNull()

    fireEvent.change(screen.getByLabelText('meeting.search'), { target: { value: '' } })
    expect(await screen.findByText('budget talk')).toBeTruthy()
  })

  it('asks a question of the past meetings together', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'budget talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingsSearch).mockResolvedValue([])
    vi.mocked(tauri.meetingsAsk).mockResolvedValue('Ann, in Weekly: two more engineers')
    await ready()
    await screen.findByText('budget talk')
    expect(
      (screen.getByRole('button', { name: 'meeting.askAll' }) as HTMLButtonElement).disabled,
    ).toBe(true)

    fireEvent.change(screen.getByLabelText('meeting.search'), { target: { value: ' who hires? ' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.askAll' }))

    expect(await screen.findByText('Ann, in Weekly: two more engineers')).toBeTruthy()
    expect(tauri.meetingsAsk).toHaveBeenCalledWith('who hires?')
  })

  it('keeps a question of the past meetings and its answer when the page is left meanwhile', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'budget talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingsSearch).mockResolvedValue([])
    let answer: (said: string) => void = () => {}
    vi.mocked(tauri.meetingsAsk).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await ready()
    await screen.findByText('budget talk')
    fireEvent.change(screen.getByLabelText('meeting.search'), { target: { value: 'who hires?' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.askAll' }))
    cleanup()
    await ready()
    await screen.findByText('budget talk')
    expect(screen.getByLabelText('meeting.search')).toHaveProperty('value', 'who hires?')
    expect(screen.getByRole('button', { name: 'meeting.askAll' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    await act(async () => answer('Ann, in Weekly'))
    expect(await screen.findByText('Ann, in Weekly')).toBeTruthy()
    expect(tauri.meetingsAsk).toHaveBeenCalledTimes(1)
  })

  it('keeps what a meeting said before it was tidied, so that a past meeting can still be compared and put back', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('we use tori')
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['We use Tauri.'])
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    await screen.findByText('we use tori')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].unpolished?.text).toBe('we use tori'),
    )
    cleanup()
    useMeetingStore.setState({ id: null, text: null, unpolished: null })
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'We use Tauri.', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'We use Tauri.',
      notes: '',
      minutes: '',
      names: {},
      unpolished: { text: 'we use tori' },
    })
    await ready()
    fireEvent.click(await screen.findByText('We use Tauri.'))
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.compare' }))
    expect([...document.querySelectorAll('del')].map((gone) => gone.textContent)).toContain('tori')
  })

  describe('folders', () => {
    const kept = [
      { id: 'm-1', started_at: 2, preview: 'budget talk', has_minutes: false, folder: 'Acme' },
      { id: 'm-2', started_at: 1, preview: 'weekly sync', has_minutes: false, folder: '' },
    ]

    it('shows the meetings of the folder that is picked, and all of them otherwise', async () => {
      vi.mocked(tauri.meetingsList).mockResolvedValue(kept)
      await ready()
      await screen.findByText('weekly sync')
      fireEvent.click(screen.getByRole('button', { name: 'Acme' }))
      expect(screen.getByText('budget talk')).toBeTruthy()
      expect(screen.queryByText('weekly sync')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'meeting.allFolders' }))
      expect(screen.getByText('weekly sync')).toBeTruthy()
    })

    it('puts a meeting in a folder that is there or in a new one, and takes it out again', async () => {
      vi.mocked(tauri.meetingsList).mockResolvedValue(kept)
      vi.mocked(tauri.meetingFolder).mockResolvedValue()
      await ready()
      await screen.findByText('weekly sync')
      fireEvent.click(screen.getAllByRole('button', { name: 'meeting.folder' })[1])
      fireEvent.click(screen.getByRole('menuitem', { name: 'Acme' }))
      await waitFor(() => expect(tauri.meetingFolder).toHaveBeenLastCalledWith('m-2', 'Acme'))
      fireEvent.click(screen.getAllByRole('button', { name: 'meeting.folder' })[1])
      const name = screen.getByRole('textbox', { name: 'meeting.newFolder' })
      fireEvent.change(name, { target: { value: 'Beta' } })
      fireEvent.keyDown(name, { key: 'Enter' })
      await waitFor(() => expect(tauri.meetingFolder).toHaveBeenLastCalledWith('m-2', 'Beta'))
      fireEvent.click(screen.getAllByRole('button', { name: 'meeting.folder' })[0])
      fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.noFolder' }))
      await waitFor(() => expect(tauri.meetingFolder).toHaveBeenLastCalledWith('m-1', ''))
    })

    it('keeps a new meeting in the folder that is picked', async () => {
      vi.mocked(tauri.meetingsList).mockResolvedValue(kept)
      vi.mocked(tauri.transcribeFile).mockResolvedValue('new words')
      await ready()
      await screen.findByText('weekly sync')
      fireEvent.click(screen.getByRole('button', { name: 'Acme' }))
      act(() => drop(['/tmp/a.mp3']))
      await waitFor(() =>
        expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].folder).toBe('Acme'),
      )
    })
  })

  it('opens a past meeting with its notes and minutes, and deletes one', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'budget talk', has_minutes: true },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'meeting.speakerLabel 1  00:00\nthe budget',
      notes: 'my note',
      minutes: 'old minutes',
      names: { 1: 'Ann' },
    })
    vi.mocked(tauri.meetingDelete).mockResolvedValue()
    await ready()
    fireEvent.click(await screen.findByText('budget talk'))
    await waitFor(() =>
      expect(screen.getByLabelText('meeting.result').textContent).toBe('Ann  00:00\nthe budget'),
    )
    expect(screen.getByText('my note')).toBeTruthy()
    expect(screen.getByText('old minutes')).toBeTruthy()
    // Back at the list, the meeting can be deleted.
    fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.deleteMeeting' }))
    // Hidden at once, deleted for good once the time to undo is up.
    expect(tauri.meetingDelete).not.toHaveBeenCalled()
    act(() => undoables[undoables.length - 1].commit())
    await waitFor(() => expect(tauri.meetingDelete).toHaveBeenCalledWith('m-1'))
  })

  describe('a polish left before it ends', () => {
    const kept = {
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'meeting.speakerLabel 1  00:00\nwe use tori\nmeeting.speakerLabel 2  00:09\nok',
      notes: '',
      minutes: '',
      names: {},
    }
    let answer: (lines: string[]) => void = () => {}
    let saved: tauri.MeetingRecord = { ...kept }
    const begin = async () => {
      vi.mocked(tauri.meetingsList).mockResolvedValue([
        { id: 'm-1', started_at: kept.started_at, preview: 'tori talk', has_minutes: false },
      ])
      saved = { ...kept }
      vi.mocked(tauri.meetingGet).mockImplementation(() => Promise.resolve(saved))
      vi.mocked(tauri.meetingSave).mockImplementation(async (meeting) => {
        if (meeting.id === 'm-1') saved = meeting
      })
      vi.mocked(tauri.meetingPolish).mockReset()
      vi.mocked(tauri.meetingSpeakersCheck).mockReset()
      vi.mocked(tauri.meetingPolish).mockReturnValue(new Promise((done) => (answer = done)))
      await ready()
      fireEvent.click(await screen.findByText('tori talk'))
      fireEvent.click(await screen.findByRole('button', { name: 'meeting.polish' }))
      await waitFor(() => expect(tauri.meetingPolish).toHaveBeenCalled())
    }
    const polished = () => expect(saved.transcript).toContain('We use Tauri.')

    it('is kept when the user went back to the list, with what it changed', async () => {
      await begin()
      fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
      // The list shows how far it has got.
      expect(screen.getByRole('progressbar', { name: 'meeting.polish' })).toBeTruthy()
      await act(async () => answer(['We use Tauri.', 'OK.']))
      await waitFor(polished)
      fireEvent.click(await screen.findByText('tori talk'))
      fireEvent.click(await screen.findByRole('button', { name: 'meeting.compare' }))
      expect([...document.querySelectorAll('del')].map((gone) => gone.textContent)).toContain(
        'tori',
      )
    })

    it('is kept when the user went back and opened the meeting again', async () => {
      await begin()
      fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
      fireEvent.click(await screen.findByText('tori talk'))
      await screen.findByRole('progressbar', { name: 'meeting.polish' })
      await act(async () => answer(['We use Tauri.', 'OK.']))
      await waitFor(polished)
      await screen.findByText(/We use Tauri\./)
      fireEvent.click(await screen.findByRole('button', { name: 'meeting.compare' }))
      expect([...document.querySelectorAll('del')].map((gone) => gone.textContent)).toContain(
        'tori',
      )
    })

    it('lets minutes asked for meanwhile wait, and writes them from the tidied words', async () => {
      vi.mocked(tauri.meetingMinutes).mockResolvedValue('the minutes')
      await begin()
      fireEvent.click(screen.getByRole('tab', { name: 'meeting.tabMinutes' }))
      fireEvent.click(screen.getByRole('button', { name: 'meeting.minutes' }))
      await screen.findByRole('button', { name: 'meeting.minutesAfterPolish' })
      expect(screen.getByRole('progressbar', { name: 'meeting.minutes' })).toBeTruthy()
      expect(tauri.meetingMinutes).not.toHaveBeenCalled()
      await act(async () => answer(['We use Tauri.', 'OK.']))
      await waitFor(() => expect(saved.minutes).toBe('the minutes'))
      expect(vi.mocked(tauri.meetingMinutes).mock.calls[0][0]).toContain('We use Tauri.')
      // The words were tidied up once, not again for the minutes.
      expect(tauri.meetingPolish).toHaveBeenCalledTimes(1)
    })

    it('keeps what it changed to compare after minutes are written of it', async () => {
      vi.mocked(tauri.meetingMinutes).mockResolvedValue('the minutes')
      await begin()
      await act(async () => answer(['We use Tauri.', 'OK.']))
      await waitFor(polished)
      fireEvent.click(screen.getByRole('tab', { name: 'meeting.tabMinutes' }))
      fireEvent.click(screen.getByRole('button', { name: 'meeting.minutes' }))
      await waitFor(() => expect(saved.minutes).toBe('the minutes'))
      expect(saved.unpolished?.text).toBe(kept.transcript)
      const gone = () => [...document.querySelectorAll('del')].map((each) => each.textContent)
      fireEvent.click(screen.getByRole('tab', { name: 'meeting.tabText' }))
      fireEvent.click(await screen.findByRole('button', { name: 'meeting.compare' }))
      expect(gone()).toContain('tori')
      fireEvent.click(screen.getByRole('button', { name: 'meeting.compare' }))
      fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
      fireEvent.click(await screen.findByText('tori talk'))
      await screen.findByText(/We use Tauri\./)
      fireEvent.click(await screen.findByRole('button', { name: 'meeting.compare' }))
      expect(gone()).toContain('tori')
    })

    it('asks before tidying up again what was tidied up already', async () => {
      await begin()
      await act(async () => answer(['We use Tauri.', 'OK.']))
      await waitFor(polished)
      fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
      const asked = await screen.findByRole('alertdialog', { name: 'meeting.polishAgain' })
      fireEvent.click(within(asked).getByRole('button', { name: 'meeting.cancel' }))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(tauri.meetingPolish).toHaveBeenCalledTimes(1)
      fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
      fireEvent.click(screen.getByRole('button', { name: 'meeting.polishAgainYes' }))
      await waitFor(() => expect(tauri.meetingPolish).toHaveBeenCalledTimes(2))
    })

    const other = {
      id: 'm-2',
      started_at: 1_700_000_100_000,
      transcript: 'meeting.speakerLabel 1  00:00\nwe ship fryday',
      notes: '',
      minutes: '',
      names: {},
    }
    /** Begins tidying up the first meeting, with a second one kept as `second`. */
    const beginWith = async (second: tauri.MeetingRecord) => {
      const records: Record<string, tauri.MeetingRecord> = { 'm-1': { ...kept }, 'm-2': second }
      vi.mocked(tauri.meetingsList).mockResolvedValue([
        { id: 'm-1', started_at: kept.started_at, preview: 'tori talk', has_minutes: false },
        { id: 'm-2', started_at: other.started_at, preview: 'ship talk', has_minutes: false },
      ])
      vi.mocked(tauri.meetingGet).mockImplementation((id) => Promise.resolve(records[id]))
      vi.mocked(tauri.meetingSave).mockImplementation(async (meeting) => {
        records[meeting.id] = meeting
      })
      vi.mocked(tauri.meetingPolish).mockReset()
      vi.mocked(tauri.meetingSpeakersCheck).mockReset()
      vi.mocked(tauri.meetingPolish)
        .mockReturnValueOnce(new Promise((done) => (answer = done)))
        .mockResolvedValue(['We ship Friday.'])
      await ready()
      fireEvent.click(await screen.findByText('tori talk'))
      fireEvent.click(await screen.findByRole('button', { name: 'meeting.polish' }))
      await waitFor(() => expect(tauri.meetingPolish).toHaveBeenCalled())
      fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
      fireEvent.click(await screen.findByText('ship talk'))
      await screen.findByText(/fryday|Friday/)
      return records
    }

    it('leaves another meeting its compare while it goes on', async () => {
      await beginWith({
        ...other,
        transcript: 'meeting.speakerLabel 1  00:00\nWe ship Friday.',
        unpolished: { text: other.transcript },
      })
      fireEvent.click(screen.getByRole('button', { name: 'meeting.compare' }))
      expect([...document.querySelectorAll('del')].map((gone) => gone.textContent)).toContain(
        'fryday',
      )
    })

    it('lets another meeting wait its turn, says so, and tidies it up after', async () => {
      const records = await beginWith({ ...other })
      fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
      // The meeting open says it waits, and so does the list.
      expect(screen.getByRole('button', { name: 'meeting.polishQueued' })).toHaveProperty(
        'disabled',
        true,
      )
      expect(screen.getByRole('status').textContent).toBe('meeting.polishQueued')
      fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
      const row = (await screen.findByText('ship talk')).closest('button')!
      expect(within(row).getByText('meeting.polishQueued')).toBeTruthy()
      expect(tauri.meetingPolish).toHaveBeenCalledTimes(1)
      await act(async () => answer(['We use Tauri.', 'OK.']))
      await waitFor(() => expect(records['m-2'].transcript).toContain('We ship Friday.'))
      expect(vi.mocked(tauri.meetingPolish).mock.calls[1][0]).toEqual(['we ship fryday'])
      expect(records['m-1'].transcript).toContain('We use Tauri.')
      expect(records['m-2'].unpolished?.text).toBe(other.transcript)
      await waitFor(() => expect(within(row).queryByText('meeting.polishQueued')).toBeNull())
    })

    it('lets the one waiting its turn wait for minutes being written too', async () => {
      let written: (minutes: string) => void = () => {}
      vi.mocked(tauri.meetingMinutes).mockReturnValueOnce(new Promise((done) => (written = done)))
      const records = await beginWith({ ...other })
      fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
      fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
      fireEvent.click(await screen.findByText('tori talk'))
      fireEvent.click(await screen.findByRole('tab', { name: 'meeting.tabMinutes' }))
      fireEvent.click(screen.getByRole('button', { name: 'meeting.minutes' }))
      await screen.findByRole('button', { name: 'meeting.minutesAfterPolish' })
      await act(async () => answer(['We use Tauri.', 'OK.']))
      await waitFor(() => expect(tauri.meetingMinutes).toHaveBeenCalled())
      // The minutes of the first are written before the second is tidied up.
      expect(tauri.meetingPolish).toHaveBeenCalledTimes(1)
      await act(async () => written('the minutes'))
      await waitFor(() => expect(records['m-2'].transcript).toContain('We ship Friday.'))
      expect(records['m-1'].minutes).toBe('the minutes')
    })

    it('says so wherever the user is when it fails meanwhile', async () => {
      await begin()
      vi.mocked(tauri.meetingPolish).mockReset()
      fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
      vi.mocked(toast.error).mockClear()
      // The polish begun before is still out; it fails now.
      await act(async () => answer(Promise.reject(new Error('timeout')) as never))
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      expect(saved.transcript).toBe(kept.transcript)
    })

    it('is kept when the user went to another page and came back', async () => {
      await begin()
      cleanup()
      await act(async () => answer(['We use Tauri.', 'OK.']))
      render(<MeetingCard />)
      await waitFor(polished)
      await screen.findByText(/We use Tauri\./)
      fireEvent.click(await screen.findByRole('button', { name: 'meeting.compare' }))
      expect([...document.querySelectorAll('del')].map((gone) => gone.textContent)).toContain(
        'tori',
      )
    })
  })

  it('keeps who took part with the meeting and tells the tidy-up of them', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'budget talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'meeting.speakerLabel 1  00:00\nthe budget',
      notes: '',
      minutes: '',
      names: { 1: 'Ann' },
      people: ['Bo Chen'],
    })
    vi.mocked(tauri.meetingPolish).mockReset()
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['The budget.'])
    await ready()
    fireEvent.click(await screen.findByText('budget talk'))
    const box = (await screen.findByLabelText('meeting.attendees')) as HTMLInputElement
    expect(box.value).toBe('Bo Chen')
    fireEvent.change(box, { target: { value: 'Bo Chen， Cy Park、Bo Chen' } })
    fireEvent.blur(box)
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].people).toEqual([
        'Bo Chen',
        'Cy Park',
      ]),
    )
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingPolish).mock.lastCall?.[2]).toEqual([
        'Bo Chen',
        'Cy Park',
        'Ann',
      ]),
    )
  })

  it('keeps what was heard of words put right while recording, to compare with', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue(null)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    act(() =>
      useMeetingStore.setState({
        paragraphs: [{ speaker: null, startMs: 0, text: 'we use Tauri', heard: 'we use tori' }],
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    await waitFor(() => expect(useMeetingStore.getState().text).toBe('00:00\nwe use Tauri'))
    expect(useMeetingStore.getState().unpolished).toMatchObject({
      text: '00:00\nwe use tori',
      live: true,
    })
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.compare' }))
    expect([...document.querySelectorAll('del')].map((gone) => gone.textContent)).toContain('tori')
    // Put right as it went, it was not tidied up: tidying up asks nothing, and what it
    // changed is told against the words as they were first heard.
    vi.mocked(tauri.meetingPolish).mockReset()
    vi.mocked(tauri.meetingPolish).mockResolvedValue(['We use Tauri.'])
    fireEvent.click(screen.getByRole('button', { name: 'meeting.polish' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(useMeetingStore.getState().text).toBe('00:00\nWe use Tauri.'))
    expect(useMeetingStore.getState().unpolished).toMatchObject({ text: '00:00\nwe use tori' })
    expect(useMeetingStore.getState().unpolished?.live).toBeUndefined()
  })

  it('keeps late minutes with their own meeting after the user went back', async () => {
    const A = {
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: '00:00\nthe budget',
      notes: '',
      minutes: '',
      names: {},
      unpolished: { text: '00:00\nthe budgit' },
    }
    let saved: tauri.MeetingRecord = { ...A }
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: A.started_at, preview: 'budget talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockImplementation(() => Promise.resolve(saved))
    vi.mocked(tauri.meetingSave).mockImplementation(async (meeting) => {
      saved = meeting
    })
    vi.mocked(tauri.meetingPolish).mockReset()
    let answer: (minutes: string) => void = () => {}
    vi.mocked(tauri.meetingMinutes).mockReturnValueOnce(new Promise((done) => (answer = done)))
    await ready()
    fireEvent.click(await screen.findByText('budget talk'))
    fireEvent.click(await screen.findByRole('tab', { name: 'meeting.tabMinutes' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.minutes' }))
    await waitFor(() => expect(tauri.meetingMinutes).toHaveBeenCalled())
    // The minutes page shows how far they have got, and so does the overview.
    expect(screen.getByRole('progressbar', { name: 'meeting.minutes' })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'meeting.tabOverview' }))
    expect(screen.getByRole('progressbar', { name: 'meeting.minutes' })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'meeting.tabMinutes' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
    // Opened again meanwhile, it still says they are being written, and cannot be asked again.
    fireEvent.click(await screen.findByText('budget talk'))
    fireEvent.click(await screen.findByRole('tab', { name: 'meeting.tabMinutes' }))
    const writing = screen.getByRole('button', { name: 'meeting.minutesWorking' })
    expect(writing).toHaveProperty('disabled', true)
    expect(screen.getByRole('progressbar', { name: 'meeting.minutes' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
    // A meeting can be recorded while they are written.
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 1, volume: 0, waiting: 0 })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await waitFor(() => expect(tauri.meetingRecordStart).toHaveBeenCalled())
    await act(async () => answer('the minutes'))
    await waitFor(() => expect(saved.minutes).toBe('the minutes'))
    expect(saved.transcript).toBe('00:00\nthe budget')
    expect(tauri.meetingPolish).not.toHaveBeenCalled()
  })

  it('keeps a late overview with its own meeting, not the one opened since', async () => {
    const A = {
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'meeting.speakerLabel 1  00:00\nthe budget',
      notes: '',
      minutes: '',
      names: {},
    }
    const B = { ...A, id: 'm-2', started_at: 1_700_000_100_000, transcript: '00:00\nthe garden' }
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: A.started_at, preview: 'budget talk', has_minutes: false },
      { id: 'm-2', started_at: B.started_at, preview: 'garden talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockImplementation((id: string) =>
      Promise.resolve(id === 'm-1' ? A : B),
    )
    let answer: (made: tauri.MeetingOverview) => void = () => {}
    vi.mocked(tauri.meetingOverview).mockReturnValueOnce(new Promise((done) => (answer = done)))
    vi.mocked(tauri.meetingSave).mockClear()
    await ready()
    fireEvent.click(await screen.findByText('budget talk'))
    fireEvent.click(await screen.findByRole('tab', { name: 'meeting.tabOverview' }))
    await waitFor(() => expect(tauri.meetingOverview).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
    fireEvent.click(await screen.findByText('garden talk'))
    await waitFor(() =>
      expect(screen.getByLabelText('meeting.result').textContent).toBe('00:00\nthe garden'),
    )
    // Opening another meeting leaves the overview tab, so nothing is asked of it.
    expect(screen.getByRole('tab', { name: 'meeting.tabText' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const made = {
      chars: 0,
      chapters: [{ at_s: 0, title: 'Budget', summary: 'The budget.' }],
      speakers: [],
    }
    act(() => answer(made))
    await waitFor(() =>
      expect(tauri.meetingSave).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'm-1', overview: { ...made, chars: A.transcript.length } }),
      ),
    )
    for (const [saved] of vi.mocked(tauri.meetingSave).mock.calls) {
      if (saved.id === 'm-2') expect(saved.overview ?? null).toBeNull()
    }
    expect(tauri.meetingOverview).toHaveBeenCalledTimes(1)
  })

  it('keeps the questions asked of a meeting with it, and shows them when it is opened again', async () => {
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'budget talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'meeting.speakerLabel 1  00:00\nthe budget',
      notes: '',
      minutes: '',
      names: {},
      answers: [{ question: 'earlier?', answer: 'yes', at: 1 }],
    })
    vi.mocked(tauri.meetingAsk).mockResolvedValue('on Friday')
    vi.mocked(tauri.meetingSave).mockResolvedValue()
    await ready()
    fireEvent.click(await screen.findByText('budget talk'))
    await screen.findByText('earlier?')
    fireEvent.click(screen.getByRole('tab', { name: 'meeting.tabMinutes' }))
    fireEvent.change(screen.getByLabelText('meeting.ask'), { target: { value: 'when?' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.askButton' }))
    await waitFor(() => expect(tauri.meetingSave).toHaveBeenCalled())
    expect(vi.mocked(tauri.meetingSave).mock.lastCall?.[0].answers).toEqual([
      { question: 'when?', answer: 'on Friday', at: expect.any(Number) },
      { question: 'earlier?', answer: 'yes', at: 1 },
    ])
  })

  it('keeps a late answer with the meeting it was asked of, not the one opened since', async () => {
    const records: Record<string, tauri.MeetingRecord> = {
      'm-1': {
        id: 'm-1',
        started_at: 1_700_000_000_000,
        transcript: 'meeting.speakerLabel 1  00:00\nthe budget',
        notes: '',
        minutes: '',
        names: {},
        answers: [{ question: 'earlier?', answer: 'yes', at: 1 }],
      },
      'm-2': {
        id: 'm-2',
        started_at: 1_700_000_100_000,
        transcript: '00:00\nthe garden',
        notes: '',
        minutes: '',
        names: {},
        answers: [{ question: 'roses?', answer: 'red', at: 2 }],
      },
    }
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'budget talk', has_minutes: false },
      { id: 'm-2', started_at: 1_700_000_100_000, preview: 'garden talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockImplementation(async (id) => ({ ...records[id] }))
    vi.mocked(tauri.meetingSave).mockImplementation(async (meeting) => {
      records[meeting.id] = meeting
    })
    let answer: (text: string) => void = () => {}
    vi.mocked(tauri.meetingAsk).mockReturnValueOnce(new Promise((done) => (answer = done)))
    await ready()
    fireEvent.click(await screen.findByText('budget talk'))
    fireEvent.click(await screen.findByRole('tab', { name: 'meeting.tabMinutes' }))
    fireEvent.change(screen.getByLabelText('meeting.ask'), { target: { value: 'when?' } })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.askButton' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.all' }))
    fireEvent.click(await screen.findByText('garden talk'))
    await screen.findByText(/the garden/)
    // Another answer kept with it meanwhile stays too.
    records['m-1'].answers = [
      { question: 'meanwhile?', answer: 'no', at: 3 },
      ...(records['m-1'].answers ?? []),
    ]
    await act(async () => answer('on Friday'))
    await waitFor(() => expect(records['m-1'].answers?.[0]?.question).toBe('when?'))
    expect(records['m-1'].answers?.map((each) => each.question)).toEqual([
      'when?',
      'meanwhile?',
      'earlier?',
    ])
    expect(records['m-2'].answers).toEqual([{ question: 'roses?', answer: 'red', at: 2 }])
  })

  it('hands the notes taken during the meeting to the minutes', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue(null)
    vi.mocked(tauri.meetingMinutes).mockResolvedValue('the minutes')
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    fireEvent.change(await screen.findByLabelText('meeting.notes'), {
      target: { value: 'cut the budget' },
    })
    vi.mocked(tauri.meetingGet).mockImplementation(async () => {
      const saved = vi.mocked(tauri.meetingSave).mock.lastCall?.[0]
      if (!saved) throw new Error('not kept')
      return saved
    })
    act(() => hear({ speaker: null, start_ms: 0, text: 'what was said' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    fireEvent.click(await screen.findByRole('tab', { name: 'meeting.tabMinutes' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.minutes' }))
    await screen.findByText('the minutes')
    expect(tauri.meetingMinutes).toHaveBeenCalledWith(
      '00:00\nwhat was said',
      'meeting.defaultTemplate',
      expect.stringMatching(/^\[00:0\d\] cut the budget$/),
      false,
      '',
    )
  })

  it('makes the overview when its tab is opened, and keeps it with the meeting', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 9, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue(null)
    vi.mocked(tauri.meetingOverview).mockResolvedValue({
      chars: 0,
      chapters: [{ at_s: 0, title: 'The opening', summary: 'Something was said.' }],
      speakers: [],
    })
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    act(() => hear({ speaker: null, start_ms: 0, text: 'what was said' }))
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.stop' }))
    const tabs = (await screen.findAllByRole('tab')).map((tab) => tab.textContent)
    expect(tabs).toEqual(['meeting.tabText', 'meeting.tabOverview', 'meeting.tabMinutes'])
    expect(tauri.meetingOverview).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('tab', { name: 'meeting.tabOverview' }))
    await screen.findByText('The opening')
    expect(tauri.meetingOverview).toHaveBeenCalledWith(
      '00:00\nwhat was said',
      'meeting.speakerLabel',
      {},
      '',
    )
    await waitFor(() =>
      expect(tauri.meetingSave).toHaveBeenLastCalledWith(
        expect.objectContaining({
          overview: expect.objectContaining({ chars: '00:00\nwhat was said'.length }),
        }),
      ),
    )
  })

  it('says how much is left to recognize after stopping', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 40, volume: 0, waiting: 8 })
    vi.mocked(tauri.meetingRecordStop).mockReturnValue(new Promise(() => {}))
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.stop' }))
    await screen.findByText('meeting.finishing 8')
  })

  it('deletes the kept audio when asked', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 5, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue('/data/meeting-recording.wav')
    vi.mocked(tauri.meetingAudioDelete).mockResolvedValue()
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    await screen.findByRole('button', { name: 'meeting.stop' })
    act(() => hear({ speaker: null, start_ms: 0, text: 'said' }))
    fireEvent.click(screen.getByRole('button', { name: 'meeting.stop' }))
    await screen.findByRole('button', { name: 'meeting.play' })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.more' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.deleteAudio' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'meeting.play' })).toBeNull())
    expect(tauri.meetingAudioDelete).not.toHaveBeenCalled()
    // Undone, the player is back; deleted again and let stand, the sound goes.
    act(() => undoables[0].undo())
    await screen.findByRole('button', { name: 'meeting.play' })
    fireEvent.click(screen.getByRole('button', { name: 'meeting.more' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.deleteAudio' }))
    act(() => undoables[1].commit())
    await waitFor(() =>
      expect(tauri.meetingAudioDelete).toHaveBeenCalledWith(expect.stringMatching(/^m-\d+$/)),
    )
  })

  it('drops a recording that is discarded', async () => {
    vi.mocked(tauri.meetingRecordStart).mockResolvedValue()
    vi.mocked(tauri.meetingRecordLevel).mockResolvedValue({ seconds: 2, volume: 0, waiting: 0 })
    vi.mocked(tauri.meetingRecordStop).mockResolvedValue(null)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.record' }))
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.discard' }))
    await screen.findByRole('button', { name: 'meeting.record' })
    expect(tauri.meetingRecordStop).toHaveBeenCalledWith(true)
    expect(screen.queryByLabelText('meeting.result')).toBeNull()
  })

  it('offers minutes once there is text', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('hello')
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    expect(screen.queryByRole('button', { name: 'meeting.minutes' })).toBeNull()
    fireEvent.click(await screen.findByRole('tab', { name: 'meeting.tabMinutes' }))
    expect(screen.getByRole('button', { name: 'meeting.minutes' })).toBeTruthy()
  })

  it('copies and saves the text', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue('hello')
    vi.mocked(tauri.copyText).mockResolvedValue()
    vi.mocked(tauri.saveTextFile).mockResolvedValue(true)
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.copy' }))
    expect(tauri.copyText).toHaveBeenCalledWith('hello')
    fireEvent.click(screen.getByRole('button', { name: 'meeting.save' }))
    expect(vi.mocked(tauri.saveTextFile).mock.calls[0][0]).toBe('hello')
  })

  it('offers a text with times as subtitles as well', async () => {
    vi.mocked(tauri.transcribeFile).mockResolvedValue(
      'meeting.speakerLabel 1  00:10\nhello\n\nmeeting.speakerLabel 2  00:20\nhi',
    )
    vi.mocked(tauri.saveTextFile).mockResolvedValue(true)
    await ready()
    act(() => drop(['/tmp/a.mp3']))
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.save' }))
    const others = vi.mocked(tauri.saveTextFile).mock.lastCall?.[2]
    expect(others?.srt()).toContain('00:00:10,000 --> 00:00:20,000')
    expect(others?.vtt().startsWith('WEBVTT')).toBe(true)
  })

  it('says why a file could not be turned into text', async () => {
    vi.mocked(tauri.transcribeFile).mockRejectedValue('file_not_audio')
    await ready()
    act(() => drop(['/tmp/a.txt']))
    await screen.findByText('meeting.error.file_not_audio')
  })

  it('offers the installed models when there is more than one', async () => {
    const model = (id: string, isInstalled: boolean) => ({
      id,
      size_bytes: 1,
      recommended: false,
      installed: isInstalled,
      installing: false,
      partial_bytes: 0,
    })
    vi.mocked(tauri.listLocalModels).mockResolvedValue([
      model('qwen3-asr-1.7b-q8', true),
      model('qwen3-asr-1.7b-f16', true),
      model('cohere-transcribe-q8', false),
    ])
    vi.mocked(tauri.transcribeFile).mockResolvedValue('text')
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    fireEvent.click(await screen.findByRole('combobox', { name: 'meeting.model' }))
    expect(screen.getAllByRole('option', { name: /Qwen3/ })).toHaveLength(2)
    fireEvent.click(screen.getByRole('option', { name: 'Qwen3 1.7B F16' }))
    act(() => drop(['/tmp/a.mp3']))
    expect(vi.mocked(tauri.transcribeFile).mock.calls[0][1]?.modelId).toBe('qwen3-asr-1.7b-f16')
  })

  it('writes out a file that waited with the model picked for it, after the page was shown again', async () => {
    const model = (id: string) => ({
      id,
      size_bytes: 1,
      recommended: false,
      installed: true,
      installing: false,
      partial_bytes: 0,
    })
    vi.mocked(tauri.listLocalModels).mockResolvedValue([
      model('qwen3-asr-1.7b-q8'),
      model('qwen3-asr-1.7b-f16'),
    ])
    const done: ((text: string) => void)[] = []
    vi.mocked(tauri.transcribeFile).mockReset()
    vi.mocked(tauri.transcribeFile).mockImplementation(
      () => new Promise<string>((resolve) => done.push(resolve)),
    )
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'meeting.options' }))
    fireEvent.click(await screen.findByRole('combobox', { name: 'meeting.model' }))
    fireEvent.click(screen.getByRole('option', { name: 'Qwen3 1.7B F16' }))
    act(() => drop(['/tmp/a.mp3', '/tmp/b.mp3']))
    cleanup()
    await ready()
    await act(async () => done[0]('first'))
    await waitFor(() => expect(tauri.transcribeFile).toHaveBeenCalledTimes(2))
    expect(vi.mocked(tauri.transcribeFile).mock.calls[1][1]?.modelId).toBe('qwen3-asr-1.7b-f16')
  })
})

describe('a meeting that is open', () => {
  beforeEach(() => {
    useMeetingStore.setState({ ...initialMeeting })
    vi.mocked(tauri.onFileDropped).mockResolvedValue(() => {})
    vi.mocked(tauri.onFileTranscribeProgress).mockResolvedValue(() => {})
    vi.mocked(tauri.onSpeakerModelsProgress).mockResolvedValue(() => {})
    vi.mocked(tauri.speakerModelsStatus).mockResolvedValue({
      installed: false,
      downloading: false,
      total_bytes: 0,
    })
    vi.mocked(tauri.speakerVoices).mockResolvedValue([])
    vi.mocked(tauri.listLocalModels).mockResolvedValue([])
    vi.mocked(tauri.minutesTemplates).mockResolvedValue([])
    vi.mocked(tauri.meetingSave).mockResolvedValue()
    vi.mocked(tauri.meetingDelete).mockResolvedValue()
    vi.mocked(tauri.audioSource).mockImplementation((path) => path)
    vi.mocked(tauri.meetingsList).mockResolvedValue([
      { id: 'm-1', started_at: 1_700_000_000_000, preview: 'budget talk', has_minutes: false },
    ])
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript: 'meeting.speakerLabel 1  01:05\nthe budget',
      notes: '',
      minutes: '',
      names: {},
      title: 'Budget',
      duration_s: 754,
    })
  })
  afterEach(cleanup)

  it('carries its name and length, and takes a new name', async () => {
    vi.mocked(tauri.meetingAudio).mockResolvedValue(null)
    render(<MeetingCard />)
    fireEvent.click(await screen.findByText('budget talk'))
    const title = await screen.findByLabelText<HTMLInputElement>('meeting.titlePlaceholder')
    expect(title.value).toBe('Budget')
    expect(screen.getByText('12:34')).toBeTruthy()
    fireEvent.change(title, { target: { value: 'Budget review' } })
    fireEvent.blur(title)
    await waitFor(() =>
      expect(vi.mocked(tauri.meetingSave).mock.calls.slice(-1)[0]?.[0].title).toBe('Budget review'),
    )
  })

  it('plays from the moment a time in the text names, when its sound is kept', async () => {
    vi.mocked(tauri.meetingAudio).mockResolvedValue('/data/meetings/m-1.wav')
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const { container } = render(<MeetingCard />)
    fireEvent.click(await screen.findByText('budget talk'))
    fireEvent.click(await screen.findByRole('button', { name: '01:05' }))
    expect(container.querySelector('audio')?.currentTime).toBe(65)
    expect(play).toHaveBeenCalled()
    play.mockRestore()
  })

  it('moves to the moment of the words that are clicked, without starting to play', async () => {
    vi.mocked(tauri.meetingAudio).mockResolvedValue('/data/meetings/m-1.wav')
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const { container } = render(<MeetingCard />)
    fireEvent.click(await screen.findByText('budget talk'))
    await screen.findByRole('button', { name: 'meeting.play' })
    fireEvent.click(screen.getByText('the budget'))
    expect(container.querySelector('audio')?.currentTime).toBe(65)
    expect(play).not.toHaveBeenCalled()
    play.mockRestore()
  })

  it('greys the words the sound has not reached yet', async () => {
    vi.mocked(tauri.meetingAudio).mockResolvedValue('/data/meetings/m-1.wav')
    vi.mocked(tauri.meetingGet).mockResolvedValue({
      id: 'm-1',
      started_at: 1_700_000_000_000,
      transcript:
        'meeting.speakerLabel 1  00:00\nhello\n\nmeeting.speakerLabel 2  01:05\nthe budget',
      notes: '',
      minutes: '',
      names: {},
    })
    const { container } = render(<MeetingCard />)
    fireEvent.click(await screen.findByText('budget talk'))
    await screen.findByRole('button', { name: 'meeting.play' })
    const later = () => screen.getByText('the budget').className
    expect(later()).not.toContain('text-text-tertiary')
    const audio = container.querySelector('audio') as HTMLAudioElement
    audio.currentTime = 10
    fireEvent.timeUpdate(audio)
    expect(later()).toContain('text-text-tertiary')
    expect(screen.getByText('hello').className).not.toContain('text-text-tertiary')
    audio.currentTime = 70
    fireEvent.timeUpdate(audio)
    expect(later()).not.toContain('text-text-tertiary')
  })

  it('is deleted from the menu, which leads back to the list', async () => {
    vi.mocked(tauri.meetingAudio).mockResolvedValue(null)
    render(<MeetingCard />)
    fireEvent.click(await screen.findByText('budget talk'))
    fireEvent.click(await screen.findByRole('button', { name: 'meeting.more' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'meeting.deleteThis' }))
    await screen.findByRole('button', { name: 'meeting.record' })
    // Gone from the list until undone.
    expect(screen.queryByText('budget talk')).toBeNull()
    expect(undoables[0].text).toBe('meeting.deleted Budget')
    act(() => undoables[0].undo())
    await screen.findByText('budget talk')
    expect(tauri.meetingDelete).not.toHaveBeenCalled()
  })
})
