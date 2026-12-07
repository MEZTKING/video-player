# Changelog

All notable changes to NovaPlayer. New entries are added by `node tools/release.mjs`.

## 3.2.0 — 2026-12-07

- Much faster with big playlists: opening, adding, removing and switching videos is several times quicker, and the app uses less memory
- GIF export is about twice as fast
- Opening a video and its subtitle file together now always puts the subtitles on that video
- Switching videos quickly no longer lets the previous one keep playing or end up on screen
- The converter: Cancel now really stops it, it no longer converts the wrong file, and files that are only audio are no longer converted by mistake. A video whose picture your browser can't show gets a “Fix picture” button
- Watch together: smoother syncing without jumping back and forth, and better protection against bad messages from other people
- Arrow keys now move a slider when it is selected, instead of seeking
- More subtitle files load correctly, and a broken one shows a message instead of failing silently
- Saving clips is more reliable, and audio effects explain when they can't work on a link from another website
- Offline mode keeps the streaming and watch-together add-ons, and no longer touches other websites' saved data

## 3.1.0 — 2026-12-06

- In-app updater: NovaPlayer tells you when a new version is out and updates in one click, keeping your place in the video
- "What's new" notes after every update
- The converter stays cached across updates, so it never downloads twice

## 3.0.0 — 2026-12-06

- Plays almost any file: unsupported formats are converted on your device (AVI, WMV, FLV, HEVC, Dolby/DTS sound and more)
- Subtitles inside MKV/MP4 files are found and added automatically; choose between audio tracks
- New Formats tab showing what your browser can play and what is inside a file
- ASS/SSA/SBV subtitles and automatic detection of older subtitle text encodings
- Better support for Safari, iPhone, touch screens and older browsers

## 2.0.0 — 2026-12-06

- HLS and DASH streaming with a quality picker
- Chapters, bookmarks, subtitle styling and timing
- 10-band equalizer, volume boost, balance, night mode
- Save clips and GIFs
- Playlists remembered between visits, with import and export
- Light and dark themes, installable app, watch together with friends

## 1.0.1 — 2026-12-05

- "Clear playlist" now asks you to click twice instead of showing a pop-up

## 1.0.0 — 2026-12-05

- First release: playlist, keyboard shortcuts, subtitles, A-B repeat, screenshots, picture-in-picture and more
