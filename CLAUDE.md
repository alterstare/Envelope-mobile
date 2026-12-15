# Envelope 모바일 — handoff

Android app (Capacitor 8 + React + TS + zustand, same setup as Sorta 모바일) for
**Envelope** (PC, `Desktop/code/doujin_player`): the doujin voice player on a phone.
Main feature: **떠 있는 자막** — only the subtitle lines float over other apps
(PIP from the LP bar too, since 2026-12-03). Commits: subject-only, **no Claude trailer**.

## How it works

- 라이브러리 폴더 = NAS (SMB / WebDAV, `/nas/<conn>/<path>`) or a phone folder
  (MANAGE_EXTERNAL_STORAGE, real paths). NAS code copied from Sorta 모바일
  (`Vfs` / `WebDavFs` / `SmbFs` / `DualFs` / `NasStore`), plus `openAt(rel, offset)`
  for seeking (WebDAV Range, SMB read at offset).
- A folder with Envelope's **모바일 정보 파일** `.envelope/mobile.envpack` (gzip JSON,
  `src/shared/mobilePack.ts` — **must stay identical in the Envelope repo**) is read
  from it — also the pack of the nearest folder ABOVE it (a folder inside an Envelope
  library folder: `findPack`, source `root` = the pack's folder, its works under the
  added folder only; none there → scanned); else scanned with Envelope's own scan ported to the plugin's readdir
  (`src/backend/envcore/` — no 뷁어 repair, no length probe). Cached as
  `<filesDir>/library-<source>.json`; packs re-read at start when their mtime changes,
  scans only on 다시 읽기.
- `backend/library.ts` builds Envelope's `WorkSummary` / `WorkDetail` (ports of
  core/library buildGroups / listWorks / workDetail). State (즐겨찾기, 평점, 그룹,
  이어 듣기, 북마크, 싱크, SE / 판, 감상 횟수) in localStorage `env-state`
  (`backend/state.ts`).
- **Shared with Envelope (PC) like Sorta 모바일** (`backend/sync.ts`): every change is
  a `MobileEdit`, applied locally at once and, in a folder with a pack, written ~2.5 s
  later (30 s when only positions changed) as `.envelope/mobile/<device>-<ms>.json`.
  Envelope (설정 › 모바일 공유 on) applies + deletes them and rewrites the pack. On
  every pack read the pack's state replaces the phone's for that folder, then the
  journal (`env-journal`) is laid on top, minus entries whose file is gone and older
  than the pack. Packs are re-read at start and on resume. Scanned folders (no pack)
  keep state on the phone only.
- `backend/api.ts` = `window.api` with the PC app's call names, so the Envelope
  screens run almost unchanged.

- **이름 번역** (album page's translate button, 2026-12-04): translated on the phone
  with 설정 › 번역 (engine + key, `Settings.translator` …) — Envelope's
  `core/translate` copied as `envcore/translate.ts` (DeepL as JSON) + `envcore/names.ts`;
  `http.ts appFetch` = WebView fetch, else CapacitorHttp (DeepL has no CORS). Names
  (title + track file stems, `library.nameItems`) → `{op:'names'}` edit: kept in
  `WorkUser.names` (path in the work folder, '' = title; survives packs) and shown by
  `library.named`; in a pack folder Envelope stores them in its names table.

- **업데이트 알림** (2026-12-04, Sorta 모바일's `update.ts`): at start (setting
  `autoUpdate`, 설정 › 업데이트) GitHub `alterstare/Envelope-mobile` releases/latest;
  newer tag → toast + 설정's [업데이트] = the release page in the browser (no APK
  download / install in the app — Play Protect). CSP `connect-src 'self' https:` (it
  was 'self' only: every outside fetch failed).
- **Wide screens** (2026-12-04): `Library.tsx WIDE_W` = 600 css px → 2 cards per row
  (always 2, mobile.css); the LP bar grows: <600 38/58/36 (bar/record/step), ≥600
  50/78/48, ≥900 58/93/56. LP bar shows only tabs whose work is in the library (a
  stale id drew nothing → the 설정 · PIP · 자막만 buttons rose to the top); 1번 keeps
  8px above the buttons; the bar scrolls to the bottom when the tabs change.

## Native (`android/app/src/main/java/com/alterstare/envelope`)

- `PlaybackService` — Media3 ExoPlayer in a `MediaSessionService` (background play,
  media notification with extra buttons 떠 있는 자막 on/off + 잠금, headset keys).
  The queue = one work's main tracks (or the one extra). JS sends each item's cues
  (`playerCues`); progress is recorded natively (prefs `player`) and drained by JS
  (`playerDrain`) since the WebView may sleep. Sleep timer native (fade 10 s, pause at
  end of track / work via `setPauseAtEndOfMediaItems`).
