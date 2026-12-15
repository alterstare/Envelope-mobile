import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import { ALL_FILTER, listenState, useStore } from '../store'
import type { LibFilter } from '../store'
import type { LibSort, WorkSummary } from '../../../shared/types'
import { contentKeyLabel, contentKeys, langName, langOptions } from '../workInfo'
import { playWork, setFavorite } from '../player'
import { length } from '../format'
import {
  AddIcon,
  CheckIcon,
  CloseIcon,
  FavoriteIcon,
  FavoriteOutlineIcon,
  FolderOpenIcon,
  GridViewIcon,
  LabelIcon,
  LibraryMusicIcon,
  PlayArrowIcon,
  SearchIcon,
  SortIcon,
  SubtitlesIcon,
  ListIcon
} from './icons'
import { Caret, Check, Cover, FavButton, GroupButton, Pager, Stars, TagLine } from './ui'
import FloatSearch from './FloatSearch'
import { Sheet } from './SettingsView'
import { LibraryFab, SelBox, SelectBar, usePullRefresh, useSelection } from './libraryTools'

// screen width (CSS px) from which the grid has 2 columns
const WIDE_W = 600

const CHIP_GAP = 17 // px between chips (the divider sits in the middle)
const SORTS: [LibSort, string][] = [
  ['recent', '최근 재생'],
  ['added', '추가한 날짜'],
  ['title', '제목'],
  ['code', '작품 코드'],
  ['length', '재생 시간'],
  ['rank', '평점'],
  ['plays', '감상 횟수'],
  ['random', '무작위']
]
const AGES: ['r18' | 'general' | 'unknown', string][] = [
  ['r18', 'R18'],
  ['general', '일반'],
  ['unknown', '연령 미확인']
]

// Where the library was scrolled to (kept while the app runs): the card at
// the top of the view, its place in the list and how far it sat from the top
// — the layout can come back slightly different (이어 듣기 row, card sizes
// measured after the first paint), so a card is lined up again rather than a
// pixel offset reused. Only the list's cards count: a work just played shows
// in the 이어 듣기 row at the top too, and lining that one up went to the top.
// A work that moved in the list (sorted by 최근 재생 …) gives its old place
// to the card there now.
const libAnchor = { id: null as string | null, at: 0, offset: 0, top: 0 }
const listCards = (home: HTMLElement): HTMLElement[] => [...home.querySelectorAll<HTMLElement>('[data-wid]')].filter((x) => !x.closest('.shelf-row'))
function saveAnchor(home: HTMLElement): void {
  const top = home.getBoundingClientRect().top
  const items = listCards(home)
  const at = items.findIndex((x) => x.getBoundingClientRect().bottom > top + 1)
  const first = items[at]
  libAnchor.top = home.scrollTop
  libAnchor.id = home.scrollTop > 0 && first ? first.dataset.wid! : null
  libAnchor.at = Math.max(0, at)
  libAnchor.offset = first ? first.getBoundingClientRect().top - top : 0
}
function restoreAnchor(home: HTMLElement): void {
  const items = listCards(home)
  const same = items.find((x) => x.dataset.wid === libAnchor.id)
  const el = !libAnchor.id ? null : same && Math.abs(items.indexOf(same) - libAnchor.at) <= 1 ? same : items[libAnchor.at]
  if (!el) {
    home.scrollTop = libAnchor.top
    return
  }
  home.scrollTop += el.getBoundingClientRect().top - home.getBoundingClientRect().top - libAnchor.offset
}

// a 언어 분류 tick: unticked keys are kept as false, ticked ones dropped
// (missing = shown, so a language new to the library starts ticked)
function tick(m: Record<string, boolean>, k: string, on: boolean): Record<string, boolean> {
  const next = { ...m }
  if (on) delete next[k]
  else next[k] = false
  return next
}

function passes(w: WorkSummary, f: LibFilter): boolean {
  if (w.source && f.folders[w.source] === false) return false
  if (f.favorites && !w.favorite) return false
  if (!f.listen[listenState(w)]) return false
  if (f.voice[w.content.voice] === false) return false
  if (!contentKeys(w.content).some((k) => f.content[k] !== false)) return false
  if (!f.age[w.age ?? 'unknown']) return false
  if (f.groups) {
    const inGroup = w.groupIds.some((g) => f.groups!.includes(g))
    if (!inGroup && !(f.ungrouped && !w.groupIds.length)) return false
  }
  return true
}

