import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

// JS side of styles/motion.css: the same durations, and the same «off» (setting or
// prefers-reduced-motion) for the few animations that need a timer.

export type MotionToken = 'fast' | 'base' | 'slow'

export function motionEnabled(): boolean {
  if (typeof document === 'undefined') return false
  if (document.documentElement.dataset.motion === 'off') return false
  return !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
}

/** the duration of a motion token in ms, 0 when animations are off */
export function motionMs(token: MotionToken): number {
  if (!motionEnabled()) return 0
  const raw = getComputedStyle(document.documentElement).getPropertyValue(`--motion-${token}`).trim()
  const n = parseFloat(raw)
  if (!Number.isFinite(n)) return 0
  return raw.endsWith('ms') ? n : raw.endsWith('s') ? n * 1000 : n
}

/**
 * Runs a change that repaints the whole window (theme, palette, layout) inside a View
 * Transition, so the old look cross-fades into the new one. Without the API, or with
 * animations off, the change simply happens.
 *
 * Two things keep the switch instant:
 * - the update callback must not wait for a frame: while it is pending Chromium pauses
 *   rendering, so a requestAnimationFrame there only fires when the browser gives up on
 *   the transition (4 s later). flushSync already commits the render and runs its effects
 *   (attributes, CSS variables, Monaco themes), so the new state is ready when it returns.
 * - during the swap every hover/selection transition is suspended (html[data-theme-swap],
 *   styles/motion.css): otherwise hundreds of buttons would each start their own colour
 *   fade on top of the cross-fade.
 */
export function withViewTransition(update: () => void): void {
  const root = document.documentElement
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void> | void) => { finished: Promise<void> } }
  root.setAttribute('data-theme-swap', '')
  const done = () => root.removeAttribute('data-theme-swap')
  if (!doc.startViewTransition || !motionEnabled()) {
    try { flushSync(update) } finally {
      // one frame with transitions off, so the new colours are painted directly
      requestAnimationFrame(() => requestAnimationFrame(done))
    }
    return
  }
  try {
    const vt = doc.startViewTransition(() => { flushSync(update) })
    vt.finished.then(done, done)
  } catch {
    try { flushSync(update) } finally { done() }
  }
}

/**
 * Keeps something mounted while it animates out: `mounted` stays true for one exit
 * duration after `open` turns false, `leaving` is true during that time.
 */
export function usePresence(open: boolean, token: MotionToken = 'fast'): { mounted: boolean; leaving: boolean } {
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) { setMounted(true); return }
    const ms = motionMs(token)
    if (!ms) { setMounted(false); return }
    const id = window.setTimeout(() => setMounted(false), ms)
    return () => window.clearTimeout(id)
  }, [open, token])
  return { mounted: open || mounted, leaving: !open && mounted }
}
