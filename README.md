# PackSpace-Prototype
This is our prototype for our PackSpace project for CS 420 at UNR.

PackSpace is a live study-room tracker for the Knowledge Center (KC) and PSAC.
The prototype follows the P3 design report and runs entirely in the browser on a
simulated dataset (no UNR systems are contacted).

## Run it

No build step or install is needed. From the project folder:

```bash
python3 -m http.server 8420
```

No Python? On Windows, this PowerShell script serves the folder the same way:

```bash
powershell -ExecutionPolicy Bypass -File .claude/serve.ps1 8420
```

Then open http://localhost:8420. On a desktop the app is shown in a phone frame;
on a phone it fills the screen.

## How the simulation works

- `js/store.js` holds the dataset (33 rooms, bookings, first-come updates, staff
  closures) in `localStorage`, plus a demo clock that starts at 10:02 AM.
- Room status is derived from the data and the clock, so bookings auto-release
  15 minutes after start without a check-in, and first-come claims fade to
  "Unknown" after 2 hours.
- Other students' first-come updates are simulated every few demo minutes, so the
  map changes while you watch.
- To start over, use Profile → Reset demo data (or run `PS.reset()` in the browser console).
- Sign-in is simulated: "Sign in with UNR NetID" signs in the demo persona (Carlos, `cmendoza`). Browsing needs no account; reserving, checking in and first-come updates ask for sign-in once. `PackSpaceApp.signOut()` signs out again.
- The camera is simulated: the scan screen finds the room's door code after about 2 seconds. Under the scanner, "Scan a different room's code" shows the wrong-door error, and the typed-code fallback shows the room's 4-letter code as a prototype hint.
- First-come claims fade to Unknown after 2 hours of demo time. "Still here (renew)" restarts the fade, and the reminder time shown on the sheet is 15 minutes before it. To watch a fade without waiting, run `PS.jump(125)` in the console.
- My Bookings lists upcoming bookings (change time, cancel with a confirmation dialog, end early once in use) and a History tab. Bookings that were auto-released today appear under "Released" with a Rebook button. Rebook opens the reserve screen with the same room, start time and length on the first day it is free; the student still taps Confirm.
- Check-in opens 10 minutes before a booking starts and closes 15 minutes after. To try it without waiting, reserve a room for the next quarter hour, then use Profile → Prototype tools → Skip ahead (or run `PS.jump(5)` in the console).
- Alerts: each watch (a building, floor or room, optionally for a time window today) fires once when a matching room opens up, then switches itself off; switching it back on re-arms it. The seeded KC floor 3 watch fires at 10:05 when KC 314's unchecked-in booking auto-releases, which reproduces the notification in P3 Figure 12. The master switch and the two reminder switches (booking starts soon, booking auto-released) silence everything they cover. Notifications appear as a banner at the top of the phone and are kept in a Recent list on the Alerts screen; tapping one opens that room's details. Your own cancellations and "I just left" taps don't alert you.
- Profile → Prototype tools sets the demo clock speed (real time, 1 min per second, 5 min per second), skips ahead 10 min, 30 min or 2 hr, and resets all demo data.
- Staff console: open http://localhost:8420/staff.html (or Profile → Prototype tools → Open the staff console). It's a desktop page with three views, switchable between KC and PSAC:
  - **Usage dashboard (FR17):** average occupancy, peak hour, no-show rate and least-used room, plus occupancy by hour and by floor, for the last 30 days or the semester. The history is simulated from a fixed seed, since the prototype has no real booking history. The "Right now" row is live.
  - **Rooms:** every room with its live status and today's booking count.
  - **Closures:** current, scheduled and ended closures, with Reopen now / Remove.
- Closing a room (FR18): pick the room, a from/to date and time, and a reason students will see. Before you confirm, the panel says which bookings the closure affects. A booking already under way that keeps at least 15 minutes is cut short at the closure start; the rest are cancelled. The demo student gets a notification either way. There is no staff sign-in in the prototype.
- The console and the student app share the same data and demo clock. Open them in two tabs side by side and a closure shows up in the student app right away: the room turns grey, can't be booked, and its sheet shows the reason.

## Build stages

| Stage | Scope | Report sections | Status |
|---|---|---|---|
| 1 | Shell, tabs, live floor-plan map, list view, favorites strip | 4.2, 4.3 | Done |
| 2 | Filters, search, room details sheet, favorite star | 4.4, 4.5 | Done |
| 3 | Sign-in, reserve, confirmation, QR check-in | 4.1, 4.6–4.8 | Done |
| 4 | First-come room updates, My Bookings, cancel | 4.9, 4.10 | Done |
| 5 | Alerts, notifications, profile, demo clock controls | 4.11 | Done |
| 6 | Staff console | 4.12 | Done |
