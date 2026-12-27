# Zenyf — notes for Claude

Live site: https://zenyf.zenyfuu.workers.dev (Cloudflare Worker `zenyf`, D1 database `zenyf` bound as `DB`).
Pushing to `main` deploys automatically (Cloudflare Workers Builds runs `npx wrangler deploy`). Data lives in D1 and survives deploys.

## Who does what (owner's rule, 2026-12-24)
- Design: Gemini. Gemini produces the look (HTML mock-ups, e.g. design/gemini-zenyf-3.1.html).
- Code: Claude. Claude turns Gemini's design into the working app (server, logins, database, permissions) here.
- GitHub `main` is the only source of truth. Never paste code into the Cloudflare dashboard by hand: the next push would overwrite it.

## Zenyf 3 (since 2026-12-24)
- `src/server.js`: API + D1 (tables prefixed `z3_`, created on first API call). `src/index.html`: the page (Gemini 3.1 design + real data).
- Roles: boss (everything: teams, invite codes, wages, roles, reset PIN, deactivate), manager = PM (dispatch, crew wall, alerts, sees who leads every site; no wages, no teams), hr (all wages and attendance, corrects days, marks as paid, headcount per site; no dispatch, no wage rates, never his/her own pay: error `ownpay`), worker (clock in/out, book tomorrow, confirm/absent, own pay).
- Login: account ID + 6-digit PIN (PBKDF2 hashed). Sign-up: team invite code + face photo (200x200 JPEG in D1). Lockout 8 fails / 10 min.
- First boss is created once on an empty database with a one-time setup code (only its sha256 is in server.js; the owner has the code). To issue a new code, change SETUP_HASH.
- Tailwind is compiled into the page by `tools/css.mjs` (called by build.py; needs /opt/npm-tools with tailwindcss v4 + esbuild). No CDN at run time: phones were slow because of it. New colour names must be added to the palette in tools/css.mjs. `slate-500` is not allowed for text.

