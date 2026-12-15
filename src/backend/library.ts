// The library on the phone. Each 라이브러리 폴더 (NAS or phone) is read from
// Envelope's 모바일 정보 파일 when the folder has one (.envelope/mobile.envpack —
// repaired / translated names, lengths, DLsite info, the program's subtitles),
// else scanned with Envelope's own scan (envcore/scan.ts). Either way a folder
// becomes a list of PackWork, cached in the app's files, and the screens get
// Envelope's WorkSummary / WorkDetail built from it (ports of core/library).
//
// What the user does (즐겨찾기, 평점, 그룹, 이어 듣기, 북마크, 싱크 …) is kept in
// state.ts. In a folder with a pack it is shared with Envelope (sync.ts): the
// pack's state, with the phone's edits Envelope hasn't applied yet on top.
import type { Bookmark, Edition, Group, LibrarySource, Settings, SubFile, TrackGroup, TrackVersion, WorkDetail, WorkSummary, SePref, FormatPref } from '../shared/types'
import type { MobilePack, PackTrack, PackWork } from '../shared/mobilePack'
import { PACK_FILE, PACK_FORMAT } from '../shared/mobilePack'
import { native, joinPath, readGzipText } from './native'
import { naturalCompare } from './envcore/normalize'
import { contentLangOfName, langOfName } from './envcore/subtitle'
import { findWorks, scanWork, splitByTrackCode } from './envcore/scan'
import type { ScannedWork } from './envcore/scan'
import { userOf, workUsers, saveState, state, groupIdByName, editUser } from './state'
import type { WorkUser } from './state'
import { replay, setShared } from './sync'

export const FINISHED_MARGIN = 10 // s before the end that count as heard to the end
export const APP_SUB = 'envsub:'

// One library folder as last read.
export interface SourceData {
  id: string
  // Where work rels start: the folder itself, or for a folder inside an
  // Envelope library folder that one (its pack's rels + .envelope are there).
  root: string
  src?: string // the 라이브러리 폴더 as added (unset in caches written before = root)
  kind: 'pack' | 'scan'
  readAt: number
  packAt: number // pack's createdAt (0 = scanned)
  packMtime: number
  works: PackWork[]
  subs: Record<string, Record<string, string>> // track rel → lang → .envelope/subs file
  groups?: string[]
}

const sources = new Map<string, SourceData>()
let dataDir = ''
// numeric ids the screens use ⇄ "<source>|<work rel>"
const keyOfId = new Map<number, string>()

export async function initLibrary(dir: string, list: LibrarySource[]): Promise<void> {
  dataDir = dir
  setShared((id) => (sources.get(id)?.kind === 'pack' ? sources.get(id)!.root : null))
  for (const s of list) {
    try {
      const d = JSON.parse((await native.fsReadText({ path: cachePath(s.id) })).data) as SourceData
      if ((d.src ?? d.root) === s.path) sources.set(s.id, d)
    } catch {
      // not read yet
    }
  }
  indexIds()
}

const cachePath = (id: string): string => `${dataDir}/library-${id}.json`

function indexIds(): void {
  keyOfId.clear()
  for (const [sid, d] of sources) for (const w of d.works) keyOfId.set(idOf(`${sid}|${w.rel}`), `${sid}|${w.rel}`)
}

function idOf(key: string): number {
  let id = state.ids[key]
  if (!id) {
    id = state.nextId++
    state.ids[key] = id
    saveState()
  }
  return id
}

export const hasSource = (id: string): boolean => sources.has(id)
export const sourceInfo = (id: string): SourceData | undefined => sources.get(id)

export function dropSource(id: string): void {
  sources.delete(id)
  indexIds()
}

// ---- reading a folder ----

export interface ReadResult {
  kind: 'pack' | 'scan'
  works: number
}

