# Crew Cottage

Crew Cottage is a 2D pixel-art office that runs on your own machine. Kasey, the orchestrator, stands in the middle of an octagon meeting table with his crew of AI agents gathered round it, and watches them work, live. The crew moves because of real Claude Code hook events, not a script. The crew:

| Desk | Model |
| --- | --- |
| Builder | Fable |
| Writer | Sonnet |
| Researcher | Opus |
| Deep Researcher | Fable |
| Artist | Sonnet |
| Composer | Sonnet |
| Codex robot | Astra or Sol |

Any other kind of agent (for example `Explore` or `general-purpose`) shows up as a visitor.

It has no dependencies. Nothing to install.


![The office by day](docs/office-day.jpg)

![The office at night](docs/office-night.jpg)

Both screenshots are from the built-in demo (`?demo=1`) with the hour set by `?hour=13` and `?hour=22`.

## Quick start

You need Node.js 18.13 or newer.

```
npm start
```

Open http://127.0.0.1:4517

To connect your Claude Code sessions, run:

```
npm run hooks
```

This adds HTTP hooks to `~/.claude/settings.json`. Claude sessions read hooks when they start, so restart any open session (or review `/hooks`) to pick them up. To take the hooks out again:

```
npm run unhooks
```

No hooks yet? Open http://127.0.0.1:4517/?demo=1 to watch a scripted 64 second demo that restarts when it ends. It needs no hook events.

## Start at login

On macOS only, stop any running `npm start` with Ctrl+C, then run `npm run autostart`. This installs a per-user LaunchAgent that starts the office now and at login, and restarts it after a crash. Running the command again reloads the job even if the plist is unchanged.

Run `node bin/autostart.js status` to check the plist, loaded job and port. Both output streams go to `~/.crew-cottage/office.log` (or `$CREW_COTTAGE_HOME/office.log` if set during installation).

Run `npm run unautostart` to stop the office and remove the LaunchAgent. Your hooks and log stay in place.

## What you see

- **The meeting table.** Idle crew members stand at their own side of the octagon table, with Kasey in the hole in the middle. The eighth side, nearest you, is a gate.
- **Handoffs.** When Kasey sends work to a crew member at the table, he hands it across and the agent walks to its desk to do the work. If the agent is already at its desk, he walks out through the gate to visit. When the work is done the agent celebrates and walks back to the table.
- **Tool bubbles.** The agent's speech bubble shows the tool it is using right now, such as `Read` with a file name. With no tool in flight it says "thinking".
- **x2.** If two runs of the same agent are open at once, the desk shows `x2` (or `x3`, and so on).
- **Several sessions.** Each open Claude Code session appears in Kasey's bubble with its project name (the folder name of its working directory). A session leaves the bubble after 15 minutes with no events and no open runs.
- **The Codex robot.** Codex work is a shell command (`codex.sh` or `task.sh`), and no hook fires when a background shell ends. So Crew Cottage watches for the job's result file, which is the prompt path with `.md` swapped for `.result.json`. It checks every 2 seconds. A result with status 0 (or no status) is a success. Any other status is a failure. The robot is labeled Astra or Sol, or "Astra + Sol" when both are running.
- **Red "!".** A permission prompt, an idle prompt, an agent asking for input or an elicitation dialog puts a red "!" on the desk (or on Kasey) until the session moves on.
- **Visitors.** Agents that are not on the crew come in through the door and sit at the hot desk. A "+N" shows when more visitors are in than the room shows.
- **"Lost track".** An agent that sends no events for 30 minutes shows "lost track". Codex gets 2 hours, because nothing fires while its background shell runs. A run is exempt while it has an alert open or has child runs of its own. A lost run is removed after 6 hours, or after 24 hours if a Codex result file is still being watched.
- **Chalkboard and task history.** The chalkboard counts today's finished tasks per desk, with `X` for Codex and `V` for visitors. Click it, or "Today's board", for the day's task list. Click a crew member to see their latest output and history. Each desk keeps its last 50 entries, and the newest 5 keep the full output.
- **Khione and Oreo.** The office cat and dog. Every five minutes or so Khione leaves her bed for a while: on to the desk of whoever has been working longest, where she naps beside the keyboard, or under a window, on the rug or on the hot desk. Oreo lies on the rug by the table, follows Kasey when he walks out through the gate to a desk and back, and now and then trots off to meet a visitor or someone walking back to the table. Click or tap either one to pet it (the two buttons under the crew list do the same from the keyboard). Nobody has to walk round them.
- **Day and night.** The room follows the clock in Toronto (`America/Toronto`). Night is 19:00 to 06:59, with twilight at 07:00 and 18:00. The day's counts reset at midnight Toronto time.
- **"Needs you" strip.** Whenever something is waiting on you (the red "!"), a strip above the room says who (the crew member, the visitor or "Session"), on which project and device, what the notification said (cut to 140 characters) and for how long, counting up. Click or tap a row to open that desk in the panel. The longest wait is first; past three rows it says "+2 more", which opens the rest. The strip goes when the alert does. The count is in the tab title too: `(1) Crew Cottage`.
- **Sound is off by default.** The "Sound off" button in the header turns it on. The choice is remembered in your browser.
- **Keep screen on.** In browsers with a screen wake lock, a second header button, off by default and remembered the same way, keeps the display from dimming while the office is showing.

