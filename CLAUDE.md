# Working on NovaPlayer

## Standing rule: every app ships with an in-app updater
The owner wants an in-app updater in **every** project like this (web apps, PWAs, desktop/mobile apps, games,
tools people keep open or install). Add it by default, without being asked, and keep it working when changing things.

Reference implementation in this repo — copy the pattern:
- `version.json` — update feed: current version, date, release-note history
- `js/version.js` — the version the running files belong to
- `js/updater.js` — checks at start, every 6 h and on returning to the tab; update bar (What's new / Later /
  Update now); one-click update that preserves the user's state (here: playlist, settings, playback position);
  "What's new" after updating; copies hosted elsewhere check the official site and link to it
- `sw.js` — versioned app cache, `no-cache` revalidation, large libraries in a separate cache kept across updates
- `tools/release.mjs` — bumps every version file + `CHANGELOG.md` in one step
- `.github/workflows/version-check.yml` — CI fails if the version files disagree

## Releasing a new version
After user-visible changes, release them so running copies get the update:
`node tools/release.mjs <x.y.z | patch | minor | major> "Change" "Change"`, then commit and push.
Write release notes in plain language for users, not developers.

## Testing
No build step. Serve with `python3 -m http.server` and test with Playwright (Chromium). Run the existing feature
checks after changes; the converter (FFmpeg.wasm) needs http(s), not file://.
