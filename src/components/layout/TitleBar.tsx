import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Minus, Square, X, Settings, FolderOpen, ChevronDown, ExternalLink, type AppIcon } from '@/components/icons'
import { useI18n } from '../../i18n'

export interface TitleBarTab {
  id: string
  /** visible text */
  label: string
  /** shown before the label (decorative: the label names the tab) */
  icon?: AppIcon
  /** tooltip title (kept stable for tests and screen readers) */
  title: string
  tip?: string
}

interface TitleBarProps {
  /** shown centred when there are no tabs (detached windows) */
  title: string
  onSettings?: () => void
  settingsActive?: boolean
  tabs?: TitleBarTab[]
  activeTab?: string
  onTabChange?: (id: string) => void
  /** right-click on a tab offers to open that panel in a new window */
  onTabOpenWindow?: (id: string) => void
  /** repository switcher: its label, and where a menu of recent folders may open */
  repoLabel?: string
  onRepoClick?: (anchor: { x: number; y: number }) => void
}

// grows with the IDE text size, like the tab labels it holds
const BAR_HEIGHT = 'calc(13px * var(--ui-text-scale, 1) + 20px)'

export function TitleBar({ title, onSettings, settingsActive, tabs, activeTab, onTabChange, onTabOpenWindow, repoLabel, onRepoClick }: TitleBarProps) {
  const dragRegion = { WebkitAppRegion: 'drag' } as React.CSSProperties
  const noDragRegion = { WebkitAppRegion: 'no-drag' } as React.CSSProperties
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const t = useI18n()

  // the active mark is ONE element that slides from tab to tab (underline, or the pill in
  // the bento dock): measured from the active button, and again when the tabs change size
  const navRef = useRef<HTMLElement | null>(null)
  const [mark, setMark] = useState<{ left: number; width: number; slide: boolean } | null>(null)
  const tabCount = tabs?.length ?? 0
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const measure = () => {
      const btn = nav.querySelector<HTMLElement>('button[aria-current="page"]')
      if (!btn) { setMark(null); return }
      // slides only from a tab to another: the first time (or back from Settings) it fades in place
      setMark(prev => ({ left: btn.offsetLeft, width: btn.offsetWidth, slide: prev !== null }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(nav)
    nav.querySelectorAll('button').forEach(b => ro.observe(b))
    return () => ro.disconnect()
  }, [activeTab, tabCount])

  useEffect(() => {
    if (!tabMenu) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setTabMenu(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tabMenu])

  return (
    <div data-bento="titlebar" style={{
      position: 'relative',
      zIndex: 300, // above modal overlays (200): window controls stay clickable
      display: 'flex', alignItems: 'stretch', gap: '4px',
      height: BAR_HEIGHT, flexShrink: 0, background: 'var(--bg-titlebar)',
      borderBottom: '1px solid var(--border-color)',
      userSelect: 'none', ...dragRegion,
      padding: '0 0 0 8px'
    }}>
      {/* settings + repository on the left, the panel tabs centred on the row, the window
          controls on the right: the two sides share the free space evenly (flex 1 1 0), so the
          tabs sit in the middle of the bar whatever the length of the repository name */}
      <div data-bento="titlebar-start" style={{ display: 'flex', alignItems: 'stretch', gap: '4px', flex: '1 1 0', minWidth: 0 }}>
      {onSettings && (
        <button
          onClick={onSettings}
          title={t('settings')} data-tip-desc={t('open the IDE settings panel')}
          data-tip={t('settings')}
          style={{
            ...noDragRegion, alignSelf: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: 'calc(13px * var(--icon-zoom, 1) + 10px)', height: 'calc(13px * var(--icon-zoom, 1) + 10px)',
            padding: 0, border: 'none', borderRadius: 'var(--radius-sm)', flexShrink: 0,
            background: settingsActive ? 'var(--accent-bg)' : 'transparent',
            color: settingsActive ? 'var(--accent-color)' : 'var(--text-secondary)',
            cursor: 'pointer', transition: 'background 0.15s ease'
          }}
          onMouseEnter={(e) => { if (!settingsActive) e.currentTarget.style.background = 'var(--bg-hover)' }}
          onMouseLeave={(e) => { if (!settingsActive) e.currentTarget.style.background = 'transparent' }}
        >
          <Settings size={13} strokeWidth={1.5} />
        </button>
      )}

      {onRepoClick && (
        <button
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            onRepoClick({ x: r.left, y: r.bottom + 4 })
          }}
          title={repoLabel} data-tip-desc={t('switch to a recent repository or open another folder')}
          data-bento="repo-switch"
          style={{
            ...noDragRegion, alignSelf: 'center', display: 'flex', alignItems: 'center', gap: '6px',
            maxWidth: '220px', minWidth: 0, flexShrink: 1, padding: '4px 10px',
            border: 'none', borderRadius: 'var(--radius-sm)', background: 'var(--bg-input)',
            color: 'var(--text-primary)', cursor: 'pointer',
            fontFamily: 'var(--font-mono)', fontSize: 'calc(12px * var(--ui-text-scale, 1))', fontWeight: 700
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-hover)' }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--bg-input)' }}
        >
          <FolderOpen size={13} style={{ color: 'var(--accent-color)', flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{repoLabel}</span>
          <ChevronDown size={11} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
        </button>
      )}
      </div>

      {tabs ? (
        <>
          <nav ref={navRef} data-bento="tabs" aria-label={t('panels')} style={{ ...noDragRegion, position: 'relative', display: 'flex', alignItems: 'stretch', gap: '2px', flex: '0 1 auto', minWidth: 0, overflowX: 'auto', scrollbarWidth: 'none' }}>
            {tabs.map(tab => {
              const active = tab.id === activeTab
              return (
                <button
                  key={tab.id}
                  onClick={() => onTabChange?.(tab.id)}
                  onContextMenu={onTabOpenWindow ? (e) => { e.preventDefault(); setTabMenu({ id: tab.id, x: e.clientX, y: e.clientY }) } : undefined}
                  title={tab.title} data-tip-desc={tab.tip}
                  aria-current={active ? 'page' : undefined}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '6px', padding: '0 14px', flexShrink: 0,
                    border: 'none', borderTop: '2px solid transparent',
                    borderBottom: '2px solid transparent', position: 'relative', zIndex: 1,
                    background: 'transparent', cursor: 'pointer', whiteSpace: 'nowrap',
                    color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                    fontFamily: 'var(--font-mono)', fontSize: 'calc(12px * var(--ui-text-scale, 1))',
                    fontWeight: active ? 700 : 600, transition: 'color .15s ease, border-color .15s ease'
                  }}
                  onMouseEnter={(e) => { if (!active) e.currentTarget.style.color = 'var(--text-secondary)' }}
                  onMouseLeave={(e) => { if (!active) e.currentTarget.style.color = 'var(--text-muted)' }}
                >
                  {tab.icon && <tab.icon size={13} style={{ flexShrink: 0, color: active ? 'var(--accent-color)' : undefined }} />}
                  {tab.label}
                </button>
              )
            })}
            {/* the active mark: the primary color, or the logo gradient with the Ideal style */}
            {mark && (
              <span aria-hidden="true" data-bento="tab-mark" className={mark.slide ? undefined : 'motion-appear'} style={{
                position: 'absolute', left: 0, bottom: 0, height: '2px', zIndex: 0, pointerEvents: 'none',
                width: `${mark.width}px`, transform: `translateX(${mark.left}px)`,
                background: 'var(--accent-line, var(--accent-color))',
                transition: mark.slide ? 'transform var(--motion-base) var(--motion-ease), width var(--motion-base) var(--motion-ease)' : 'none'
              }} />
            )}
          </nav>
          {tabMenu && onTabOpenWindow && (
            <>
              {/* no-drag: over the title bar a drag region would swallow the click that closes the menu */}
              <div style={{ position: 'fixed', inset: 0, zIndex: 1, ...noDragRegion }} onClick={() => setTabMenu(null)} onContextMenu={(e) => { e.preventDefault(); setTabMenu(null) }} />
              <div role="menu" aria-label={t('panel menu')} style={{
                ...noDragRegion, position: 'fixed', zIndex: 2, top: tabMenu.y + 2,
                left: Math.max(8, Math.min(tabMenu.x, window.innerWidth - 240)),
                minWidth: '200px', padding: '4px', background: 'var(--bg-card)', border: '1px solid var(--border-color)',
                borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-lg)', animation: 'menuIn var(--motion-fast) var(--motion-ease)'
              }}>
                <button role="menuitem" autoFocus
                  onClick={() => { const id = tabMenu.id; setTabMenu(null); onTabOpenWindow(id) }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '6px 10px',
                    background: 'none', border: 'none', borderRadius: 'var(--radius-sm)', cursor: 'pointer',
                    color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: 'calc(11.5px * var(--ui-text-scale, 1))', textAlign: 'left'
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-hover)' }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'none' }}>
                  <ExternalLink size={13} style={{ color: 'var(--accent-color)', flexShrink: 0 }} />
                  {t('open in a new window')}
                </button>
              </div>
            </>
          )}
        </>
      ) : (
        <span style={{
          position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
          fontSize: 'calc(11px * var(--ui-text-scale, 1))', fontWeight: 600,
          fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)', letterSpacing: '0.5px',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          maxWidth: '55%'
        }}>
          {title}
        </span>
      )}

      {/* the free space on this side stays a drag region: only the controls are no-drag */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', flex: '1 1 0', marginLeft: 'auto' }}>
      <div data-bento="winctl" style={{ display: 'flex', flexShrink: 0, ...noDragRegion }}>
        <WinBtn onClick={() => window.electronAPI.window.minimize()} title={t('minimize')} tipDesc={t('minimize the window to the taskbar')}>
          <Minus size={13} strokeWidth={1.5} style={{ zoom: 1 }} />
        </WinBtn>
        <WinBtn onClick={() => window.electronAPI.window.maximize()} title={t('maximize')} tipDesc={t('maximize or restore the window size')}>
          <Square size={11} strokeWidth={1.5} style={{ zoom: 1 }} />
        </WinBtn>
        <WinBtn onClick={() => window.electronAPI.window.close()} isClose title={t('close')} tipDesc={t('close the window and quit the app')}>
          <X size={13} strokeWidth={1.5} style={{ zoom: 1 }} />
        </WinBtn>
      </div>
      </div>
    </div>
  )
}

// window controls keep the native size whatever the icon-size setting (zoom: 1 above)
function WinBtn({ children, onClick, isClose, title, tipDesc }: {
  children: React.ReactNode
  onClick: () => void
  isClose?: boolean
  title?: string
  tipDesc?: string
}) {
  return (
    <button onClick={onClick} title={title} data-tip-desc={tipDesc} data-bento="winbtn" style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      width: '46px', height: '100%', border: 'none',
      background: 'transparent', color: 'var(--text-muted)',
      cursor: 'pointer', transition: 'background 0.15s ease, color 0.15s ease'
    }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = isClose ? '#e81123' : 'var(--bg-hover)'
        e.currentTarget.style.color = isClose ? '#fff' : 'var(--text-primary)'
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = 'transparent'
        e.currentTarget.style.color = 'var(--text-muted)'
      }}
    >
      {children}
    </button>
  )
}