### On a phone

Open from a phone (through hub mode, below), the page is a companion for the computer where the work runs:

- The room keeps its place at the top. Under it, in place of the crew list, is a short list of what is going on now: one row per busy session or agent with its project and device, what it is doing (the tool, "thinking", "waiting", "handed over", "needs you", "lost track") and for how long. Everyone idle is one line, "5 at the table", which opens the full crew list. Rows and buttons are at least 44 CSS pixels tall and nothing scrolls sideways from 320 pixels up.
- A single "needs you" row stays at the top of the screen while you scroll.
- **Add to Home Screen** gives it an icon (Khione on the table) and opens it full screen: Safari's Share menu on iOS, "Install app" in Chrome. There is no service worker and nothing works offline. On iOS the Home Screen app is paired apart from Safari and may ask for a pairing code of its own; see [docs/DEVICES.md](docs/DEVICES.md).
- When the phone wakes or you switch back to the page, it reconnects at once and says "Reconnecting" until the office answers. It never replays the sounds, confetti or handoffs it slept through. If the pairing has expired it shows the pairing page.

The strip tells you that something is waiting; you still answer it in Claude Code. Nothing is pushed to the phone while the page is closed.

## How it works

```
Claude Code hook
      |  POST /hook (JSON)
      v
  server.js -- answers 200 with an empty body, right away
      |
      v
  normalize -> reduce -> snapshot --SSE (/events)--> browser canvas
  (lib/normalize) (lib/reducer) (lib/snapshot)       (public/game.js)
                      ^   |
 result files --> codex watcher     +--> state.json (debounced save)
```

- Claude Code POSTs each hook event to `http://127.0.0.1:4517/hook`.
- The server replies `200` with an empty body at once. It never sends a decision back.
- `normalize` turns a raw payload into a small, cleaned event. It caps every string and drops invalid ids.
- `reduce` is a pure state machine. It takes the old state and an event and returns the new state. A 10 second tick handles timeouts and the day rollover.
- `snapshot` builds the view the browser needs. It has no full outputs, no working directories and no result file paths.
- The server pushes each snapshot to the page over Server-Sent Events (`/events`). It also serves `/api/state`, `/api/roster` and `/api/history?actor=<key>`.
- The canvas renderer draws the office from the snapshot. The side panel is plain HTML.
- The Codex watcher polls result files for open Codex runs and feeds the outcome back into `reduce`.
- State is saved to `state.json` about a second after a change, and at the latest 5 seconds after the first unsaved change. On start it loads the file again, so a restart does not forget the day.
- One-shot things (a handoff walk, a done chime, a footstep) are sent as numbered effects. The page plays each effect once. On first load, or after a server restart, it plays none of the old ones.

