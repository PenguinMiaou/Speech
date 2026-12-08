import { useEffect, useRef } from 'react'
import { shownWords, useAppStore, type PipelineState } from '../stores/appStore'

interface CapsuleSize {
  width: number
  height: number
}

interface PhysicalPoint {
  x: number
  y: number
}

interface PhysicalDimensions {
  width: number
  height: number
}

export interface CapsuleWorkArea {
  position: PhysicalPoint
  size: PhysicalDimensions
}

export interface CapsuleMonitorBounds {
  position: PhysicalPoint
  size: PhysicalDimensions
}

export interface CapsulePlacementMonitor {
  scaleFactor: number
  workArea: CapsuleWorkArea
}

export interface CapsuleMonitorGeometry extends CapsuleMonitorBounds, CapsulePlacementMonitor {}

export interface CapsuleWindowRect extends PhysicalPoint, PhysicalDimensions {}

export function getCapsuleResizePosition(
  previous: CapsuleWindowRect,
  logicalSize: CapsuleSize,
  scaleFactor: number,
): PhysicalPoint {
  return {
    x: Math.round(previous.x + (previous.width - logicalSize.width * scaleFactor) / 2),
    y: Math.round(previous.y + (previous.height - logicalSize.height * scaleFactor) / 2),
  }
}

const CAPSULE_BOTTOM_MARGIN = 80

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

export function getCapsuleBottomCenterPosition(
  monitor: CapsulePlacementMonitor,
  logicalSize: CapsuleSize,
): PhysicalPoint {
  const physicalWidth = Math.round(logicalSize.width * monitor.scaleFactor)
  const physicalHeight = Math.round(logicalSize.height * monitor.scaleFactor)
  const margin = Math.round(CAPSULE_BOTTOM_MARGIN * monitor.scaleFactor)
  const { position, size } = monitor.workArea
  const centeredX = position.x + Math.round((size.width - physicalWidth) / 2)
  const bottomY = position.y + size.height - physicalHeight - margin

  return {
    x: clamp(centeredX, position.x, position.x + size.width - physicalWidth),
    y: clamp(bottomY, position.y, position.y + size.height - physicalHeight),
  }
}

export function isCapsuleVisibleOnAnyMonitor(
  capsule: CapsuleWindowRect,
  monitors: CapsuleMonitorBounds[],
): boolean {
  return monitors.some(({ position, size }) => {
    const right = position.x + size.width
    const bottom = position.y + size.height
    const capsuleRight = capsule.x + capsule.width
    const capsuleBottom = capsule.y + capsule.height

    return (
      capsule.x < right &&
      capsuleRight > position.x &&
      capsule.y < bottom &&
      capsuleBottom > position.y
    )
  })
}

export function getCapsuleRecoveryPosition(
  capsule: CapsuleWindowRect,
  monitors: CapsuleMonitorBounds[],
  recoveryMonitor: CapsulePlacementMonitor,
  logicalSize: CapsuleSize,
): PhysicalPoint | null {
  if (monitors.length === 0 || isCapsuleVisibleOnAnyMonitor(capsule, monitors)) {
    return null
  }

  return getCapsuleBottomCenterPosition(recoveryMonitor, logicalSize)
}

export interface CapsuleVisibilityInput {
  capsuleAutoHide: boolean
  contextMenuOpen: boolean
  translationTargetMenuOpen?: boolean
  capsuleExpanded: boolean
  hasError: boolean
  pipelineState: PipelineState
}

export function getCapsuleVisibility({
  capsuleAutoHide,
  contextMenuOpen,
  translationTargetMenuOpen = false,
  capsuleExpanded,
  hasError,
  pipelineState,
}: CapsuleVisibilityInput): boolean {
  return (
    !capsuleAutoHide ||
    contextMenuOpen ||
    translationTargetMenuOpen ||
    capsuleExpanded ||
    hasError ||
    pipelineState !== 'idle'
  )
}

export function getCapsuleFocusable(): boolean {
  return false
}

function getSizeForState(
  state: PipelineState,
  expanded: boolean,
  hasError: boolean,
  contextMenuOpen: boolean,
  translationTargetMenuOpen = false,
  live = false,
): CapsuleSize {
  if (translationTargetMenuOpen) return { width: 360, height: 180 }
  if (contextMenuOpen) return { width: 220, height: 220 }
  if (hasError) return { width: 200, height: 36 }
  if (expanded) return { width: 220, height: 90 }
  switch (state) {
    case 'idle':
      return { width: 36, height: 36 }
    case 'preparing':
      return { width: 180, height: 36 }
    case 'recording':
      // Longer, with the words said so far in the same row.
      return live ? { width: 340, height: 36 } : { width: 200, height: 36 }
    case 'transcribing':
    case 'polishing':
      return { width: 200, height: 36 }
    case 'outputting':
      return { width: 144, height: 36 }
    case 'ask_recording':
    case 'ask_thinking':
      return { width: 168, height: 36 }
    default:
      return { width: 36, height: 36 }
  }
}