- `NasDataSource` (+ `Routing`) — `envnas://f/nas/...` for ExoPlayer.
- `SubOverlay` — TYPE_APPLICATION_OVERLAY window, Envelope `.sub-strip` look (each
  line a dark rounded box, 600 white, translation 0.85× #e3dcff). Unlocked: vertical
  drag, tap → [작게][크게][잠금][닫기]. Locked: FLAG_NOT_TOUCHABLE + alpha 0.8 (Android
  12+ only passes touches through windows ≤ 0.8 opaque). Hidden while the app is on
  screen (setting). Needs "다른 앱 위에 표시" (`overlayPermission`).
- `EnvWebViewClient` — `https://localhost/_s/{img|th|raw}/<b64url>`.

## UI (`src/renderer/src`)

Envelope's renderer files copied (styles.css + env.css untouched, `mobile.css` after
them) — the phone is always Envelope's "small window" (Spotify mobile). Removed: file
tools, editor, auto subtitles, context menus, volume.
2026-11-29: **LP bar** on the right (`LpTabs.tsx`, the PC small window's 38px bar /
58px records): at its bottom the small window's `.lp-foot` — 설정 · PIP · 최소화
(자막만) — and the records stack up from right above it (1번 lowest),
tap = open + ready the player paused, × on the record on screen; tabs (works opened
or played) in localStorage `env-tabs`. **Library tools from Halftone 모바일**
(`libraryTools.tsx`): pull down at the top = 새로고침 (refreshPacks + list; on a later
page = previous page), pull up past the bottom = next page, round + at the bottom
right (새로고침 · 작품 선택 · 페이지 이동), 작품 선택 bar (즐겨찾기 · 그룹 sheet).
**폴더 분류** in the 분류 sheet (설정's 라이브러리 폴더, `WorkSummary.source`). Card play
button = the album page's (52px × 0.85). **지금 재생 gestures** (2026-12-16, `touch.ts usePull`):
pull down anywhere on the player (inner scrollers at their top, not on a slider) =
close — the sheet follows the finger, past ¼ height or a flick slides out, else
springs back; a tap on empty space no longer closes it (▾ / back slide it out too).
Mini bar: tap or pull up = open. 지금 재생 is a layer (`.now-layer`) over the screen
it closes to (App `under` = the history entry before it, else the library), which
stays mounted — seen while pulling, scroll kept after closing (checked on the
emulator 2026-12-16). Notification (Android 15 emulator): prev · seek bar · next ·
떠 있는 자막 · 잠금 come from Media3 as is. 지금 재생 › **목록** (queue_music, the PC's):
the work's tracks in the picture's place (store `trackList`). **표지**: ‹ n / N › on
the album cover's top right (지금 재생's buttons, `CoverSwitch`) — the picture shown last
is the cover: a `work` edit `set.cover` (folder picture rel; state `coverPick`, unset =
the pack's `coverPick`). 지금 재생's ‹ › remember the picture per track (`{op:'image'}`,
state `trackImages`, `TrackGroup.image`; player `trackImage`), shared with the PC. **PIP** (`enterPip`): 지금 재생 opened, then `pipEnter` (16:9); MainActivity's
`onPictureInPictureModeChanged` → `pip` event → `.app.pip` shows only the `.stage`
(picture + subtitles); app counts as on screen in PIP (`setAppVisible`). **최소화 (자막만)**
(`SubsOnlyButton`): 떠 있는 자막 on (asks the permission) + `exitApp`. **즐겨찾기 폴더** (2026-12-03, Halftone's): folders with Envelope's pack → the PC moves them (its 설정 › 즐겨찾기 폴더; the phone's heart is applied there). Folders the phone reads itself (kind 'scan') → settings `favDirs` (source id → a folder inside it, picked with the heart button on the source row, `FavFolder` + `FolderBrowser root`) + `favoriteMoveToFolder`: `library.moveFavorite` renames the work folder via `fsRename` (Vfs.rename; phone → File.renameTo, NAS → MOVE / SMB rename), rewrites every rel of the cached PackWork, moves the state key (same id, `WorkUser.home` = where it was). readSource reads the favorites folder on its own (its folders are works) and hearts works first seen there. Android back: `touch.ts` stack → App `back()`; on the
library the app goes behind (`exitApp` = moveTaskToBack, playback stays).

## Build / test

```
npm run typecheck
npm run sync                       # vite build + cap sync android
cd android && JAVA_HOME=~/.jdks/jdk-21.0.12.1+1 ./gradlew.bat assembleDebug
```
Emulator (`mm_test`): `.scratch/gen.mjs` (fake library: sine wavs, vtt, solid covers)
→ `.scratch/dav.mjs` (WebDAV :8765, test/test → `http://10.0.2.2:8765/`),
`.scratch/fwd.sh` then `node .scratch/cdp.mjs "<js>"` evaluates in the WebView.
Overlay permission on the emulator: `adb shell appops set com.alterstare.envelope SYSTEM_ALERT_WINDOW allow`.

## Notes / not done

- Release signing / update notice; video tracks play as audio only (by choice).
- Notification artwork: sent square (whole cover over its blurred copy); Android
  13+'s media card still crops it to the card as for every player.
- Verified PC ⇄ phone round trip on the emulator with a temporary Envelope
  harness (PC core against `.scratch/nas/voice`).