More detail is in [docs/DESIGN.md](docs/DESIGN.md).

## Hooks

`npm run hooks` edits `~/.claude/settings.json`. For each of these nine events it adds one HTTP hook:

`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Stop`, `Notification`, `SessionEnd`, `UserPromptSubmit`

Each hook looks like this:

```json
{
  "type": "http",
  "url": "http://127.0.0.1:4517/hook",
  "timeout": 2,
  "headers": { "X-Crew-Cottage": "1" }
}
```

- **Ownership.** The header `X-Crew-Cottage: 1`, together with a URL of the form `http://127.0.0.1:<port>/hook`, marks a hook as ours. Only hooks with both are ever changed or removed. Your own hooks are left alone.
- **Backup.** If the settings file exists, it is copied first to `settings.json.crew-cottage-backup-YYYYMMDD-HHMMSS` in the same folder. The new file is written to a temp file and renamed into place, with the old file's permissions.
- **Idempotent.** Running it twice gives the same result. It removes its own old entries and adds fresh ones. If nothing would change it prints "No changes needed." and writes nothing.
- **`npm run unhooks`** removes only the hooks we own. Empty groups it leaves behind are cleaned up. Everything else stays.
- **Options.** `--port N` writes a different port into the hook URL. The default is `CREW_COTTAGE_PORT`, or 4517. `--dry-run` prints the settings it would write and changes nothing. With npm, pass options after `--`:

  ```
  npm run hooks -- --port 4600 --dry-run
  ```

- **Allowed URLs.** If your settings have `allowedHttpHookUrls`, the installer warns when the hook URL is not allowed by it.
- **Why they fail open.** Claude Code treats a refused connection, a timeout or a non-2xx reply from an `http` hook as a non-blocking error and carries on, as long as the hook does not set `onFailure: "block"` (ours does not). So when the office is not running, Claude works as usual. When it is running, the server never returns a decision: it always answers `200` with an empty body, even for a bad request. The 2 second timeout keeps a slow server from holding up a session.
- **Why SessionStart is not hooked.** Claude Code does not support `http` hooks on `SessionStart` (only `command` and `mcp_tool`). A session shows up at its first event instead.

## Configuration

| Setting | Where | What it does | Default |
| --- | --- | --- | --- |
| `CREW_COTTAGE_PORT` | environment | Port the server listens on. `npm run hooks` uses it as its default port too. | `4517` |
| `CREW_COTTAGE_HOME` | environment | Data directory. `npm run record-fixtures` reads its input from here. | `~/.crew-cottage` |
| `CREW_COTTAGE_RECORD` | environment | Set to `1` to also write every raw hook payload to `raw-events.jsonl`. | off |
| `--port N` | `bin/hooks.js` | Port written into the hook URL (1 to 65535). | `CREW_COTTAGE_PORT` or `4517` |
| `--dry-run` | `bin/hooks.js` | Show the result, change nothing. | off |
| `?hour=N` | page URL | Pretend it is hour `N` (0 to 23) in Toronto. Useful for seeing day, twilight and night. | real time |
| `?demo=1` | page URL | Play a scripted demo instead of connecting to the server. | off |
| `?procedural=1` | page URL | Ignore any art and audio assets and draw everything procedurally. | off |
| `?calm=1` | page URL | A still room: no idle gags, particles, thought-bubble dots or confetti, and the cat and the dog stay in their places. Walking and handoffs stay. | off |

If you change the server port, run `npm run hooks -- --port N` so the hooks point at it.

## Several devices

To watch sessions from more than one computer in one office, or to open the office from a phone, use hub mode over Tailscale. Nothing is exposed to the public internet. Setup, what data moves where, and the known limits are in [docs/DEVICES.md](docs/DEVICES.md).

```
npm run hub -- enable --host <hub>.<tailnet>.ts.net     # on the hub
npm run hooks -- --hub https://<hub>.<tailnet>.ts.net --device laptop   # on each other computer
npm run hub -- pair                                     # prints a code for a phone or other browser
```

## Data and privacy