How to change the site:
1. Edit `src/index.html` and/or `src/server.js`.
2. `python3 build.py` writes `dist/worker.js` (all non-ASCII escaped).
3. Test, each on a fresh database file: `node --no-warnings test/dev.mjs /tmp/t.db` then `node test/api_test.mjs <SETUPCODE>`; and `test/dev.mjs /tmp/p.db` then `node --no-warnings test/pay_test.mjs <SETUPCODE> /tmp/p.db` (pay calculations). Changing the tables: raise SCHEMA_V in server.js.
4. Commit, add a line to CHANGELOG.md, push to `main`, wait for the "Workers Builds: zenyf" check, then look at the live page.
Owner preferences: talks in Chinese; default UI language English; 日/夜 for light/dark in Chinese. The roster-import button must stay 输入文字 / Input Text (owner's own wording).

Features added 2026-12-24:
- Payroll month (`GET /api/month?m=YYYY-MM`): pay list + attendance sheet; boss edits a day (`adjust`). Managers get 403, workers only their own row.
- Pay rules (`z3_pay`, action `setPay`): rate / ot / hours / half, each with a start day, for everyone, a team or a person. The lowest level that has a value wins, field by field; NULL = not set, -1 = go back to the level above (`followTeam`). `then` = second step that starts by itself. Past days keep the old numbers. Team moves are kept in `z3_member`. The old users.rate column is no longer read.
- `pay` marks a month as paid (`z3_paid`, amount fixed; later changes show as a difference). It records only, no money is moved.
- Clock-ins (`z3_shift`, action `punch` with op in/out): any number a day, no approval. A second one on another site or 2 h+ later is `extra` and notifies boss + manager. Open longer than 16 h = forgot to clock out (1 day, no OT, flagged). A call-out before 05:00 belongs to the day before. All hours of a day are added up, OT = total minus normal hours.
- Export Text (`openWhatsAppModal`) sits next to Input Text on the dispatch page; the owner still wants to think about its final place.
- Install guide (`openInstall`, link on the sign-in page): Android one-tap, iPhone pictures (Safari 26 needs ⋯ first), in-app browsers. Shown on the first visit, quiet for 7 days after. The invite code travels in the manifest start_url.
- Sign-up form keeps its data in sessionStorage (`zfDraft`), never the PIN.
- Pages stay in `#app-main` as one `div[data-page]` per tab and are redrawn only when their HTML changed. Draw with `paint(root, html)`: it moves existing <img> nodes into the new HTML so photos never blink. Write photos as `<img src="...` (src first). After editing a page by hand set its `key` to ''.
- Pay reminders (`reviews()` in server.js, table z3_review): 3 weeks, 3 months, 6 months after joining, then every 6 months; gone after a personal pay change or "not now".
- Site locations: columns lat, lng, place, link on z3_sites. `POST /api/place` reads a pasted Google Maps / Waze link, coordinates or an address. It opens SHORT links only (maps.app.goo.gl, goo.gl/maps): for a full google.com address Google sends servers to a /sorry/ robot page, so those are read from the address itself. The location box has three fixed rows; only `#ns-slot` is redrawn, never the input. test/dev.mjs imitates the robot page. Navigation uses plain Google Maps / Waze links: no API key, no cost. Worker page: `goCardHTML()` shows the only big Navigate button (today, or the running call-out); tomorrow only gets a small map button. A new site with a known code takes over the old location. Test: `MOCK_MAPS=1 node --no-warnings test/dev.mjs /tmp/l.db` then `node test/place_test.mjs <SETUPCODE>`.
- Who may see a tab: `TABS` / `homeTab()` in the page; on the server `seesPay()` = boss + hr, `staff` = boss + manager. Write checks as a list of who MAY do it, never "not a worker".
- Headcount (`headData()`, `headsHTML()`; HR tab `heads`, third segment on the boss's payroll page) is counted from the same `/api/month` data as the wages, so both always agree.
- `z3_sites.lead` = the PM or boss who leads the site (action editSite with `lead`; only a manager or boss can be chosen; the person is told).
- Dock order (owner's rule): the most used button sits in the exact centre: dispatch for boss/manager, clock-in for workers. All buttons look the same; only the open one is gold (`#dock-pill`), never the centre one permanently (owner, 2026-12-25). So the number of tabs must stay odd: 3 for everyone (`TABS`). Personal things (staff pass, language, alerts, settings, sign-out) live in the drawer behind the logo, there is no "Me" tab (owner, 2026-12-25).
- Bottom dock: the gold pill is dragged with the finger (`dock*` functions, spring in JS). Under the finger it turns into elastic glass (owner's wish 2026-12-25, feel and numbers from React Bits GlassSurface: `dockJelly()` swells, stretches along the movement, wobbles when let go; the original component photographs the whole page and is too heavy for phones). `.dk-lens` = enlarged copy of the dock inside the pill, moved the other way; real buttons are `#bottom-dock > .dock-btn`. Pop-ups: put them in `openModal`; it keeps them inside the visible screen. Use class `sheet-up` for bottom sheets.
- Notifications (`renderAlertsView()`, `.nt`, after Animated List from React Bits Pro, own code): cards grow out of the picture (`ntEnter()`), running time (`ntTimes()`), swipe to either side or Delete = away for this person only (`ntDrop()`, action `hideNotif`, table `z3_hide`, `off` = undo).
- Roster import from WhatsApp text (`parseRoster` / `matchRoster` in the page, `roster` action). It must keep reading Zenyf's own export.
- Passkeys (`/api/pk/*`, tables z3_creds, z3_chal). Resetting a PIN or deactivating also deletes them.
- 5 languages (zh/en/ms/bn/ur). ur is RTL; add `dir="auto"` where names are truncated. Dock uses its own short labels (`L.dock`).
- Design rules from Gemini's review: brand is ZENYF in every language; no text smaller than 11px; no text darker than slate-400; gold text is #f5dc93.
- Layout check: 360 px and 390 px wide, all 5 languages, every tab, no sideways overflow.
Zenyf 4 (2026-12-25, look by Gemini, section 9b of index.html):
- Background (owner's own films, 2026-12-25): `#sky` holds two silent films, one for day, one for night; `public/bg/{day,night}-{p,l}-1.mp4` (p = phones, l = wide screens; files are cached for a year, so a changed film needs a new number: `V` in object `bg`). They are fetched whole and played as a blob (iPhones need range requests otherwise); the film of the other mode is fetched 6 s later so switching is instant. `src/bg/*.jpg` = still picture inside the page: shown first, and instead of the film with no signal, data saver, reduced motion or a slow phone. Paused when idle, hidden, in pop-ups and the menu. The veil `#sky::after` keeps text readable (stronger with body class `in-app`). `public/` is served by Cloudflare itself (`[assets]` in wrangler.toml): put nothing private there. `tower(code, wins, {w,k,cls})` draws a site as a building: one window = one person (in / done / on / me / bad / need / ''); the shape comes from the site code. Shared gradients live in the hidden <svg> at the top of <body>.
- `boardHTML()` = the day at a glance on top of the dispatch page, from `dayBoard()`; `live` in /api/state = clock-ins of the chosen day (staff only, not for future days). `openLive()` = list of people with call / WhatsApp buttons. "Late" only when the site time can be read, 10 minutes after it.
- Smart plan: `openSmart()` reads `GET /api/habits`, scores (booked > last site > often > same team), nothing is saved before `applySmart()` -> action `fill`, which only places people who are still free.
- `mine` in /api/state = the worker's own wage terms and `earned`, same sum as the payroll page. While clocked in the page shows an estimate (hours / normal hours); afterwards the server's figure.
- `liven(page)` after drawing: counts numbers up (`data-n`), rings (`data-ring`), lights new windows (`data-lit`), grows bars. The HTML always holds the final value, so nothing depends on the animation. Motion = transform/opacity only; no endless SVG animation on touch screens.
- Test: `node --no-warnings test/plan_test.mjs <SETUPCODE> <db file>` on a fresh database.
- Day / night: class `day` or `dark` on <html> (localStorage `zfMode`, default night, set in <head> before the first paint). Plain colour classes get their day value automatically in tools/css.mjs (`TEXT`, `DARK`, `dayColour`); parts with their own CSS are listed under "日间模式" in the page. A new dark hex background must be added to `DARK`. `.kd` = stays dark in both (staff pass). Text needs 4.5:1 in both modes.
- Uiverse elements (keep their credit comments, MIT): day/night switch `.ts` (`modeHTML(px)`, `setMode()`: the page changes at once, no fade, owner's wish), top bar buttons `.tb` (`data-tb`; `tbPlay()` replays the hover effect on a tap, also after the bar was redrawn), login / sign-up form `.au` (`renderAuthGate()`, colours are variables with a day version), change-PIN pop-up `.pn` (`openChangePin()`, closes only after the server saved it or on ×), checkbox `.nc` (`checkHTML(on, run, label)` inside `<label class="nc-row">`). Every checkbox in the app must use `checkHTML` (owner's rule, 2026-12-25). Update lines in place after a tick; redrawing them would lose the burst.
- The gold lines that were on the sign-in page for an hour (WebGL2, object `fib`) are in commit 9e86ac9, in case the owner wants them back. Sign-in button is gold in both modes, not purple.
- Six-digit PIN = always `pinHTML(id, autocomplete)` (`.cs`, after CodeSlots from React Bits, chosen by the owner 2026-12-25; keep the credit). The real input lies invisible on top; `pinBad(id)` = red, shake, cleared; `pinOk(id)` = tick. The sixth typed digit jumps to the next PIN field, on the sign-in page it signs in by itself (not after autofill). Used at sign-in, sign-up, setup, change PIN and the boss's reset.
- Top bar: logo (`.logo-key`, opens the drawer: `openMenu()`, `menuHTML()`, pages main / lang; order fixed by the owner 2026-12-25: staff pass, day/night, alerts, language, reset PIN, quick sign-in, sign out at the very bottom; nothing else goes in without asking) + the date (`daysHTML()`, `setDay()`): ONE day only; yesterday lies on the left, tomorrow on the right, so finger to the LEFT = next day, to the RIGHT = day before (owner, 2026-12-26, all languages), one day per swipe; written day/month/year (weekday), e.g. 26/12/2026 (SAT), in the bar, the worker's task line and the export text (`dateFull()`, spelling in `WEEK`: MON TUES THURS, 一 二, Isnin Selasa in full), never today / tomorrow (owner, 2026-12-26); date in Chakra Petch 700, 18px, gold gradient, weekday 14px; the logo has no frame and no box (owner, 2026-12-26); a tap opens the month (`openDays()`). Owner: no clutter, never show several days in the bar. Pages without a date show their name instead. Call `drawMenu()` when something in the drawer changes.
- Page turn (`turnPage()`, WAAPI, transform only): between tabs the old page node turns, for another date a clone does; `turnEnd()` finishes one early. Skipped with reduced motion and on slow phones. Measure positions before the turn starts.
Type and alignment (Gemini's system "黑金盾甲", chosen by the owner 2026-12-26 out of three; the sample page and the other two are in commit 907d200):
- Two fonts only: Chakra Petch (`--f-title`, `--f-num`: titles = h2/h3/h4/`.ttl`, big numbers `.big-n`, site / invite codes `.cd`) and DM Sans (`--f-text`: everything else, small numbers with tabular figures). No typewriter font. Big sizes: `.sum-n`, `.hero-n`. Class `font-mono` now only means tabular figures.
- Centred: titles, big numbers, cards, buttons, filter rows (`.mid-row` = centred, scrolls when too long), pop-up titles (`.mh`, × in the corner). At the start side: lists with a face and a name, the attendance table, notifications, form labels, long notes, sums (left text, right amount).
- The staff pass in the menu keeps its old arrangement (photo left, name right; owner's wish).
- The alerts page has no second title: the top bar says it.
Deep check with Gemini (2026-12-25), rules that must stay:
- Two people at once: every change of `z3_assign` is written only if the row still is what was read (`RETURNING` tells whether it happened; do not use `meta.changes`), otherwise 409 `stale`; the page then says so and reloads. `act()` in the page sends changes one after the other and ignores the same double tap. Worker actions confirm / absent send the `site` he sees.
- PINs: `mayTry()` counts a try BEFORE the PIN is looked at (8 per 10 minutes), `forgive()` after success. Sessions are stored as `h:`+sha256(cookie). `z3_sessions.pin_ts` = when the PIN was last typed; adding a passkey more than 10 minutes later needs the PIN again (`needpin`). A changed PIN deletes all passkeys (`quick` in the answer).
- Easy PINs are refused (owner, 2026-12-25): `EASY` + `weakPin(pin, phone)`, the same text in server.js and in the page (sec_test compares them). Only new PINs (sign-up, setup, change, reset: `weakpin`); an old easy one still signs in, `/api/login` answers `weak` and the page opens the change-PIN pop-up. Tests use 135246, not 123456.
- Crew on the same site may see each other's phone number (owner, 2026-12-25: fine).
- Money never comes from the page: undoing "paid" restores `z3_paid.prev`.
- Columns added later go into `LATER` in server.js (and raise SCHEMA_V). There are no other migrations.
- A call-out before 05:00 belongs to the day before, except when today's own site starts within 90 minutes (`startOf()` exists in server.js and in the page: keep both the same).
- Roster text: people who said they cannot come are skipped and returned as `away`.
- Open places (`need`, gaps) never count absent people; notification kind `off` = he need not go any more.
- CSP in server.js: a new outside host (font, script, image) must be added there or the browser blocks it.
- Class names set on <body> / <html> (`in-app`, `menu-open`, `modal-open` ...) must not be used for states of small parts.
- Buttons are at least 40 px high (`.tactile.py-2, .h-9`). The owner's Uiverse / React Bits parts, the words 输入文字 / 导出文字 and the menu order are not to be "unified", even if a review suggests it.
- Test: `node --no-warnings test/sec_test.mjs <SETUPCODE> <db file>` on a fresh database (attacks, conflicts, Gemini's findings).
- Test for HR and site leads: `node --no-warnings test/hr_test.mjs <SETUPCODE> <db file>` on a fresh database.
Second deep check with Gemini (2026-12-26), rules that must stay:
- `forget()` in the page clears everything of the signed-in person (sign-out and every 401). Anything new that belongs to a person goes there too. `api()` gives up after 30 s (sign-up 60 s); forms use `once(run)` and stay locked until the answer is there.
- `startOf()` skips loose numbers ("Gate 2 06:00") and is the same line in server.js and in the page (sec_test compares them). A clock-in before 05:00 goes to the day before only if that day was closed properly.
- `rulebook.on()`: days before the first wage get the EARLIEST wage ever entered, never a raise planned for later.
- `pay` undo sends `seen` (the amount on the screen); another amount in the table = 409. `fail()` counts per 10 minutes from the first call.
- Sign-up sent again within 15 minutes with the same ID, name, phone, team and PIN signs in instead of `acctaken`.
- Pop-ups: titles 18px, main buttons 48px (`#modal-root .tactile.py-2.5.rounded-2xl`), inputs in the face card `.fc-in` 44px.
- test/dev.mjs answers with `x-queries` (Cloudflare's free plan: 50 per call; now at most about 15).
- Not taken over: passkey attestation (a self-made key can fake it, `none` proves nothing); unique index on site codes (two active sites with one code are allowed when added by hand).
Third deep check with Codex and Gemini (2026-12-27), rules that must stay:
- Any text a person can type (name, phone, skill, clock-in place, site fields, notification data) goes through `esc()` before innerHTML, also as part of a key or attribute; use `hashOf()` for keys and `esc(jsq())` inside onclick. A typed clock-in place once ran code on the boss's headcount page.
- `dayWait()` / `dayBack()`: while another day is loading the old list is locked (`body.day-wait`); without signal the page goes back to the day it really shows. The same for months: `monthWas`.
- Notification kinds `time` (meeting time changed) and `back` (comes after all). `says()` = the only way a worker changes "absent"; bosses hear it once. Dates in `data.date` are ISO, the page writes them with `dateFull()`.
- `adjust` sends `at` (ts of the correction the window was opened with, 0 = none), somebody faster = 409 `stale` (a time only updates that very correction, 0 only inserts). The month total is the sum of the lines on the pay card (days x rate, rounded per line); `line()` spreads the sen so the days add up to the same figure.
- The site form sends only fields that were changed (`editWas`). `placed` / `put` in `roster`: only people really placed are told.
- Never compare the phone's clock with `state.today` to decide something for good: refresh first, the server knows the day.
- Same second, two people (Codex, round 2): read and write of one decision belong in one `db.batch` or one statement. `roster` sends `p` = where the person was when the text was matched, answers `away` (off) and `late` (moved by somebody else), and closes open places only for people really placed. `assign` / `move` send `rest` = what the screen said (cannot come or not). `editSite` writes only the fields sent. Messages about a site are built from the site read AFTER the write (`sitesNow()`). `pay` checks the wage again after writing (`changed`), answers `same` when it was already marked; undo sends `at`.
- The page sends the date of the list on the screen (`state.raw.date`), never the date in the bar. `dayRun`: only the last day change may go back.
- `followTeam` writes the first own wage only for the days it really paid, not from 2000 on.
- Test: `node --no-warnings test/race_test.mjs` (needs no server; holds one request just before its write while another runs).
- `startOf()` prefers ":" or am/pm over "." (same line in server.js and in the page).
Also copy `dist/worker.js` to the owner's Desktop\Zenyf folder as zenyf-worker.js / .txt when the device bridge is available.
Planned but not started: ROADMAP.md (photo + GPS clock-in, Zeni voice). Only start when the owner asks.