// Picture shown whole (contain) over a blurred copy of itself, so covers of any
// shape fit the 4:3 frame without cropping.
export function Art({ path, children }: { path: string | null; children?: React.ReactNode }): JSX.Element {
  const url = path ? window.api.thumbUrl(path) : null
  return (
    <div className="art">
      {url ? (
        <>
          <div className="art-fill" style={{ backgroundImage: `url("${url}")` }} />
          <img src={url} loading="lazy" decoding="async" alt="" draggable={false} />
        </>
      ) : (
        <LibraryMusicIcon className="cover-ph" />
      )}
      {children}
    </div>
  )
}

function PlayButton({ w }: { w: WorkSummary }): JSX.Element {
  return (
    <button
      className="mini icon play-solid"
      title={listenState(w) === 'listening' && (useStore.getState().settings?.resume ?? true) ? '이어 듣기' : '재생'}
      onClick={(e) => {
        e.stopPropagation()
        void playWork(w.id)
      }}
    >
      <PlayArrowIcon />
    </button>
  )
}

// Code (may be cut short) · then "N트랙 · 길이" with the 자막 mark right after
// the length, kept together on one line.
function Meta({ w }: { w: WorkSummary }): JSX.Element {
  const tail = [`${w.tracks}트랙`, length(w.duration)].filter(Boolean).join(' · ')
  return (
    <>
      {w.code && <span className="meta-code">{w.code} ·&nbsp;</span>}
      <span className="meta-tail">
        {tail}
        {w.subtitled > 0 && (
          <span className="sub-badge" title={`자막 ${w.subtitled}트랙`}>
            <SubtitlesIcon />
          </span>
        )}
      </span>
    </>
  )
}

// picture width of a card in the widest 2-column grid (845px window): the
// reference for the card buttons' size (env.css --art-k)
const ART_REF_W = 361.5

// Card: picture (with 즐겨찾기 / 그룹 on its top edge, 재생 bottom right) → title → meta → tags → 평점.
// sel: undefined = not selecting, else whether this card is ticked
function Tile({ w, nowId, sel }: { w: WorkSummary; nowId?: number; sel?: boolean }): JSX.Element {
  const open = useStore((s) => s.openWork)
  const done = listenState(w) === 'done'
  return (
    <div
      data-wid={w.id}
      className={`tile ${nowId === w.id ? 'now' : ''} ${w.tags.length ? '' : 'no-tags'} ${sel === undefined ? '' : sel ? 'sel-mode sel-on' : 'sel-mode'}`}
      onClick={() => void open(w.id)}
    >
      {sel !== undefined && <SelBox on={sel} />}
      <Art path={w.cover}>
        {done && (
          <span className="badge-done">
            <CheckIcon /> 완료
          </span>
        )}
        <div className={`art-tools flat-group ${w.favorite || w.groupIds.length ? 'keep' : ''}`} onClick={(e) => e.stopPropagation()}>
          <GroupButton id={w.id} groupIds={w.groupIds} />
          <FavButton id={w.id} on={w.favorite} />
        </div>
        {/* play: inside the picture, bottom right, shown on card hover */}
        <div className="art-play" onClick={(e) => e.stopPropagation()}>
          <PlayButton w={w} />
        </div>
      </Art>
      {/* 제목 / 메타 / 태그 / 평점 (평점은 카드 맨 아래, 2열 이하는 숨김) */}
      <div className="tile-body">
        <div className="tile-title">{w.title}</div>
        <div className="tile-mid">
          <div className="tile-meta">
            <Meta w={w} />
          </div>
        </div>
        {/* no tags: the meta line moves down to the tag line's place and the
            title takes the room it leaves (env.css .no-tags) */}
        {w.tags.length > 0 && <TagLine tags={w.tags} />}
        <div className="tile-stars">
          <Stars id={w.id} rank={w.rank} />
        </div>
      </div>
    </div>
  )
}

