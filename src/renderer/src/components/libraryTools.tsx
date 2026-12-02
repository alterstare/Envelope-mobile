// Library tools from Halftone 모바일 (its components/libraryTools.tsx): pull
// the list down at the top = 새로고침 (on a later page: the previous page),
// up past the bottom = the next page; the round + at the bottom right
// (새로고침 · 작품 선택 · 페이지 이동); 작품 선택 = a checkbox on every card and
// a bar fixed to the bottom with what to do with the picked works.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSX, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useBack } from '../touch'
import {
  AddIcon,
  ArrowDownwardIcon,
  ArrowUpwardIcon,
  CheckIcon,
  ChecklistIcon,
  CloseIcon,
  DeselectIcon,
  NumbersIcon,
  RefreshIcon,
  SelectAllIcon
} from './icons'

// ---------- selection ----------

export interface Selection {
  selecting: boolean
  selected: Set<number>
  start: () => void
  stop: () => void
  setAll: (ids: number[]) => void
  clear: () => void
  // onClickCapture for the list: while selecting, a tap on a card (anything
  // with data-wid) ticks it instead of opening it
  capture: (e: React.MouseEvent) => void
}

export function useSelection(): Selection {
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const stop = useCallback(() => {
    setSelecting(false)
    setSelected(new Set())
  }, [])
  useBack(selecting, stop)
  const capture = useCallback(
    (e: React.MouseEvent): void => {
      if (!selecting) return
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-wid]')
      if (!el || !e.currentTarget.contains(el)) return
      e.preventDefault()
      e.stopPropagation()
      const id = Number(el.dataset.wid)
      setSelected((s) => {
        const n = new Set(s)
        if (n.has(id)) n.delete(id)
        else n.add(id)
        return n
      })
    },
    [selecting]
  )
  return useMemo(
    () => ({
      selecting,
      selected,
      start: () => {
        setSelected(new Set())
        setSelecting(true)
      },
      stop,
      setAll: (ids) => setSelected(new Set(ids)),
      clear: () => setSelected(new Set()),
      capture
    }),
    [selecting, selected, stop, capture]
  )
}

// The checkbox drawn at a card's top-left while selecting.
export function SelBox({ on }: { on: boolean }): JSX.Element {
  return (
    <span className={`sel-box ${on ? 'on' : ''}`} aria-hidden>
      {on && <CheckIcon />}
    </span>
  )
}

// Bar fixed to the bottom edge while selecting: 전체 선택 · 선택 해제, the
// count, then the actions and ×.
export function SelectBar({
  count,
  onAll,
  onNone,
  action,
  onClose
}: {
  count: number
  onAll: () => void
  onNone: () => void
  action: ReactNode
  onClose: () => void
}): JSX.Element {
  useEffect(() => {
    document.body.classList.add('has-sel-bar')
    return () => document.body.classList.remove('has-sel-bar')
  }, [])
  return createPortal(
    <div className="sel-bar">
      <span className="flat-group">
        <button className="sel-btn" onClick={onAll} title="전체 선택">
          <SelectAllIcon />
        </button>
        <button className="sel-btn" onClick={onNone} title="선택 해제">
          <DeselectIcon />
        </button>
      </span>
      <span className="sel-count">{count}개 선택</span>
      <span className="flat-group">
        {action}
        <button className="sel-btn" onClick={onClose} title="선택 종료">
          <CloseIcon />
        </button>
      </span>
    </div>,
    document.body
  )
}

// ---------- pull to refresh / to the next page ----------

export interface Pager {
  page: number // 0-based
  lastPage: number
  onPage: (p: number) => void
}

