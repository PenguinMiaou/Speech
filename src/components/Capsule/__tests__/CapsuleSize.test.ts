import { describe, expect, it } from 'vitest'
import { getCapsuleShellSize } from '../index'

describe('capsule size', () => {
  it('is only as wide as its contents while recording', () => {
    expect(getCapsuleShellSize('recording', false).width).toBe(126)
  })

  it('makes room for the language chip when translating', () => {
    expect(getCapsuleShellSize('recording', true).width).toBe(184)
  })
  it('grows longer with the words said while recording, up to a limit', () => {
    expect(getCapsuleShellSize('recording', false, true, 183)).toEqual({ width: 183, height: 36 })
    expect(getCapsuleShellSize('recording', false, true, 1000)).toEqual({ width: 340, height: 36 })
    // Before the words are measured it keeps the size it has without them.
    expect(getCapsuleShellSize('recording', true, true, 0).width).toBe(184)
    expect(getCapsuleShellSize('transcribing', false, true).height).toBe(36)
  })
})