function Row({ w, nowId, sel }: { w: WorkSummary; nowId?: number; sel?: boolean }): JSX.Element {
  const open = useStore((s) => s.openWork)
  const st = listenState(w)
  return (
    <div data-wid={w.id} className={`lrow ${nowId === w.id ? 'now' : ''} ${sel === undefined ? '' : sel ? 'sel-mode sel-on' : 'sel-mode'}`} onClick={() => void open(w.id)}>
      {sel !== undefined && <SelBox on={sel} />}
      {/* cover = the play button (row hover shows it, cover hover turns it purple);
          the rest of the row opens the album */}
      <button
        className="lrow-cover"
        title={listenState(w) === 'listening' && (useStore.getState().settings?.resume ?? true) ? '이어 듣기' : '재생'}
        onClick={(e) => {
          e.stopPropagation()
          void playWork(w.id)
        }}
      >
        <Cover path={w.cover} />
        <span className="lrow-play">
          <PlayArrowIcon />
        </span>
      </button>
      <div className="lrow-main">
        <div className="lrow-title">{w.title}</div>
        <div className="lrow-meta">
          <Meta w={w} />
        </div>
      </div>
      <span className="lrow-state">
        {st === 'done' ? (
          <span className="accent">
            <CheckIcon /> 완료
          </span>
        ) : st === 'listening' ? (
          `${w.finished} / ${w.tracks}트랙`
        ) : (
          ''
        )}
      </span>
      <Stars id={w.id} rank={w.rank} />
      <div className="flat-group lrow-tools" onClick={(e) => e.stopPropagation()}>
        <span className="lrow-collect">
          <GroupButton id={w.id} groupIds={w.groupIds} />
        </span>
        <span className="lrow-collect">
          <FavButton id={w.id} on={w.favorite} />
        </span>
      </div>
    </div>
  )
}

// "이어 듣기": works started but not finished, latest first — one row, as
// many cards as the grid fits (counted from the laid-out columns; hiding the
// rest in zero-height rows left their borders showing as a line).
function Shelf({ works, nowId }: { works: WorkSummary[]; nowId?: number }): JSX.Element | null {
  const row = useRef<HTMLDivElement>(null)
  const [cols, setCols] = useState(12)
  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const count = (): void => setCols(Math.max(1, getComputedStyle(el).gridTemplateColumns.split(' ').length))
    count()
    const ro = new ResizeObserver(count)
    ro.observe(el)
    return () => ro.disconnect()
  })
  const list = works
    .filter((w) => listenState(w) === 'listening' && w.lastPlayedAt)
    .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))
    .slice(0, cols)
  if (!list.length) return null
  return (
    <section className="shelf">
      <h2>이어 듣기</h2>
      <div className="shelf-row" ref={row}>
        {list.map((w) => (
          <Tile key={w.id} w={w} nowId={nowId} />
        ))}
      </div>
    </section>
  )
}

