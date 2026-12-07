/*
 * PackSpace student app.
 *
 * Stage 1: app shell, bottom tabs, live floor-plan map (FR2, FR4),
 * list view grouped by status (FR3) and the favorites strip (FR11).
 * Stage 2: filters (FR5), search, the room details sheet (FR6) and the
 * favorite star (FR11).
 *
 * Rendering is deliberately simple: each state change re-renders the
 * current screen from a template string, and clicks are handled by one
 * delegated listener that reads data-action attributes.
 */
(function () {
  'use strict';

  PS.load();
  const S = () => PS.state;

  const NO_FILTERS = () => ({ status: 'any', minSeats: 0, amenities: [], type: 'any' });

  const ui = {
    tab: 'rooms',
    sort: 'status',
    flash: new Set(),   // rooms whose status just changed (pulse once)
    filters: NO_FILTERS(),
    search: null,       // null = closed, otherwise the query text
    sheet: null,        // null | { kind: 'filters' } | { kind: 'room', id }
    sheetAnim: false,   // slide the sheet in on the render right after it opens
  };

  const STATUS_ICON = { available: 'check', soon: 'clock', inuse: 'x', closed: 'dash', unknown: 'question' };
  const STATUS_NAME = { available: 'Available', soon: 'Reserved soon', inuse: 'In use', closed: 'Closed', unknown: 'Unknown' };
  const STATUS_ORDER = ['available', 'soon', 'inuse', 'unknown', 'closed'];
  const SECTION_NAME = { available: 'Available now', soon: 'Reserved soon', inuse: 'In use', unknown: 'Unknown (first-come)', closed: 'Closed' };
  const AMENITIES = [['whiteboard', 'Whiteboard', 'pencil'], ['display', 'Display', 'display'], ['outlets', 'Outlets', 'bolt']];

  const $app = document.getElementById('app');
  const $time = document.getElementById('sb-time');
  const $toast = document.getElementById('toast');

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Helpers ----------

  function statusPill(st, text) {
    return '<span class="pill s-' + st.status + '">' + icon(STATUS_ICON[st.status]) + esc(text || st.short) + '</span>';
  }

  const hasAmenity = (r, a) => a === 'outlets' ? r.outlets >= 4 : !!r[a];

  function amenityText(r) {
    const a = AMENITIES.filter(([k]) => hasAmenity(r, k)).map(([, l]) => l);
    if (r.type === 'firstcome') a.push('First-come');
    return a.join(', ');
  }

  function isFav(id) { return S().favorites.includes(id); }

  // ---------- Filters + search (FR5) ----------

  function filterCount() {
    const f = ui.filters;
    return (f.status !== 'any') + (f.minSeats > 0) + f.amenities.length + (f.type !== 'any');
  }

  function matchesFilters(r, st) {
    const f = ui.filters;
    if (f.status === 'available' && st.status !== 'available') return false;
    if (f.status === 'soon' && st.status !== 'available' && st.status !== 'soon') return false;
    if (r.seats < f.minSeats) return false;
    if (f.type !== 'any' && r.type !== f.type) return false;
    return f.amenities.every(a => hasAmenity(r, a));
  }

  function haystack(r) {
    const b = PS.BUILDINGS[r.building];
    return [r.name, r.id, b.name, b.long || '', 'floor ' + r.floor, r.seats + ' seats', amenityText(r),
      r.type === 'firstcome' ? 'first-come first come walk-in' : 'reservable bookable'].join(' ').toLowerCase();
  }

  /** Every word must match. A bare number matches the room number or the seat count. */
  function matchesSearch(r, q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = haystack(r);
    return words.every(w => {
      if (/^\d+$/.test(w)) return r.id.includes(w) || r.seats === Number(w) || r.floor === Number(w);
      return hay.includes(w.replace(/s$/, ''));
    });
  }

  // ---------- Screens ----------

  function renderHeader() {
    const u = S().user;
    const n = filterCount();
    return '<div class="header">' +
      '<div><div class="hello">Hi, ' + esc(u ? u.first : 'there') + '</div><h1>Study rooms</h1></div>' +
      '<div class="header-actions">' +
        '<button class="icon-btn" data-action="search-open" aria-label="Search rooms">' + icon('search') + '</button>' +
        '<button class="icon-btn" data-action="filters" aria-label="Filter rooms' + (n ? ', ' + n + ' active' : '') + '">' + icon('filter') +
          (n ? '<span class="badge">' + n + '</span>' : '') + '</button>' +
      '</div></div>';
  }

  function renderFavorites(t) {
    const favs = S().favorites.map(id => PS.ROOM_BY_ID[id]).filter(Boolean);
    if (!favs.length) return '';
    return '<div class="section-label">' + icon('star') + 'Favorites</div><div class="favs">' +
      favs.map(r => {
        const st = PS.roomStatus(r, t);
        const text = STATUS_NAME[st.status] + (st.status === 'inuse' && st.until ? ' · til ' + PS.fmt(st.until % PS.DAY) : '');
        return '<button class="fav" data-action="room" data-room="' + r.id + '">' +
          '<div class="fav-name">' + r.name + '</div>' + statusPill(st, text) + '</button>';
      }).join('') + '</div>';
  }

  function renderViewToggle() {
    const v = S().prefs.view;
    return '<div class="seg" role="group" aria-label="View">' +
      '<button data-action="view" data-view="map" aria-pressed="' + (v === 'map') + '">Map</button>' +
      '<button data-action="view" data-view="list" aria-pressed="' + (v === 'list') + '">List</button></div>';
  }

  /** Summary chips for active filters, each removable, plus Clear. */
  function renderActiveFilters(shown, total) {
    if (!filterCount()) return '';
    const f = ui.filters, chips = [];
    if (f.status !== 'any') chips.push(['status', f.status === 'available' ? 'Available now' : 'Free within 30 min']);
    if (f.minSeats) chips.push(['minSeats', f.minSeats + '+ seats']);
    f.amenities.forEach(a => chips.push(['amenity:' + a, AMENITIES.find(x => x[0] === a)[1]]));
    if (f.type !== 'any') chips.push(['type', f.type === 'reservable' ? 'Reservable' : 'First-come']);
    return '<div class="active-filters"><span class="af-count"><b>' + shown + '</b> of ' + total + ' match</span>' +
      chips.map(([k, l]) => '<button class="af-chip" data-action="unfilter" data-key="' + k + '" aria-label="Remove filter ' + esc(l) + '">' + esc(l) + icon('x') + '</button>').join('') +
      '<button class="af-clear" data-action="clear-filters">Clear</button></div>';
  }

  function renderMap(t) {
    const p = S().prefs;
    const b = PS.BUILDINGS[p.building];
    const rooms = PS.ROOMS.filter(r => r.building === b.id && r.floor === p.floor);
    const bySlot = {};
    rooms.forEach(r => { bySlot[r.slot] = r; });
    const filtering = filterCount() > 0;
    let shown = 0;

    let cells = '';
    for (let i = 0; i < 9; i++) {
      if (i === 4) { cells += '<div class="core">Stairs /<br>elevators</div>'; continue; }
      const r = bySlot[i];
      if (!r) { cells += '<div class="empty-slot"></div>'; continue; }
      const st = PS.roomStatus(r, t);
      const match = !filtering || matchesFilters(r, st);
      if (match) shown++;
      const label = r.name + ', ' + STATUS_NAME[st.status] + ', ' + r.seats + ' seats' + (r.type === 'firstcome' ? ', first-come' : '') + (match ? '' : ', hidden by filters');
      cells += '<button class="tile ' + st.status + (ui.flash.has(r.id) ? ' flash' : '') + (match ? '' : ' faded') + '" data-action="room" data-room="' + r.id + '" aria-label="' + esc(label) + '">' +
        (r.type === 'firstcome' ? '<span class="fc">FC</span>' : '') +
        (st.mine ? '<span class="mine">YOU</span>' : '') +
        '<span>' + r.name + '</span>' +
        '<span class="meta">' + icon(STATUS_ICON[st.status]) + r.seats + '</span></button>';
    }

    const buildings = Object.values(PS.BUILDINGS).map(x =>
      '<button class="chip" data-action="building" data-building="' + x.id + '" aria-pressed="' + (x.id === b.id) + '">' + x.name + '</button>').join('');
    const floors = b.floors.map(f => '<option value="' + f + '"' + (f === p.floor ? ' selected' : '') + '>Floor ' + f + '</option>').join('');

    return '<div class="place-row">' + buildings +
      '<label class="floor-select"><span class="sr">Floor</span><select data-change="floor" aria-label="Floor">' + floors + '</select>' + icon('chevronDown') + '</label></div>' +
      renderActiveFilters(shown, rooms.length) +
      '<div class="plan"><div class="plan-head"><span><b>' + b.short + ' · Floor ' + p.floor + '</b> · <span class="live">updated live</span></span><small>FC = first-come</small></div>' +
      '<div class="grid">' + cells + '</div></div>' +
      '<div class="legend">' + ['available', 'soon', 'inuse', 'closed', 'unknown'].map(s =>
        '<span class="pill s-' + s + '">' + icon(STATUS_ICON[s]) + STATUS_NAME[s] + '</span>').join('') + '</div>';
  }

  function rowHtml({ r, st }) {
    return '<button class="row" data-action="room" data-room="' + r.id + '">' +
      '<div class="row-main"><div class="row-title">' + r.name + (isFav(r.id) ? '<span class="star">' + icon('star') + '</span>' : '') + '</div>' +
      '<div class="row-sub">' + r.building + ' · Fl ' + r.floor + ' · ' + r.seats + ' seats' + (amenityText(r) ? ' · ' + amenityText(r) : '') + '</div></div>' +
      statusPill(st) + '</button>';
  }

  function renderList(t) {
    const all = PS.ROOMS.map(r => ({ r, st: PS.roomStatus(r, t) }));
    const rooms = all.filter(x => matchesFilters(x.r, x.st));

    const sortSel = '<label class="sort-select"><select data-change="sort" aria-label="Sort rooms">' +
      [['status', 'Available first'], ['name', 'Room name'], ['seats', 'Most seats']].map(([v, l]) =>
        '<option value="' + v + '"' + (ui.sort === v ? ' selected' : '') + '>Sort: ' + l + '</option>').join('') +
      '</select>' + icon('chevronDown') + '</label>';
    const sortName = { status: 'available first', name: 'room name', seats: 'most seats' }[ui.sort];

    let body;
    if (!rooms.length) {
      body = '<div class="empty">No rooms match these filters.<br><button class="link" data-action="clear-filters">Clear filters</button></div>';
    } else if (ui.sort === 'status') {
      body = STATUS_ORDER.map(s => {
        const group = rooms.filter(x => x.st.status === s).sort((a, b) =>
          (s === 'available' ? (b.st.freeUntil || 0) - (a.st.freeUntil || 0) : 0) || a.r.name.localeCompare(b.r.name));
        if (!group.length) return '';
        return '<div class="section-label">' + SECTION_NAME[s] + ' · ' + group.length + '</div><div class="rows">' + group.map(rowHtml).join('') + '</div>';
      }).join('');
    } else {
      const sorted = rooms.slice().sort(ui.sort === 'name'
        ? (a, b) => a.r.name.localeCompare(b.r.name, undefined, { numeric: true })
        : (a, b) => b.r.seats - a.r.seats || a.r.name.localeCompare(b.r.name));
      body = '<div class="rows" style="margin-top:12px">' + sorted.map(rowHtml).join('') + '</div>';
    }

    return renderActiveFilters(rooms.length, all.length) +
      '<div class="list-meta"><span><b>' + rooms.length + ' rooms</b> · sorted: ' + sortName + '</span>' + sortSel + '</div>' + body;
  }

  function renderRooms(t) {
    const p = S().prefs;
    return '<div class="scroll" data-scroll="rooms-' + p.view + '">' +
      renderHeader() + renderFavorites(t) + renderViewToggle() +
      (p.view === 'map' ? renderMap(t) : renderList(t)) +
      '</div>';
  }

  function renderSearch(t) {
    const q = ui.search.trim();
    const hits = q ? PS.ROOMS.filter(r => matchesSearch(r, q)).map(r => ({ r, st: PS.roomStatus(r, t) }))
      .sort((a, b) => STATUS_ORDER.indexOf(a.st.status) - STATUS_ORDER.indexOf(b.st.status) || a.r.name.localeCompare(b.r.name, undefined, { numeric: true })) : [];
    const suggestions = ['whiteboard', '6 seats', 'PSAC display', 'KC 3', 'first-come'];
    let body;
    if (!q) {
      body = '<div class="section-label">Try</div><div class="suggest">' +
        suggestions.map(s => '<button class="chip" data-action="suggest" data-q="' + esc(s) + '">' + esc(s) + '</button>').join('') + '</div>';
    } else if (!hits.length) {
      body = '<div class="empty">No rooms match “' + esc(q) + '”.</div>';
    } else {
      body = '<div class="section-label">' + hits.length + ' match' + (hits.length === 1 ? '' : 'es') + '</div><div class="rows">' + hits.map(rowHtml).join('') + '</div>';
    }
    return '<div class="scroll" data-scroll="search">' +
      '<div class="search-bar"><label class="search-field">' + icon('search') +
        '<span class="sr">Search rooms</span><input id="search-input" type="search" autocomplete="off" placeholder="Room, building, seats, amenity" value="' + esc(ui.search) + '"></label>' +
        '<button class="search-cancel" data-action="search-close">Cancel</button></div>' +
      body + '</div>';
  }

  // ---------- Sheets ----------

  function sheetWrap(label, inner) {
    return '<div class="sheet-backdrop' + (ui.sheetAnim ? ' anim' : '') + '" data-action="sheet-close"></div>' +
      '<div class="sheet' + (ui.sheetAnim ? ' anim' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(label) + '"><div class="grab" aria-hidden="true"></div>' + inner + '</div>';
  }

  function optChips(key, options, current) {
    return '<div class="chips" role="group">' + options.map(([v, l]) =>
      '<button class="chip" data-action="set-filter" data-key="' + key + '" data-value="' + v + '" aria-pressed="' + (String(current) === String(v)) + '">' + l + '</button>').join('') + '</div>';
  }

  function renderFilterSheet(t) {
    const f = ui.filters;
    const count = PS.ROOMS.filter(r => matchesFilters(r, PS.roomStatus(r, t))).length;
    return sheetWrap('Filters',
      '<div class="sheet-head"><h2>Filters</h2><button class="link" data-action="clear-filters"' + (filterCount() ? '' : ' disabled') + '>Reset</button></div>' +
      '<div class="section-label">Status</div>' + optChips('status', [['any', 'Any'], ['available', 'Available now'], ['soon', 'Free within 30 min']], f.status) +
      '<div class="section-label">Group size</div>' + optChips('minSeats', [[0, 'Any'], [2, '2+'], [4, '4+'], [6, '6+'], [8, '8']], f.minSeats) +
      '<div class="section-label">Amenities</div><div class="chips" role="group">' + AMENITIES.map(([k, l, ic]) =>
        '<button class="chip" data-action="toggle-amenity" data-value="' + k + '" aria-pressed="' + f.amenities.includes(k) + '">' + icon(ic) + l + '</button>').join('') + '</div>' +
      '<div class="section-label">Booking type</div>' + optChips('type', [['any', 'Any'], ['reservable', 'Reservable'], ['firstcome', 'First-come']], f.type) +
      '<p class="hint">Outlets means 4 or more. Filters apply to the map and the list.</p>' +
      '<button class="btn" data-action="sheet-close">' + (count ? 'Show ' + count + ' room' + (count === 1 ? '' : 's') : 'No rooms match') + '</button>');
  }

  /** Today's bookings and closures as bars on an 8 AM–10 PM track, with a now marker. */
  function renderTimeline(r, t) {
    const day = Math.floor(t / PS.DAY);
    const span = PS.CLOSE - PS.OPEN;
    const pct = m => Math.max(0, Math.min(100, (m - PS.OPEN) / span * 100));
    const bar = (from, to, cls, title) => '<span class="tl-bar ' + cls + '" style="left:' + pct(from).toFixed(2) + '%;width:' + (pct(to) - pct(from)).toFixed(2) + '%" title="' + esc(title) + '"></span>';
    let bars = '';
    const items = [];
    if (r.type === 'reservable') {
      PS.roomBookings(r.id, day, t).forEach(b => {
        bars += bar(b.start, b.end, b.user === 'me' ? 'mine' : 'booked', PS.fmt(b.start) + '–' + PS.fmt(b.end));
        if (b.end > t % PS.DAY) items.push({ from: b.start, text: PS.fmt(b.start) + '–' + PS.fmt(b.end), who: b.user === 'me' ? 'Your booking' : 'Booked' });
      });
    }
    S().closures.filter(c => c.roomId === r.id && c.to > day * PS.DAY && c.from < (day + 1) * PS.DAY).forEach(c => {
      const from = Math.max(PS.OPEN, c.from - day * PS.DAY), to = Math.min(PS.CLOSE, c.to - day * PS.DAY);
      bars += bar(from, to, 'closed', 'Closed: ' + c.reason);
      if (to > t % PS.DAY) items.push({ from, text: PS.fmt(from) + '–' + PS.fmt(to), who: 'Closed · ' + c.reason });
    });
    const nowM = t % PS.DAY;
    const nowMark = nowM >= PS.OPEN && nowM < PS.CLOSE ? '<span class="tl-now" style="left:' + pct(nowM).toFixed(2) + '%"></span>' : '';
    const ticks = [8, 11, 14, 17, 20].map(h => '<span style="left:' + pct(h * 60).toFixed(2) + '%">' + PS.fmtShortHour(h * 60) + '</span>').join('');
    items.sort((a, b) => a.from - b.from);
    const upcoming = items.length
      ? '<ul class="tl-list">' + items.slice(0, 4).map(i => '<li><b>' + i.text + '</b> · ' + esc(i.who) + '</li>').join('') + (items.length > 4 ? '<li class="more">+' + (items.length - 4) + ' more later today</li>' : '') + '</ul>'
      : '<p class="hint">' + (r.type === 'reservable' ? 'No more bookings today.' : 'First-come rooms can’t be booked; the status comes from students.') + '</p>';
    return '<div class="section-label">Today</div><div class="tl" role="img" aria-label="Today’s schedule for ' + r.name + '">' + bars + nowMark + '</div><div class="tl-ticks" aria-hidden="true">' + ticks + '</div>' + upcoming;
  }

  function renderRoomSheet(t) {
    const r = PS.ROOM_BY_ID[ui.sheet.id];
    const st = PS.roomStatus(r, t);
    const b = PS.BUILDINGS[r.building];
    const fav = isFav(r.id);
    const am = '<div class="amenities">' +
      '<div>' + icon('people') + r.seats + ' seats</div>' +
      AMENITIES.map(([k, l, ic]) => {
        const has = k === 'outlets' ? r.outlets > 0 : r[k];
        return '<div class="' + (has ? '' : 'off') + '">' + icon(ic) + (k === 'outlets' ? (r.outlets || 'No') + ' outlets' : (has ? l : 'No ' + l.toLowerCase())) + '</div>';
      }).join('') + '</div>';

    let fcNote = '';
    if (r.type === 'firstcome') {
      const c = PS.lastClaim(r.id);
      fcNote = '<div class="note">' + (c
        ? 'Last update: <b>' + (c.action === 'left' ? 'marked free' : 'marked in use') + ' ' + PS.agoText(Math.max(0, Math.round(t - c.t))) + '</b> by ' + (c.who === 'me' ? 'you' : 'a student') + '.'
        : 'No updates from students yet today.') + ' Updates fade to Unknown after 2 hours.</div>';
    }

    const action = r.type === 'reservable'
      ? '<button class="btn" data-action="later" data-what="Reserving" data-stage="3"' + (st.status === 'closed' ? ' disabled' : '') + '>Reserve this room</button>'
      : '<button class="btn" data-action="later" data-what="First-come updates" data-stage="4">I’m using this room</button>' +
        '<button class="btn ghost" data-action="later" data-what="First-come updates" data-stage="4">I just left</button>';

    return sheetWrap(r.name + ' details',
      '<div class="sheet-head"><div><h2>' + r.name + '</h2><div class="sheet-sub">' + b.name + ' · Floor ' + r.floor + ' · ' + (r.type === 'reservable' ? 'Reservable' : 'First-come') + '</div></div>' +
        '<div class="sheet-head-actions"><button class="star-btn' + (fav ? ' on' : '') + '" data-action="fav" data-room="' + r.id + '" aria-pressed="' + fav + '" aria-label="' + (fav ? 'Remove from favorites' : 'Add to favorites') + '">' + icon('star') + '</button>' +
        '<button class="close-btn" data-action="sheet-close" aria-label="Close">' + icon('x') + '</button></div></div>' +
      '<div class="sheet-status">' + statusPill(st, st.label) + '</div>' +
      am + fcNote + renderTimeline(r, t) + '<div class="sheet-actions">' + action + '</div>');
  }

  function renderPlaceholder(title, stage, iconName, text) {
    return '<div class="scroll"><div class="header"><h1>' + title + '</h1></div>' +
      '<div class="placeholder">' + icon(iconName) + '<h2>Coming in Stage ' + stage + '</h2>' + text + '</div></div>';
  }

  function renderTabbar() {
    const tabs = [['rooms', 'Rooms', 'home'], ['bookings', 'Bookings', 'bookings'], ['alerts', 'Alerts', 'flag'], ['profile', 'Profile', 'user']];
    return '<nav class="tabbar" aria-label="Main">' + tabs.map(([id, label, ic]) =>
      '<button class="tab" data-action="tab" data-tab="' + id + '"' + (ui.tab === id ? ' aria-current="page"' : '') + '>' + icon(ic) + label + '</button>').join('') + '</nav>';
  }

  // ---------- Render loop ----------

  function render() {
    const t = PS.now();
    // keep scroll positions and the focused field across re-renders
    const scrolls = {};
    $app.querySelectorAll('[data-scroll], .sheet').forEach(el => { scrolls[el.dataset.scroll || 'sheet'] = el.scrollTop; });
    const active = document.activeElement;
    const focusId = active && active.id && $app.contains(active) ? active.id : null;
    const sel = focusId && active.selectionStart != null ? [active.selectionStart, active.selectionEnd] : null;
    const focusAction = !focusId && active && $app.contains(active) && active.dataset.action
      ? '[data-action="' + active.dataset.action + '"]' + (active.dataset.key ? '[data-key="' + active.dataset.key + '"]' : '') + (active.dataset.value != null ? '[data-value="' + active.dataset.value + '"]' : '') + (active.dataset.room ? '[data-room="' + active.dataset.room + '"]' : '')
      : null;

    let screen;
    if (ui.tab === 'rooms') screen = ui.search != null ? renderSearch(t) : renderRooms(t);
    else if (ui.tab === 'bookings') screen = renderPlaceholder('My bookings', 4, 'bookings', 'Upcoming bookings, history, change time and cancel.');
    else if (ui.tab === 'alerts') screen = renderPlaceholder('Alerts', 5, 'flag', 'Watch a building, floor or room and get one alert when it opens up.');
    else screen = renderPlaceholder('Profile', 5, 'user', 'Sign-in, favorites and demo clock controls.');

    let sheet = '';
    if (ui.sheet && ui.sheet.kind === 'filters') sheet = renderFilterSheet(t);
    else if (ui.sheet && ui.sheet.kind === 'room') sheet = renderRoomSheet(t);

    $app.innerHTML = screen + renderTabbar() + sheet;
    $app.querySelectorAll('[data-scroll], .sheet').forEach(el => { const k = el.dataset.scroll || 'sheet'; if (scrolls[k] != null) el.scrollTop = scrolls[k]; });
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { el.focus(); if (sel) el.setSelectionRange(sel[0], sel[1]); }
    } else if (focusAction) {
      const el = $app.querySelector(focusAction);
      if (el) el.focus();
    }
    if (ui.sheetAnim) {
      ui.sheetAnim = false;
      const first = $app.querySelector('.sheet button');
      if (first && !focusAction) first.focus({ preventScroll: true });
    }
    ui.flash.clear();
    $time.textContent = PS.fmt(Math.floor(t) % PS.DAY);
  }

  let toastTimer = null;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 2400);
  }

  let sheetOpener = null;
  function openSheet(sheet, opener) {
    ui.sheet = sheet;
    ui.sheetAnim = true;
    sheetOpener = opener ? opener.dataset.room ? '[data-action="' + opener.dataset.action + '"][data-room="' + opener.dataset.room + '"]' : '[data-action="' + opener.dataset.action + '"]' : null;
    render();
  }
  function closeSheet() {
    ui.sheet = null;
    render();
    const el = sheetOpener && $app.querySelector(sheetOpener);
    if (el) el.focus({ preventScroll: true });
  }

  // ---------- Events ----------

  $app.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const a = el.dataset.action;
    const p = S().prefs;
    const f = ui.filters;
    if (a === 'tab') { ui.tab = el.dataset.tab; ui.sheet = null; render(); }
    else if (a === 'view') { p.view = el.dataset.view; PS.save(); }
    else if (a === 'building') {
      p.building = el.dataset.building;
      if (!PS.BUILDINGS[p.building].floors.includes(p.floor)) p.floor = PS.BUILDINGS[p.building].floors[0];
      PS.save();
    }
    else if (a === 'room') openSheet({ kind: 'room', id: el.dataset.room }, el);
    else if (a === 'filters') openSheet({ kind: 'filters' }, el);
    else if (a === 'sheet-close') closeSheet();
    else if (a === 'set-filter') {
      const k = el.dataset.key, v = el.dataset.value;
      f[k] = k === 'minSeats' ? Number(v) : v;
      render();
    }
    else if (a === 'toggle-amenity') {
      const v = el.dataset.value;
      f.amenities = f.amenities.includes(v) ? f.amenities.filter(x => x !== v) : f.amenities.concat(v);
      render();
    }
    else if (a === 'unfilter') {
      const k = el.dataset.key;
      if (k.startsWith('amenity:')) f.amenities = f.amenities.filter(x => x !== k.slice(8));
      else f[k] = NO_FILTERS()[k];
      render();
    }
    else if (a === 'clear-filters') { ui.filters = NO_FILTERS(); render(); }
    else if (a === 'search-open') {
      ui.search = '';
      render();
      const input = document.getElementById('search-input');
      if (input) input.focus();
    }
    else if (a === 'search-close') { ui.search = null; render(); }
    else if (a === 'suggest') {
      ui.search = el.dataset.q;
      render();
      const input = document.getElementById('search-input');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
    else if (a === 'fav') {
      const id = el.dataset.room;
      const favs = S().favorites;
      const name = PS.ROOM_BY_ID[id].name;
      if (favs.includes(id)) { S().favorites = favs.filter(x => x !== id); toast(name + ' removed from favorites'); }
      else { favs.push(id); toast(name + ' added to favorites'); }
      PS.save();
    }
    else if (a === 'later') toast(el.dataset.what + ' arrive' + (el.dataset.what.endsWith('s') ? '' : 's') + ' in Stage ' + el.dataset.stage);
  });

  $app.addEventListener('input', e => {
    if (e.target.id === 'search-input') { ui.search = e.target.value; render(); }
  });

  $app.addEventListener('change', e => {
    const el = e.target.closest('[data-change]');
    if (!el) return;
    if (el.dataset.change === 'floor') { S().prefs.floor = Number(el.value); PS.save(); }
    else if (el.dataset.change === 'sort') { ui.sort = el.value; render(); }
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (ui.sheet) closeSheet();
    else if (ui.search != null) { ui.search = null; render(); }
  });

  // ---------- Live updates (FR4) ----------

  // Fingerprint of every room's status: when it changes, re-render and pulse the tiles that moved.
  let lastStatus = {};
  function statusSnapshot(t) {
    const snap = {};
    PS.ROOMS.forEach(r => { const st = PS.roomStatus(r, t); snap[r.id] = st.status + '|' + st.short; });
    return snap;
  }

  // Other students tapping "I'm using this room" / "I just left" on first-come rooms.
  function simulateActivity(t) {
    const st = S();
    if (t < st.nextActivity) return false;
    const minute = t % PS.DAY;
    if (minute >= PS.OPEN && minute < PS.CLOSE) {
      const fc = PS.ROOMS.filter(r => r.type === 'firstcome' && (PS.lastClaim(r.id) || {}).who !== 'me');
      const r = fc[Math.floor(Math.random() * fc.length)];
      if (r) {
        const cur = PS.roomStatus(r, t).status;
        if (!st.claims[r.id]) st.claims[r.id] = [];
        st.claims[r.id].push({ t: Math.floor(t), action: cur === 'inuse' ? 'left' : 'using', who: 'other' });
      }
    }
    st.nextActivity = Math.floor(t) + 6 + Math.floor(Math.random() * 9);
    PS.save();
    return true;
  }

  function tick() {
    const t = PS.now();
    if (simulateActivity(t)) return; // save() triggers a render
    const snap = statusSnapshot(t);
    let changed = false;
    for (const id in snap) {
      if (lastStatus[id] !== undefined && lastStatus[id] !== snap[id]) {
        if (lastStatus[id].split('|')[0] !== snap[id].split('|')[0]) ui.flash.add(id);
        changed = true;
      }
    }
    lastStatus = snap;
    const clock = PS.fmt(Math.floor(t) % PS.DAY);
    if (changed) render();
    else if ($time.textContent !== clock) {
      // the minute ticked over: labels like "12 min ago" need a refresh
      render();
    }
  }

  PS.subscribe(() => {
    const t = PS.now();
    const snap = statusSnapshot(t);
    for (const id in snap) {
      if (lastStatus[id] !== undefined && lastStatus[id].split('|')[0] !== snap[id].split('|')[0]) ui.flash.add(id);
    }
    lastStatus = snap;
    render();
  });

  lastStatus = statusSnapshot(PS.now());
  render();
  setInterval(tick, 1000);

  // Small hook for testing from the console.
  window.PackSpaceApp = { ui, render };
})();
