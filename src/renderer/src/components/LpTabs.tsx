// LP 탭 (the PC's small window): works opened or played lie as records along
// the right edge, half tucked under the page. At the bottom the small window's
// buttons (설정 · PIP · 최소화 = 자막만); the records stack up from right above
// them (1번 lowest, where the thumb is).
// A tap opens the work and readies the player at its resume point (paused);
// the record on screen shows its × (no hover on a phone).
import { useLayoutEffect, useRef } from 'react'
import type { JSX } from 'react'
import { useStore } from '../store'
import { play, resumeTarget } from '../player'
import { native } from '../../../backend/native'
import { SubsOnlyButton } from './Overlay'
import { AlbumIcon, CloseSmallIcon, PictureInPictureAltIcon, SettingsIcon } from './icons'

async function openLp(id: number): Promise<void> {
  const st = useStore.getState()
  await st.openWork(id)
  if (useStore.getState().now?.work.id === id) return // already in the player: leave it be
  const w = await window.api.work(id)
  const g = w && resumeTarget(w)
  if (w && g) await play(w, g.key, { autoplay: false })
}

function Lp({ id, n, z }: { id: number; n: number; z: number }): JSX.Element | null {
  const w = useStore((s) => s.works.find((x) => x.id === id))
  const active = useStore((s) => s.view === 'work' && s.shown?.id === id)
  const nowHere = useStore((s) => s.now?.work.id === id)
  const playing = useStore((s) => s.playing)
  if (!w) return null
  return (
    <div
      className={`lp ${active ? 'active' : ''} ${nowHere ? 'now' : ''} ${nowHere && playing ? 'spin' : ''}`}
      style={{ zIndex: z }}
      title={`${n}번 · ${w.title}`}
      onClick={() => void openLp(id)}
    >
      {/* .lp-disc slides; .lp-vinyl only turns (kept apart so it can't orbit) */}
      <div className="lp-disc">
        <div className="lp-vinyl">
          <div className="lp-label" style={w.cover ? { backgroundImage: `url("${window.api.thumbUrl(w.cover)}")` } : undefined}>
            {!w.cover && <AlbumIcon />}
          </div>
          <span className="lp-hole" />
        </div>
      </div>
      <span className="lp-num">{n}</span>
      <button
        className="lp-close"
        title="탭 닫기"
        onClick={(e) => {
          e.stopPropagation()
          useStore.getState().closeTab(id)
        }}
      >
        <CloseSmallIcon />
      </button>
    </div>
  )
}

// PIP: 지금 재생's picture + subtitles in Android's small window
async function enterPip(): Promise<void> {
  const st = useStore.getState()
  if (!st.now) return st.showToast({ ok: false, message: '재생 중인 작품이 없습니다.' })
  useStore.setState({ trackList: false })
  st.setView('now')
  try {
    await native.pipEnter()
  } catch (e) {
    st.showToast({ ok: false, message: (e as Error).message || 'PIP를 열 수 없습니다.' })
  }
}

// the small window's 설정 · 최소화 buttons, as on the PC
function LpFoot(): JSX.Element {
  const view = useStore((s) => s.view)
  return (
    <div className="lp-foot">
      <button
        className={`mini icon ${view === 'settings' ? 'on' : ''}`}
        title="설정"
        onClick={() => useStore.getState().setView(view === 'settings' ? 'library' : 'settings')}
      >
        <SettingsIcon />
      </button>
      <button className="mini icon" title="PIP (작은 창으로 보기)" onClick={() => void enterPip()}>
        <PictureInPictureAltIcon />
      </button>
      <SubsOnlyButton />
    </div>
  )
}

export default function LpTabs(): JSX.Element {
  // only tabs whose work is in the library: one gone (read again under a new
  // id, folder removed) would draw nothing and leave the buttons at the top
  const all = useStore((s) => s.tabs)
  const works = useStore((s) => s.works)
  const tabs = all.filter((id) => works.some((w) => w.id === id))
  // top to bottom = the last tab first: 1번 ends up at the bottom; each lower
  // record lies over the one above (as on the PC)
  const order = [...tabs].reverse()
  // more records than fit: the bar scrolls; keep 1번 (by the buttons) in view
  const bar = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (bar.current) bar.current.scrollTop = bar.current.scrollHeight
  }, [tabs.length])
  return (
    <aside className="lp-bar right m-lp" ref={bar}>
      {tabs.length === 0 ? (
        <div className="lp-empty" title="작품을 열면 여기에 LP로 쌓입니다">
          <AlbumIcon />
        </div>
      ) : (
        order.map((id, i) => <Lp key={id} id={id} n={tabs.length - i} z={i + 1} />)
      )}
      <LpFoot />
    </aside>
  )
}