// Envelope's pack for a folder: in the folder itself, else in the nearest
// folder above it (a folder inside an Envelope library folder) — up to the NAS
// share / phone storage root.
export async function findPack(path: string): Promise<{ root: string; mtime: number } | null> {
  let p = path.replace(/\/+$/, '')
  for (;;) {
    const st = await native.fsStat({ path: joinPath(p, PACK_FILE) }).catch(() => null)
    if (st?.exists) return { root: p, mtime: st.mtime }
    if (/^\/nas\/[^/]+$/.test(p) || /^\/storage\/[^/]+(\/0)?$/.test(p) || p.split('/').length <= 2) return null
    p = p.slice(0, p.lastIndexOf('/'))
  }
}

// The pack when the folder (or one above it) has one, else a scan.
// onStep(done, total) while scanning.
export async function readSource(s: LibrarySource, onStep: (done: number, total: number) => void, force = false, favDir?: string): Promise<ReadResult> {
  const found = await findPack(s.path)
  const old = sources.get(s.id)
  // Same pack as last time (a folder it has no works for stays scanned until it changes).
  if (found && !force && old && old.packMtime === found.mtime && (old.kind === 'scan' || old.root === found.root)) return { kind: old.kind, works: old.works.length }
  let data: SourceData | null = null
  if (found) {
    onStep(0, 0)
    const pack = JSON.parse(await readGzipText(joinPath(found.root, PACK_FILE))) as MobilePack
    if (pack.format !== PACK_FORMAT) throw new Error('모바일 정보 파일을 읽을 수 없습니다 (형식이 다름)')
    // A folder inside the pack's folder (or one work): only the works in it.
    const dir = s.path.replace(/\/+$/, '')
    const sub = found.root === dir ? '' : dir.slice(found.root.length + 1)
    const works = sub ? pack.works.filter((w) => w.rel === sub || w.rel.startsWith(sub + '/') || w.rel.startsWith(sub + '|')) : pack.works
    // None of them in the pack (a folder Envelope doesn't have yet) → scanned below.
    if (works.length || !sub)
      data = { id: s.id, root: found.root, src: s.path, kind: 'pack', readAt: Date.now(), packAt: pack.createdAt, packMtime: found.mtime, works, subs: pack.subs ?? {}, groups: pack.groups ?? [] }
  }
  if (!data) {
    // A 즐겨찾기 폴더 is read on its own: its works are the folders in it, not the folder itself.
    const fav = favDir && under(favDir, s.path) && favDir !== s.path ? favDir : null
    const dirs = (await findWorks(s.path)).filter((d) => !fav || !(under(d, fav) || under(fav, d)))
    if (fav && (await native.fsStat({ path: fav }).catch(() => null))?.exists) dirs.push(...(await findWorks(fav)))
    const works: PackWork[] = []
    for (let i = 0; i < dirs.length; i++) {
      onStep(i, dirs.length)
      const w = await scanWork(dirs[i])
      for (const part of splitByTrackCode(w) ?? [w]) works.push(fromScan(s.path, part))
    }
    onStep(dirs.length, dirs.length)
    data = { id: s.id, root: s.path, src: s.path, kind: 'scan', readAt: Date.now(), packAt: 0, packMtime: found?.mtime ?? 0, works, subs: {} }
    // a work newly found in the 즐겨찾기 폴더 gets the heart (Halftone's rule)
    if (fav)
      for (const w of works) {
        const key = `${s.id}|${w.rel}`
        if (!state.ids[key] && under(joinPath(s.path, w.rel.split('|')[0]), fav)) editUser(key).favorite = true
      }
  }
  sources.set(s.id, data)
  indexIds()
  if (data.kind === 'pack') {
    applyPack(s.id, data)
    await replay(s.id, data.packAt, (rel) => `${s.id}|${rel}`)
  }
  await native.fsWriteText({ path: cachePath(s.id), data: JSON.stringify(data) })
  return { kind: data.kind, works: data.works.length }
}

