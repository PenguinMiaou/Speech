import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { motion, useReducedMotion } from 'framer-motion'
import { MicOff, X } from 'lucide-react'
import { shownWords, useAppStore } from '../../stores/appStore'
import { abortRecording } from '../../lib/tauri'
import { Waveform } from './Waveform'
import { DurationTimer } from './DurationTimer'
import { TranslateTargetChip } from './TranslateTargetChip'

interface Props {
  /** Told how wide the capsule must be to show all the words, so that it grows with them. */
  onWidth?: (width: number) => void
  /** The words no longer fit: their start fades out. */
  faded?: boolean
}

/** The words line's padding on its two sides, in pixels (`px-1`). */
const WORDS_PADDING = 8

export function CapsuleRecording({ onWidth, faded = false }: Props) {
  const { t } = useTranslation()
  const reduced = useReducedMotion()
  const micSilent = useAppStore((s) => s.micSilent)
  const said = useAppStore(shownWords)
  const rowRef = useRef<HTMLDivElement>(null)
  const lineRef = useRef<HTMLParagraphElement>(null)
  const wordsRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const [row, line, words] = [rowRef.current, lineRef.current, wordsRef.current]
    if (!row || !line || !words || !onWidth) return
    // The row less the room its words line has, plus the words: measured, as the
    // wordmark's font and the language chip change the room the controls take.
    onWidth(Math.ceil(row.offsetWidth - (line.clientWidth - WORDS_PADDING) + words.offsetWidth))
  }, [said, onWidth])

  const handleCancel = async (e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      await abortRecording()
    } catch (err) {
      console.error('Failed to abort recording:', err)
    }
  }

  const stopPointerPropagation = (e: React.PointerEvent) => {
    e.stopPropagation()
  }

  const controls = (
    <motion.div ref={rowRef} className="relative z-10 flex items-center gap-1.5 h-9 pl-3 pr-2">
      {/* The S of the wordmark, with a slow metallic sheen */}
      <span
        aria-hidden="true"
        className={`capsule-mark flex-shrink-0${reduced ? ' capsule-mark-still' : ''}`}
      >
        S
      </span>
      {micSilent ? (
        <span
          role="alert"
          aria-label={t('capsule.errors.micSilent')}
          title={t('capsule.errors.micSilent')}
          className="flex flex-1 items-center justify-center text-red-400"
        >
          <MicOff size={14} />
        </span>
      ) : (
        <Waveform bars={said ? 5 : undefined} maxHeight={said ? 12 : undefined} />
      )}
      {said && (
        // The newest words in the row: the line is cut at its start, which fades out once
        // the words no longer fit, so what was just said stays in view.
        <p
          ref={lineRef}
          aria-live="polite"
          className="min-w-0 flex-1 overflow-hidden whitespace-nowrap px-1 text-left text-[12.5px] text-white/90 [direction:rtl]"
          style={
            faded
              ? {
                  maskImage: 'linear-gradient(to right, transparent, #000 24px)',
                  WebkitMaskImage: 'linear-gradient(to right, transparent, #000 24px)',
                }
              : undefined
          }
        >
          <bdi ref={wordsRef}>{said.slice(-80)}</bdi>
        </p>
      )}
      <TranslateTargetChip />
      <DurationTimer />
      <button
        onPointerDown={stopPointerPropagation}
        onPointerUp={stopPointerPropagation}
        onClick={handleCancel}
        aria-label={t('capsule.cancelRecording')}
        title={t('capsule.cancelRecording')}
        className="flex-shrink-0 -ml-1 p-1 rounded-full text-white/70 hover:text-white hover:bg-white/15 transition-colors bg-transparent border-none cursor-pointer"
      >
        <X size={12} />
      </button>
    </motion.div>
  )
  return controls
}