By default everything stays on your machine. The server listens on `127.0.0.1` only, and refuses requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>`, and any request that carries reverse-proxy headers (`X-Forwarded-*`, `Forwarded`, `Tailscale-*`). It also refuses any request that carries an `Origin` header, so a web page cannot post to it.

The one exception is hub mode, which is off until you turn it on: one always-on computer runs the office and your other devices reach it over your private Tailscale network. Hook payloads (prompts and tool output) from those devices then travel to the hub. See [docs/DEVICES.md](docs/DEVICES.md).

Data lives in `~/.crew-cottage` (or `CREW_COTTAGE_HOME`). The folder is created with mode `0700` and the files with `0600`.

| File | What it holds |
| --- | --- |
| `state.json` | Sessions, runs, today's board, up to 50 history entries per desk (the newest 5 keep full output, up to 20,000 characters), and the log. |
| `state.corrupt-<ms>.json` | A `state.json` that could not be read. It is set aside and the newest 3 are kept. |
| `state.schema-<n>-<ms>.json` | A `state.json` from a different schema version, set aside. |
| `raw-events.jsonl` | Raw hook payloads, one per line. Only written when `CREW_COTTAGE_RECORD=1`. Not redacted. Rotates to `raw-events.1.jsonl` at 20 MiB, keeping one older file. |

The caps are 20 sessions and 200 runs. Raw recording is off unless you turn it on.

Hook text is treated as untrusted. The server trims each string, strips control characters and checks ids against a strict pattern. The snapshot replaces anything that looks like a file path with `[path]`. The page writes text with `textContent` and canvas text only, never as HTML. Hook bodies are capped at 1 MiB and must be `application/json`.

## Art and audio

Art and audio files are optional. Without them, the whole office is drawn in code and sounds are synthesized in the browser. The repo ships one set in `public/assets/`: eight double-resolution character sheets (32x48 frames, six-frame walks) and a city-loft office tileset (generated with Higgsfield, then cleaned up to one 32-colour palette) and a lo-fi music loop with four sound effects (generated with Suno).

To add art or music, drop a `manifest.json` and the files it lists into `public/assets/`. The manifest contract, the tile sizes and the audio rules are in [public/assets/README.md](public/assets/README.md). Check your work with:

```
npm run check-assets
```

Without a manifest it prints "no assets, procedural fallback in use". Each missing or broken image or sound falls back on its own. Add `?procedural=1` to the page URL to ignore the manifest entirely.

The app icons in `public/icons/` (Home Screen, 192 and 512 pixels, and a maskable one) are separate from this: they are not in the asset manifest and `check-assets` does not look at them. They are drawn by `npm run icons` (`bin/make-icons.js`) from Khione's sheet and the table and floor colours, so run it again if her art changes; a test fails if the committed files and the script disagree.

## Tests

```
npm test
```

This runs Node's built-in test runner on everything in `test/`. No setup needed.

The fixture replay (`test/fixtures.test.js`) feeds recorded-style event streams from `test/fixtures/*.jsonl` through the real `normalize`, `reduce` and `snapshot` code, one event at a time. After each event it checks the snapshot's shape and that it leaks no path or output. Scenarios include parallel runs, handbacks, notifications, two sessions, Codex results (success, failure, stale, invalid), lost and revived runs, a day rollover and a server restart.

To record fixtures from your own sessions:

1. Start the server with `CREW_COTTAGE_RECORD=1 npm start` and use Claude Code as usual.
2. Run `npm run record-fixtures`. By default it reads `raw-events.jsonl` from the data directory and writes one `recorded-N.jsonl` per session into `test/fixtures/recorded/`.
3. Options: `--in <file>`, `--out <dir>` and `--max N` (stop after N events). It will not overwrite existing `recorded-N.jsonl` files, so use a new `--out` or delete the old ones.

The recorder redacts as it writes. Home paths and your user name become `/home/user` and `user`, ids become `sess-1` and similar, secrets become `<secret>`, and free text becomes `<redacted:N>`, where N is its length. It then runs a privacy check, and deletes the new files and stops if it finds your home path, your user name or a secret-looking string. Still, look at a fixture before you commit it.

## Accessibility

- The crew list is keyboard friendly. Tab into it, then use Up and Down to move between people, Home and End to jump to the first and last, and Enter or Space to select.
- The selected person is marked with `aria-pressed` and `aria-current`. "Today's board", "Sound" and "Keep screen on" are real buttons with `aria-pressed`.
- The "needs you" strip is a polite live region (`aria-live="polite"`): a screen reader announces a new alert when it is next idle and is told the time the wait began, not a counter that changes every second. The strip appears and goes without animation. Opening a desk from the strip or the list moves focus to that desk's heading.
- With reduced motion turned on in your system settings, people do not walk or bob, and the scene redraws only when something changes. CSS transitions are off. The idle gags, desk particles and confetti are off too, and the cat and the dog stay where they lie; add `?calm=1` to switch only those off.
- Khione and Oreo each have a button under the crew list, labelled with what they are doing ("Pet Khione, asleep on Writer's desk"). It pets them, as a click or a tap on the animal does; on a phone the tap target is at least 44 CSS pixels across.

## Project layout

```
server.js            HTTP server: /hook, /events (SSE), /api/*, static files
bin/
  hooks.js           install or remove the Claude Code hooks (npm run hooks / unhooks)
  record-fixtures.js turn a raw recording into redacted test fixtures
  check-assets.js    validate public/assets (manifest, PNGs, palette, audio)
  make-icons.js      draw the app icons in public/icons from the room's art (npm run icons)
lib/
  constants.js       timeouts, caps and limits
  roster.js          the crew: ids, labels, models, props
  hooks-config.js    pure logic for editing settings.json hooks
  normalize.js       raw hook payload -> small cleaned event; Codex command parsing
  reducer.js         the state machine (events and ticks -> new state)
  snapshot.js        state -> the view sent to the browser
  state.js           wires normalize, reduce, store, watcher and timers
  store.js           save, load and recover state.json; raw event log
  codex-watcher.js   polls Codex result files
  redact.js          redaction used by record-fixtures
  time.js            day key on the Toronto clock
public/
  index.html, style.css   the page
  game.js            canvas renderer and page wiring
  anim.js            animation model: layout, walking, poses
  panel.js           side panel: roster, detail, board, log, the "needs you" strip and the phone list
  companion.js       who is waiting, the room in words, the stream that reconnects, keep screen on
  audio.js           sound toggle and synthesized effects
  assets.js          manifest loader and validator
  demo.js            scripted frames for ?demo=1
  assets/            optional art and audio (see its README)
  manifest.webmanifest, icons/   the Home Screen app's name and icons
test/                node:test suites, fixtures and replay helpers
docs/DESIGN.md       event model and state machine design
```

## Limitations

- No hook fires when a background shell ends. Codex completion relies on the result file, and Codex gets a longer "lost" timeout (2 hours) for the same reason.
- Codex jobs are recognized only by a Bash command that runs `codex.sh` or `task.sh`. A `task.sh` job needs `--cwd` and a prompt ending in `.md`. A path with a shell variable in it cannot be resolved, so no result file is watched for that run.
- Some payload details are not documented by Claude Code and are listed in section 11 of [docs/DESIGN.md](docs/DESIGN.md). Checked against a real recording on 2026-12-15: subagent events carry the parent's `session_id`, and a subagent's report arrives through a `SubagentHandback` tool call. Not yet seen in a recording: `PostToolUseFailure` for a failed Agent call (if it does not fire, that run goes "lost"), and a notification that carries an agent id (if it never does, alerts land on Kasey).
- Agents with no agent type are treated as internal and are not drawn.
- The day, the clock and the board are tied to Toronto time. The only way to change that is to edit `TZ` in `lib/constants.js`, and the page has its own copy in `public/game.js`.
- It shows what hooks report. It can show a run as "lost" when the agent is only quiet, and it cannot tell you why.
- The raw recording is not redacted. Keep `raw-events.jsonl` private.
- Only one server per port, and one data directory per server.