const relOf = (root: string, p: string): string => p.slice(root.replace(/\/+$/, '').length + 1)

function fromScan(root: string, w: ScannedWork): PackWork {
  const rel = (p: string): string => relOf(root, p)
  const subsLangs: Record<string, 'user'> = {}
  for (const t of w.tracks) for (const s of t.subs) {
    const l = contentLangOfName(s.path) ?? s.lang
    if (l && l !== 'other') subsLangs[l] = 'user'
  }
  return {
    id: 0,
    rel: rel(w.path),
    code: w.code,
    title: w.title,
    folderTitle: w.title,
    dlTitle: null,
    cover: w.cover ? rel(w.cover) : null,
    images: w.images.map(rel),
    addedAt: w.addedAt ?? Date.now(),
    circle: null,
    voices: [],
    tags: [],
    content: { scripts: [], subs: subsLangs, voice: 'ja' },
    age: null,
    lang: 'ja',
    mojibake: false,
    sePref: null,
    edition: null,
    favorite: false,
    rank: 0,
    plays: 0,
    lastPlayedAt: null,
    lastGroup: null,
    groups: [],
    progress: {},
    offsets: {},
    bookmarks: [],
    tracks: w.tracks.map(
      (t, i): PackTrack => ({
        id: i + 1,
        rel: rel(t.path),
        title: t.title,
        ext: t.ext,
        kind: t.kind,
        role: t.role,
        edition: t.edition,
        editionKey: t.editionKey,
        se: t.se,
        formatDir: t.formatDir,
        groupKey: t.groupKey,
        sort: t.sort,
        duration: null,
        bitrate: null,
        relDir: t.relDir,
        subs: t.subs.map((s) => ({ rel: rel(s.path), lang: s.lang }))
      })
    )
  }
}

// The pack's state is the shared one: it replaces the phone's for every work
// in the folder (the phone's own edits are laid on top again by sync.replay).
function applyPack(sid: string, d: SourceData): void {
  for (const g of d.groups ?? []) groupIdByName(g)
  for (const w of d.works) {
    const old = state.works[`${sid}|${w.rel}`]
    const u: WorkUser = {
      favorite: w.favorite,
      rank: w.rank,
      groups: (w.groups ?? []).map(groupIdByName),
      plays: w.plays,
      lastPlayedAt: w.lastPlayedAt,
      lastGroup: w.lastGroup,
      sePref: w.sePref,
      edition: w.edition,
      progress: Object.fromEntries(Object.entries(w.progress).map(([k, p]) => [k, { position: p.position, duration: p.duration, at: p.at ?? 0 }])),
      offsets: { ...w.offsets },
      coverPick: w.coverPick ?? null,
      trackImages: { ...w.trackImages },
      names: old?.names, // the phone's own 이름 번역 (sent to Envelope too)
      // ids kept for bookmarks the phone already shows
      bookmarks: w.bookmarks.map((b) => ({
        id: old?.bookmarks.find((x) => x.groupKey === b.groupKey && Math.abs(x.position - b.position) < 0.5)?.id ?? state.nextId++,
        groupKey: b.groupKey,
        position: b.position,
        name: b.name,
        createdAt: b.createdAt
      }))
    }
    state.works[`${sid}|${w.rel}`] = u
  }
  saveState()
}

// ---- building what the screens show (core/library ports) ----

const LOSSLESS = new Set(['.wav', '.flac'])
export function chooseVersion(vs: TrackVersion[], se: SePref, format: FormatPref): TrackVersion {
  const seRank = (v: TrackVersion): number => (v.se === se ? 0 : v.se === 'unknown' ? 1 : 2)
  const fmtRank = (v: TrackVersion): number => (LOSSLESS.has(v.ext) === (format === 'lossless') ? 0 : 1)
  return [...vs].sort(
    (a, b) => seRank(a) - seRank(b) || fmtRank(a) - fmtRank(b) || (b.bitrate ?? 0) - (a.bitrate ?? 0) || naturalCompare(a.path, b.path)
  )[0]
}