// Pull the list down from the top and let go: the content follows the finger
// (damped), a round icon appears above it, and past the threshold the action
// runs while the content waits at a small offset, then everything springs
// back. On page 1 that is 새로고침; on a later page the same pull goes to the
// previous page (↑), and pulling up past the bottom goes to the next page (↓,
// the icon comes up from under the list). Returns the icon (render it inside
// the list).
export function usePullRefresh(ref: RefObject<HTMLElement | null>, onRefresh: () => Promise<unknown> | void, pager: Pager, enabled = true): JSX.Element {
  const cb = useRef(onRefresh)
  cb.current = onRefresh
  const pg = useRef(pager)
  pg.current = pager
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    el.classList.add('ptr-host')
    const MAX = 130
    const TRIGGER = 70
    const HOLD = 56
    let y0: number | null = null
    let dir: 1 | -1 | 0 = 0 // 1 = pulling down at the top, -1 = up at the bottom
    let canDown = false
    let canUp = false
    let busy = false
    let d = 0
    let animT = 0
    const atBottom = (): boolean => el.scrollTop + el.clientHeight >= el.scrollHeight - 2
    const apply = (px: number, anim: boolean): void => {
      d = px
      window.clearTimeout(animT)
      el.classList.toggle('ptr-anim', anim)
      el.style.setProperty('--ptr', `${px}px`)
      el.style.setProperty('--ptr-p', String(Math.min(1, Math.abs(px) / TRIGGER)))
      el.classList.toggle('ptr-ready', Math.abs(px) >= TRIGGER)
      if (px !== 0) el.classList.add('ptr-on')
      else if (anim) animT = window.setTimeout(() => el.classList.remove('ptr-on', 'ptr-anim', 'ptr-page', 'ptr-up'), 280)
      else el.classList.remove('ptr-on', 'ptr-page', 'ptr-up')
    }
    const onStart = (e: TouchEvent): void => {
      if (busy || e.touches.length !== 1 || document.body.classList.contains('has-sel-bar')) return
      const p = pg.current
      canDown = el.scrollTop <= 0
      canUp = p.page < p.lastPage && atBottom()
      y0 = canDown || canUp ? e.touches[0].clientY : null
      dir = 0
    }
    const onMove = (e: TouchEvent): void => {
      if (y0 == null || e.touches.length !== 1) return
      const dy = e.touches[0].clientY - y0
      if (!dir) {
        if (dy > 6 && canDown && el.scrollTop <= 0) dir = 1
        else if (dy < -6 && canUp && atBottom()) dir = -1
        else {
          if (Math.abs(dy) > 6) y0 = null
          return
        }
        el.classList.toggle('ptr-page', dir === -1 || pg.current.page > 0)
        el.classList.toggle('ptr-up', dir === -1)
        // the up-pull icon is fixed to the list's bottom edge
        if (dir === -1) el.style.setProperty('--ptr-bottom', `${el.getBoundingClientRect().bottom}px`)
      }
      if (e.cancelable) e.preventDefault()
      apply(dir * Math.max(0, Math.min(MAX, dir * dy * 0.5)), false)
    }
    const onEnd = (): void => {
      const dir0 = dir
      dir = 0
      y0 = null
      if (!dir0) return
      if (Math.abs(d) < TRIGGER) return apply(0, true)
      const p = pg.current
      // page step: the list changes under the held offset, then springs back
      if (dir0 === -1 || p.page > 0) {
        apply(dir0 * HOLD, true)
        window.setTimeout(() => {
          p.onPage(p.page + (dir0 === -1 ? 1 : -1))
          el.scrollTop = 0
          apply(0, true)
        }, 160)
        return
      }
      busy = true
      apply(HOLD, true)
      el.classList.add('ptr-busy')
      const started = Date.now()
      Promise.resolve()
        .then(() => cb.current())
        .catch(() => {})
        .then(() => new Promise((r) => setTimeout(r, Math.max(0, 450 - (Date.now() - started))))) // spinner visible a beat
        .then(() => {
          el.classList.remove('ptr-busy')
          apply(0, true)
          busy = false
        })
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      el.classList.remove('ptr-host', 'ptr-on', 'ptr-anim', 'ptr-busy', 'ptr-page', 'ptr-up', 'ptr-ready')
    }
  }, [ref, enabled])
  return (
    <div className="ptr-spin" aria-hidden>
      <RefreshIcon />
      <ArrowUpwardIcon />
      <ArrowDownwardIcon />
    </div>
  )
}

// ---------- floating + ----------