/**
 * Fades the capsule out where it is, so that it goes away whole instead of being cut by
 * the window shrinking first. Resolves at once without animation support or with reduced
 * motion. The returned animation holds the capsule faded until it is cancelled.
 */
function fadeOut(): { done: Promise<void>; animation: Animation | null } {
  const root = document.body
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (typeof root.animate !== 'function' || reduced) {
    return { done: Promise.resolve(), animation: null }
  }
  const animation = root.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 200,
    easing: 'cubic-bezier(0.2, 0, 0, 1)',
    fill: 'forwards',
  })
  return {
    done: animation.finished.then(
      () => {},
      () => {},
    ),
    animation,
  }
}

export function useCapsuleResize() {
  const pipelineState = useAppStore((s) => s.pipelineState)
  const capsuleExpanded = useAppStore((s) => s.capsuleExpanded)
  const pipelineError = useAppStore((s) => s.pipelineError)
  const capsuleNotice = useAppStore((s) => s.capsuleNotice)
  const contextMenuOpen = useAppStore((s) => s.contextMenuOpen)
  const translationTargetMenuOpen = useAppStore((s) => s.translationTargetMenuOpen)
  const setContextMenuReady = useAppStore((s) => s.setContextMenuReady)
  const capsuleAutoHide = useAppStore((s) => s.config.capsule_auto_hide)
  // Only whether there are words to show changes the size, not each new word.
  const live = useAppStore((s) => shownWords(s) !== '')
  // Done is said for a moment after the text is typed, while the pipeline is at rest.
  const capsuleDone = useAppStore((s) => s.capsuleDone && s.pipelineState === 'idle')
  const initialized = useRef(false)
  const prevWindowSize = useRef<{ width: number; height: number } | null>(null)
  const shown = useRef(false)
  const fading = useRef<Animation | null>(null)
  const effectGeneration = useRef(0)

  // A notice is shown the way an error is: the capsule widens and stays visible.
  const hasError = pipelineError !== null || (capsuleNotice !== null && pipelineState === 'idle')

  useEffect(() => {
    const generation = ++effectGeneration.current
    let cancelled = false
    const isCurrent = () => !cancelled && effectGeneration.current === generation
    const size = getSizeForState(
      capsuleDone ? 'outputting' : pipelineState,
      capsuleExpanded,
      hasError,
      contextMenuOpen,
      translationTargetMenuOpen,
      live,
    )
    const windowWidth = size.width + 24
    const windowHeight = size.height + 24
    const shouldShow =
      capsuleDone ||
      getCapsuleVisibility({
        capsuleAutoHide,
        contextMenuOpen,
        translationTargetMenuOpen,
        capsuleExpanded,
        hasError,
        pipelineState,
      })

    import('@tauri-apps/api/window')
      .then(
        async ({
          getCurrentWindow,
          LogicalSize,
          PhysicalPosition,
          availableMonitors,
          currentMonitor,
          primaryMonitor,
          monitorFromPoint,
          Window,
        }) => {
          if (!isCurrent()) return

          const win = getCurrentWindow()
          const anchorMonitor = async () => {
            try {
              const main = await Window.getByLabel('main')
              if (main) {
                const [position, dimensions] = await Promise.all([
                  main.outerPosition(),
                  main.outerSize(),
                ])
                const monitor = await monitorFromPoint(
                  position.x + dimensions.width / 2,
                  position.y + dimensions.height / 2,
                )
                if (monitor) return monitor
              }
            } catch {
              /* fall back when the main window is absent or minimized */
            }
            return primaryMonitor().catch(() => null)
          }
          if (!isCurrent()) return
          await win.setFocusable(getCapsuleFocusable()).catch(() => {})
          if (!isCurrent()) return

          if (!initialized.current) {
            // First mount: position at bottom-center of screen, then show
            if (!isCurrent()) return
            await win.setSize(new LogicalSize(windowWidth, windowHeight)).catch(() => {})
            if (!isCurrent()) return

            try {
              const monitors = await availableMonitors()
              if (!isCurrent()) return

              let monitor = await anchorMonitor()
              if (!isCurrent()) return

              if (!monitor) {
                monitor = await currentMonitor().catch(() => null)
                if (!isCurrent()) return
              }
              monitor ??= monitors[0]

              if (monitor) {
                const position = getCapsuleBottomCenterPosition(monitor, {
                  width: windowWidth,
                  height: windowHeight,
                })
                if (!isCurrent()) return
                await win.setPosition(new PhysicalPosition(position.x, position.y)).catch(() => {})
                if (!isCurrent()) return
              }
            } catch {
              /* ignore – monitor info unavailable */
            }

            if (!isCurrent()) return
            if (shouldShow) {
              await win.show().catch(() => {})
            } else {
              await win.hide().catch(() => {})
            }
            shown.current = shouldShow
            if (!isCurrent()) return

            initialized.current = true
            if (!isCurrent()) return
            prevWindowSize.current = { width: windowWidth, height: windowHeight }
            return
          }

          if (!shouldShow && shown.current) {
            // Going away: fade out at the size it has, then hide, then resize unseen.
            const fade = fadeOut()
            fading.current = fade.animation
            await fade.done
            if (!isCurrent()) return
            await win.hide().catch(() => {})
            shown.current = false
            fading.current?.cancel()
            fading.current = null
            if (!isCurrent()) return
          }

          // Keep the center stable when the idle bubble expands into a recording bar.
          const prev = prevWindowSize.current
          if (prev) {
            const pos = await win.outerPosition().catch(() => null)
            if (!isCurrent()) return

            if (pos) {
              const monitor = await currentMonitor().catch(() => null)
              if (!isCurrent()) return

              let scale = monitor?.scaleFactor
              if (scale === undefined) {
                scale = await win.scaleFactor().catch(() => 1)
                if (!isCurrent()) return
              }

              const oldSize = await win.outerSize().catch(() => null)
              if (!isCurrent()) return

              const oldHeight = oldSize?.height ?? Math.round(prev.height * scale)
              const oldWidth = oldSize?.width ?? Math.round(prev.width * scale)
              const physicalWidth = Math.round(windowWidth * scale)
              const physicalHeight = Math.round(windowHeight * scale)
              let { x: newX, y: newY } = getCapsuleResizePosition(
                { ...pos, width: oldWidth, height: oldHeight },
                { width: windowWidth, height: windowHeight },
                scale,
              )

              if (
                pipelineState === 'preparing' ||
                pipelineState === 'recording' ||
                pipelineState === 'ask_recording' ||
                hasError
              ) {
                const anchor = await anchorMonitor()
                if (!isCurrent()) return
                if (
                  anchor &&
                  (!monitor ||
                    anchor.position.x !== monitor.position.x ||
                    anchor.position.y !== monitor.position.y)
                ) {
                  const centered = getCapsuleBottomCenterPosition(anchor, {
                    width: windowWidth,
                    height: windowHeight,
                  })
                  newX = centered.x
                  newY = centered.y
                }
              }

              if (!isCurrent()) return
              await win.setSize(new LogicalSize(windowWidth, windowHeight)).catch(() => {})
              if (!isCurrent()) return

              try {
                const monitors = await availableMonitors()
                if (!isCurrent()) return

                const proposedRect = {
                  x: newX,
                  y: newY,
                  width: physicalWidth,
                  height: physicalHeight,
                }
                if (monitors.length > 0) {
                  const recoveryMonitor =
                    (await primaryMonitor().catch(() => null)) ?? monitor ?? monitors[0]
                  if (!isCurrent()) return

                  const recovered = getCapsuleRecoveryPosition(
                    proposedRect,
                    monitors,
                    recoveryMonitor,
                    {
                      width: windowWidth,
                      height: windowHeight,
                    },
                  )
                  if (recovered) {
                    newX = recovered.x
                    newY = recovered.y
                  }
                }
              } catch {
                /* keep the previous position when monitor info is unavailable */
              }

              if (!isCurrent()) return
              await win.setPosition(new PhysicalPosition(newX, newY)).catch(() => {})
              if (!isCurrent()) return
            } else {
              if (!isCurrent()) return
              await win.setSize(new LogicalSize(windowWidth, windowHeight)).catch(() => {})
              if (!isCurrent()) return
            }
          } else {
            if (!isCurrent()) return
            await win.setSize(new LogicalSize(windowWidth, windowHeight)).catch(() => {})
            if (!isCurrent()) return
          }

          if (!isCurrent()) return
          prevWindowSize.current = { width: windowWidth, height: windowHeight }

          // Signal that the window has finished resizing for context menu
          if (contextMenuOpen) {
            if (!isCurrent()) return
            setContextMenuReady(true)
          }

          if (!isCurrent()) return
          if (shouldShow) {
            await win.show().catch(() => {})
          } else {
            await win.hide().catch(() => {})
          }
          shown.current = shouldShow
          if (!isCurrent()) return
        },
      )
      .catch(() => {})

    return () => {
      cancelled = true
      // A new state while fading out shows the capsule again as it is.
      fading.current?.cancel()
      fading.current = null
    }
  }, [
    pipelineState,
    capsuleDone,
    capsuleExpanded,
    hasError,
    contextMenuOpen,
    translationTargetMenuOpen,
    capsuleAutoHide,
    setContextMenuReady,
    live,
  ])

  return getSizeForState(
    capsuleDone ? 'outputting' : pipelineState,
    capsuleExpanded,
    hasError,
    contextMenuOpen,
    translationTargetMenuOpen,
    live,
  )
}
