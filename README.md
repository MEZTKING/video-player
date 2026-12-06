# ▶ NovaPlayer

A full-featured video player that runs entirely in your browser — no install, no account, no build step.
Your files never leave your computer.

**Live demo:** https://meztking.github.io/video-player/ *(after GitHub Pages is enabled — see below)*

![NovaPlayer screenshot](docs/screenshot.png)

![Converting an unsupported AVI file on the device](docs/screenshot-converter.png)

## Features

### Playback
- Play/pause, ±5s/±10s seek, frame-by-frame stepping, jump to 0–90%
- Speed 0.25×–3×, loop, **A-B repeat**, resume where you left off
- Seek bar with buffered indicator, scrubbing and **hover thumbnail previews**
- Fullscreen, theater mode, Picture-in-Picture, hardware media keys

### Plays (almost) anything
- **Built-in converter:** when the browser can't play a file, NovaPlayer looks inside it and fixes it **on your device** — nothing is uploaded
  - Repackages files whose contents are fine but whose container isn't (FLV, AVI, TS, MKV…) in seconds, with no quality loss
  - Converts only what's needed: just the sound (Dolby AC-3/E-AC-3, DTS, TrueHD, WMA…) or the picture (Xvid/DivX, WMV, MPEG-2, HEVC where unsupported, 10-bit H.264…)
  - Convert the whole file, or just the next 10/30 minutes for big files; save the converted copy
  - Powered by FFmpeg compiled to WebAssembly; the ≈32 MB converter downloads on first use and is then cached for offline use
- **Embedded subtitles** (SRT, ASS, WebVTT, MP4 text) are extracted from MKV/MP4 files and added automatically
- **Pick any audio track** in files with several (e.g. different languages)
- **Formats tab** shows exactly which codecs your browser supports and what's inside the current file
- Detects silently failing files too: no picture, or no sound

### Streaming
- **HLS (`.m3u8`)** and **DASH (`.mpd`)** streams, loaded on demand via hls.js and dash.js
- **Quality picker** (Auto / 1080p / 720p …), live-stream badge

### Playlist
- Open many files, drag & drop, add web links, drag to reorder, shuffle, autoplay next
- **Remembered between visits** — including local files (Chrome/Edge keep file access; other browsers keep a copy of files up to 400 MB)
- **Import/export** playlists as JSON or M3U

### Chapters & bookmarks
- **Chapters**: add at the current time, import WebVTT chapter files, or paste lines like `1:23 Intro`. Shown on the seek bar and in the hover preview; `Shift+←/→` jumps between them
- **Bookmarks**: `Shift+B` saves a moment with a thumbnail; rename, jump, delete

### Subtitles
- Load **SRT, WebVTT, ASS/SSA and SBV** (several tracks per video), switch tracks
- **Automatic text-encoding detection** for older non-Unicode subtitle files (Cyrillic, Arabic, Greek, Hebrew, Turkish, Central European, Thai, Vietnamese, Chinese, Japanese, Korean…), with a manual override
- **Style**: size, colour, background, font, outline
- **Timing offset** for out-of-sync subtitles (`Z` / `X` = ∓0.1s)

### Audio
- **10-band equalizer** with 11 presets (Bass boost, Vocal, Rock, Podcast …)
- Volume boost up to 400%, left/right balance, **night mode** (compressor), mono

### Export
- **Save a clip** of any range as `.webm` (with sound)
- **Save an animated GIF** (built-in encoder, choose width & frame rate)
- Screenshot the current frame as PNG

### Watch together
- Create a room, share the 6-letter code, and everyone's play / pause / seek / speed stays in sync
- Built-in chat. Peer-to-peer (WebRTC via PeerJS) — video is never uploaded; each person plays their own copy

