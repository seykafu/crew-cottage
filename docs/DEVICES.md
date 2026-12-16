# One office, several devices (hub mode)

Hub mode lets one always-on computer run the office for all of your own devices, over your private
Tailscale network (your "tailnet").

- **The hub** runs the office, as it does today.
- **Your other computers** send their Claude Code hook events to the hub.
- **Any of your devices**, a phone included, can open the office in a browser.

Nothing is opened to the public internet. Hub mode is off until you turn it on. With it off, the office
is the single-machine, localhost-only app described in the README, with no new settings.

```
 laptop: Claude Code hooks ──┐
                             │  HTTPS inside your tailnet
 phone: browser ─────────────┤  https://<hub>.<tailnet>.ts.net
                             ▼
 hub:  tailscale serve ──► 127.0.0.1:4518  hub port: token or paired browser required
       Claude Code hooks ► 127.0.0.1:4517  local port: this computer only, unchanged
                                 │
                             the office (server.js) ──► ~/.crew-cottage
```

Contents: [Set up the hub](#1-on-the-hub) · [Other computers](#2-on-each-other-computer) ·
[Phone or other browser](#3-on-a-phone-or-any-other-browser) · [Turning it off](#turning-it-off) ·
[What data moves where](#what-data-moves-where) · [Who can get in](#who-can-get-in) ·
[Known limits](#known-limits) · [Troubleshooting](#troubleshooting) · [Commands](#commands) ·
[How it is built](#how-it-is-built) · [Not yet tried on a real tailnet](#not-yet-tried-on-a-real-tailnet)

## What you need

- Tailscale on every device, all signed in to the same account.
- On the hub and on each other computer: this repository and Node.js 18.13 or newer. A phone needs
  only Tailscale and a browser.
- A hub that stays awake. See [Known limits](#known-limits).

## 1. On the hub

The hub is the computer that is always on. Run these in the repository folder.

1. **Install Tailscale** from <https://tailscale.com/download> and sign in. If Terminal says
   `tailscale: command not found` on a Mac, install the command line tool from the Tailscale app's
   settings, or use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` in its place.

2. **Publish the hub port to your tailnet.** This does not start anything of ours yet.

   ```
   tailscale serve --bg 4518
   ```

   Tailscale prints the address it now serves, like `https://mini.tail1234.ts.net`. That name is your
   hub name. If Tailscale says HTTPS is not enabled for your tailnet, follow the link it prints
   (it turns on MagicDNS and HTTPS certificates), then run the command again.

   Use `tailscale serve`. **Never `tailscale funnel`**: Funnel is the public internet.
   Use port **4518**. **Never 4517**: that is the office's local port, which trusts whatever reaches it.

3. **Turn hub mode on** with the name from step 2.

   ```
   npm run hub -- enable --host mini.tail1234.ts.net
   ```

   This writes `~/.crew-cottage/config.json` (readable by you only) and creates the hub token.
   It does not print the token.

   Optional, and recommended: also name the Tailscale login that may use the hub. Then a request from
   any other Tailscale user, or one that did not come through your tailnet at all, is refused before
   anything else is checked.

   ```
   npm run hub -- enable --host mini.tail1234.ts.net --login you@example.com
   ```

4. **Restart the office.** Stop it (Ctrl+C) and run `npm start`. It prints a "Hub mode on" line.
   From now on the office listens on two loopback ports: 4517 as before, and 4518 for Tailscale.

5. **Leave the hub's own hooks as they are.** If you ran `npm run hooks` on the hub before, it keeps
   working. The hub's own Claude Code sessions post to `127.0.0.1:4517` and need no token.

6. **Keep the hub awake.** On a Mac: System Settings, Energy (or Battery, Options), turn on
   "Prevent automatic sleeping when the display is off".

## 2. On each other computer

1. **Install Tailscale** and sign in to the same account.

2. **Get this repository** onto the computer (`git clone`, then nothing else: the office does not
   run here).

3. **Bring the token over.** On the hub:

   ```
   node bin/hub.js token | pbcopy
   ```

   That puts the token on the hub's clipboard without showing it. Move it with a password manager or
   Universal Clipboard. Do not send it by email or chat.

4. **Put the token in your shell profile** on the other computer, so Claude Code starts with it.
   For zsh, add this line to `~/.zshenv`, then run `chmod 600 ~/.zshenv`:

   ```
   export CREW_COTTAGE_HUB_TOKEN='paste-the-token-here'
   ```

   Open a new terminal window afterwards.

5. **Install the hooks**, with the hub name and a short name for this computer:

   ```
   npm run hooks -- --hub https://mini.tail1234.ts.net --device laptop
   ```

   The device name is what the office shows next to this computer's sessions. Use 1 to 24 letters,
   digits, `-` or `_`. Leave `--device` out and the computer's own name is used.

6. **Restart open Claude Code sessions**, from a terminal that has the variable. Sessions from this
   computer now appear on the hub with the device name after the project, like
   `crew-cottage · laptop`.

What the installer writes to `~/.claude/settings.json`, once for each of the nine events:

```json
{
  "type": "http",
  "url": "https://mini.tail1234.ts.net/hook",
  "timeout": 2,
  "headers": {
    "X-Crew-Cottage": "1",
    "X-Crew-Cottage-Device": "laptop",
    "X-Crew-Cottage-Token": "$CREW_COTTAGE_HUB_TOKEN"
  },
  "allowedEnvVars": ["CREW_COTTAGE_HUB_TOKEN"]
}
```

- **The token is not in `settings.json`.** The file holds only the variable's name. Claude Code
  fills the header in from its own environment each time, and only for variables listed in
  `allowedEnvVars`. The token is in your shell profile instead, so keep that file private.
- **Claude Code must be started with the variable.** A session started from a terminal has it. An
  app started from the Dock or Finder does not read your shell profile. If such a session does not
  show up in the office, that is why. Start `claude` from a terminal instead. Claude itself is not
  affected either way: the hub just refuses events that arrive without the token.
- **One destination per computer.** `--hub` replaces the local hooks, and plain `npm run hooks`
  replaces the hub hooks. Both keep everything the README promises: only our own hooks are touched
  (marked by the `X-Crew-Cottage: 1` header and a URL that is either `http://127.0.0.1:<port>/hook`
  or `https://<name>.ts.net/hook`), the file is backed up before each change, running it twice changes
  nothing, and `--dry-run` shows the result without writing.
- **Only a Tailscale name is accepted.** `--hub` must be `https://`, end in `.ts.net` and have
  nothing after the name. Hook events hold your prompts, so the installer will not point them at any
  other address.
- **It still fails open.** The hook has the same 2 second timeout and no `onFailure`, so Claude Code
  treats an unreachable hub as a non-blocking error and carries on. See [Known limits](#known-limits)
  for what that feels like.

## 3. On a phone or any other browser

1. **Install Tailscale** on the device, sign in to the same account and switch it on.

2. **On the hub**, ask for a pairing code:

   ```
   npm run hub -- pair
   ```

   It prints a code like `ABCD-EFGH`. The code works once and lasts 10 minutes.

3. **On the phone**, open `https://mini.tail1234.ts.net` (your hub name). It shows a pairing page.
   Type the code. Capitals and the dash do not matter.

4. The office opens. This browser stays paired for 90 days.

Each browser pairs once: a second phone, or Safari and Chrome on the same phone, each need their own
code. A browser on the hub itself needs none at `http://127.0.0.1:4517`.

### Add it to the Home Screen

The office can sit on the Home Screen with its own icon (Khione on the meeting table) and open full
screen, without the browser's bars.

- **iPhone or iPad:** open the office in Safari, tap Share, then "Add to Home Screen".
- **Android:** in Chrome, open the menu and choose "Install app" or "Add to Home screen".
- **A computer:** in Chrome or Edge, use the install button in the address bar.

**On an iPhone or iPad the Home Screen app pairs separately.** iOS gives a Home Screen web app its own
storage, apart from Safari's, so the cookie Safari got when you paired it may not be there. The first
time you open the app, expect the pairing page again: it says "This app is not paired with the office
yet". Run `npm run hub -- pair` on the hub once more and type the new code. The app then opens the
office and stays paired for 90 days, on its own clock. If the app opens straight into the office, iOS
carried the pairing over and there is nothing to do. Either way Safari stays paired too, and
`npm run hub -- unpair` signs both out.

An app installed from Chrome on Android or on a computer shares Chrome's cookies, so it needs no
second code.

Nothing is installed in the usual sense: there is no service worker, nothing works offline, and
removing the icon removes everything.

### What the page does on a phone

- **A "needs you" strip** at the top whenever something waits on you (the red "!" in the room): who is
  waiting (the crew member, the visitor or "Session"), the project and device, the text of the
  notification, cut to 140 characters, and how long it has been waiting. Tap a row to open that desk
  further down. The longest wait is first; past three rows it says "+2 more", which opens the rest. A
  single row stays at the top of the screen while you scroll. The count is also in the page title,
  "(1) Crew Cottage", so a background tab or the app switcher shows it. The strip goes when the alert
  does. It is not a notification: nothing is pushed to the phone, and nothing shows while the page is
  closed.
- **A list under the room**, because the people in it are small on a phone: one row for each session
  and agent that is busy, with its project and device, what it is doing (the tool, "thinking",
  "waiting", "handed over", "needs you" or "lost track") and for how long. Everybody else is one line,
  "5 at the table", which opens the full crew list. Tap a row to open that desk.
- **Waking up.** A phone suspends a page it is not showing. When you come back to it, the page opens a
  fresh connection at once and says "Reconnecting" until the office answers. Sounds, confetti and
  handoff walks for things that happened in the meantime are not played back; the room simply shows
  how things stand now. If the pairing has expired or was removed with `unpair`, the page goes to the
  pairing page instead of showing a stale office.
- **"Keep screen on"** in the header, off by default, asks the browser not to dim or lock the screen
  while the office is showing. The button is there only in browsers that can do it (Safari from iOS
  16.4, Chrome). The choice is remembered on that device. The lock is released when you leave the page
  and taken again when you come back; on low battery the phone may refuse, and the button then says
  "Keep screen on (not now)". Inside a Home Screen app, older iOS versions were reported not to honour
  the lock (fixed, as far as WebKit's release notes say, in iOS 18.4); it works in Safari either way.

The same strip, title count and "Keep screen on" button appear on a computer; the list under the room
is for narrow screens only.

## Checking it works

- On the hub: `npm run hub -- status` shows the settings (never the secrets), and
  `tailscale serve status` shows what Tailscale publishes.
- On another computer: start a Claude Code session and send a prompt. Within a second the hub's office
  shows a session named `<folder> · <device>`.
- On the phone: the header says "Connected".

## Turning it off

One computer:

```
npm run unhooks                 # remove our hooks from this computer
npm run hooks                   # or: point them at an office on this computer instead
```

Then delete the `CREW_COTTAGE_HUB_TOKEN` line from the shell profile.

One browser, or all of them:

```
npm run hub -- unpair           # on the hub: signs every paired browser out, at once
```

A lost or sold computer:

```
npm run hub -- token --rotate   # on the hub: the old token stops working at once
```

Then put the new token on the computers you still use.

Everything:

```
npm run hub -- disable          # the hub port refuses every request from this moment
tailscale serve reset           # stop publishing (this clears all of your tailscale serve settings)
```

Restart the office so it closes port 4518. Run `npm run unhooks` or `npm run hooks` on each other
computer. To erase the token as well, delete `~/.crew-cottage/config.json`. The office is then the
local-only app again, with nothing left over.

## What data moves where

**What leaves each other computer.** Every hook event from Claude Code on that computer is sent to
the hub as one HTTPS request to `https://<hub name>/hook`. The body is the full hook event, exactly
what the local office receives today:

| Event | What is in it |
| --- | --- |
| every event | session id, working directory, path of the transcript file, permission mode |
| `UserPromptSubmit` | the full text of your prompt, and the session title |
| `PreToolUse` | the tool name and its full input: shell commands, file paths, the text being written or edited, search terms, URLs, the prompt given to a subagent |
| `PostToolUse` | all of the above plus the tool's result: command output, the contents of files that were read, fetched page text, a subagent's answer |
| `PostToolUseFailure` | the tool input and the error text |
| `SubagentStart`, `SubagentStop` | agent id and type, and at stop the agent's last message |
| `Stop` | the last assistant message and the list of background tasks with their commands |
| `Notification` | the notification's title and message |
| `SessionEnd` | the reason |

Two headers go with it: the device name and the hub token. The transcript file itself is not sent,
only its path. Nothing is sent anywhere else, and nothing is sent when the hooks are not installed.

**How it travels.** From the device it goes through your tailnet, which is encrypted end to end
between your devices (directly, or through a Tailscale relay that cannot read it), and inside that as
HTTPS to the hub. Tailscale on the hub ends the HTTPS and hands the request to the office on
`127.0.0.1:4518`. It never touches the public internet in the clear and is not stored by Tailscale.

**What the hub keeps.** The same as for its own sessions (README, "Data and privacy"): a trimmed
state in `~/.crew-cottage/state.json` with session and project names, working directories, tool
names with a short detail, alerts, the log, and agent reports (the newest 5 per desk in full, up to
20,000 characters each). The full event body is thrown away after that, unless you turned recording
on with `CREW_COTTAGE_RECORD=1`, in which case `raw-events.jsonl` on the hub holds every body from
every device, with the device name beside it.

**What a paired browser receives.** The office page, the live snapshot (project names with the device,
session titles, tool names and their short detail, alert messages, the log) and, when you open a
desk, that desk's history with the full agent reports. A paired browser sees the reports from all of
your devices. It can read only; nothing a browser sends changes the office.

**Where the secrets are.**

| Secret | Where it lives | Where it never goes |
| --- | --- | --- |
| Hub token | `~/.crew-cottage/config.json` on the hub (mode 0600), your shell profile on each other computer, and the token header of each hook request | `settings.json`, any URL, the office's output and logs, `state.json`, snapshots, `/api/*`, the event stream, `raw-events.jsonl`, recorded fixtures, browsers |
| Cookie key | `config.json` on the hub | anywhere else. Browsers hold a signed cookie, not the key |
| Pairing code | your terminal for 10 minutes. The hub keeps only a hash, in `pair.json` | any URL |

If a hook event itself quotes the token or the cookie key (you pasted it into a prompt, or a tool read
`config.json`), the office replaces it with `<hub-secret>` before the event is parsed, saved or
recorded.

One thing does become public: to issue the HTTPS certificate, the hub's machine name and tailnet name
are written to the public certificate transparency logs. That is how HTTPS on Tailscale works. Only
the name is public, not the office.

## Who can get in

There are three checks, and a request has to pass all that apply.

1. **Tailscale.** The hub port listens on `127.0.0.1` only. The only way to it from another device is
   `tailscale serve`, which accepts connections from your tailnet and nowhere else. Your Tailscale
   access rules decide which devices those are. With `--login`, the office also refuses any request
   that Tailscale does not mark as coming from one of the named logins.
2. **The hub token**, for hook events. Wrong or missing token: `401`, and the event is dropped.
   The token is 256 random bits and is compared in constant time.
3. **Pairing**, for browsers. An unpaired browser gets the pairing page, the app's name card and its
   four icons (see below), and nothing else, not even the page's scripts. The cookie it receives
   after pairing is `HttpOnly` (page scripts cannot read it), `Secure`, tied to the hub's exact name,
   and signed, so it cannot be made up or extended.

Also:

- The request's `Host` must be the hub name you enabled. Requests from another site's page
  (`Origin` not the hub's own) are refused, and hook posts must carry no `Origin` at all.
- Requests that carry Tailscale's Funnel marker (`Tailscale-Funnel-Request`) are refused.
- The pairing code allows 5 wrong guesses, then it is gone.
- The local port 4517 is unchanged and needs no token, because only this computer can reach it. While
  hub mode is on it additionally refuses any request that carries a proxy's forwarding headers, so
  pointing `tailscale serve` at 4517 by mistake does not open a way around the checks above.
- The token gives no access to the office pages, and a paired browser cannot post events.

Who you are trusting: every device that holds the token can post events under any device name, and
every paired browser can read all desks. Hub mode is built for one person's own devices.

### What an unpaired browser can fetch

Exactly five files, with `GET` only, besides the pairing page itself:

| Path | What it is |
| --- | --- |
| `/manifest.webmanifest` | the app's name ("Crew Cottage"), two colours, `start_url` `/` and the list of icons |
| `/icons/apple-touch-icon.png` | the 180 px icon iOS puts on the Home Screen |
| `/icons/icon-192.png`, `/icons/icon-512.png`, `/icons/icon-maskable-512.png` | the icons Android and desktop browsers use |

Why these are open: a phone fetches the manifest and the Home Screen icon by itself, outside the page,
and does not reliably send the page's cookie with those requests (a manifest is fetched without
credentials unless the page asks otherwise, and iOS fetches the touch icon when you tap "Add to Home
Screen"). A Home Screen app on iOS also starts with no cookie of its own, on the pairing page, and
that page should already show the right name and icon. If these files needed a session, you would get
a blank icon and an app that opens in a browser tab.

Why that is safe:

- They are fixed files from this public repository: a name, two colour codes, relative paths and a
  drawing of a cat. They are the same for every office and say nothing about yours: no host name, no
  device, no project, no session, no token.
- Only the session cookie is skipped. Every other check above still applies to them: hub mode on, no
  Funnel marker, the hub's own `Host`, HTTPS, the `--login` list if set, and the cross-site and
  `Origin` rules. A device that is not on your tailnet cannot fetch them either.
- The list is five exact paths, compared as whole strings. Nothing under `/icons/` or beside the
  manifest is open by pattern, so a new file in `public/` is private until it is added to the list by
  hand, and a test fails if the list and the manifest ever disagree.
- Everything else still needs the session: the page, its scripts and stylesheet, the room's art and
  audio, `/api/*` and the event stream.

What an unpaired device on your tailnet can learn from them is that the hub runs Crew Cottage, which
the pairing page already told it.

Two related details. A browser that is already paired and opens `/pair` is sent on to the office, so a
bookmark of the pairing page, or an app whose start page became `/pair`, still lands in the right
place. And the pairing page may now load its own icon and manifest from the hub (`img-src 'self'`
and `manifest-src 'self'` in its content security policy); it still runs no script and loads nothing
from anywhere else.

## Known limits

- **Claude Code sessions in the cloud do not appear.** A session that runs on claude.ai (Claude Code
  on the web) runs on Anthropic's machines. Those are not on your tailnet, so they cannot reach the
  hub, and they do not use your `settings.json` either.
- **Codex jobs on other computers end without their report.** The office learns that a Codex job
  finished by reading its result file from the hub's own disk. A job on another computer writes that
  file on that computer, so the hub never looks for it. What you see instead:
  - a job run in the foreground finishes when its command returns, with the report the script printed;
  - a job run in the background stays "working" until Claude Code reports its shell as exited at the
    end of a turn in that session. It is then marked done with "Report not captured";
  - if that never happens, it shows "lost track" after 120 minutes.

  Codex jobs on the hub itself work as before.
- **The hub must be awake.** Events are not queued. Anything that happens while the hub is asleep or
  off is missed, and the office can then show a session as busy that has finished. It sorts itself
  out with the next events from that session.
- **An unreachable hub can slow Claude Code down, by up to 2 seconds per event.**
  - Tailscale off on the laptop: the hub's name should not resolve, so the hook fails at once and you
    notice nothing.
  - Tailscale on, hub asleep or off: each hook waits for its 2 second timeout. A tool call has a hook
    before and after it, so it can feel up to 4 seconds slower.

  Claude Code never stops or blocks because of this. If the hub will be away for a while, run
  `npm run unhooks` (or `npm run hooks` for a local office) on the laptop.
- **Apps not started from a terminal** may not have the token variable (see step 2).
- **Session start is not seen**, as on a single machine: a session appears at its first event.
- **Shared limits.** The office still holds at most 20 sessions and 200 runs, now across all devices.
  The clock, the day and the chalkboard stay on Toronto time.
- **The phone page shows; it does not answer.** The "needs you" strip tells you who is waiting and
  what was asked. You still answer in Claude Code, on the computer the session runs on.
- **Nothing is pushed to the phone.** The strip and the count in the title are part of the page. With
  the page or the app closed, or the phone locked, you see nothing until you open it again.
- **A Home Screen app on iOS is paired apart from Safari** and may need a code of its own (step 3).
- **Lost visitors are not listed.** The list under the room shows a lost run of a crew member; a
  visitor that goes quiet leaves the hot desk and is gone from the list too.
- **One hub per computer.** A computer sends its events to one office: its own or the hub.

## Troubleshooting

| What you see | Likely cause |
| --- | --- |
| The office prints no "Hub mode on" line | Hub mode is not enabled, the office was not restarted, or it printed why: an invalid hub section, `config.json` readable by others (`chmod 600 ~/.crew-cottage/config.json`), or port 4518 in use (`npm run hub -- enable --port N`, then `tailscale serve --bg N`) |
| Phone: the page does not load at all | Tailscale is off on the phone, or `tailscale serve status` on the hub shows nothing |
| Phone: "502" or "bad gateway" | The office is not running on the hub, or was not restarted after `enable` |
| Phone: an empty "403" page | The address is not the name given to `enable --host`, the `--login` list does not include you, or you opened the hub's own name from the hub itself with `--login` set (use `http://127.0.0.1:4517` there) |
| The pairing code is refused | It is older than 10 minutes, was already used, or 5 wrong guesses were made. Run `npm run hub -- pair` again |
| The Home Screen app asks for a code though Safari is paired | Expected on iOS: the app keeps its own pairing. Run `npm run hub -- pair` and type the code in the app |
| Phone: the header stays on "Reconnecting" | The hub is asleep or the office is stopped, or Tailscale is off on the phone. The page keeps trying, every 10 seconds at most, and comes back by itself |
| Phone: no "Keep screen on" button | That browser has no screen wake lock (iOS before 16.4) |
| Another computer's sessions never appear | Claude Code was started without `CREW_COTTAGE_HUB_TOKEN`, the token was rotated, or the session started before the hooks were installed. `npm run hooks -- --hub ... --dry-run` warns when the variable is missing in that shell |
| Tool calls on the laptop feel slow | The hub is unreachable. See [Known limits](#known-limits) |

## Commands

On the hub (`npm run hub -- <command>`, or `node bin/hub.js <command>`):

| Command | What it does |
| --- | --- |
| `enable --host <name> [--port N] [--login a@b.c,...]` | Turns hub mode on. Creates the token and cookie key if there are none. `--port` is the hub port (default: the office port + 1, so 4518). `--login=` with nothing after it clears the login list. Restart the office afterwards. |
| `disable` | Turns hub mode off. The hub port refuses everything from that moment. The token is kept. Restart the office to close the port. |
| `status` | Shows the settings. Never shows a secret. |
| `token` | Prints the token, and only the token, to standard output. |
| `token --rotate` | Makes a new token. The old one stops working at the next request. |
| `pair` | Prints a one-time pairing code for one browser. |
| `unpair` | Signs every paired browser out, at the next request and within 20 seconds for an open page. |

On another computer:

| Command | What it does |
| --- | --- |
| `npm run hooks -- --hub https://<name>.ts.net [--device NAME] [--dry-run]` | Points this computer's hooks at the hub. |
| `npm run hooks` | Points them at an office on this computer (the default install). |
| `npm run unhooks` | Removes our hooks, local or hub. |

Settings:

| Setting | Where | What it does |
| --- | --- | --- |
| `CREW_COTTAGE_HUB_TOKEN` | environment of Claude Code on each other computer | The hub token, read by Claude Code for the hook's token header. |
| `~/.crew-cottage/config.json` | the hub | `hub.enabled`, `hub.hosts`, `hub.port`, `hub.logins`, `hub.token`, `hub.cookieKey`. Written by `npm run hub`. Must be mode 0600. `CREW_COTTAGE_HOME` moves it with the rest of the data. |

## How it is built

For whoever maintains this. The event model is in [DESIGN.md](DESIGN.md); this is what hub mode adds.

**A second listener, not a wider first one.** `server.js` creates a second HTTP server on
`127.0.0.1:<hub port>` when `config.json` has a valid, enabled `hub` section. `tailscale serve`
proxies to that port. The first listener (4517) keeps its code path: same `Host` check, same `Origin`
rule, no token.

The obvious alternative was one port, with the token required "when the Host is not local". That is
not safe behind a reverse proxy. The `Host` header is chosen by the client, and a proxy passes it
through (`tailscale serve` picks its backend from the TLS server name, as far as its source shows),
so a client on the tailnet can send `Host: 127.0.0.1:4517` and look local. A single port would then
have to tell local from remote by the forwarding headers the proxy adds, and getting that guess wrong
fails open. With a port of its own, "this came through the
proxy" is a fact about the socket. Every request on the hub port is checked, including one from a
local process.

**The gate** (`lib/hub.js`, `handle`) runs these checks in order on every hub-port request:

1. hub mode still enabled in `config.json` (re-read when the file changes), else `403`;
2. no `Tailscale-Funnel-Request` header, else `403`;
3. `Host` is one of `hub.hosts`, with or without `:443`, else `403`;
4. `X-Forwarded-Proto`, if present, is `https`, else `403`;
5. if `hub.logins` is set, `Tailscale-User-Login` is in it, else `403`;
6. `POST /hook`: no `Origin` (`403`), `X-Crew-Cottage-Token` equals `hub.token` (`401`), then the same
   handler as the local port, with the device name from `X-Crew-Cottage-Device` (anything that is not
   a plain name becomes `remote`);
7. anything else: a cross-site `Sec-Fetch-Site` is refused unless it is a followed link, and `Origin`,
   if present, is `https://<host>` (`403`; the pairing form's own `Origin: null` post is the one
   exception);
8. `GET` of one of the five `OPEN_PATHS` (the manifest and the four icons) is served from `public/`
   with no session;
9. `/pair` serves or handles the pairing form, or sends a browser that already has a valid session to
   `/`;
10. every other path needs a valid session cookie (`303` to `/pair` for a page, `401` otherwise) and
    then goes to the same routes as the local port.

Step 8 sits after every check that does not involve the cookie, so an open path is refused in all the
cases any other path is, except "not paired". The list is a frozen array of exact strings in
`lib/hub.js`; `test/hub.test.js` walks every file under `public/` and every route to show that only
those five answer without a session.

`X-Forwarded-For` and `X-Forwarded-Host` are never read: nothing is decided by client address.

**Sessions are stateless.** The cookie `__Host-crew-cottage` is `v1.<expiry ms>.<nonce>.<HMAC-SHA256>`
under `hub.cookieKey`. The server never writes `config.json`; `hub unpair` replaces the key. An open
event stream re-checks its cookie at each 20 second heartbeat and is closed when it is no longer
valid. The page notices the closed stream, asks `/api/state` once, and on `401` replaces itself with
`/pair` (`createStream` in `public/companion.js`).

**The page after a sleep.** `public/companion.js` owns the event stream. It closes an `EventSource`
that reports an error and opens a new one itself, after 1, 2, 5 and then 10 seconds, so that it can
tell "unpaired" from "away" and can retry at once when the page is shown again (`visibilitychange`,
`pageshow`, `online`). A page that was hidden for 5 seconds or more, or came back from the
back-forward cache, drops its stream unread and opens a new one, because a suspended page can hold a
stream that looks open and is not. The first snapshot of every connection plays no effects (DESIGN.md,
5.1): a reconnecting page catches up with the room and never replays it.

**The pairing page** is one self-contained HTML response with inline styles and no script. Its
`<head>` carries the same app tags as the office page, so a Home Screen app that starts unpaired
shows the app's name, icon and colours, and `@media (display-mode: standalone)` gives it the office's
dark colours and the words "This app is not paired". The form posts to `/pair` and the answer is a
`303` to `/`, which stays inside the app because it is the same origin and within the manifest's
scope.

**Pairing** is a file handoff, so there is no new local endpoint. `hub pair` writes `pair.json` with a
SHA-256 of the code and an expiry. `POST /pair` reads it, compares in constant time, and deletes it on
success, on expiry or after 5 failures. The failure count and the last used code are kept in memory
and updated synchronously after the read, so guesses sent together are still counted one at a time.
A code is 8 characters from a 30-letter alphabet (about 39 bits).

**Behind the proxy.** The event stream is sent with `Cache-Control: no-cache, no-transform` and
`X-Accel-Buffering: no` on the hub port. Every frame is a whole snapshot, the first is written on
connect, and a comment line goes out every 20 seconds, so the page is correct however a hop batches or
drops frames. The hub listener keeps idle connections for 120 seconds (Node's default is 5), longer
than a Go proxy's default of 90, so a hook post should never land on a connection the office is just
closing: a proxy cannot replay a POST, and the event would be lost.

**The device name** is added in `normalize` (`lib/normalize.js`): the project becomes
`<folder> · <device>`, and the folder part is shortened if needed to keep the whole label within 80
characters. Because the project label already flows into sessions, runs, history, the board and the
log, nothing in the reducer, the snapshot shape, the store or `public/` changes. `raw-events.jsonl`
lines for remote events gain a `device` field; local lines are unchanged.

**Remote Codex jobs.** For an event with a device, `normalize` drops the result path and sets the
command fingerprint instead, the same form a job with an unresolvable path already takes. The watcher
therefore never stats another computer's path on the hub's disk, and a job on the laptop cannot
supersede, or be finished by the result of, a hub job that happens to use the same path. A forwarder
on the other computer (watch the result file, post it to the hub) was considered and left out: it
needs a command hook and a detached process on every other computer, a new authenticated endpoint,
a new run-matching rule and a store change, for a report you can read on the computer that ran the
job.

**Tests.** `test/hub.test.js` (real loopback sockets, with a small reverse proxy standing in for
`tailscale serve`; it includes the open paths and the Home Screen app's pairing from an empty cookie
jar), `test/hub-cli.test.js`, `test/devices.test.js`, the hub cases in `test/hooks.test.js`,
`test/app-icons.test.js` (manifest, icons, tags) and `test/client-companion.test.js` (strip, list,
reconnecting, wake lock).

## Tried on a real tailnet

On 2026-12-15, on a Mac with the Standalone Tailscale app 1.106.6 as the hub, these worked through the
real `https://<hub>.<tailnet>.ts.net` address, tested from the hub itself:

- `tailscale serve --bg 4518` (it enables Serve and HTTPS for the tailnet on first use and prints the address);
- the proxy passes the hub name through as `Host`: the office page redirects to `/pair`, and a direct
  request to port 4518 with another Host is refused;
- a hook post is refused with no token or a wrong one and accepted with the right one;
- a pairing code works once, the cookie it sets opens the office, `/api/state` and the live stream,
  and a cross-site request is refused.

An iPhone on the same tailnet then paired in Safari with a code and opened the office.

The first HTTPS request after `tailscale serve` can take several seconds while the certificate is issued.

On the Standalone Mac app the `tailscale` command is not installed automatically: use Settings, CLI
integration, "Install Now", or call `/Applications/Tailscale.app/Contents/MacOS/Tailscale` directly.

## Not yet tried on a real tailnet

These still rest on Tailscale's and Claude Code's documentation, and on tests with simulated requests:

- a second computer sending hooks;
- that the proxy passes the hub name through as `Host`, sets `X-Forwarded-Proto: https`, sets
  `Tailscale-User-Login` (needed only if you use `--login`), and marks Funnel traffic with
  `Tailscale-Funnel-Request`;
- how long the proxy keeps idle connections to the office (the 120 seconds above assumes under 2 minutes);
- that a Claude Code session started from a terminal has `CREW_COTTAGE_HUB_TOKEN` in its environment
  (the header syntax itself, `$VAR` with `allowedEnvVars`, was checked against the Claude Code hooks
  reference on 2026-12-15; what an unset variable resolves to is not documented);
- that a hook to an unresolvable name fails at once, and what a 2 second wait per event feels like when
  the hub is asleep;
- that the live stream stays open through the real proxy for hours, and that the real proxy closes
  the phone's side of the stream when the office closes its own (the page relies on that to notice an
  `unpair` within 20 seconds; if the proxy held it open, the page would notice the next time it is
  shown);
- everything in "Add it to the Home Screen" and "What the page does on a phone" on a real phone. They
  were built and checked in a desktop browser at phone sizes, with a small local proxy in place of
  `tailscale serve`:
  - that "Add to Home Screen" on iOS picks up the icon and the name and opens full screen, and
    whether the app starts paired or asks for its own code (the pairing page is ready for both);
  - that pairing inside the Home Screen app stays in the app and lands in the office;
  - how the page sits round the notch, the status bar and the home indicator (it pads itself by the
    safe-area insets, which a desktop browser reports as zero);
  - that the page reconnects after a real sleep, on Wi-Fi and on mobile data, and that iOS delivers
    `visibilitychange` or `pageshow` when the app is brought back;
  - "Keep screen on": that the screen wake lock is granted, survives leaving and returning, and how
    it behaves in Low Power Mode;
  - installing from Chrome on Android or on a computer.
