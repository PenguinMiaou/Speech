import { describe, expect, it } from 'vitest'
import { getCapsuleShellSize } from '../index'

describe('capsule size', () => {
  it('is only as wide as its contents while recording', () => {
    expect(getCapsuleShellSize('recording', false).width).toBe(126)
  })

  it('makes room for the language chip when translating', () => {
    expect(getCapsuleShellSize('recording', true).width).toBe(184)
  })
  it('makes room for the words said while recording', () => {
    expect(getCapsuleShellSize('recording', false, true)).toEqual({ width: 340, height: 60 })
    expect(getCapsuleShellSize('transcribing', false, true).height).toBe(36)
  })
})
