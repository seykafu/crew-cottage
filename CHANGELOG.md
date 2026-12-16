# Changelog

All notable changes to Crew Cottage are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [2.0.0] - 2026-12-15

### Added

- Khione, a white Persian with green eyes, is the office cat: awake in her bed, with a slow blink (the optional `cat_blink` tile) alongside the ear flick, stretch and purr. The code-drawn fallback cat matches.
- Khione and Oreo (the border collie on the rug) roam. Every five minutes or so Khione leaves her bed, walks to the desk of whoever has been working longest and naps at the end of it, or settles under a window, on the rug or on the hot desk, then walks home; the bed is drawn empty meanwhile (optional `cat_bed` tile). Oreo gets up when Kasey walks out through the gate, trails him to the desk, sits while he hands over and follows him back; now and then he meets a visitor at the door or a crew member on the way back to the table. Pets walk round the furniture and never in anybody's way, and stay in their places with reduced motion or `?calm=1`.
- Petting: a click or a tap on either pet, or its button under the crew list, gets a purr with hearts and a slow blink, or a hard wag and a pant. Hovering shows the name.
- Optional pet sheets (`pets` in the manifest: `pets/khione.png` and `pets/oreo.png`, six rows of four 48×40 cells), checked by `npm run check-assets` when present; without them the walking pets are drawn in code.
- Idle gags at the meeting table: each crew member, Kasey, the cat and the dog has its own small animations (a wrench toss, drifting notes, a constellation, a clipboard tick, a tail wag) plus shared ones (hop, stretch, look, spin, nod off, foot tap), one every 20 to 60 seconds and never more than two at once. Neighbours wave when someone comes back from a desk.
- Working phases at the desk: "thinking" with cycling dots, "waiting" with an hourglass while a child run is open, trade-specific motes while a tool runs, a sparkle when a tool finishes and confetti when a run finishes.
- `?calm=1` for a still room; reduced motion switches the same things off.
- `npm run autostart` and `npm run unautostart`: a macOS LaunchAgent that starts the office at login and restarts it after a crash.
- Hook installer: `npm run hooks` and `npm run unhooks` edit `~/.claude/settings.json`, with `--port`, `--dry-run`, timestamped backups and an ownership header (`bin/hooks.js`, `lib/hooks-config.js`).
- Event model and state machine: `normalize`, a pure `reduce` and `snapshot` turn hook events into runs, sessions, effects and a log (`lib/`).
- Handoffs, tool bubbles, `x2` for parallel runs, a red "!" for notifications and "lost track" timeouts.
- Several Claude sessions at once, shown with their project names.
- Visitors: agents outside the crew sit at the hot desk.
- Codex robot (Astra and Sol), with a result-file watcher that detects its real finish (`lib/codex-watcher.js`).
- Chalkboard with today's counts, a task board and per-desk history with the latest outputs.
- Persistence to `state.json` in `~/.crew-cottage`, with recovery from corrupt or newer-schema files (`lib/store.js`).
- Optional raw hook recording with `CREW_COTTAGE_RECORD=1`, and `npm run record-fixtures` to turn it into redacted test fixtures (`bin/record-fixtures.js`, `lib/redact.js`).
- Fixture replay tests and tests for each module (`npm test`).
- Day, twilight and night on the Toronto clock, with `?hour=` to preview.
- `?demo=1` scripted demo (`public/demo.js`).
- Optional art and audio through `public/assets/manifest.json`, with per-item procedural fallback, `?procedural=1` and `npm run check-assets`.
- A bigger room built round an octagon meeting table: Kasey stands in the hole, each crew member has a side, and agents walk to their desks to work and back when done. The chalkboard writing always fits the slate.
- Kasey redrawn as he looks: short black hair, round glasses, charcoal jacket.
- Hub mode (`npm run hub`, `npm run hooks -- --hub`): one office for several of your devices over Tailscale, with a token for hooks and one-time pairing codes for browsers. Off by default. See `docs/DEVICES.md`.
- The local port always refuses requests that carry reverse-proxy headers, and the data folder is private to your user.
- Double-resolution art (`scale: 2` in the manifest): 32x48 characters with six-frame walks, a brick-and-timber city office with optional decor tiles, and a chair at every desk.
- A rising two-note done chime.
- Pixel-art character sheets and tileset, a 61 s lo-fi music loop and four sound effects in `public/assets/`.
- Sound toggle, off by default and remembered in the browser, with synthesized effects (`public/audio.js`).
- Keyboard use of the crew list (arrow keys, Home, End) and reduced-motion support.
- `CREW_COTTAGE_PORT` and `CREW_COTTAGE_HOME` environment variables.
- Design document for the event model and state machine (`docs/DESIGN.md`).
- Full README.
- Phone companion. A "needs you" strip above the room lists whoever is waiting on you (agent, visitor or session), with the project and device, the notification text and a live count of how long, three rows at most and "+N more"; tapping a row opens that desk. The same count is in the page title, `(1) Crew Cottage`.
- On narrow screens the panel leads with a list of what is going on now: one row per busy session, agent or visitor with what it is doing and for how long, and everybody idle in one line ("5 at the table") that opens the crew list. Touch targets are at least 44 CSS pixels and nothing scrolls sideways from 320 pixels up. The desktop layout is unchanged.
- Home Screen app: a web app manifest, an apple-touch-icon and 192/512/maskable icons, full-screen display and safe-area padding. The icons are Khione on the meeting table, drawn by `npm run icons` (`bin/make-icons.js`) from the room's own art. No service worker.
- Waking up: when the page is shown again it reconnects the event stream at once, says "Reconnecting" meanwhile, and goes to the pairing page if its pairing is gone (`public/companion.js`).
- "Keep screen on": an optional header button, off by default and remembered in the browser, that holds a screen wake lock where the browser has one.

