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
 */
export function withViewTransition(update: () => void): void {
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void> | void) => unknown }
  if (!doc.startViewTransition || !motionEnabled()) { update(); return }
  doc.startViewTransition(async () => {
    flushSync(update)
    // the attributes and CSS variables are applied by effects: let them run before the snapshot
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  })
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
