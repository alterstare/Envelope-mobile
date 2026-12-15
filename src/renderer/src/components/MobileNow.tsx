// 지금 재생 (Envelope's narrow-window player = Spotify mobile's full player).
// Collapse ▾ · "작품에서 재생 중" · ⋯ on top, the art (with the subtitle over
// it), title, seek bar with the times under it, the big round play in the
// middle of the transport, then a utility row — with 떠 있는 자막 (the lines
// over other apps) next to the subtitle switches. Pull down anywhere = close.
import { useRef, useState } from 'react'
import type { JSX } from 'react'
import { useStore } from '../store'
import { next, prev, skip, toggle } from '../player'
import { Lyrics, Stage, SubBar, SubsToggle } from './NowView'
import { TrackList } from './WorkPage'
import { RateControl, SeekBar, SleepControl } from './NowBar'
import { BookmarkButton } from './Bookmarks'
import { FavButton, GroupButton, Popover, SHEET_MS, useAnchor, useExit, useCoverColour } from './ui'
import { lyricsTheme, trackLabel } from '../workInfo'
import { OverlayButton, OverlayLock, setOverlay, setOverlayLock } from './Overlay'
import { atTop, useBack, usePull } from '../touch'
import {
  BedtimeIcon,
  ClosedCaptionIcon,
  Forward5Icon,
  KeyboardArrowDownIcon,
  LibraryMusicIcon,
  LyricsIcon,
  QueueMusicIcon,
  MoreHorizIcon,
  PauseIcon,
  PlayArrowIcon,
  RepeatIcon,
  RepeatOneIcon,
  Replay5Icon,
  ShuffleIcon,
  SkipNextIcon,
  SkipPreviousIcon,
  SpeedIcon, UpdateDisabledIcon, UpdateIcon } from './icons'

function collapse(): void {
  const st = useStore.getState()
  if (st.historyAt > 0) st.navBack()
  else st.setView('library')
}

// Pull the player down to close it (Spotify-like): the sheet follows the
// finger over the screen under it; past a quarter of its height or a flick it
// slides out, else back. ▾ and Android back slide it out the same way.
const SLIDE_MS = 200
function usePullClose(ref: React.RefObject<HTMLDivElement | null>): () => void {
  const put = (y: string, ms = 0): void => {
    const el = ref.current
    if (!el) return
    el.style.animation = 'none'
    el.style.transition = ms ? `transform ${ms}ms ease-out` : 'none'
    el.style.transform = y
  }
  const leaving = useRef(false)
  const close = (): void => {
    if (leaving.current) return
    leaving.current = true
    put('translateY(100%)', SLIDE_MS)
    setTimeout(collapse, SLIDE_MS)
  }
  // registered on mount, so it sits above the screen underneath's back
  // handlers (its search / selection) and under the sheet's own (전체 자막 / 목록)
  useBack(true, close)
  usePull(ref, {
    dir: 1,
    canStart: (t) => !!ref.current && atTop(t, ref.current),
    onMove: (d) => put(`translateY(${d}px)`),
    onCancel: () => put('', SLIDE_MS),
    onEnd: (d, fast) => {
      const h = ref.current?.clientHeight ?? 0
      if (d > h / 4 || fast) close()
      else put('', SLIDE_MS)
    }
  })
  return close
}

const seLabel = (se?: string): string => (se === 'on' ? 'SE 포함' : se === 'off' ? 'SE 제외' : '')

function PlayBig(): JSX.Element {
  const playing = useStore((s) => s.playing)
  return (
    <button className="mn-play" title="재생 / 일시정지" onClick={toggle}>
      {playing ? <PauseIcon /> : <PlayArrowIcon />}
    </button>
  )
}