### Changed

- Palette: a near-white (`#f4f0e8`) replaces the darker of the two near-identical dark browns (`#412412`, merged into `#2e190f`), still 32 colours. The dog's white patches use it.
- The snapshot sent to the page now carries crew, sessions, visitors, board, log and effects, not just an event count and the last event.
- Hook requests are acknowledged with an empty `200` instead of a JSON `{}` body, so the server never sends back a decision.
- Raw hook recording is now opt in (`CREW_COTTAGE_RECORD=1`).
- The first snapshot of every connection plays no effects, not only the first after a page load, so a page that reconnects never replays sounds, confetti or handoffs it missed. The header says "Reconnecting" where it said "Disconnected".
- The snapshot carries three more times for the "for how long" columns: `tool.at`, a session's `lastAt` and a visitor's `lastEventAt`.
- The page's icon is the app icon instead of none.

### Security

- The server rejects any `Host` other than `127.0.0.1:<port>` or `localhost:<port>`.
- Requests with an `Origin` header are rejected, and hook bodies must be `application/json` and at most 1 MiB.
- Hook text is cleaned and capped, ids are checked against a strict pattern, and paths are replaced with `[path]` in snapshots.
- The page writes hook text with `textContent` or canvas text only, never as HTML.
- The data directory is created with mode `0700` and its files with `0600`.
- Raw recording is off unless enabled, and fixtures are redacted and privacy-checked before they are kept.
- Hub mode serves exactly five files to a browser that is not paired yet: the web app manifest and the four app icons, `GET` only. They are fixed files from the repository with nothing about your office in them, and every other check (hub on, no Funnel, `Host`, HTTPS, the login list, cross-site and `Origin` rules) still applies to them. Everything else still needs the session. The reasoning is in `docs/DEVICES.md`.
- The pairing page may load its own icon and manifest (`img-src 'self'; manifest-src 'self'`), still runs no script, and sends a browser that is already paired on to the office.

## [1.0.0] - 2026-12-15

### Added

- Local zero-dependency Node server on `127.0.0.1:4517` with `POST /hook`, `/api/state`, an SSE `/events` stream and static files.
- Procedurally drawn pixel-art office on a canvas, with no art files needed.
- Crew roster in `lib/roster.js`.
- Server tests.
