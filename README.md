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
- To start over, run `PS.reset()` in the browser console (a reset button comes in
  a later stage).

## Build stages

| Stage | Scope | Report sections | Status |
|---|---|---|---|
| 1 | Shell, tabs, live floor-plan map, list view, favorites strip | 4.2, 4.3 | Done |
| 2 | Filters, search, room details sheet, favorite star | 4.4, 4.5 | Done |
| 3 | Sign-in, reserve, confirmation, QR check-in | 4.1, 4.6–4.8 | |
| 4 | First-come room updates, My Bookings, cancel | 4.9, 4.10 | |
| 5 | Alerts, notifications, profile, demo clock controls | 4.11 | |
| 6 | Staff console | 4.12 | |