function Transport(): JSX.Element {
  const step = useStore((s) => s.settings?.seekStep ?? 5)
  return (
    <div className="mn-transport">
      <button className="mini icon mn-tb" title="이전 트랙" onClick={prev}>
        <SkipPreviousIcon />
      </button>
      <button className="mini icon mn-tb" title={`${step}초 뒤로`} onClick={() => skip(-step)}>
        <Replay5Icon />
      </button>
      <PlayBig />
      <button className="mini icon mn-tb" title={`${step}초 앞으로`} onClick={() => skip(step)}>
        <Forward5Icon />
      </button>
      <button className="mini icon mn-tb" title="다음 트랙" onClick={() => next()}>
        <SkipNextIcon />
      </button>
    </div>
  )
}

function Utility({ lyr, setLyr }: { lyr: boolean; setLyr: (b: boolean) => void }): JSX.Element {
  const s = useStore((x) => x.settings)
  const save = useStore((x) => x.saveSettings)
  const repeat = s?.repeat ?? 'off'
  const list = useStore((x) => x.trackList)
  return (
    <div className="mn-util">
      <div className="flat-group">
        <button className={`mini icon tb ${s?.shuffle ? 'on' : ''}`} title="무작위 재생" onClick={() => void save({ shuffle: !s?.shuffle })}>
          <ShuffleIcon />
        </button>
        <button
          className={`mini icon tb ${repeat !== 'off' ? 'on' : ''}`}
          title={repeat === 'off' ? '반복 사용 안 하기' : repeat === 'all' ? '작품 전체 반복' : '한 트랙 반복'}
          onClick={() => void save({ repeat: repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off' })}
        >
          {repeat === 'one' ? <RepeatOneIcon /> : <RepeatIcon />}
        </button>
      </div>
      <div className="flat-group">
        <BookmarkButton className="tb" />
        <SubsToggle />
        <button
          className={`mini icon tb ${lyr ? 'on' : ''}`}
          title={lyr ? '전체 자막 닫기' : '전체 자막 열기'}
          onClick={() => (setLyr(!lyr), useStore.setState({ trackList: false }))}
        >
          <LyricsIcon />
        </button>
        {/* 목록 (the PC's): the work's tracks in the picture's place */}
        <button
          className={`mini icon tb ${list ? 'on' : ''}`}
          title={list ? '트랙 목록 닫기' : '트랙 목록 열기'}
          onClick={() => (useStore.setState({ trackList: !list }), !list && setLyr(false))}
        >
          <QueueMusicIcon />
        </button>
        <OverlayButton className="tb" />
        <OverlayLock className="tb" />
      </div>
    </div>
  )
}

function MoreMenu(): JSX.Element {
  const now = useStore((s) => s.now)!
  const resume = useStore((s) => s.settings?.resume ?? true)
  const overlay = useStore((s) => s.overlay)
  const pop = useAnchor()
  const close = pop.close
  return (
    <>
      <button className={`mini icon ${pop.open ? 'on' : ''}`} title="더 보기" onClick={(e) => pop.toggle(e.currentTarget)}>
        <MoreHorizIcon />
      </button>
      {pop.anchor && (
        <Popover anchor={pop.anchor} closing={pop.closing} onClose={close}>
          <div className="menu">
            <button className="menu-item" onClick={() => (close(), void useStore.getState().openWork(now.work.id))}>
              <LibraryMusicIcon /> 작품 화면 열기
            </button>
            <div className="menu-sep" />
            <div className="menu-title">
              <ClosedCaptionIcon /> 떠 있는 자막
            </div>
            <div className="menu-opts">
              <button className={`mini ${overlay.enabled ? 'on' : ''}`} disabled={!overlay.allowed} onClick={() => void setOverlay(true)}>
                켜기
              </button>
              <button className={`mini ${overlay.enabled ? '' : 'on'}`} onClick={() => void setOverlay(false)}>
                끄기
              </button>
              <button className={`mini ${overlay.locked ? 'on' : ''}`} disabled={!overlay.enabled} onClick={() => setOverlayLock(!overlay.locked)}>
                잠금
              </button>
            </div>
            <div className="menu-sep" />
            <div className="menu-title">
              {resume ? <UpdateIcon /> : <UpdateDisabledIcon />} 이어 듣기
            </div>
            <div className="menu-opts">
              <button className={`mini ${resume ? 'on' : ''}`} onClick={() => void useStore.getState().saveSettings({ resume: true })}>
                켜기
              </button>
              <button className={`mini ${resume ? '' : 'on'}`} onClick={() => void useStore.getState().saveSettings({ resume: false })}>
                끄기
              </button>
            </div>
            <div className="menu-sep" />
            <div className="menu-title">
              <SpeedIcon /> 재생 속도
            </div>
            <RateControl />
            <div className="menu-sep" />
            <div className="menu-title">
              <BedtimeIcon /> 수면 타이머
            </div>
            <SleepControl />
          </div>
        </Popover>
      )}
    </>
  )
}

export default function MobileNow(): JSX.Element {
  const now = useStore((s) => s.now)!
  const colour = useCoverColour(now.work.cover) // 전체 자막 in the cover's colour
  // before the 전체 자막 / 목록 back handlers: those close first
  const root = useRef<HTMLDivElement>(null)
  const close = usePullClose(root)
  const works = useStore((s) => s.works)
  const [lyr, setLyr] = useState(false) // 전체 자막 in place of the picture
  const lyrEx = useExit(lyr, SHEET_MS) // slides up in / down out
  useBack(lyr, () => setLyr(false))
  const list = useStore((s) => s.trackList) // 목록, the same place
  const listEx = useExit(list, SHEET_MS)
  useBack(list, () => useStore.setState({ trackList: false }))
  const w = now.work
  const g = w.groups.find((x) => x.key === now.groupKey)
  const fav = works.find((x) => x.id === w.id)?.favorite ?? w.favorite
  const groupIds = works.find((x) => x.id === w.id)?.groupIds ?? w.groupIds
  return (
    <div className="mnow" ref={root}>
      {w.cover && <div className="mn-bg" style={{ backgroundImage: `url("${window.api.thumbUrl(w.cover)}")` }} />}
      <div className="mn-scroll">
        <header className="mn-head">
          <button className="mini icon" title="접기" onClick={close}>
            <KeyboardArrowDownIcon />
          </button>
          <div className="mn-from">
            <span>작품에서 재생 중</span>
            <button onClick={() => void useStore.getState().openWork(w.id)}>{w.title}</button>
          </div>
          <MoreMenu />
        </header>

        {/* the picture, or the full subtitles in its place; ♥ shows on hover */}
        <div className={`mn-art ${lyr || list ? 'lyr' : ''}`}>
          <Stage />
          {!lyr && !list && (
            <div className={`art-tools flat-group ${fav || groupIds.length ? 'keep' : ''}`}>
              <GroupButton id={w.id} groupIds={groupIds} />
              <FavButton id={w.id} on={fav} />
            </div>
          )}
          {lyrEx.mounted && (
            <div className={`mn-art-lyrics tinted ${lyrEx.leaving ? 'leaving' : ''}`} style={lyricsTheme(colour)}>
              <SubBar />
              <Lyrics />
            </div>
          )}
          {listEx.mounted && (
            <div className={`mn-art-lyrics mn-art-tracks tinted ${listEx.leaving ? 'leaving' : ''}`} style={lyricsTheme(colour)}>
              <TrackList w={w} />
            </div>
          )}
        </div>

        <div className="mn-meta">
          <div className="mn-titles">
            {/* above the title: the track's number and its version ("트랙 1 · SE 포함") */}
            <div className="mn-no">{[trackLabel(w, now.groupKey), seLabel(g?.versions.find((v) => v.id === now.trackId)?.se)].filter(Boolean).join(' · ')}</div>
            {/* no work name under it: it's in the header (작품에서 재생 중 · 작품) */}
            <div className="mn-title">{g?.title}</div>
          </div>
        </div>

        {/* the player's "bottom bar"; 지금 재생 closes by pulling it down (▾ / back), not by a tap */}
        <div className="mn-bar">
          <div className="mn-seek">
            <SeekBar />
          </div>
          <Transport />
          <Utility lyr={lyr} setLyr={setLyr} />
        </div>

      </div>

    </div>
  )
}