function editionsOf(tracks: PackTrack[]): Edition[] {
  const m = new Map<string, string>()
  for (const t of tracks) if (t.role === 'main' && !m.has(t.editionKey)) m.set(t.editionKey, t.edition || '기본')
  if (m.size <= 1) return []
  return [...m].map(([key, label]) => ({ key, label })).sort((a, b) => naturalCompare(a.label, b.label))
}

const abs = (root: string, rel: string): string => joinPath(root, rel)

function subFile(sid: string, root: string, s: { rel: string; lang: SubFile['lang'] }): SubFile {
  if (s.rel.startsWith(APP_SUB)) {
    const rest = s.rel.slice(APP_SUB.length)
    const at = rest.indexOf(':')
    return { path: `${APP_SUB}${rest.slice(0, at)}:${sid}|${rest.slice(at + 1)}`, lang: s.lang }
  }
  const path = abs(root, s.rel)
  return { path, lang: s.lang ?? langOfName(path) }
}

function versionOf(sid: string, root: string, t: PackTrack): TrackVersion {
  return {
    id: t.id,
    path: abs(root, t.rel),
    title: t.title,
    ext: t.ext,
    kind: t.kind,
    se: t.se,
    formatDir: t.formatDir,
    relDir: t.relDir,
    bitrate: t.bitrate,
    duration: t.duration,
    subs: t.subs.map((s) => subFile(sid, root, s))
  }
}

function buildGroups(sid: string, root: string, w: PackWork, u: WorkUser, s: Settings): { groups: TrackGroup[]; editions: Edition[]; edition: string } {
  const editions = editionsOf(w.tracks)
  const want = u.edition ?? w.edition
  const edition = editions.length ? (editions.some((e) => e.key === want) ? want! : editions[0].key) : ''
  const sePref = u.sePref ?? w.sePref ?? s.sePref
  const byGroup = new Map<string, PackTrack[]>()
  for (const t of w.tracks) {
    if (t.role === 'main' && editions.length && t.editionKey !== edition) continue
    const g = byGroup.get(t.groupKey)
    if (g) g.push(t)
    else byGroup.set(t.groupKey, [t])
  }
  const roleOrder = { main: 0, extra: 1, sample: 2 }
  const groups = [...byGroup.entries()]
    .sort(([, a], [, b]) => roleOrder[a[0].role] - roleOrder[b[0].role] || a[0].sort - b[0].sort)
    .map(([key, rows]): TrackGroup => {
      const versions = rows.map((t) => versionOf(sid, root, t))
      const chosen = chooseVersion(versions, sePref, s.formatPref)
      const p = u.progress[key]
      // a length the player learned on the phone fills one the scan didn't know
      const duration = chosen.duration ?? versions.find((v) => v.duration)?.duration ?? p?.duration ?? null
      const d = p?.duration ?? duration
      return {
        key,
        title: chosen.title,
        role: rows[0].role,
        versions,
        chosen: chosen.id,
        position: p?.position ?? 0,
        duration,
        finished: !!p && !!d && p.position >= d - FINISHED_MARGIN,
        subOffset: u.offsets[key] ?? 0,
        image: u.trackImages?.[key] ? abs(root, u.trackImages[key]) : null
      }
    })
  return { groups, editions, edition }
}

// The work with the names translated on the phone (이름 번역) in place.
const folderOf = (w: PackWork): string => w.rel.split('|')[0]
function named(w: PackWork, key: string): PackWork {
  const m = state.works[key]?.names
  if (!m) return w
  const folder = folderOf(w)
  return {
    ...w,
    title: m[''] ?? w.title,
    tracks: w.tracks.map((t) => {
      const n = m[t.rel.slice(folder.length + 1)]
      return n ? { ...t, title: n } : t
    })
  }
}