### Look & app
- Dark, light or match-system theme, any accent colour
- **Installable app (PWA)**: works offline, and once installed you can *Open with → NovaPlayer* from your file manager

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` / `K` | Play / Pause |
| `←` / `→` | Seek −5s / +5s |
| `J` / `L` | Seek −10s / +10s |
| `Shift+←` / `Shift+→` | Previous / next chapter |
| `↑` / `↓` | Volume |
| `0`–`9` | Jump to 0%–90% |
| `,` / `.` | Previous / next frame (paused) |
| `<` / `>` | Slower / faster |
| `M` | Mute |
| `F` / double-click | Fullscreen |
| `T` | Theater mode |
| `P` | Picture-in-Picture |
| `C` | Subtitles on/off |
| `Z` / `X` | Subtitle timing −/+ 0.1s |
| `R` | Loop |
| `B` | Set A → set B → clear |
| `Shift+B` | Bookmark |
| `S` | Screenshot |
| `Shift+N` / `Shift+P` | Next / previous video |
| `?` | Help |

## Updates

NovaPlayer keeps itself up to date:

- It checks for a new version when it starts, every few hours while open, and when you return to the tab
  (turn this off under **Tools → Updates**, or press **Check now**).
- When one is out, a small bar offers **Update now**. Your playlist, settings and the exact spot in the video are kept;
  after the reload you're back where you were, with a **What's new** summary.
- **Later** hides the reminder for a day. Updating waits if a conversion is running, and warns before leaving a watch-together room.
- Copies running somewhere else (a local server or another host) check the official site and link to the newest version.
- The offline copy refreshes itself with each update; the 32 MB converter stays cached and is never re-downloaded.

### Publishing a new version

```bash
node tools/release.mjs 3.2.0 "What changed" "Another change"   # or: patch | minor | major
git commit -am "Release 3.2.0" && git push
```

The script updates `js/version.js`, `sw.js`, `version.json` and `CHANGELOG.md` together.
A GitHub Action (`.github/workflows/version-check.yml`) fails if those versions ever disagree.
Everyone with NovaPlayer open gets the update offer within a few hours, or the next time they start it.

## Running it

Open `index.html` directly, or serve the folder (needed for the offline/installable app):

```bash
python3 -m http.server 8000
# visit http://localhost:8000
```

### Publish with GitHub Pages
1. Repo **Settings → General → Change visibility → Public** (Pages on private repos needs a paid plan)
2. **Settings → Pages** → Branch `main`, folder `/ (root)` → Save
3. Open `https://<your-username>.github.io/video-player/`

## Browser & device support

| | Chrome / Edge | Firefox | Safari (Mac) | iPhone / iPad | Android |
| --- | --- | --- | --- | --- | --- |
| Playback, playlist, subtitles, chapters, bookmarks | ✓ | ✓ | ✓ | ✓ | ✓ |
| Converter for unsupported files | ✓ | ✓ | ✓ (15+) | ✓ (iOS 15+, memory permitting) | ✓ |
| HLS / DASH streams | ✓ | ✓ | ✓ | ✓ | ✓ |
| Remember local files between visits | ✓ any size | ✓ ≤ 400 MB | ✓ ≤ 400 MB | ✓ ≤ 400 MB | ✓ |
| Clip recording | ✓ | ✓ | ✓ (MP4) | — | ✓ |
| Equalizer & audio effects | ✓ | ✓ | ✓ | ✓ | ✓ |

Fallbacks are built in for Safari's prefixed fullscreen and Picture-in-Picture, iPhone's video-only fullscreen and
read-only volume, touch screens without hover, and older engines without `plaintext-only` editing or vertical sliders.
Browsers older than about 2021 get a clear "please update" message instead of a broken page.

*Automated tests run in Chromium. Firefox and Safari support comes from feature detection and fallbacks, but they
haven't been through the same automated test run, so please report anything that misbehaves there.*

## Notes & limits
- Files your browser can't decode are converted on your device. Repackaging and sound fixes take seconds; converting the picture runs at roughly real-time speed or slower, so for long videos convert 10 or 30 minutes at a time.
- The converter needs NovaPlayer to be opened from a web address (GitHub Pages or a local server), not by double-clicking `index.html`. Files up to about 2 GB can be converted in one go.
- Image-based subtitles (Blu-ray PGS, DVD VobSub) can't be turned into text.
- Screenshots, GIF/clip export and audio effects on **web links** need the server to allow cross-origin access (CORS). Local files always work.
- Watch together uses the free public PeerJS server to introduce peers; some strict networks block peer-to-peer connections.
- Saved clips are WebM files produced by the browser recorder; some players can't seek inside them.

## Project structure

```
index.html        page markup
style.css         styles (dark + light themes)
manifest.json     installable-app manifest   sw.js   offline service worker
icons/            app icons
js/version.js     the running version          version.json   latest version + release notes (update feed)
js/updater.js     update checks, one-click update, what's new
tools/release.mjs release script               CHANGELOG.md   full history
js/core.js        playback, playlist, controls, keyboard, plugin hooks
js/library.js     remembered files (IndexedDB), playlist import/export
js/streaming.js   HLS / DASH + quality picker
js/chapters.js    chapters          js/bookmarks.js   bookmarks
js/subtitles.js   subtitle loading, styling, timing
js/audio.js       equalizer, boost, balance, night mode
js/export.js      clip recorder + GIF encoder
js/together.js    watch-together rooms and chat
js/theme.js       themes & accent colour
js/pwa.js         install prompt & service worker registration
js/compat.js      format detection and on-device conversion (FFmpeg.wasm)
vendor/ffmpeg/    @ffmpeg/ffmpeg loader (MIT); the GPL FFmpeg core is fetched from a CDN, not stored here
```

## License

MIT