export default function Library(): JSX.Element {
  const works = useStore((s) => s.works)
  const groups = useStore((s) => s.groups)
  const query = useStore((s) => s.query)
  const setQuery = useStore((s) => s.setQuery)
  const filter = useStore((s) => s.filter)
  const setFilter = useStore((s) => s.setFilter)
  const settings = useStore((s) => s.settings)
  const saveSettings = useStore((s) => s.saveSettings)
  const loadWorks = useStore((s) => s.loadWorks)
  const scan = useStore((s) => s.scan)
  const nowId = useStore((s) => s.now?.work.id)
  // narrow grid: 2 columns while every card's meta line fits beside its play
  // button; once one doesn't, 1 column (until the page is wider than that)
  const homeRef = useRef<HTMLDivElement>(null)
  const searchRowRef = useRef<HTMLFormElement>(null)
  // back to where the list was when the library is opened again: lined up
  // again while the layout settles (scroll events then aren't recorded);
  // the user scrolling ends it at once
  const restoring = useRef(true)
  useLayoutEffect(() => {
    const el = homeRef.current
    if (!el) return
    restoring.current = true
    restoreAnchor(el)
    const ro = new ResizeObserver(() => restoring.current && restoreAnchor(el))
    for (const c of el.children) ro.observe(c)
    const stop = (): void => {
      restoring.current = false
      ro.disconnect()
    }
    const t = setTimeout(stop, 1200)
    el.addEventListener('wheel', stop, { once: true, passive: true })
    el.addEventListener('pointerdown', stop, { once: true })
    el.addEventListener('keydown', stop, { once: true })
    return () => {
      clearTimeout(t)
      stop()
    }
  }, [])
  // columns of the grid as laid out: 2 or fewer → compact cards
  const [cols, setCols] = useState(4)
  useLayoutEffect(() => {
    const g = homeRef.current?.querySelector<HTMLElement>('.tiles, .shelf-row')
    const n = g ? getComputedStyle(g).gridTemplateColumns.split(' ').length : 4
    if (n !== cols) setCols(n)
  })
  // card buttons (재생 · 그룹 · ♥) keep the size they have against the picture
  // in the widest 2-column grid (picture 361.5px) at every column count
  useLayoutEffect(() => {
    for (const g of homeRef.current?.querySelectorAll<HTMLElement>('.tiles, .shelf-row') ?? []) {
      const art = g.querySelector<HTMLElement>('.tile .art')
      if (art?.clientWidth) g.style.setProperty('--art-k', String(art.clientWidth / ART_REF_W))
    }
  })
  const compactCards = cols <= 2
  // the phone = Envelope's small window at phone widths: one card per row
  // (there the LP bar takes room and no meta line fits beside 2 columns);
  // a wide screen (tablet, fold, landscape) = 2 columns
  const [wide, setWide] = useState(() => window.innerWidth >= WIDE_W)
  useEffect(() => {
    const on = (): void => setWide(window.innerWidth >= WIDE_W)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  const oneCol = !wide
  // 정렬 · 분류 open as bottom sheets (Sorta 모바일)
  const [sortOpen, setSortOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const chipsRef = useRef<HTMLDivElement>(null)
  // the chip row stays on one line: shrinks (down to 90%) when it would overflow
  useLayoutEffect(() => {
    const el = chipsRef.current
    if (!el) return
    const check = (): void => {
      el.style.zoom = '1'
      const kids = [...el.children] as HTMLElement[]
      const total = kids.reduce((n, k) => n + k.offsetWidth, 0) + CHIP_GAP * Math.max(0, kids.length - 1) + 4
      el.style.zoom = String(Math.max(0.9, Math.min(1, el.clientWidth / total)))
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // typed text; the list follows on Enter (the keyboard's search key)
  const [draft, setDraft] = useState(query)
  useEffect(() => setDraft(query), [query])

  useEffect(() => {
    void loadWorks()
  }, [loadWorks, settings?.libSort, settings?.libDir, settings?.formatPref, settings?.sePref])

  const list = useMemo(() => {
    const q = query.trim().normalize('NFKC').toLowerCase()
    const text = (w: WorkSummary): string =>
      [w.code, w.title, w.folderTitle, w.circle, ...w.voices, ...w.tags.flatMap((t) => [t.ko, t.ja])].filter(Boolean).join(' ').normalize('NFKC').toLowerCase()
    return works.filter((w) => passes(w, filter) && (!q || text(w).includes(q)))
  }, [works, query, filter])
  // pages of pageSize (Halftone); the page is kept while the list stays the
  // same (search / filters / sort / size), and goes back to 1 when it changes
  const pageSize = Math.max(1, settings?.pageSize ?? 50)
  const libPage = useStore((s) => s.libPage)
  const pageKey = JSON.stringify([query, filter, settings?.libSort, settings?.libDir, pageSize])
  const lastPage = Math.max(0, Math.ceil(list.length / pageSize) - 1)
  const page = libPage.key === pageKey ? Math.min(libPage.page, lastPage) : 0
  const shown = list.slice(page * pageSize, page * pageSize + pageSize)
  const setPage = (p: number): void => {
    useStore.setState({ libPage: { key: pageKey, page: p } })
    if (homeRef.current) homeRef.current.scrollTop = 0
  }
  // Halftone 모바일's library tools: pull at the top = 새로고침 (later pages:
  // the previous page), past the bottom = the next page; the + menu; 작품 선택
  const pager = { page, lastPage, onPage: setPage }
  const refresh = async (): Promise<void> => {
    setPage(0)
    const st = useStore.getState()
    await window.api.refreshPacks()
    await Promise.all([st.loadWorks(), st.loadGroups()])
  }
  const sel = useSelection()
  const ptrSpinner = usePullRefresh(homeRef, refresh, pager, !!settings?.sources.length)
  const [groupSheet, setGroupSheet] = useState(false)
  const [newGroup, setNewGroup] = useState('')
  const picked = works.filter((w) => sel.selected.has(w.id))
  const allFav = picked.length > 0 && picked.every((w) => w.favorite)
  const favPicked = async (): Promise<void> => {
    const ids = picked.map((w) => w.id)
    await setFavorite(ids, !allFav)
  }
  const groupPicked = async (g: number, on: boolean): Promise<void> => {
    await window.api.setGroupMembership(picked.map((w) => w.id), g, on)
    await Promise.all([loadWorks(), useStore.getState().loadGroups()])
  }
  const favCount = works.filter((w) => w.favorite).length
  const filtered = !!query.trim() || JSON.stringify(filter) !== JSON.stringify(ALL_FILTER)

  if (settings && !settings.sources.length)
    return (
      <div className="empty">
        <LibraryMusicIcon className="hero-icon" />
        <h2>라이브러리 폴더를 추가하세요</h2>
        <p className="hint">
          NAS(SMB · WebDAV)나 휴대폰에서 작품 폴더들이 들어 있는 폴더를 고릅니다. PC의 Envelope가 그 폴더에 모바일 정보 파일을 남겨 두었으면 그것을 읽고(복구 · 번역한 이름, DLsite 정보, 프로그램 안의 자막), 없으면 폴더를 직접 읽습니다. 파일은 바꾸지 않습니다.
        </p>
        <button className="btn primary" onClick={() => useStore.getState().setView('settings')}>
          <FolderOpenIcon /> 폴더 추가
        </button>
      </div>
    )

  const scanning = scan && (scan.state === 'running' || scan.state === 'queued')
  const layout = settings?.libLayout ?? 'grid'
  const groupActive = filter.groups !== null
  const listenChecks = (
    <>
      {(
        [
          ['new', '아직 듣지 않은 작품'],
          ['listening', '듣는 중인 작품'],
          ['done', '다 들은 작품']
        ] as const
      ).map(([k, label]) => (
        <Check key={k} checked={filter.listen[k]} onChange={(b) => setFilter({ listen: { ...filter.listen, [k]: b } })}>
          {label}
        </Check>
      ))}
    </>
  )
  // 언어 분류: the voice's language, then what the folder holds (and the
  // program made — [자체 생성] counts); only languages some work has
  const langs = langOptions(works)
  const langChecks = (
    <>
      {langs.voices.map((l) => (
        <Check key={l} checked={filter.voice[l] !== false} onChange={(b) => setFilter({ voice: tick(filter.voice, l, b) })}>
          {langName(l)} 음성
        </Check>
      ))}
      <div className="check-sep" />
      {langs.content.map((k) => (
        <Check key={k} checked={filter.content[k] !== false} onChange={(b) => setFilter({ content: tick(filter.content, k, b) })}>
          {contentKeyLabel(k)}
        </Check>
      ))}
    </>
  )
  const ageChecks = (
    <>
      {AGES.map(([k, label]) => (
        <Check key={k} checked={filter.age[k]} onChange={(b) => setFilter({ age: { ...filter.age, [k]: b } })}>
          {label}
        </Check>
      ))}
    </>
  )
  const groupChecks = (
    <>
      {groups.length === 0 && <div className="hint panel-hint">작품의 그룹 버튼으로 그룹을 만들 수 있습니다.</div>}
      {groups.map((g) => (
        <Check
          key={g.id}
          checked={filter.groups === null || filter.groups.includes(g.id)}
          onChange={(b) => {
            const cur = filter.groups ?? groups.map((x) => x.id)
            const next = b ? [...cur, g.id] : cur.filter((x) => x !== g.id)
            setFilter({ groups: next.length === groups.length && filter.ungrouped ? null : next })
          }}
        >
          {g.name} <span className="hint">{g.count}</span>
        </Check>
      ))}
      {groups.length > 0 && (
        <Check checked={filter.ungrouped} onChange={(b) => setFilter({ ungrouped: b, groups: filter.groups ?? groups.map((x) => x.id) })}>
          그룹 없는 작품
        </Check>
      )}
    </>
  )
  const listenActive = !Object.values(filter.listen).every(Boolean)
  const langActive = Object.values(filter.content).includes(false) || Object.values(filter.voice).includes(false)
  const ageActive = !Object.values(filter.age).every(Boolean)
  // 폴더 분류: the 라이브러리 폴더 of 설정, with their works
  const sources = settings?.sources ?? []
  const folderCount = (id: string): number => works.filter((w) => w.source === id).length
  const folderChecks = (
    <>
      {sources.map((s) => (
        <Check key={s.id} checked={filter.folders[s.id] !== false} onChange={(b) => setFilter({ folders: tick(filter.folders, s.id, b) })}>
          {s.path.split('/').filter(Boolean).pop() ?? s.path} <span className="hint">{folderCount(s.id)}</span>
        </Check>
      ))}
    </>
  )
  const folderActive = sources.some((s) => filter.folders[s.id] === false)
  const anyFilter = listenActive || langActive || ageActive || groupActive || folderActive
  const selOf = (id: number): boolean | undefined => (sel.selecting ? sel.selected.has(id) : undefined)
  return (
    <div
      className={`home ${oneCol ? 'one-col' : ''} ${compactCards ? 'compact-cards' : ''}`}
      ref={homeRef}
      onScroll={(e) => !restoring.current && saveAnchor(e.currentTarget)}
      onClickCapture={sel.capture}
    >
      {ptrSpinner}
      <LibraryFab active={!sel.selecting} scrollRef={homeRef} onRefresh={() => void refresh()} onSelect={sel.start} pager={pager} />
      {sel.selecting && (
        <SelectBar
          count={sel.selected.size}
          onAll={() => sel.setAll(shown.map((w) => w.id))}
          onNone={sel.clear}
          onClose={sel.stop}
          action={
            <>
              <button className="sel-btn" title={allFav ? '즐겨찾기 해제' : '즐겨찾기에 추가'} disabled={!picked.length} onClick={() => void favPicked()}>
                {allFav ? <FavoriteIcon className="fav-ico" /> : <FavoriteOutlineIcon />}
              </button>
              <button className="sel-btn" title="그룹" disabled={!picked.length} onClick={() => setGroupSheet(true)}>
                <LabelIcon />
              </button>
            </>
          }
        />
      )}
      {groupSheet && sel.selecting && (
        <Sheet title={`그룹 · ${picked.length}개 작품`} onClose={() => setGroupSheet(false)}>
          <div className="filter-sheet">
            {groups.length === 0 && <div className="hint panel-hint">아래에 이름을 넣어 그룹을 만드세요.</div>}
            {groups.map((g) => {
              const on = picked.length > 0 && picked.every((w) => w.groupIds.includes(g.id))
              return (
                <Check key={g.id} checked={on} onChange={(b) => void groupPicked(g.id, b)}>
                  {g.name} <span className="hint">{g.count}</span>
                </Check>
              )
            })}
            <form
              className="sel-group-new"
              onSubmit={async (e) => {
                e.preventDefault()
                const name = newGroup.trim()
                if (!name) return
                await window.api.createGroup(name, picked.map((w) => w.id))
                setNewGroup('')
                await Promise.all([loadWorks(), useStore.getState().loadGroups()])
              }}
            >
              <input className="field" value={newGroup} placeholder="새 그룹 이름" enterKeyHint="done" onChange={(e) => setNewGroup(e.target.value)} />
            </form>
          </div>
        </Sheet>
      )}
      <FloatSearch
        scroller={homeRef}
        anchor={searchRowRef}
        value={draft}
        onChange={(v) => {
          setDraft(v)
          if (!v) setQuery('')
        }}
        onEnter={() => setQuery(draft.trim())}
        placeholder="제목 · 서클 · 성우 · 태그 검색"
      />
      <div className="home-head">
        <div className="home-top">
          <div className="badge">Voice</div>
        </div>
        <h1>라이브러리</h1>
        {/* the search box alone; 정렬 = the sort icon at its right end (Sorta 모바일) */}
        <form
          ref={searchRowRef}
          className="search-row m-search"
          onSubmit={(e) => {
            e.preventDefault()
            setQuery(draft.trim())
            ;(document.activeElement as HTMLElement | null)?.blur()
          }}
        >
          <SearchIcon />
          <input
            id="lib-search"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              if (!e.target.value) setQuery('')
            }}
            placeholder="제목 · 서클 · 성우 · 태그 검색"
            enterKeyHint="search"
            spellCheck={false}
          />
          {draft && (
            <button type="button" className="search-clear" title="지우기" onClick={() => (setDraft(''), setQuery(''))}>
              <CloseIcon />
            </button>
          )}
          <button type="button" className="search-sort" title="정렬" onClick={() => setSortOpen(true)}>
            <SortIcon />
          </button>
        </form>
        <div className="chips" ref={chipsRef}>
          <button
            className="chip icon"
            title={layout === 'grid' ? '격자형' : '목록형'}
            onClick={() => void saveSettings({ libLayout: layout === 'grid' ? 'list' : 'grid' })}
          >
            {layout === 'grid' ? <GridViewIcon /> : <ListIcon />}
          </button>
          <button
            className="chip icon chip-arrow"
            title={settings?.libDir === 'asc' ? '오름차순' : '내림차순'}
            onClick={() => void saveSettings({ libDir: settings?.libDir === 'asc' ? 'desc' : 'asc' })}
          >
            <Caret up={settings?.libDir === 'asc'} />
          </button>
          <button className={`chip ${!filtered ? 'active' : ''}`} onClick={() => (setFilter(ALL_FILTER), setQuery(''), setDraft(''))}>
            전체 {works.length}
          </button>
          <button className={`chip ${filter.favorites ? 'active' : ''}`} onClick={() => setFilter({ favorites: !filter.favorites })}>
            <FavoriteIcon className="fav-ico" /> 즐겨찾기 {favCount}
          </button>
          {/* 분류: 듣기 상태 · 언어 · 연령 · 그룹 · 폴더 in a sheet */}
          <button className={`chip icon ${anyFilter ? 'active' : ''}`} title="분류 (듣기 상태 · 언어 · 연령 · 그룹 · 폴더)" onClick={() => setFilterOpen(true)}>
            <AddIcon />
          </button>
        </div>
      </div>
      {sortOpen && (
        <Sheet title="정렬" onClose={() => setSortOpen(false)}>
          <div className="fb-list">
            {SORTS.map(([v, l]) => (
              <button
                key={v}
                className={`dd-opt ${(settings?.libSort ?? 'recent') === v ? 'on' : ''}`}
                onClick={() => (setSortOpen(false), void saveSettings({ libSort: v }))}
              >
                {l}
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {filterOpen && (
        <Sheet title="분류" onClose={() => setFilterOpen(false)}>
          <div className="filter-sheet">
            <section>
              <h4>듣기 상태</h4>
              {listenChecks}
            </section>
            <section>
              <h4>언어 분류</h4>
              {langChecks}
            </section>
            <section>
              <h4>연령 분류</h4>
              {ageChecks}
            </section>
            <section>
              <h4>그룹 분류</h4>
              {groupChecks}
            </section>
            <section>
              <h4>폴더 분류</h4>
              {folderChecks}
            </section>
          </div>
        </Sheet>
      )}
      {scanning && (
        <div className="scan-line">
          <span>라이브러리 스캔 {scan.total ? `${scan.done} / ${scan.total}` : ''}</span>
          <div className="bar">
            <div style={{ width: scan.total ? `${(scan.done / scan.total) * 100}%` : '30%' }} />
          </div>
        </div>
      )}
      {!filtered && !sel.selecting && <Shelf works={works} nowId={nowId} />}
      {filtered || works.some((w) => listenState(w) === 'listening') ? (
        <h2 className="list-head">{filtered ? `작품 ${list.length}` : '모든 작품'}</h2>
      ) : null}
      {list.length ? (
        layout === 'grid' ? (
          <div className="tiles">
            {shown.map((w) => (
              <Tile key={w.id} w={w} nowId={nowId} sel={selOf(w.id)} />
            ))}
          </div>
        ) : (
          <div className="lrows">
            {shown.map((w) => (
              <Row key={w.id} w={w} nowId={nowId} sel={selOf(w.id)} />
            ))}
          </div>
        )
      ) : (
        <div className="empty small hint">
          {filtered ? '조건에 맞는 작품이 없습니다.' : scanning ? '작품을 찾는 중입니다…' : '작품이 없습니다.'}
        </div>
      )}
      {list.length > pageSize && <Pager page={page} lastPage={lastPage} onPage={setPage} />}
      {list.length > 0 && (
        <div className="result-count">
          작품 {list.length}개 · {pageSize}개씩
        </div>
      )}
    </div>
  )
}