function each(fn: (sid: string, d: SourceData, w: PackWork, key: string) => void): void {
  for (const [sid, d] of sources) for (const w of d.works) fn(sid, d, named(w, `${sid}|${w.rel}`), `${sid}|${w.rel}`)
}

// 이름 번역: the work's title and its track names as Envelope sends them
// (title without the code; a file's name without its extension), by path
// relative to the library folder (the work's own rel = its title).
export function nameItems(id: number): { rel: string; name: string }[] {
  const f = find(id, false)
  if (!f) return []
  const w = f.w
  const title = [w.folderTitle, w.dlTitle, w.title].find((t) => t && /[぀-ヿ㐀-鿿]/.test(t)) ?? w.folderTitle
  const out = [{ rel: w.rel, name: title }]
  for (const t of w.tracks) {
    const file = t.rel.slice(t.rel.lastIndexOf('/') + 1)
    out.push({ rel: t.rel, name: file.replace(/(?:\.(?:ja|ko|en|jp|kr))?\.[0-9a-z]{1,5}$/i, '') })
  }
  return out
}

let shuffleSeed = (Math.random() * 2 ** 32) >>> 0
let lastSort: Settings['libSort'] | null = null
function shuffleKey(id: number): number {
  let h = (id ^ shuffleSeed) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  return (h ^ (h >>> 16)) >>> 0
}

export function listWorks(s: Settings): WorkSummary[] {
  const out: WorkSummary[] = []
  each((sid, d, w, key) => {
    const u = userOf(key)
    const { groups } = buildGroups(sid, d.root, w, u, s)
    const main = groups.filter((g) => g.role === 'main')
    const known = main.filter((g) => g.duration)
    out.push({
      id: idOf(key),
      path: abs(d.root, w.rel),
      code: w.code,
      title: w.title,
      cover: coverOf(d, w, u),
      source: sid,
      tracks: main.length,
      duration: known.length ? known.reduce((n, g) => n + g.duration!, 0) : null,
      played: main.filter((g) => g.position > 0).length,
      finished: main.filter((g) => g.finished).length,
      addedAt: w.addedAt,
      lastPlayedAt: u.lastPlayedAt,
      mojibake: w.mojibake,
      favorite: u.favorite,
      rank: u.rank,
      plays: u.plays,
      groupIds: u.groups,
      lang: w.lang,
      subtitled: main.filter((g) => g.versions.some((v) => v.subs.length)).length,
      folderTitle: w.folderTitle,
      circle: w.circle,
      voices: w.voices,
      tags: w.tags,
      content: w.content,
      age: w.age,
      dlFetched: !!w.dlTitle,
      covers: { folder: null, dlsite: null, pref: null }
    })
  })
  const by: Record<Settings['libSort'], (a: WorkSummary, b: WorkSummary) => number> = {
    recent: (a, b) => (a.lastPlayedAt ?? 0) - (b.lastPlayedAt ?? 0) || a.addedAt - b.addedAt,
    added: (a, b) => a.addedAt - b.addedAt,
    title: (a, b) => naturalCompare(a.title, b.title),
    code: (a, b) => naturalCompare(a.code ?? '~', b.code ?? '~'),
    length: (a, b) => (a.duration ?? 0) - (b.duration ?? 0),
    rank: (a, b) => a.rank - b.rank || naturalCompare(b.title, a.title),
    plays: (a, b) => a.plays - b.plays || (a.lastPlayedAt ?? 0) - (b.lastPlayedAt ?? 0),
    random: (a, b) => shuffleKey(a.id) - shuffleKey(b.id)
  }
  if (s.libSort === 'random' && lastSort !== 'random') shuffleSeed = (Math.random() * 2 ** 32) >>> 0
  lastSort = s.libSort
  out.sort(by[s.libSort] ?? by.recent)
  return s.libDir === 'desc' ? out.reverse() : out
}