// Round + at the bottom right (shown while `active`). Hides on scroll down,
// comes back on scroll up. Tap → a menu rises above it.
export function LibraryFab({
  active,
  scrollRef,
  onRefresh,
  onSelect,
  pager
}: {
  active: boolean
  scrollRef: RefObject<HTMLElement | null>
  onRefresh: () => void
  onSelect: () => void
  pager: Pager
}): JSX.Element | null {
  const [hidden, setHidden] = useState(false)
  const [open, setOpen] = useState(false)
  const [jump, setJump] = useState<string | null>(null) // 페이지 이동 dialog input
  useBack(open, () => setOpen(false))
  useBack(jump !== null, () => setJump(null))
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !active) return
    let last = el.scrollTop
    const onScroll = (): void => {
      const t = el.scrollTop
      if (Math.abs(t - last) < 6) return
      setHidden(t > last && t > 40)
      if (t > last) setOpen(false)
      last = t
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [scrollRef, active])
  useEffect(() => {
    if (!active) setOpen(false)
  }, [active])
  // open drop-up: any touch elsewhere closes it (a drag still scrolls the
  // list; a plain tap only closes — its click is swallowed)
  useEffect(() => {
    if (!open) return
    const inside = (t: EventTarget | null): boolean => t instanceof Element && !!t.closest('.fab-wrap')
    const swallow = (e: MouseEvent): void => {
      e.stopPropagation()
      e.preventDefault()
    }
    const down = (e: PointerEvent): void => {
      if (inside(e.target)) return
      const x = e.clientX
      const y = e.clientY
      setOpen(false)
      const up = (u: PointerEvent): void => {
        done()
        if (u.type !== 'pointerup' || Math.abs(u.clientX - x) >= 10 || Math.abs(u.clientY - y) >= 10) return
        window.addEventListener('click', swallow, { capture: true, once: true })
        window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400)
      }
      const done = (): void => {
        window.removeEventListener('pointerup', up, true)
        window.removeEventListener('pointercancel', up, true)
      }
      window.addEventListener('pointerup', up, true)
      window.addEventListener('pointercancel', up, true)
    }
    window.addEventListener('pointerdown', down, true)
    return () => window.removeEventListener('pointerdown', down, true)
  }, [open])
  if (!active) return null
  const pick = (fn: () => void) => (): void => {
    setOpen(false)
    fn()
  }
  const go = (): void => {
    const n = parseInt(jump ?? '', 10)
    if (isNaN(n)) return
    pager.onPage(Math.max(1, Math.min(pager.lastPage + 1, n)) - 1)
    setJump(null)
  }
  return createPortal(
    <>
      <div className={`fab-wrap ${hidden && !open ? 'fab-hidden' : ''}`}>
        <div className={`fab-menu ${open ? 'open' : ''}`}>
          <button className="fab-item" onClick={pick(onRefresh)}>
            <RefreshIcon />
            <span>새로고침</span>
          </button>
          <button className="fab-item" onClick={pick(onSelect)}>
            <ChecklistIcon />
            <span>작품 선택</span>
          </button>
          <button className="fab-item" onClick={pick(() => setJump(String(pager.page + 1)))}>
            <NumbersIcon />
            <span>페이지 이동</span>
          </button>
        </div>
        <button className={`fab ${open ? 'open' : ''}`} onClick={() => setOpen((o) => !o)} title="메뉴">
          <AddIcon />
        </button>
      </div>
      {jump !== null && (
        <div className="cfm-back" onClick={() => setJump(null)}>
          <div className="cfm page-jump" onClick={(e) => e.stopPropagation()}>
            <h3 className="cfm-title">
              페이지 이동
              <span className="page-jump-info">
                총 {pager.lastPage + 1}페이지, 현재 {pager.page + 1}페이지
              </span>
            </h3>
            <form
              className="page-jump-row"
              onSubmit={(e) => {
                e.preventDefault()
                go()
              }}
            >
              <input
                className="field"
                type="number"
                inputMode="numeric"
                min={1}
                max={pager.lastPage + 1}
                autoFocus
                value={jump}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setJump(e.target.value)}
              />
            </form>
            <div className="cfm-actions">
              <button className="cfm-btn primary" onClick={go}>
                이동
              </button>
              <button className="cfm-btn ghost" onClick={() => setJump(null)}>
                취소
              </button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body
  )
}
