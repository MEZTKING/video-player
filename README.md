# ▶ NovaPlayer

A full-featured, zero-dependency HTML5 video player that runs entirely in your browser.
No build step, no server, no uploads — your files never leave your computer.

**Live demo:** https://meztking.github.io/video-player/

![NovaPlayer screenshot](docs/screenshot.png)

## Features

- **Playback** — play/pause, ±5s/±10s seek, frame-by-frame stepping, jump to 0–90%
- **Playlist** — open multiple files, drag & drop, add by URL, reorder by dragging, shuffle, remove, autoplay next
- **Seek bar** — buffered indicator, click/drag scrubbing, **hover thumbnail previews**
- **Audio** — volume slider, mute, **volume boost up to 400%** (Web Audio)
- **Speed** — 0.25× to 3× (and fine steps with `<` / `>`)
- **Subtitles** — load `.srt` or `.vtt` (SRT auto-converted), toggle on/off
- **Repeat** — loop and **A-B repeat** with a highlighted range
- **Video effects** — brightness, contrast, saturation, mirror, fit / fill / stretch
- **Screenshot** — save the current frame as PNG (with effects applied)
- **Views** — fullscreen, theater mode, Picture-in-Picture, hideable playlist
- **Remembers** — resume position per video, volume, speed, aspect, URL playlist
- **Media keys** — hardware media keys / lock-screen controls via Media Session API
- Auto-hiding controls, loading spinner, on-screen display, responsive layout

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` / `K` | Play / Pause |
| `←` / `→` | Seek −5s / +5s |
| `J` / `L` | Seek −10s / +10s |
| `↑` / `↓` | Volume |
| `0`–`9` | Jump to 0%–90% |
| `,` / `.` | Previous / next frame (paused) |
| `<` / `>` | Slower / faster |
| `M` | Mute |
| `F` / double-click | Fullscreen |
| `T` | Theater mode |
| `P` | Picture-in-Picture |
| `C` | Subtitles |
| `R` | Loop |
| `B` | Set A → set B → clear |
| `S` | Screenshot |
| `Shift+N` / `Shift+P` | Next / previous video |
| `?` | Help |

## Usage

Open `index.html` in any modern browser, or run a local server:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

Supported formats are whatever your browser can decode (MP4/H.264, WebM, Ogg, and often MKV/MOV).

## Notes

- Screenshots and volume boost on **remote URLs** require the server to send CORS headers; local files always work.
- Local files can't be restored after reload (browser security), but their resume positions are remembered.

## Project structure

```
index.html   markup
style.css    styling
player.js    all player logic
```

## License

MIT