function find(id: number, shown = true): { sid: string; d: SourceData; w: PackWork; key: string } | null {
  const key = keyOfId.get(id)
  if (!key) return null
  const at = key.indexOf('|')
  const sid = key.slice(0, at)
  const d = sources.get(sid)
  const w = d?.works.find((x) => x.rel === key.slice(at + 1))
  return d && w ? { sid, d, w: shown ? named(w, key) : w, key } : null
}

export const workKey = (id: number): string | null => keyOfId.get(id) ?? null

// 표지 (‹ › on the album cover). The pack's cover is what Envelope shows (its own pick, if it has
// one); the phone's pick is a picture of the folder (rel).
// The cover Envelope chooses itself: the pack's cover unless that is a pick.
function autoCoverOf(d: SourceData, w: PackWork): string | null {
  if (w.coverPick) return w.autoCover ? abs(d.root, w.autoCover) : null
  return w.cover ? abs(d.root, w.cover) : null
}
function coverOf(d: SourceData, w: PackWork, u: WorkUser): string | null {
  const pick = u.coverPick === undefined ? (w.coverPick ?? null) : u.coverPick
  if (pick) return abs(d.root, pick)
  return autoCoverOf(d, w) ?? (w.coverPick && w.images[0] ? abs(d.root, w.images[0]) : null)
}
export function coverChoices(id: number): { images: string[]; auto: string | null; pick: string | null; dlsite: string | null } | null {
  const f = find(id)
  if (!f) return null
  const { d, w, key } = f
  const u = userOf(key)
  const auto = autoCoverOf(d, w)
  const pick = u.coverPick === undefined ? (w.coverPick ?? null) : u.coverPick
  const images = [...new Set([auto, ...w.images.map((x) => abs(d.root, x))].filter((x): x is string => !!x))]
  return { images, auto, pick: pick ? abs(d.root, pick) : null, dlsite: null }
}
// a picture's rel in the work's library folder ('' = not in it)
export function relIn(id: number, path: string): string | null {
  const f = find(id)
  if (!f) return null
  const root = f.d.root.replace(/\/+$/, '')
  return path.startsWith(root + '/') ? path.slice(root.length + 1) : null
}

export function workDetail(id: number, s: Settings): WorkDetail | null {
  const f = find(id)
  if (!f) return null
  const { sid, d, w, key } = f
  const u = userOf(key)
  const { groups, editions, edition } = buildGroups(sid, d.root, w, u, s)
  const order = groups.map((g) => g.key)
  const bookmarks: Bookmark[] = u.bookmarks
    .map((b) => ({ ...b, workId: id }))
    .sort((a, b) => order.indexOf(a.groupKey) - order.indexOf(b.groupKey) || a.position - b.position)
  return {
    id,
    path: abs(d.root, w.rel),
    code: w.code,
    title: w.title,
    cover: coverOf(d, w, u),
    images: w.images.map((x) => abs(d.root, x)),
    editions,
    edition,
    sePref: u.sePref ?? w.sePref ?? s.sePref,
    hasSeChoice: groups.some((g) => g.versions.some((v) => v.se === 'on') && g.versions.some((v) => v.se === 'off')),
    groups,
    lastGroup: u.lastGroup,
    mojibake: w.mojibake,
    favorite: u.favorite,
    rank: u.rank,
    groupIds: u.groups,
    lang: w.lang,
    folderTitle: w.folderTitle,
    dlTitle: w.dlTitle,
    circle: w.circle,
    tags: w.tags,
    content: w.content,
    age: w.age,
    voices: w.voices,
    bookmarks
  }
}

