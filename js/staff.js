/*
 * PackSpace staff console (Stage 6, P3 section 4.12).
 *
 * FR17: anonymized usage dashboard (occupancy by hour and by floor, peak hour,
 *       no-show rate, least-used room) plus a live view of the building today.
 * FR18: close a room for a time range with a reason students see. Bookings in
 *       the range are cancelled, and the student is notified.
 *
 * The console shares the simulated store (and demo clock) with the student
 * app, so a closure made here shows up in any open student tab right away.
 * Historical usage is simulated: the prototype has no booking history beyond
 * the seeded days, so the 30-day and semester figures come from a fixed seed.
 */
(function () {
  'use strict';

  PS.load();
  const S = () => PS.state;

  const $side = document.getElementById('side');
  const $main = document.getElementById('main');
  const $panel = document.getElementById('panel');
  const $toast = document.getElementById('toast');

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const STATUS_ICON = { available: 'check', soon: 'clock', inuse: 'x', closed: 'dash', unknown: 'question' };
  const STATUS_NAME = { available: 'Available', soon: 'Reserved soon', inuse: 'In use', closed: 'Closed', unknown: 'Unknown' };

  const ui = {
    page: 'usage',          // usage | rooms | closures
    building: 'KC',
    range: '30',            // '30' days | 'semester'
  };

  // Close-a-room form. Kept outside the DOM so live re-renders never lose what staff typed.
  const form = { roomId: null, fromDay: 0, fromMin: null, toDay: 0, toMin: null, reason: '', touched: false };

  // ---------- Simulated history (FR17) ----------

  function seeded(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    let a = h >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  const usageCache = {};
  function usage(buildingId, range) {
    const key = buildingId + ':' + range;
    if (usageCache[key]) return usageCache[key];
    const rnd = seeded('packspace-usage:' + key);
    const b = PS.BUILDINGS[buildingId];
    const rooms = PS.ROOMS.filter(r => r.building === buildingId);
    const shift = range === 'semester' ? -0.05 : 0;

    // Occupancy by hour, 8 AM – 9 PM: a midday peak with some noise.
    const hours = [];
    for (let h = 8; h < 22; h++) {
      const curve = 0.5 + 0.45 * Math.exp(-Math.pow(h + 0.5 - 13.5, 2) / (2 * 2.6 * 2.6));
      hours.push({ h, v: Math.max(0.05, Math.min(0.97, curve + shift + (rnd() - 0.5) * 0.08)) });
    }

    // Occupancy by floor, centred on the building average: lower floors fill first.
    const hourAvg = hours.reduce((s, x) => s + x.v, 0) / hours.length;
    const mid = (b.floors.length - 1) / 2;
    const floors = b.floors.map((f, i) => ({ floor: f, v: Math.max(0.3, Math.min(0.95, hourAvg + (mid - i) * 0.08 + (rnd() - 0.5) * 0.04)) }));

    // Per-room usage around its floor's level; rooms with a display or many seats are a bit less used.
    const perRoom = rooms.map(r => {
      const fl = floors.find(x => x.floor === r.floor).v;
      let v = fl + (rnd() - 0.5) * 0.3 - (r.seats >= 8 ? 0.08 : 0);
      if (r.id === 'KC218') v = 0.21;            // the mockup's least-used room (its display keeps breaking)
      return { r, v: Math.max(0.1, Math.min(0.98, v)) };
    }).sort((a, b) => a.v - b.v);

    const avg = hours.reduce((s, x) => s + x.v, 0) / hours.length;
    const peak = hours.reduce((m, x) => (x.v > m.v ? x : m), hours[0]);
    const days = range === 'semester' ? 102 : 30;
    const bookings = Math.round(rooms.filter(r => r.type === 'reservable').length * days * (4.2 + rnd()));
    const noShow = 0.09 + rnd() * 0.04 + (range === 'semester' ? 0.01 : 0);
    usageCache[key] = { hours, floors, perRoom, avg, peak, bookings, noShow, days };
    return usageCache[key];
  }

  // ---------- Helpers ----------

  const pct = v => Math.round(v * 100) + '%';
  const hourLabel = h => PS.fmtShortHour(h * 60);
  function peakText(h) {
    const a = h % 12 === 0 ? 12 : h % 12, b = (h + 1) % 12 === 0 ? 12 : (h + 1) % 12;
    return a + '–' + b + (h + 1 < 12 ? ' AM' : ' PM');
  }
  function pill(status, text, ic) {
    return '<span class="pill s-' + status + '">' + icon(ic || STATUS_ICON[status] || 'dash') + esc(text) + '</span>';
  }
  function whenText(absMin) {
    const day = Math.floor(absMin / PS.DAY);
    return PS.dayName(day) + ' ' + PS.fmtA(((absMin % PS.DAY) + PS.DAY) % PS.DAY);
  }
  function rangeText(from, to) {
    const d1 = Math.floor(from / PS.DAY), d2 = Math.floor((to - 1) / PS.DAY);
    const t1 = PS.fmtA(((from % PS.DAY) + PS.DAY) % PS.DAY), t2 = PS.fmtA(((to % PS.DAY) + PS.DAY) % PS.DAY);
    return d1 === d2 ? PS.dayName(d1) + ' ' + t1 + ' – ' + t2 : whenText(from) + ' – ' + whenText(to);
  }
  const roomsIn = b => PS.ROOMS.filter(r => r.building === b);

  function closureState(c, t) {
    if (t < c.from) return 'scheduled';
    if (t < c.to) return 'active';
    return 'ended';
  }

  let toastTimer = null;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 3200);
  }

  // ---------- Sidebar ----------

  function renderSide(t) {
    const openClosures = S().closures.filter(c => closureState(c, t) !== 'ended' && PS.ROOM_BY_ID[c.roomId].building === ui.building).length;
    const nav = [['usage', 'Usage dashboard', 'list'], ['rooms', 'Rooms', 'map'], ['closures', 'Closures', 'dash']];
    $side.innerHTML =
      '<div class="brand">PackSpace</div><div class="brand-sub">Staff console · ' + PS.BUILDINGS[ui.building].short + '</div>' +
      '<label class="bsel" for="bsel">Building</label>' +
      '<select id="bsel" data-change="building">' + Object.values(PS.BUILDINGS).map(b =>
        '<option value="' + b.id + '"' + (b.id === ui.building ? ' selected' : '') + '>' + esc(b.long || b.name) + '</option>').join('') + '</select>' +
      nav.map(([id, label, ic]) => '<button class="nav" data-action="page" data-page="' + id + '"' + (ui.page === id ? ' aria-current="page"' : '') + '>' +
        icon(ic) + label + (id === 'closures' && openClosures ? '<span class="count">' + openClosures + '</span>' : '') + '</button>').join('') +
      '<div class="side-foot"><div class="live-clock" id="clock">' + PS.fmtA(Math.floor(t) % PS.DAY) + '</div>' +
      'Demo clock, shared with the student app.<br><a href="index.html" target="_blank" rel="noopener">Open the student app</a></div>';
  }

  // ---------- Usage dashboard (FR17) ----------

  function liveStrip(t) {
    const rooms = roomsIn(ui.building);
    const counts = { available: 0, soon: 0, inuse: 0, closed: 0, unknown: 0 };
    rooms.forEach(r => { counts[PS.roomStatus(r, t).status]++; });
    const today = S().bookings.filter(b => b.day === 0 && PS.ROOM_BY_ID[b.roomId].building === ui.building);
    const started = today.filter(b => PS.abs(0, b.start) + PS.CHECKIN_MIN <= t && b.cancelledAt == null);
    const released = started.filter(b => PS.bookingState(b, t) === 'released').length;
    return '<div class="card live-strip"><span class="lbl">Right now</span>' +
      ['available', 'soon', 'inuse', 'unknown', 'closed'].filter(s => counts[s] || s !== 'unknown').map(s =>
        pill(s, counts[s] + ' ' + STATUS_NAME[s].toLowerCase())).join('') +
      '<span class="muted">Today: ' + today.filter(b => b.cancelledAt == null).length + ' bookings, ' + released + ' released for no check-in so far</span></div>';
  }

  function renderUsage(t) {
    const b = PS.BUILDINGS[ui.building];
    const u = usage(ui.building, ui.range);
    const least = u.perRoom[0];
    const top3 = u.hours.slice().sort((a, c) => c.v - a.v).slice(0, 3).map(x => x.h);
    const maxV = Math.max(...u.hours.map(x => x.v));

    const bars = u.hours.map(x =>
      '<div class="bar' + (top3.includes(x.h) ? ' peak' : '') + '" title="' + hourLabel(x.h) + ': ' + pct(x.v) + '">' +
        '<i style="height:' + (x.v / maxV * 100).toFixed(1) + '%"></i><span>' + hourLabel(x.h) + '</span></div>').join('');
    const floors = u.floors.map(f =>
      '<div class="hbar"><div class="hbar-top"><span>Floor ' + f.floor + '</span><b>' + pct(f.v) + '</b></div>' +
      '<div class="hbar-track"><i style="width:' + pct(f.v) + '"></i></div></div>').join('');
    const rangeName = ui.range === 'semester' ? 'This semester' : 'Last 30 days';

    return '<div class="top"><div><h1>Usage — ' + esc(b.long || b.name) + '</h1><div class="sub">' + rangeName + ' · anonymized · ' + u.bookings.toLocaleString() + ' bookings</div></div>' +
      '<div class="toggle" role="group" aria-label="Date range">' +
        '<button data-action="range" data-range="30" aria-pressed="' + (ui.range === '30') + '">30 days</button>' +
        '<button data-action="range" data-range="semester" aria-pressed="' + (ui.range === 'semester') + '">Semester</button></div></div>' +
      '<div class="stats">' +
        '<div class="card stat"><div class="label">Avg occupancy</div><div class="value">' + pct(u.avg) + '</div><div class="note">8 AM – 10 PM, all rooms</div></div>' +
        '<div class="card stat"><div class="label">Peak hour</div><div class="value">' + peakText(u.peak.h) + '</div><div class="note">' + pct(u.peak.v) + ' of rooms in use</div></div>' +
        '<div class="card stat"><div class="label">No-show rate</div><div class="value">' + pct(u.noShow) + '</div><div class="note">auto-released after 15 min</div></div>' +
        '<div class="card stat"><div class="label">Least-used room</div><div class="value">' + least.r.name + '</div><div class="note">' + pct(least.v) + ' occupancy · Floor ' + least.r.floor + '</div></div>' +
      '</div>' +
      '<div id="live">' + liveStrip(t) + '</div>' +
      '<div class="charts">' +
        '<div class="card"><h2>Average occupancy by hour</h2><div class="bars" role="img" aria-label="Occupancy by hour, peaking ' + peakText(u.peak.h) + ' at ' + pct(u.peak.v) + '">' + bars + '</div></div>' +
        '<div class="card"><h2>Occupancy by floor</h2>' + floors + '</div>' +
      '</div>' +
      '<div class="card" style="margin-top:14px"><h2>Least-used rooms<small>candidates for closures or maintenance</small></h2>' +
        '<div class="table-wrap"><table><thead><tr><th>Room</th><th>Floor</th><th>Type</th><th>Occupancy</th><th></th></tr></thead><tbody>' +
        u.perRoom.slice(0, 5).map(x => '<tr><td class="room-name">' + x.r.name + '</td><td>' + x.r.floor + '</td><td class="muted">' +
          (x.r.type === 'reservable' ? 'Reservable' : 'First-come') + '</td><td class="num">' + pct(x.v) + '</td>' +
          '<td style="text-align:right"><button class="link-btn" data-action="prefill" data-room="' + x.r.id + '">Close…</button></td></tr>').join('') +
        '</tbody></table></div></div>' +
      '<p class="footnote">Figures are anonymized: no student names or NetIDs are stored with usage data. In this prototype the 30-day and semester history is simulated; the "Right now" row is live.</p>';
  }

  // ---------- Rooms ----------

  function renderRooms(t) {
    const rooms = roomsIn(ui.building);
    const b = PS.BUILDINGS[ui.building];
    const body = b.floors.map(f => {
      const rows = rooms.filter(r => r.floor === f).map(r => {
        const st = PS.roomStatus(r, t);
        const todays = S().bookings.filter(x => x.roomId === r.id && x.day === 0 && x.cancelledAt == null).length;
        const extra = st.status === 'closed' && st.closure ? ' title="' + esc(st.closure.reason) + '"' : '';
        return '<tr><td class="room-name">' + r.name + '</td><td class="muted">' + (r.type === 'reservable' ? 'Reservable' : 'First-come') + '</td>' +
          '<td class="num">' + r.seats + '</td><td class="muted">' + [r.whiteboard && 'Whiteboard', r.display && 'Display', r.outlets + ' outlets'].filter(Boolean).join(', ') + '</td>' +
          '<td' + extra + '>' + pill(st.status, st.status === 'closed' && st.closure ? 'Closed · ' + st.closure.reason : st.short) + '</td>' +
          '<td class="num">' + (r.type === 'reservable' ? todays : '—') + '</td>' +
          '<td style="text-align:right"><button class="link-btn" data-action="prefill" data-room="' + r.id + '">Close…</button></td></tr>';
      }).join('');
      return '<div class="section-title">Floor ' + f + '</div><div class="card table-wrap"><table><thead><tr><th>Room</th><th>Type</th><th>Seats</th><th>Amenities</th><th>Live status</th><th>Bookings today</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }).join('');
    return '<div class="top"><div><h1>Rooms — ' + esc(b.long || b.name) + '</h1><div class="sub">' + rooms.length + ' rooms · status updates live</div></div></div>' + body;
  }

  // ---------- Closures ----------

  function renderClosures(t) {
    const list = S().closures.filter(c => PS.ROOM_BY_ID[c.roomId].building === ui.building)
      .map(c => ({ c, st: closureState(c, t) }));
    const open = list.filter(x => x.st !== 'ended').sort((a, b) => a.c.from - b.c.from);
    const past = list.filter(x => x.st === 'ended').sort((a, b) => b.c.to - a.c.to);
    const row = ({ c, st }) => {
      const r = PS.ROOM_BY_ID[c.roomId];
      const badge = st === 'active' ? pill('closed', 'Closed now', 'dash') : st === 'scheduled' ? pill('scheduled', 'Scheduled', 'clock') : pill('ended', 'Ended', 'check');
      const action = st === 'ended' ? '' : '<button class="link-btn" data-action="reopen" data-closure="' + c.id + '">' + (st === 'active' ? 'Reopen now' : 'Remove') + '</button>';
      return '<tr><td class="room-name">' + r.name + '</td><td>' + badge + '</td><td>' + esc(rangeText(c.from, c.to)) + '</td><td>' + esc(c.reason) + '</td><td style="text-align:right">' + action + '</td></tr>';
    };
    const table = rows => '<div class="card table-wrap"><table><thead><tr><th>Room</th><th>Status</th><th>When</th><th>Reason shown to students</th><th></th></tr></thead><tbody>' + rows.map(row).join('') + '</tbody></table></div>';
    return '<div class="top"><div><h1>Closures — ' + esc(PS.BUILDINGS[ui.building].long || PS.BUILDINGS[ui.building].name) + '</h1>' +
      '<div class="sub">Closed rooms show grey in the student app and can\'t be booked.</div></div></div>' +
      '<div class="section-title">Current and scheduled</div>' + (open.length ? table(open) : '<div class="card empty">No rooms are closed or scheduled to close.</div>') +
      (past.length ? '<div class="section-title">Ended</div>' + table(past) : '');
  }

  // ---------- Close-a-room panel (FR18) ----------

  const TIMES = [];
  for (let m = PS.OPEN; m <= PS.CLOSE; m += 30) TIMES.push(m);

  function defaultForm(t) {
    const m = Math.floor(t) % PS.DAY;
    let from = Math.ceil(m / 30) * 30;
    if (from < PS.OPEN) from = PS.OPEN;
    let fromDay = 0;
    if (from >= PS.CLOSE) { from = PS.OPEN; fromDay = 1; }
    form.fromDay = fromDay; form.fromMin = from;
    form.toDay = fromDay; form.toMin = Math.min(PS.CLOSE, from + 120);
  }

  function formRange() {
    return { from: PS.abs(form.fromDay, form.fromMin), to: PS.abs(form.toDay, form.toMin) };
  }

  function formProblems(t) {
    const { from, to } = formRange();
    if (to <= from) return 'The end must be after the start.';
    if (to <= t) return 'That time range is already over.';
    return null;
  }

  function daySelect(name, value) {
    let o = '';
    for (let d = 0; d <= 13; d++) o += '<option value="' + d + '"' + (d === value ? ' selected' : '') + '>' + (d === 0 ? 'Today, ' : d === 1 ? 'Tomorrow, ' : PS.WD[PS.dateFor(d).getDay()] + ', ') + PS.dateLabel(d) + '</option>';
    return '<select id="' + name + '" data-form="' + name + '">' + o + '</select>';
  }
  function timeSelect(name, value, label) {
    return '<select id="' + name + '" data-form="' + name + '" aria-label="' + label + '">' + TIMES.map(m =>
      '<option value="' + m + '"' + (m === value ? ' selected' : '') + '>' + PS.fmtA(m) + '</option>').join('') + '</select>';
  }

  function renderPanel() {
    const t = PS.now();
    const rooms = roomsIn(ui.building);
    if (!form.roomId || PS.ROOM_BY_ID[form.roomId].building !== ui.building) form.roomId = rooms[0].id;
    if (form.fromMin == null) defaultForm(t);

    const problem = formProblems(t);
    const { from, to } = formRange();
    const effectiveFrom = Math.max(from, t);
    const impact = problem ? { cancelled: [], shortened: [] } : PS.closureImpact(form.roomId, effectiveFrom, to, t);
    const affected = impact.cancelled.concat(impact.shortened).sort((a, b) => PS.abs(a.day, a.start) - PS.abs(b.day, b.start));
    const overlapping = problem ? [] : S().closures.filter(c => c.roomId === form.roomId && c.from < to && effectiveFrom < c.to);
    const reason = form.reason.trim();

    let notice = '';
    if (problem) notice = '<div class="warn err">' + icon('warning') + '<div>' + problem + '</div></div>';
    else if (overlapping.length) notice = '<div class="warn">' + icon('warning') + '<div>This overlaps an existing closure (' + esc(overlapping[0].reason) + ', ' + esc(rangeText(overlapping[0].from, overlapping[0].to)) + ').</div></div>';
    const plural = n => n + ' booking' + (n === 1 ? '' : 's');
    if (!problem && affected.length) {
      const nC = impact.cancelled.length, nS = impact.shortened.length;
      const head = [nC ? plural(nC) + ' will be cancelled' : '', nS ? (nC ? nS : plural(nS)) + ' will end early at ' + PS.fmtA(effectiveFrom % PS.DAY) : '']
        .filter(Boolean).join(' and ') + '. Students are notified.';
      notice += '<div class="warn">' + icon('warning') + '<div><b>' + head + '</b>' +
        '<ul>' + affected.slice(0, 4).map(b => '<li>' + PS.dayName(b.day) + ' ' + PS.fmt(b.start) + '–' + PS.fmtA(b.end) +
          (impact.shortened.includes(b) ? ' · ends early' : '') + (b.user === 'me' ? ' (demo student)' : '') + '</li>').join('') +
        (affected.length > 4 ? '<li>and ' + (affected.length - 4) + ' more</li>' : '') + '</ul></div></div>';
    } else if (!problem) {
      notice += '<div class="warn ok">' + icon('check') + '<div>No bookings fall in this range.</div></div>';
    }

    const label = impact.cancelled.length ? 'Close room · cancel ' + plural(impact.cancelled.length)
      : impact.shortened.length ? 'Close room · end ' + plural(impact.shortened.length) + ' early' : 'Close room';
    const disabled = problem || !reason;

    $panel.innerHTML =
      '<h2>Close a room</h2><div class="sub">Closed rooms show grey and can\'t be booked.</div>' +
      '<div class="field"><label for="f-room">Room</label><select id="f-room" data-form="room">' + rooms.map(r =>
        '<option value="' + r.id + '"' + (r.id === form.roomId ? ' selected' : '') + '>' + r.name + ' · Floor ' + r.floor + (r.type === 'firstcome' ? ' · first-come' : '') + '</option>').join('') + '</select></div>' +
      '<div class="field"><span class="flabel" id="lbl-from">From</span><div class="pair" role="group" aria-labelledby="lbl-from">' + daySelect('fromDay', form.fromDay) + timeSelect('fromMin', form.fromMin, 'From time') + '</div>' +
        (from < t && to > t ? '<div class="hint">Starts now: the earlier part of this range has already passed.</div>' : '') + '</div>' +
      '<div class="field"><span class="flabel" id="lbl-to">To</span><div class="pair" role="group" aria-labelledby="lbl-to">' + daySelect('toDay', form.toDay) + timeSelect('toMin', form.toMin, 'To time') + '</div></div>' +
      '<div class="field"><label for="f-reason">Reason (shown to students)</label><input id="f-reason" data-form="reason" maxlength="60" placeholder="e.g. Display repair" value="' + esc(form.reason) + '">' +
        (!reason && form.touched ? '<div class="hint" style="color:var(--red)">Add a reason so students know why.</div>' : '') + '</div>' +
      notice +
      '<button class="btn' + (affected.length ? ' danger' : '') + '" data-action="close-room"' + (disabled ? ' disabled' : '') + '>' + label + '</button>' +
      '<div class="proto-note">Prototype: there is no staff sign-in, and changes here go to the same simulated data as the student app. Open both side by side to watch a closure reach students live.</div>';
  }

  function doClose() {
    const t = PS.now();
    form.touched = true;
    const reason = form.reason.trim();
    if (formProblems(t) || !reason) { renderPanel(); return; }
    const { from, to } = formRange();
    const r = PS.ROOM_BY_ID[form.roomId];
    const start = Math.max(from, Math.floor(t));
    const { cancelled, shortened } = PS.closeRoom(r.id, start, to, reason);

    // Tell affected students. Only the demo persona has an inbox in the prototype.
    const tell = (title, detail) => S().notifications.push({ id: PS.nextId('n'), t, kind: 'closure', read: false, roomId: r.id, title, detail });
    cancelled.filter(b => b.user === 'me').forEach(b =>
      tell('Your ' + r.name + ' booking was cancelled', 'Staff closed the room ' + PS.dayName(b.day).toLowerCase() + ' (' + reason + ')'));
    shortened.filter(b => b.user === 'me').forEach(b =>
      tell('Your ' + r.name + ' booking now ends at ' + PS.fmtA(b.end), 'Staff are closing the room (' + reason + ')'));
    if (S().notifications.length > 30) S().notifications.splice(0, S().notifications.length - 30);
    PS.save();

    const parts = [cancelled.length && cancelled.length + ' cancelled', shortened.length && shortened.length + ' ended early'].filter(Boolean);
    toast(r.name + ' closed ' + rangeText(start, to) + (parts.length ? ' · bookings: ' + parts.join(', ') : ''));
    form.reason = '';
    form.touched = false;
    defaultForm(t);
    render();
  }

  // ---------- Render ----------

  function renderMain(t) {
    $main.innerHTML = ui.page === 'usage' ? renderUsage(t) : ui.page === 'rooms' ? renderRooms(t) : renderClosures(t);
  }

  function render() {
    const t = PS.now();
    renderSide(t);
    renderMain(t);
    renderPanel();
  }

  // ---------- Events ----------

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'page') { ui.page = el.dataset.page; render(); }
    else if (a === 'range') { ui.range = el.dataset.range; render(); }
    else if (a === 'prefill') {
      form.roomId = el.dataset.room;
      renderPanel();
      const input = document.getElementById('f-reason');
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      input.focus({ preventScroll: true });
    }
    else if (a === 'reopen') {
      const c = S().closures.find(x => x.id === el.dataset.closure);
      if (!c) return;
      const r = PS.ROOM_BY_ID[c.roomId];
      PS.reopen(c.id);
      toast(r.name + (closureState(c, PS.now()) === 'scheduled' ? ' closure removed' : ' reopened'));
      render();
    }
    else if (a === 'close-room') doClose();
  });

  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.change === 'building') { ui.building = el.value; form.roomId = null; render(); return; }
    const f = el.dataset.form;
    if (!f || f === 'reason') return;
    if (f === 'room') form.roomId = el.value;
    else form[f] = Number(el.value);
    // keep the end after the start when the start moves past it
    if ((f === 'fromDay' || f === 'fromMin') && PS.abs(form.toDay, form.toMin) <= PS.abs(form.fromDay, form.fromMin)) {
      form.toDay = form.fromDay;
      form.toMin = Math.min(PS.CLOSE, form.fromMin + 120);
      if (form.toMin <= form.fromMin) { form.toDay = form.fromDay + 1; form.toMin = PS.OPEN + 60; }
    }
    renderPanel();
  });

  document.addEventListener('input', e => {
    if (e.target.dataset.form !== 'reason') return;
    const hadReason = !!form.reason.trim();
    form.reason = e.target.value;
    // only the button's enabled state depends on the reason: update it without re-rendering the field
    if (hadReason !== !!form.reason.trim()) {
      const btn = $panel.querySelector('[data-action="close-room"]');
      if (btn) btn.disabled = !!formProblems(PS.now()) || !form.reason.trim();
    }
  });

  // ---------- Live updates ----------

  function refresh() {
    const t = PS.now();
    renderSide(t);
    renderMain(t);
    // don't rebuild the form while staff are typing in it
    if (!$panel.contains(document.activeElement)) renderPanel();
  }

  PS.subscribe(src => { if (src === 'remote') refresh(); });

  let lastMinute = -1;
  setInterval(() => {
    const m = Math.floor(PS.now());
    if (m !== lastMinute) { lastMinute = m; refresh(); }
  }, 1000);

  render();
  window.PackSpaceStaff = { ui, form, render };
})();
