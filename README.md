# ▶ NovaPlayer

A full-featured video player that runs entirely in your browser — no install, no account, no build step.
Your files never leave your computer.

**Live demo:** https://meztking.github.io/video-player/ *(after GitHub Pages is enabled — see below)*

![NovaPlayer screenshot](docs/screenshot.png)

## Features

### Playback
- Play/pause, ±5s/±10s seek, frame-by-frame stepping, jump to 0–90%
- Speed 0.25×–3×, loop, **A-B repeat**, resume where you left off
- Seek bar with buffered indicator, scrubbing and **hover thumbnail previews**
- Fullscreen, theater mode, Picture-in-Picture, hardware media keys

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
- Load `.srt` or `.vtt` (several tracks per video), switch tracks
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

## Notes & limits
- Formats are whatever your browser decodes (MP4/H.264, WebM, Ogg; MKV/MOV often work in Chromium).
- Screenshots, GIF/clip export and audio effects on **web links** need the server to allow cross-origin access (CORS). Local files always work.
- Watch together uses the free public PeerJS server to introduce peers; some strict networks block peer-to-peer connections.
- Saved clips are WebM files produced by the browser recorder; some players can't seek inside them.

## Project structure

```
index.html        page markup
style.css         styles (dark + light themes)
manifest.json     installable-app manifest   sw.js   offline service worker
icons/            app icons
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
```

## License

MIT