// Where a subtitle kept in Envelope is ("envsub:<lang>:<source>|<track rel>"
// → <folder>/.envelope/subs/<file>.vtt), null when the pack doesn't list it.
export function appSubFile(path: string): string | null {
  const rest = path.slice(APP_SUB.length)
  const at = rest.indexOf(':')
  const lang = rest.slice(0, at)
  const ref = rest.slice(at + 1)
  const bar = ref.indexOf('|')
  const d = sources.get(ref.slice(0, bar))
  const rel = d?.subs[ref.slice(bar + 1)]?.[lang]
  return d && rel ? joinPath(d.root, rel) : null
}

// A work's folder and its path in it (for edits Envelope reads), by phone id.
export function refOf(id: number): { source: string; rel: string } | null {
  const key = keyOfId.get(id)
  if (!key) return null
  const bar = key.indexOf('|')
  return { source: key.slice(0, bar), rel: key.slice(bar + 1) }
}

export function listGroups(): Group[] {
  const users = workUsers()
  const live = new Set<string>()
  each((_s, _d, _w, key) => live.add(key))
  return state.groups.map((g) => ({
    id: g.id,
    name: g.name,
    count: [...users].filter(([k, u]) => live.has(k) && u.groups.includes(g.id)).length
  }))
}

export function worksIn(sourceId: string): number {
  return sources.get(sourceId)?.works.length ?? 0
}

// ---- 즐겨찾기 폴더 (a folder the phone reads itself) ----

const under = (p: string, dir: string): boolean => p === dir || p.startsWith(dir.replace(/\/+$/, '') + '/')

// With a 즐겨찾기 폴더 for the work's 라이브러리 폴더: a heart moves the work
// folder into it (" (2)" when the name is taken), unhearting moves it back
// (WorkUser.home). The work keeps its id and what the user did; its paths in
// the cached list follow. Folders with Envelope's pack are left to the PC; a
// work split out of a shared folder has no folder of its own. true = moved.
export async function moveFavorite(id: number, on: boolean, favDir: string | undefined): Promise<boolean> {
  const ref = refOf(id)
  const d = ref && sources.get(ref.source)
  if (!ref || !d || d.kind !== 'scan' || !favDir || ref.rel.includes('|')) return false
  const key = `${ref.source}|${ref.rel}`
  const from = joinPath(d.root, ref.rel)
  const home = userOf(key).home
  let to: string
  if (on) {
    if (under(from, favDir)) return false
    to = await freePath(favDir, ref.rel.split('/').pop()!)
  } else {
    if (!home) return false
    const h = joinPath(d.root, home)
    to = await freePath(h.slice(0, h.lastIndexOf('/')), h.slice(h.lastIndexOf('/') + 1))
  }
  await native.fsMkdir({ path: to.slice(0, to.lastIndexOf('/')) })
  await native.fsRename({ from, to })
  const rel = relOf(d.root, to)
  // every path of the work in the list: "<rel>" / "<rel>/…"
  const swap = (v: unknown): unknown =>
    typeof v === 'string'
      ? v === ref.rel || v.startsWith(ref.rel + '/') ? rel + v.slice(ref.rel.length) : v
      : Array.isArray(v)
        ? v.map(swap)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]))
          : v
  d.works = d.works.map((w) => (w.rel === ref.rel ? (swap(w) as PackWork) : w))
  // the phone's record of the work goes along (same id)
  const newKey = `${ref.source}|${rel}`
  const u = editUser(key)
  if (on) u.home = home ?? ref.rel
  else delete u.home
  state.works[newKey] = u
  delete state.works[key]
  state.ids[newKey] = id
  delete state.ids[key]
  saveState()
  indexIds()
  await native.fsWriteText({ path: cachePath(d.id), data: JSON.stringify(d) })
  return true
}

// <dir>/<name>, or "<name> (2)" … when that is taken
async function freePath(dir: string, name: string): Promise<string> {
  let p = joinPath(dir, name)
  for (let i = 2; (await native.fsStat({ path: p }).catch(() => null))?.exists; i++) p = joinPath(dir, `${name} (${i})`)
  return p
}
