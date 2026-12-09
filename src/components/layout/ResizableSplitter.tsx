import { useState, useCallback, useRef, useEffect, useLayoutEffect, ReactNode } from 'react'
import { dragSplitSize } from './splitter-math'
import { motionMs } from '../../utils/motion'

interface ResizableSplitterProps {
  direction: 'horizontal' | 'vertical'
  defaultSize: number
  minSize?: number
  maxSize?: number
  collapsed?: boolean
  /** opt-in: dragging the first pane below `collapseAt` asks the caller to collapse it */
  onCollapse?: () => void
  /** raw size in px below which the drag snaps closed (default minSize / 2) */
  collapseAt?: number
  /** horizontal only: the sized pane (children[0]) sits on the right, and dragging left grows it */
  reverse?: boolean
  /** pins the second pane to this many px and lets the first take the rest (no drag handle);
   * the panes stay mounted, so the normal split comes back as soon as it is cleared */
  secondPaneSize?: number
  /** Settings › Theme › Layout «bento»: panes become tiles and the handle becomes the gap
   * between them (false where the panel styles its own panes, e.g. the SQL workbench) */
  bento?: boolean
  children: [ReactNode, ReactNode]
}

export function ResizableSplitter({
  direction,
  defaultSize,
  minSize = 100,
  maxSize,
  collapsed = false,
  onCollapse,
  collapseAt,
  reverse = false,
  secondPaneSize,
  bento = true,
  children
}: ResizableSplitterProps) {
  const tag = (role: string) => (bento ? { 'data-bento': role } : {})
  const flip = reverse && direction === 'horizontal'
  const [size, setSize] = useState(defaultSize)
  const [isDragging, setIsDragging] = useState(false)
  const [isHovered, setIsHovered] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const startPosRef = useRef(0)
  const startSizeRef = useRef(0)
  const sizeRef = useRef(size)
  sizeRef.current = size

  // A caller may intentionally change the preferred split for a different
  // workspace mode (for example, results versus a visual diagram).
  useEffect(() => {
    sizeRef.current = defaultSize
    setSize(defaultSize)
  }, [defaultSize])

  const clampSize = useCallback((containerSize: number) => {
    let s = sizeRef.current
    const effectiveMax = maxSize ?? containerSize - 40
    s = Math.max(minSize, Math.min(effectiveMax, s))
    s = Math.max(40, Math.min(containerSize - 40, s))
    setSize(s)
  }, [minSize, maxSize])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new ResizeObserver(() => {
      const containerSize = direction === 'horizontal'
        ? el.getBoundingClientRect().width
        : el.getBoundingClientRect().height
      if (containerSize > 0) clampSize(containerSize)
    })

    observer.observe(el)
    return () => observer.disconnect()
  }, [direction, clampSize])

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setIsDragging(true)
    startPosRef.current = direction === 'horizontal' ? e.clientX : e.clientY
    startSizeRef.current = sizeRef.current
  }, [direction])

  useEffect(() => {
    if (!isDragging) return
    // a mousemove can arrive before the collapsed prop removes these listeners
    let snapped = false

    const handleMouseMove = (e: MouseEvent) => {
      if (snapped) return
      const currentPos = direction === 'horizontal' ? e.clientX : e.clientY
      // on the right the pane grows towards the left
      const delta = (currentPos - startPosRef.current) * (flip ? -1 : 1)

      const containerSize = containerRef.current
        ? (direction === 'horizontal'
          ? containerRef.current.getBoundingClientRect().width
          : containerRef.current.getBoundingClientRect().height)
        : 800

      const next = dragSplitSize(startSizeRef.current + delta, {
        minSize, maxSize, containerSize, collapseAt, collapsible: !!onCollapse
      })
      if (next.collapse) {
        // reopening restores the width the pane had before this drag
        snapped = true
        sizeRef.current = startSizeRef.current
        setSize(startSizeRef.current)
        setIsDragging(false)
        // the handle unmounts, so onMouseLeave would never clear the hover
        setIsHovered(false)
        onCollapse?.()
        return
      }
      setSize(next.size)
    }

    const handleMouseUp = () => setIsDragging(false)

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isDragging, direction, minSize, maxSize, collapseAt, onCollapse, flip])

  // Collapsing / reopening glides the first pane to 0 and back (styles/motion.css durations):
  // 'start' paints it at 0 for one frame, then 'opening' grows it with a transition.
  // Its content keeps its width meanwhile (data-motion-pane), so nothing reflows while it moves.
  const [phase, setPhase] = useState<'open' | 'closing' | 'closed' | 'start' | 'opening'>(collapsed ? 'closed' : 'open')
  const mountedRef = useRef(false)
  useLayoutEffect(() => {
    if (!mountedRef.current) { mountedRef.current = true; return }
    const ms = secondPaneSize === undefined ? motionMs('base') : 0
    if (!ms) { setPhase(collapsed ? 'closed' : 'open'); return }
    let timer = 0
    let frame = 0
    if (collapsed) {
      setPhase('closing')
      timer = window.setTimeout(() => setPhase('closed'), ms)
    } else {
      setPhase('start')
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          setPhase('opening')
          timer = window.setTimeout(() => setPhase('open'), ms)
        })
      })
    }
    return () => { window.clearTimeout(timer); cancelAnimationFrame(frame) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed])

  const isH = direction === 'horizontal'
  const pinned = secondPaneSize !== undefined && !collapsed
  const sizing = phase === 'closing' || phase === 'start' || phase === 'opening'
  const atZero = phase === 'closing' || phase === 'start' || phase === 'closed'

  return (
    <div
      ref={containerRef}
      {...tag('split')}
      style={{
        display: 'flex',
        flexDirection: isH ? (flip ? 'row-reverse' : 'row') : 'column',
        height: '100%', width: '100%', overflow: 'hidden'
      }}
    >
      <div {...tag('pane')}
        data-motion-pane={sizing ? (isH ? 'h' : 'v') : undefined}
        style={{
          [isH ? 'width' : 'height']: atZero ? '0px' : pinned ? 'auto' : `${size}px`,
          ...(pinned ? { flex: 1 } : {}),
          overflow: 'hidden', flexShrink: pinned ? 1 : 0,
          minWidth: 0, minHeight: 0,
          display: phase === 'closed' ? 'none' : 'flex',
          flexDirection: 'column',
          // a pane on the right keeps its content against the splitter while it slides
          ...(sizing && flip ? { alignItems: 'flex-end' } : {}),
          ...(sizing ? {
            ['--motion-pane-size' as string]: `${size}px`,
            opacity: atZero ? 0.4 : 1,
            transition: phase === 'start' ? 'none'
              : `${isH ? 'width' : 'height'} var(--motion-base) var(--motion-ease), opacity var(--motion-base) var(--motion-ease)`
          } : {})
        }}>
        {children[0]}
      </div>

      {phase !== 'closed' && (
        <div
          // pinned: keeps the gap and the line, but there is nothing to drag
          aria-hidden={pinned || undefined}
          {...tag('splitter')}
          onMouseDown={handleMouseDown}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          style={{
            [isH ? 'width' : 'height']: '5px',
            cursor: isH ? 'col-resize' : 'row-resize',
            pointerEvents: pinned || collapsed ? 'none' : undefined,
            flexShrink: 0, position: 'relative', zIndex: 10,
            display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}
        >
          <div style={{
            [isH ? 'width' : 'height']: '1px',
            [isH ? 'height' : 'width']: '100%',
            background: isDragging ? 'var(--accent-color)'
              : isHovered ? 'var(--text-muted)' : 'var(--border-color)',
            transition: 'background 0.15s ease'
          }} />
        </div>
      )}

      <div {...tag('pane')} style={{
        ...(pinned ? { [isH ? 'width' : 'height']: `${secondPaneSize}px`, flexShrink: 0 } : { flex: 1 }),
        overflow: 'hidden', minWidth: 0, minHeight: 0,
        display: 'flex', flexDirection: 'column'
      }}>
        {children[1]}
      </div>
    </div>
  )
}
