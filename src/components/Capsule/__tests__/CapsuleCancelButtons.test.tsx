import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CapsuleRecording } from '../CapsuleRecording'
import { CapsuleProcessing } from '../CapsuleProcessing'
import { abortRecording } from '../../../lib/tauri'
import { useAppStore } from '../../../stores/appStore'

vi.mock('framer-motion', () => ({
  motion: new Proxy(
    {},
    {
      get:
        (_target, tag: string) =>
        ({ children, ...props }: React.HTMLAttributes<HTMLElement>) =>
          React.createElement(tag, props, children),
    },
  ),
  useReducedMotion: () => true,
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('../../../lib/tauri', () => ({
  abortRecording: vi.fn().mockResolvedValue(undefined),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Recording capsule words', () => {
  it('shows the newest words said while recording', () => {
    useAppStore.setState({ partialTranscript: '', pipelineState: 'recording' })
    const { rerender } = render(<CapsuleRecording />)
    expect(document.querySelector('[aria-live]')).toBeNull()
    useAppStore.setState({ partialTranscript: 'x'.repeat(100) + 'the newest words' })
    rerender(<CapsuleRecording />)
    const line = document.querySelector('[aria-live]')
    expect(line?.textContent?.endsWith('the newest words')).toBe(true)
    expect(line?.textContent?.length).toBe(80)
    // One row with the controls, cut without an ellipsis.
    expect(line?.parentElement?.querySelector('button[aria-label]')).not.toBeNull()
    expect(line?.className).not.toContain('truncate')
    // Switched off, a streaming service's words are not shown either.
    useAppStore.setState({
      config: { ...useAppStore.getState().config, dictation_live_text: false },
    })
    rerender(<CapsuleRecording />)
    expect(document.querySelector('[aria-live]')).toBeNull()
    useAppStore.setState({
      partialTranscript: '',
      pipelineState: 'idle',
      config: { ...useAppStore.getState().config, dictation_live_text: true },
    })
  })
})

describe('Recording capsule width', () => {
  it('tells how wide the capsule must be for all the words shown', () => {
    // The row is 180 wide, its words line 55 with 8 of padding, and the words 50.4.
    const offset = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.tagName === 'BDI' ? 50.4 : 180
      })
    const client = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.tagName === 'P' ? 55 : 0
      })
    const onWidth = vi.fn()
    useAppStore.setState({ partialTranscript: 'hello there', pipelineState: 'recording' })
    render(<CapsuleRecording onWidth={onWidth} />)
    expect(onWidth).toHaveBeenLastCalledWith(184)
    offset.mockRestore()
    client.mockRestore()
    useAppStore.setState({ partialTranscript: '', pipelineState: 'idle' })
  })
})

describe('Capsule cancel buttons', () => {
  it('does not let recording cancel pointer events reach the capsule shell', () => {
    const onPointerDown = vi.fn()
    const onPointerUp = vi.fn()

    render(
      <div onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
        <CapsuleRecording />
      </div>,
    )

    const button = screen.getByRole('button', { name: 'capsule.cancelRecording' })
    fireEvent.pointerDown(button)
    fireEvent.pointerUp(button)
    fireEvent.click(button)

    expect(onPointerDown).not.toHaveBeenCalled()
    expect(onPointerUp).not.toHaveBeenCalled()
    expect(abortRecording).toHaveBeenCalledTimes(1)
  })

  it('does not let processing cancel pointer events reach the capsule shell', () => {
    const onPointerDown = vi.fn()
    const onPointerUp = vi.fn()

    render(
      <div onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
        <CapsuleProcessing />
      </div>,
    )

    const button = screen.getByRole('button', { name: 'capsule.cancelProcessing' })
    fireEvent.pointerDown(button)
    fireEvent.pointerUp(button)
    fireEvent.click(button)

    expect(onPointerDown).not.toHaveBeenCalled()
    expect(onPointerUp).not.toHaveBeenCalled()
    expect(abortRecording).toHaveBeenCalledTimes(1)
  })

  it('shows a microphone that hears nothing at all in place of the wave, until the dictation ends', () => {
    useAppStore.getState().setPipelineState('recording')
    useAppStore.getState().setMicSilent(true)
    render(<CapsuleRecording />)
    expect(screen.getByRole('alert').getAttribute('aria-label')).toBe('capsule.errors.micSilent')
    useAppStore.getState().setPipelineState('idle')
    expect(useAppStore.getState().micSilent).toBe(false)
  })
})
