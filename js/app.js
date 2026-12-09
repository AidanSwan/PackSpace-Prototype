/*
 * PackSpace student app.
 *
 * Stage 1: app shell, bottom tabs, live floor-plan map (FR2, FR4),
 * list view grouped by status (FR3) and the favorites strip (FR11).
 * Stage 2: filters (FR5), search, the room details sheet (FR6) and the
 * favorite star (FR11).
 * Stage 3: sign-in (FR1), reserve with overlap warning (FR7), confirmation
 * with calendar + share (FR15) and QR check-in with a typed-code fallback
 * (FR9, FR10). These are full screens (ui.screen) layered over the tabs.
 * Stage 4: first-come status updates with renew and fade (FR12), My Bookings
 * with change time, cancel confirmation, end early and rebook (FR8, FR16).
 * Stage 5: alerts + watches (FR13), notifications (FR14), profile and demo clock tools.
 *
 * Rendering is deliberately simple: each state change re-renders the
 * current screen from a template string, and clicks are handled by one
 * delegated listener that reads data-action attributes.
 */
(function () {
  'use strict';

  PS.load();
  const S = () => PS.state;

  // "Keep me signed in" off: the session only lasts until the tab is closed.
  try {
    if (S().user && !S().user.keep && !sessionStorage.getItem('ps-session')) { S().user = null; PS.save(); }
  } catch (e) { /* storage blocked: keep whatever state we have */ }

  const NO_FILTERS = () => ({ status: 'any', minSeats: 0, amenities: [], type: 'any' });

  const ui = {
    tab: 'rooms',
    sort: 'status',
    flash: new Set(),   // rooms whose status just changed (pulse once)
    filters: NO_FILTERS(),
    search: null,       // null = closed, otherwise the query text
    sheet: null,        // null | { kind: 'filters' } | { kind: 'room', id }
    sheetAnim: false,   // slide the sheet in on the render right after it opens
    // Full-screen flows: null | { kind: 'signin' | 'reserve' | 'confirm' | 'checkin', ... }
    screen: S().prefs.seenWelcome ? null : { kind: 'signin' },
    pending: null,      // action to run once the student signs in
    keep: true,         // "Keep me signed in on this device" (on by default, per P3 4.1)
    bkTab: 'upcoming',  // My Bookings segment: upcoming | history
    dialog: null,       // null | { kind: 'cancel' | 'end' | 'reset', id } confirmation dialog
    draft: null,        // the watch being set up in the add-watch sheet
    banner: null,       // { id, shownAt } notification banner at the top of the phone
  };
  const $phone = document.getElementById('phone');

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
      renderHeader() + renderBookingBanner(t) + renderFavorites(t) + renderViewToggle() +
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
      const recent = (S().claims[r.id] || []).slice(-3).reverse();
      fcNote = '<div class="note how"><b>How this status works</b>First-come rooms are kept current by students. A claim fades back to <b>Unknown</b> after 2 hours unless it’s renewed.</div>' +
        '<div class="section-label">Recent updates</div>' +
        (recent.length
          ? '<ul class="updates">' + recent.map(c => '<li><span class="dot ' + c.action + '"></span><span>' + PS.fmt(c.t % PS.DAY) + ' — ' + (c.who === 'me' ? 'You' : 'A student') +
              ' tapped <b>' + claimLabel(c) + '</b></span></li>').join('') + '</ul>'
          : '<p class="hint" style="margin-top:0">No updates from students yet today.</p>');
    }

    let action;
    if (r.type === 'reservable') {
      const mine = signedIn() ? checkInCandidate(r.id, t) : null;
      action = (mine ? '<button class="btn green" data-action="checkin" data-booking="' + mine.id + '">' + icon('qr') + 'Check in to your booking</button>' : '') +
        '<button class="btn' + (mine ? ' ghost' : '') + '" data-action="reserve" data-room="' + r.id + '"' + (st.status === 'closed' ? ' disabled' : '') + '>Reserve this room</button>';
    } else {
      const closed = st.status === 'closed';
      const lc = PS.lastClaim(r.id);
      if (st.status === 'inuse' && st.mine) {
        action = '<div class="btn-row"><button class="btn ghost" data-action="fc-renew" data-room="' + r.id + '">Still here (renew)</button>' +
          '<button class="btn green" data-action="fc-left" data-room="' + r.id + '">I just left</button></div>' +
          '<p class="hint center">Reminder at ' + PS.fmt((lc.t + PS.FC_REMIND_MIN) % PS.DAY) + ' if you haven’t tapped “I just left”</p>';
      } else {
        action = '<button class="btn" data-action="fc-using" data-room="' + r.id + '"' + (closed ? ' disabled' : '') + '>I’m using this room</button>' +
          (st.status === 'inuse' || st.status === 'unknown'
            ? '<button class="btn ghost" data-action="fc-left" data-room="' + r.id + '">I just left</button>' : '');
      }
    }

    return sheetWrap(r.name + ' details',
      '<div class="sheet-head"><div><h2>' + r.name + '</h2><div class="sheet-sub">' + b.name + ' · Floor ' + r.floor + ' · ' + (r.type === 'reservable' ? 'Reservable' : 'First-come, can’t be reserved') + '</div></div>' +
        '<div class="sheet-head-actions"><button class="star-btn' + (fav ? ' on' : '') + '" data-action="fav" data-room="' + r.id + '" aria-pressed="' + fav + '" aria-label="' + (fav ? 'Remove from favorites' : 'Add to favorites') + '">' + icon('star') + '</button>' +
        '<button class="close-btn" data-action="sheet-close" aria-label="Close">' + icon('x') + '</button></div></div>' +
      '<div class="sheet-status">' + statusPill(st, st.label) + '</div>' +
      am + fcNote + renderTimeline(r, t) + '<div class="sheet-actions">' + action + '</div>');
  }

  function renderTabbar() {
    const tabs = [['rooms', 'Rooms', 'home'], ['bookings', 'Bookings', 'bookings'], ['alerts', 'Alerts', 'flag'], ['profile', 'Profile', 'user']];
    return '<nav class="tabbar" aria-label="Main">' + tabs.map(([id, label, ic]) =>
      '<button class="tab" data-action="tab" data-tab="' + id + '"' + (ui.tab === id ? ' aria-current="page"' : '') + '><span class="tab-ic">' + icon(ic) +
        (id === 'alerts' && unreadCount() ? '<span class="tab-badge" aria-hidden="true">' + unreadCount() + '</span>' : '') + '</span>' + label +
        (id === 'alerts' && unreadCount() ? '<span class="sr"> (' + unreadCount() + ' new)</span>' : '') + '</button>').join('') + '</nav>';
  }

  // ---------- Stage 3: auth gate (FR1) ----------

  const signedIn = () => !!S().user;

  /** Run fn now if signed in; otherwise ask for sign-in first and run it afterwards. */
  function requireAuth(reason, fn) {
    if (signedIn()) { fn(); return; }
    ui.pending = fn;
    ui.screen = { kind: 'signin', reason };
    render();
  }

  function renderSignIn() {
    const s = ui.screen;
    const box = '<span class="box" aria-hidden="true">' + (ui.keep ? icon('check') : '') + '</span>';
    return '<div class="screen signin"><div class="signin-body">' +
      '<div class="logo" aria-hidden="true">P</div>' +
      '<div class="brand">PackSpace</div>' +
      '<p class="tagline">Find a study room in the KC or PSAC — right now.</p>' +
      (s.reason ? '<div class="gate">' + icon('user') + '<span>Sign in to ' + esc(s.reason) + '.</span></div>' : '') +
      '<button class="btn" data-action="signin"' + (s.busy ? ' disabled' : '') + '>' + (s.busy ? 'Signing in…' : 'Sign in with UNR NetID') + '</button>' +
      '<button class="check" role="checkbox" aria-checked="' + ui.keep + '" data-action="keep">' + box + 'Keep me signed in on this device</button>' +
      '<button class="btn ghost" data-action="browse">Browse rooms without signing in</button>' +
      '<p class="hint center">Browsing is open to everyone. You only need to sign in to reserve, check in, or update a first-come room.</p>' +
      '</div><div class="sso">Secured by UNR Single Sign-On</div></div>';
  }

  function doSignIn() {
    if (ui.screen.busy) return;
    ui.screen.busy = true;
    render();
    setTimeout(() => {
      // The prototype stands in for UNR single sign-on with the demo persona from P2.
      S().user = { first: 'Carlos', last: 'Mendoza', netid: 'cmendoza', keep: ui.keep };
      S().prefs.seenWelcome = true;
      try { sessionStorage.setItem('ps-session', '1'); } catch (e) { /* ignore */ }
      const next = ui.pending;
      ui.pending = null;
      ui.screen = null;
      PS.save();
      toast('Signed in as cmendoza');
      if (next) next();
    }, 650);
  }

  function leaveSignIn() {
    ui.pending = null;
    ui.screen = null;
    S().prefs.seenWelcome = true;
    PS.save();
  }

  // ---------- Stage 3: reserve a room (FR7) ----------

  const DURATIONS = [30, 60, 90, 120];
  const bookingById = id => S().bookings.find(b => b.id === id);
  const quarter = t => Math.floor((t % PS.DAY) / 15) * 15;

  /** Earliest start on a day whose first 15 minutes are free, or null. */
  function firstFree(roomId, day, t, ex) {
    const from = day === 0 ? Math.max(PS.OPEN, quarter(t)) : PS.OPEN;
    for (let m = from; m <= PS.CLOSE - 30; m += 15) {
      if (!PS.conflicts(roomId, day, m, m + 15, ex || null, t).any) return m;
    }
    return null;
  }

  /** Longest standard duration (≤ maxDur) that fits before the next booking, closure or closing time. */
  function fitDur(roomId, day, start, t, maxDur, ex) {
    const limit = PS.freeUntilFrom(roomId, day, start, ex || null, t);
    return [120, 90, 60, 30].find(d => d <= maxDur && start + d <= limit) || 0;
  }

  /**
   * opts.editId: change the time of that booking (it doesn't conflict with itself).
   * opts.prefill: { start, dur } to try first (rebook), on the first day it is free.
   */
  function openReserve(roomId, opts) {
    opts = opts || {};
    const t = PS.now(), ex = opts.editId || null;
    let day = 0, start = null, dur = 60;
    if (opts.editId) {
      const b = bookingById(opts.editId);
      day = b.day; start = b.start; dur = b.end - b.start;
    } else if (opts.prefill) {
      const pf = opts.prefill;
      for (let d = 0; d <= 2 && start == null; d++) {
        const from = d === 0 ? quarter(t) : PS.OPEN;
        if (pf.start >= from && pf.start + pf.dur <= PS.CLOSE && !PS.conflicts(roomId, d, pf.start, pf.start + pf.dur, null, t).any) { day = d; start = pf.start; dur = pf.dur; }
      }
    }
    if (start == null) {
      for (day = 0; day <= 2; day++) { start = firstFree(roomId, day, t, ex); if (start != null) break; }
      if (start == null) day = 0;
      else dur = fitDur(roomId, day, start, t, 60, ex) || 30;
    }
    ui.sheet = null;
    ui.screen = { kind: 'reserve', roomId, day, start, dur, editId: ex, reveal: true };
    render();
  }

  function reserveInfo(s, t) {
    const r = PS.ROOM_BY_ID[s.roomId];
    const end = s.start == null ? null : s.start + s.dur;
    const info = { r, end, warn: null, fit: 0, other: null };
    if (s.start == null) return info;
    const limit = PS.freeUntilFrom(r.id, s.day, s.start, s.editId || null, t);
    if (end > limit) {
      const c = PS.conflicts(r.id, s.day, s.start, end, s.editId || null, t);
      let why;
      if (c.bookings.length) why = 'overlaps a booking at ' + PS.fmt(Math.max(s.start, Math.min.apply(null, c.bookings.map(b => b.start))));
      else if (c.closures.length) why = 'overlaps a closure (' + c.closures[0].reason + ')';
      else why = 'runs past closing at ' + PS.fmtA(PS.CLOSE);
      info.fit = fitDur(r.id, s.day, s.start, t, s.dur - 30, s.editId || null);
      info.warn = { range: PS.fmt(s.start) + '–' + PS.fmt(end), why };
    }
    const clash = PS.myBookings().find(b => b.id !== s.editId && b.day === s.day && b.roomId !== r.id && PS.holdsSlot(b, t) && b.start < end && s.start < b.end);
    if (clash) info.other = PS.ROOM_BY_ID[clash.roomId].name + ' (' + PS.fmt(clash.start) + '–' + PS.fmt(clash.end) + ')';
    return info;
  }

  function renderReserve(t) {
    const s = ui.screen;
    const info = reserveInfo(s, t);
    const r = info.r;
    const from = s.day === 0 ? Math.max(PS.OPEN, quarter(t)) : PS.OPEN;

    const days = [0, 1, 2].map(d =>
      '<button class="chip" data-action="res-day" data-day="' + d + '" aria-pressed="' + (s.day === d) + '">' + PS.dayChip(d) + '</button>').join('');

    let slots = '';
    for (let m = from; m <= PS.CLOSE - 30; m += 15) {
      const booked = PS.conflicts(r.id, s.day, m, m + 15, s.editId || null, t).any;
      slots += '<button class="chip' + (booked ? ' struck' : '') + '" data-action="res-start" data-start="' + m + '" aria-pressed="' + (s.start === m) + '"' +
        (booked ? ' disabled aria-label="' + PS.fmt(m) + ', already booked"' : '') + '>' + PS.fmt(m) + '</button>';
    }
    if (!slots || s.start == null) slots = '<div class="empty small">No free start times left on this day.</div>';

    const dur = '<div class="seg" role="group" aria-label="Duration">' + DURATIONS.map(d =>
      '<button data-action="res-dur" data-dur="' + d + '" aria-pressed="' + (s.dur === d) + '">' + PS.durText(d) + '</button>').join('') + '</div>';

    let warn = '';
    if (info.warn) {
      warn = '<div class="warn" role="alert"><div class="warn-title">' + icon('warning') + info.warn.range + ' ' + esc(info.warn.why) + '</div>' +
        (info.fit
          ? '<p>Choose ' + PS.durText(info.fit) + ' (ends ' + PS.fmt(s.start + info.fit) + ') or a later start.</p>' +
            '<button class="warn-btn" data-action="res-fit" data-dur="' + info.fit + '">Use ' + PS.fmt(s.start) + '–' + PS.fmt(s.start + info.fit) + '</button>'
          : '<p>This start time is too close to the next booking. Choose a later start.</p>') +
        '</div>';
    }
    if (info.other) {
      warn += '<div class="warn soft" role="status"><div class="warn-title">' + icon('warning') + 'You already have ' + esc(info.other) + ' at this time.</div></div>';
    }

    const ok = s.start != null && !info.warn;
    const summary = '<div class="summary"><div><span>Room</span><b>' + r.name + ' · ' + r.seats + ' seats</b></div>' +
      '<div><span>When</span><b>' + (s.start == null ? '—' : PS.dayName(s.day) + ' ' + PS.fmt(s.start) + ' – ' + PS.fmt(info.end)) + '</b></div>' +
      '<div><span>Check in by</span><b>' + (s.start == null ? '—' : PS.fmt(s.start + PS.CHECKIN_MIN) + ' (' + PS.CHECKIN_MIN + ' min)') + '</b></div></div>';

    return '<div class="screen">' +
      '<div class="screen-head"><button class="icon-btn" data-action="res-back" aria-label="Back to room details">' + icon('chevronLeft') + '</button>' +
        '<h2>' + (s.editId ? 'Change time · ' : 'Reserve ') + r.name + '</h2><span class="head-space"></span></div>' +
      '<div class="scroll" data-scroll="reserve">' +
        '<div class="section-label">Date</div><div class="chips">' + days + '</div>' +
        '<div class="section-label">Start time</div><div class="time-grid" data-scroll="times" role="group" aria-label="Start time">' + slots + '</div>' +
        '<div class="section-label">Duration</div>' + dur +
        warn + summary +
      '</div>' +
      '<div class="screen-foot"><button class="btn" data-action="res-confirm"' + (ok ? '' : ' disabled') + '>' + (s.editId ? 'Save new time' : 'Confirm reservation') + '</button>' +
        '<div class="step">' + (s.editId ? 'Changing your booking' : 'Step 2 of 2') + ' · Signed in as ' + esc(S().user ? S().user.netid : '') + '</div></div></div>';
  }

  // ---------- Stage 3: confirmation (FR7, FR15) ----------

  function renderConfirm() {
    const b = bookingById(ui.screen.id);
    const r = PS.ROOM_BY_ID[b.roomId];
    const by = PS.fmt(b.start + PS.CHECKIN_MIN);
    return '<div class="screen"><div class="scroll confirm" data-scroll="confirm">' +
      '<div class="big-check" aria-hidden="true">' + icon('check') + '</div>' +
      '<h2 class="confirm-title">You’re booked!</h2>' +
      '<p class="confirm-sub">' + r.name + ' is held for you.</p>' +
      '<div class="summary"><div><span>Room</span><b>' + r.name + ' · Floor ' + r.floor + '</b></div>' +
        '<div><span>Time</span><b>' + PS.dayName(b.day) + ' ' + PS.fmt(b.start) + ' – ' + PS.fmt(b.end) + '</b></div>' +
        '<div><span>Confirmation</span><b class="mono">' + b.code + '</b></div></div>' +
      '<div class="callout">' + icon('qr') + '<div><b>Scan the QR code on the door by ' + by + '</b>' +
        '<p>If no one checks in within ' + PS.CHECKIN_MIN + ' minutes, the room is released to other students.</p></div></div>' +
      '<button class="btn ghost" data-action="add-cal">' + icon('plus') + 'Add to Calendar</button>' +
      '<button class="btn ghost" data-action="share">' + icon('share') + 'Share with group</button>' +
      '<button class="btn" data-action="confirm-done">Done</button>' +
      '</div></div>';
  }

  const pad2 = n => String(n).padStart(2, '0');

  /** Local-time .ics so any calendar app can import the booking. */
  function downloadIcs(b, r) {
    const base = PS.dateFor(b.day).getTime();
    const stamp = m => {
      const d = new Date(base + m * 60000);
      return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + pad2(d.getMinutes()) + '00';
    };
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PackSpace//EN', 'BEGIN:VEVENT',
      'UID:' + b.id + '-' + b.code + '@packspace', 'DTSTAMP:' + stamp(Math.floor(PS.now())),
      'DTSTART:' + stamp(b.start), 'DTEND:' + stamp(b.end),
      'SUMMARY:Study room ' + r.name,
      'LOCATION:' + PS.BUILDINGS[r.building].name + ' floor ' + r.floor + ' ' + r.name,
      'DESCRIPTION:Scan the QR code on the door by ' + PS.fmt(b.start + PS.CHECKIN_MIN) + ' or the room is released. Confirmation ' + b.code + '.',
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    try {
      const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'PackSpace-' + r.id + '.ics';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Calendar event downloaded');
    } catch (e) { toast('Couldn’t create the calendar file'); }
  }

  function shareBooking(b, r) {
    const text = 'Study room ' + r.name + ' (' + PS.BUILDINGS[r.building].name + ', floor ' + r.floor + '): ' + PS.dayName(b.day) + ' ' +
      PS.fmtA(b.start) + '–' + PS.fmtA(b.end) + '. Check in at the door by ' + PS.fmtA(b.start + PS.CHECKIN_MIN) + '. Booked with PackSpace (' + b.code + ').';
    if (navigator.share) { navigator.share({ title: 'Study room ' + r.name, text }).catch(() => {}); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast('Details copied. Paste them to your group.'), () => toast('Couldn’t copy the details'));
    } else toast('Sharing isn’t available on this device');
  }

  // ---------- Stage 3: QR check-in (FR9, FR10) ----------

  /** My booking for this room that can be checked in to (or will be shortly), if any. */
  function checkInCandidate(roomId, t) {
    return PS.myBookings().filter(b => b.roomId === roomId && b.checkedInAt == null).find(b => {
      const st = PS.bookingState(b, t);
      return st === 'awaiting' || (st === 'upcoming' && t >= PS.abs(b.day, b.start) - PS.EARLY_CHECKIN_MIN);
    }) || null;
  }

  function ciStatus(b, t) {
    const state = PS.bookingState(b, t);
    const start = PS.abs(b.day, b.start);
    const remaining = start + PS.CHECKIN_MIN - t;
    if (b.checkedInAt != null && state !== 'cancelled') return { ok: false, msg: 'You’re already checked in.' };
    if (state === 'cancelled') return { ok: false, msg: 'This booking was cancelled.' };
    if (state === 'released') return { ok: false, msg: 'This booking was released because nobody checked in within ' + PS.CHECKIN_MIN + ' minutes.' };
    if (state === 'inuse') return { ok: false, msg: 'You’re already checked in.' };
    if (state === 'done') return { ok: false, msg: 'This booking has ended.' };
    if (t < start - PS.EARLY_CHECKIN_MIN) {
      return { ok: false, early: true, remaining, msg: 'Check-in opens at ' + PS.fmt((start - PS.EARLY_CHECKIN_MIN) % PS.DAY) + ', ' + PS.EARLY_CHECKIN_MIN + ' minutes before your start.' };
    }
    return { ok: true, remaining };
  }

  function mmss(rem) {
    rem = Math.max(0, rem);
    const m = Math.floor(rem);
    return pad2(m) + ':' + pad2(Math.min(59, Math.floor((rem - m) * 60)));
  }

  /** Deterministic QR-style graphic (three finder squares + data modules) seeded by the room's door code. */
  function qrSvg(seed) {
    const n = 21;
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
    const inFinder = (x, y) => (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
    let d = '';
    const dot = (x, y) => { d += 'M' + x + ' ' + y + 'h1v1h-1z'; };
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (inFinder(x, y)) continue;
        h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
        if ((h >>> 27) & 1) dot(x, y);
      }
    }
    [[0, 0], [n - 7, 0], [0, n - 7]].forEach(([ox, oy]) => {
      for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
        const ring = x === 0 || y === 0 || x === 6 || y === 6;
        const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        if (ring || core) dot(ox + x, oy + y);
      }
    });
    return '<svg viewBox="0 0 ' + n + ' ' + n + '" aria-hidden="true" shape-rendering="crispEdges"><path d="' + d + '" fill="#111"/></svg>';
  }

  function openCheckIn(bookingId) {
    ui.sheet = null;
    ui.screen = { kind: 'checkin', id: bookingId, phase: 'scanning', scanRoom: null, error: '', manual: '' };
    startScan();
    render();
  }

  /** The prototype has no camera, so a "scan" finds the right door code after a moment. */
  function startScan() {
    const s = ui.screen;
    clearTimeout(s.timer);
    s.phase = 'scanning';
    s.scanRoom = null;
    s.timer = setTimeout(() => {
      if (ui.screen === s && s.phase === 'scanning') { s.phase = 'scanned'; s.scanRoom = bookingById(s.id).roomId; render(); }
    }, 2200);
  }

  function renderCheckIn(t) {
    const s = ui.screen;
    const b = bookingById(s.id);
    const r = PS.ROOM_BY_ID[b.roomId];
    const st = ciStatus(b, t);
    const shown = PS.ROOM_BY_ID[s.scanRoom || b.roomId];
    const dim = s.phase === 'manual' || s.phase === 'done';
    const corners = '<i class="c c-tl"></i><i class="c c-tr"></i><i class="c c-bl"></i><i class="c c-br"></i>';
    const finder = '<div class="viewfinder' + (dim ? ' dim' : '') + '">' + corners +
      '<div class="qr">' + qrSvg(shown.doorCode) + '</div>' + (s.phase === 'scanning' ? '<div class="scanline"></div>' : '') + '</div>';

    const yours = 'Your booking · ' + PS.fmt(b.start) + ' – ' + PS.fmt(b.end);
    const manualLink = '<button class="link center-link" data-action="ci-manual">Camera not working? Enter the 4-letter room code</button>';
    let panel;
    if (s.phase === 'scanning') {
      panel = '<div class="ci-state">Looking for a PackSpace code…</div><p class="ci-sub">Hold your phone steady, a hand’s length from the door code.</p>' + manualLink +
        '<div class="demo"><span>Prototype</span><button data-action="ci-wrong">Scan a different room’s code</button></div>';
    } else if (s.phase === 'scanned') {
      panel = '<div class="verified">' + icon('check') + 'VERIFIED PACKSPACE CODE</div>' +
        '<div class="ci-row"><div><h2>' + r.name + '</h2><div class="ci-sub">' + yours + '</div></div>' +
          (st.ok || st.early ? '<div class="count"><b id="ci-count">' + mmss(st.remaining) + '</b><small>left to check in</small></div>' : '') + '</div>' +
        (st.ok ? '' : '<div class="warn" role="alert"><div class="warn-title">' + icon('warning') + esc(st.msg) + '</div></div>') +
        '<button class="btn green" data-action="ci-confirm"' + (st.ok ? '' : ' disabled') + '>Check in — mark room in use</button>' + manualLink;
    } else if (s.phase === 'wrong') {
      panel = '<div class="verified bad">' + icon('x') + 'WRONG DOOR</div>' +
        '<h2>That’s the code for ' + shown.name + '</h2>' +
        '<p class="ci-sub">Your booking is for ' + r.name + ' on floor ' + r.floor + '. Find the code on that room’s door.</p>' +
        '<button class="btn" data-action="ci-rescan">Scan again</button>' + manualLink;
    } else if (s.phase === 'manual') {
      panel = '<h2>Enter the room code</h2><p class="ci-sub">The 4 letters printed under the QR code on ' + r.name + '’s door.</p>' +
        '<input id="ci-code" class="code-input" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="4-letter room code" aria-invalid="' + !!s.error + '" value="' + esc(s.manual) + '">' +
        (s.error ? '<p class="ci-error" role="alert">' + esc(s.error) + '</p>' : '') +
        '<button class="btn green" data-action="ci-submit">Check in</button>' +
        '<button class="link center-link" data-action="ci-camera">Use the camera instead</button>' +
        '<p class="hint center">Prototype: ' + r.name + '’s code is <b>' + r.doorCode + '</b>.</p>';
    } else {
      panel = '<div class="big-check small" aria-hidden="true">' + icon('check') + '</div><h2 class="center">You’re checked in</h2>' +
        '<p class="ci-sub center">' + (t < PS.abs(b.day, b.start)
          ? 'You’re early. ' + r.name + ' is yours from ' + PS.fmt(b.start) + ' until ' + PS.fmt(b.end) + '.'
          : r.name + ' is marked in use until ' + PS.fmt(b.end) + '. Have a good session!') + '</p>' +
        '<button class="btn" data-action="ci-done">Done</button>';
    }

    return '<div class="screen dark">' +
      '<div class="screen-head"><button class="icon-btn dark" data-action="ci-close" aria-label="Close check-in">' + icon('x') + '</button><h2>Check in</h2><span class="head-space"></span></div>' +
      '<p class="ci-hint">Point your camera at the PackSpace code on the door</p>' + finder +
      '<div class="ci-panel" role="region" aria-live="polite"><div class="grab" aria-hidden="true"></div>' + panel + '</div></div>';
  }

  function submitCode() {
    const s = ui.screen, b = bookingById(s.id), r = PS.ROOM_BY_ID[b.roomId];
    const code = (s.manual || '').trim().toUpperCase();
    const st = ciStatus(b, PS.now());
    if (code.length < 4) s.error = 'Enter all 4 letters.';
    else if (code !== r.doorCode) s.error = 'That code doesn’t match ' + r.name + '. Check the letters under the QR code on its door.';
    else if (!st.ok) s.error = st.msg;
    else { finishCheckIn(); return; }
    render();
    const input = document.getElementById('ci-code');
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  function finishCheckIn() {
    const s = ui.screen;
    clearTimeout(s.timer);
    s.phase = 'done';
    PS.checkIn(s.id); // save() re-renders
    render();
  }

  function closeScreen() {
    if (ui.screen && ui.screen.timer) clearTimeout(ui.screen.timer);
    ui.screen = null;
    render();
  }

  /** Upcoming booking nudge on the home screen (FR9 entry point until My Bookings arrives). */
  function renderBookingBanner(t) {
    if (!signedIn()) return '';
    const b = PS.myBookings().filter(x => {
      const st = PS.bookingState(x, t);
      return st === 'awaiting' || (st === 'upcoming' && PS.abs(x.day, x.start) - t <= 30);
    }).sort((x, y) => PS.abs(x.day, x.start) - PS.abs(y.day, y.start))[0];
    if (!b) return '';
    const start = PS.abs(b.day, b.start);
    const state = PS.bookingState(b, t);
    const done = b.checkedInAt != null;
    const open = !done && (state === 'awaiting' || t >= start - PS.EARLY_CHECKIN_MIN);
    const text = done
      ? 'Checked in · the room is yours from ' + PS.fmt(b.start)
      : state === 'awaiting'
      ? 'Check in by ' + PS.fmt(b.start + PS.CHECKIN_MIN) + ' or the room is released'
      : 'Starts in ' + Math.max(1, Math.ceil(start - t)) + ' min' + (open ? '' : ' · check-in opens ' + PS.fmt(start - PS.EARLY_CHECKIN_MIN));
    return '<div class="banner"><div class="banner-main"><b>' + PS.ROOM_BY_ID[b.roomId].name + '</b> · ' + PS.fmt(b.start) + '–' + PS.fmt(b.end) + '<span>' + text + '</span></div>' +
      (open ? '<button class="banner-btn" data-action="checkin" data-booking="' + b.id + '">' + icon('qr') + 'Check in</button>' : '') + '</div>';
  }

  // ---------- Stage 4: first-come claims (FR12) ----------

  function claimLabel(c) {
    return c.action === 'left' ? 'I just left' : c.renewed ? 'Still here' : 'I’m using this room';
  }

  function claimRoom(id, action, renewed) {
    requireAuth('update a first-come room', () => {
      const name = PS.ROOM_BY_ID[id].name;
      PS.addClaim(id, action, 'me', renewed);
      const fade = PS.fmt((PS.now() + PS.FC_FADE_MIN) % PS.DAY);
      if (action === 'left') toast('Thanks! ' + name + ' now shows as free.');
      else toast(renewed ? 'Renewed. ' + name + ' stays in use until ' + fade + '.' : name + ' marked in use. It fades to Unknown at ' + fade + ' unless renewed.');
    });
  }

  // ---------- Stage 4: My Bookings (FR8, FR16) ----------

  const ACTIVE = ['upcoming', 'awaiting', 'inuse'];
  const startAbs = b => PS.abs(b.day, b.start);

  function dayPhrase(day) {
    const n = PS.dayName(day);
    return day === 0 || day === 1 ? n.toLowerCase() : 'on ' + n;
  }

  function bookingStatusPill(b, state, t) {
    const start = startAbs(b);
    if (state === 'inuse') return '<span class="pill s-inuse">' + icon('x') + 'In use · until ' + PS.fmt(b.end) + '</span>';
    if (b.checkedInAt != null) return '<span class="pill s-available">' + icon('check') + 'Checked in</span>';
    if (state === 'awaiting') return '<span class="pill s-soon">' + icon('clock') + 'Check in by ' + PS.fmt(b.start + PS.CHECKIN_MIN) + '</span>';
    if (start - t <= 60) return '<span class="pill s-soon">' + icon('clock') + 'Starts in ' + Math.max(1, Math.ceil(start - t)) + ' min</span>';
    return '';
  }

  function bookingCard(b, t) {
    const r = PS.ROOM_BY_ID[b.roomId];
    const state = PS.bookingState(b, t);
    const when = PS.fmt(b.start) + '–' + PS.fmt(b.end) + (ACTIVE.includes(state) && b.checkedInAt == null ? ' · check in by ' + PS.fmt(b.start + PS.CHECKIN_MIN) : '');
    let actions = '';
    if (ACTIVE.includes(state)) {
      const canCheckIn = b.checkedInAt == null && (state === 'awaiting' || t >= startAbs(b) - PS.EARLY_CHECKIN_MIN);
      if (canCheckIn) actions += '<button class="bk-btn primary" data-action="checkin" data-booking="' + b.id + '">' + icon('qr') + 'Check in</button>';
      if (state === 'upcoming') actions += '<button class="bk-btn" data-action="bk-change" data-booking="' + b.id + '">Change time</button>';
      if (state === 'inuse') actions += '<button class="bk-btn" data-action="bk-end" data-booking="' + b.id + '">End early</button>';
      else actions += '<button class="bk-btn" data-action="bk-cancel" data-booking="' + b.id + '">Cancel</button>';
    }
    return '<div class="bk-card"><div class="bk-top"><div class="bk-main"><div class="bk-title">' + r.name + '</div>' +
      '<div class="bk-sub">' + PS.BUILDINGS[r.building].short + ' · Floor ' + r.floor + ' · ' + when + '</div>' +
      (b.shortenReason ? '<div class="bk-sub">' + esc(b.shortenReason) + '</div>' : '') + '</div>' + bookingStatusPill(b, state, t) + '</div>' +
      (actions ? '<div class="bk-actions">' + actions + '</div>' : '') + '</div>';
  }

  function pastCard(b, t) {
    const r = PS.ROOM_BY_ID[b.roomId];
    const state = PS.bookingState(b, t);
    const pill = state === 'cancelled'
      ? '<span class="pill s-closed">' + icon('dash') + 'Cancelled</span>'
      : state === 'released'
        ? '<span class="pill s-soon">' + icon('clock') + 'Released · no check-in</span>'
        : '<span class="pill s-available">' + icon('check') + 'Completed</span>';
    const why = state === 'cancelled' && b.cancelReason ? '<div class="bk-sub">' + esc(b.cancelReason) + '</div>' : '';
    return '<div class="bk-card"><div class="bk-top"><div class="bk-main"><div class="bk-title">' + r.name + '</div>' +
      '<div class="bk-sub">' + PS.BUILDINGS[r.building].short + ' · Floor ' + r.floor + ' · ' + PS.fmt(b.start) + '–' + PS.fmt(b.end) + '</div>' + why + '</div>' + pill + '</div>' +
      '<div class="bk-actions"><button class="bk-btn primary" data-action="bk-rebook" data-booking="' + b.id + '">' + icon('clock') + 'Rebook</button></div></div>';
  }

  function renderBookings(t) {
    const head = '<div class="header"><h1>My bookings</h1></div>';
    if (!signedIn()) {
      return '<div class="scroll" data-scroll="bookings">' + head +
        '<div class="placeholder">' + icon('bookings') + '<h2>Your bookings live here</h2>Sign in to see, change or cancel your reservations.' +
        '<button class="btn" data-action="bk-signin">Sign in with UNR NetID</button></div></div>';
    }
    const mine = PS.myBookings();
    const seg = '<div class="seg" role="group" aria-label="Bookings">' +
      '<button data-action="bk-tab" data-value="upcoming" aria-pressed="' + (ui.bkTab === 'upcoming') + '">Upcoming</button>' +
      '<button data-action="bk-tab" data-value="history" aria-pressed="' + (ui.bkTab === 'history') + '">History</button></div>';
    const groups = (list, card) => {
      const byDay = new Map();
      list.forEach(b => { if (!byDay.has(b.day)) byDay.set(b.day, []); byDay.get(b.day).push(b); });
      return Array.from(byDay.keys()).map(d => '<div class="section-label">' + PS.dayName(d) + '</div><div class="rows">' + byDay.get(d).map(b => card(b, t)).join('') + '</div>').join('');
    };

    let body;
    if (ui.bkTab === 'upcoming') {
      const upcoming = mine.filter(b => ACTIVE.includes(PS.bookingState(b, t))).sort((a, b) => startAbs(a) - startAbs(b));
      const today = Math.floor(t / PS.DAY);
      const released = mine.filter(b => b.day === today && PS.bookingState(b, t) === 'released').sort((a, b) => startAbs(a) - startAbs(b));
      body = (upcoming.length ? groups(upcoming, bookingCard) : '<div class="empty">No upcoming bookings.<br><button class="link" data-action="tab" data-tab="rooms">Find a room</button></div>') +
        (released.length ? '<div class="section-label">Released</div><div class="rows">' + released.map(b => pastCard(b, t)).join('') + '</div>' : '');
    } else {
      const past = mine.filter(b => !ACTIVE.includes(PS.bookingState(b, t))).sort((a, b) => startAbs(b) - startAbs(a));
      body = past.length ? groups(past, pastCard) : '<div class="empty">No past bookings yet.</div>';
    }
    return '<div class="scroll" data-scroll="bookings-' + ui.bkTab + '">' + head + seg + body + '</div>';
  }

  function renderDialog() {
    const d = ui.dialog;
    if (d.kind === 'reset') {
      return '<div class="modal-backdrop" data-action="dlg-close"></div>' +
        '<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby="dlg-body">' +
        '<h2 id="dlg-title">Reset demo data?</h2><p id="dlg-body">Bookings, claims, alerts, favorites and the demo clock go back to the starting state (10:02 AM), and you’ll be signed out.</p>' +
        '<button class="btn danger" data-action="dlg-confirm">Reset demo data</button>' +
        '<button class="btn ghost" id="dlg-keep" data-action="dlg-close">Keep my data</button></div>';
    }
    const b = bookingById(d.id), r = PS.ROOM_BY_ID[b.roomId];
    const cancel = d.kind === 'cancel';
    const title = cancel ? 'Cancel ' + r.name + ' ' + dayPhrase(b.day) + '?' : 'End ' + r.name + ' early?';
    const body = cancel
      ? PS.fmtA(b.start) + ' – ' + PS.fmtA(b.end) + ' will be released to other students right away. This can’t be undone.'
      : 'The rest of your booking, until ' + PS.fmtA(b.end) + ', will be released to other students right away.';
    return '<div class="modal-backdrop" data-action="dlg-close"></div>' +
      '<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby="dlg-body">' +
      '<h2 id="dlg-title">' + esc(title) + '</h2><p id="dlg-body">' + esc(body) + '</p>' +
      '<button class="btn danger" data-action="dlg-confirm">' + (cancel ? 'Cancel booking' : 'End booking now') + '</button>' +
      '<button class="btn ghost" id="dlg-keep" data-action="dlg-close">' + (cancel ? 'Keep booking' : 'Keep room') + '</button></div>';
  }

  function openDialog(kind, id, opener) {
    ui.dialog = { kind, id, focus: true, opener: '[data-action="' + opener.dataset.action + '"]' + (id ? '[data-booking="' + id + '"]' : '') };
    render();
  }
  function closeDialog() {
    const sel = ui.dialog && ui.dialog.opener;
    ui.dialog = null;
    render();
    const el = sel && $app.querySelector(sel);
    if (el) el.focus({ preventScroll: true });
  }

  // ---------- Stage 5: notifications engine (FR14) ----------

  const seenNotifs = new Set(S().notifications.map(n => n.id));
  let prevStatus = null;
  let scanning = false;

  const unreadCount = () => S().notifications.filter(n => !n.read).length;

  function notify(kind, title, detail, roomId) {
    const list = S().notifications;
    list.push({ id: PS.nextId('n'), t: PS.now(), kind, title, detail, roomId: roomId || null, read: false });
    if (list.length > 30) list.splice(0, list.length - 30);
  }

  function markRead(id) {
    let changed = false;
    S().notifications.forEach(n => { if (!n.read && (!id || n.id === id)) { n.read = true; changed = true; } });
    return changed;
  }

  /** Show the newest notification as a banner, whichever tab (or the staff console) created it. */
  function syncBanner() {
    const list = S().notifications;
    const fresh = list.filter(n => !seenNotifs.has(n.id));
    fresh.forEach(n => seenNotifs.add(n.id));
    if (fresh.length) {
      const id = fresh[fresh.length - 1].id;
      ui.banner = { id, shownAt: Date.now() };
      setTimeout(() => { if (ui.banner && ui.banner.id === id) { ui.banner = null; render(); } }, 6000);
    }
  }

  function inWindow(w, t) {
    if (!w.window) return true;
    const m = t % PS.DAY;
    return Math.floor(t / PS.DAY) === w.window.day && m >= w.window.from && m < w.window.to;
  }
  const watchMatches = (w, r) => r.building === w.building && (w.floor == null || r.floor === w.floor) && (w.roomId == null || r.id === w.roomId);

  /** True if the student's own cancel / end-early just freed the room (no need to alert them about it). */
  function ownChange(r, t) {
    return PS.myBookings().some(b => b.roomId === r.id && ((b.cancelledAt != null && t - b.cancelledAt < 2) || (b.endedAt != null && t - b.endedAt < 2)));
  }

  /**
   * Compare every room's status with the last scan. A watch fires once when a matching room
   * becomes available inside its window, then switches itself off. Reminders fire for the
   * student's own bookings (10 minutes before the start, and when one is auto-released).
   */
  function scanEvents() {
    if (scanning) return;
    scanning = true;
    try {
      const t = PS.now();
      const cur = {};
      PS.ROOMS.forEach(r => { cur[r.id] = PS.roomStatus(r, t); });
      let changed = false;

      if (prevStatus && signedIn() && S().prefs.alertsOn) {
        S().watches.filter(w => w.enabled && w.firedAt == null && inWindow(w, t)).forEach(w => {
          const hit = PS.ROOMS.find(r => watchMatches(w, r) && prevStatus[r.id] !== 'available' && cur[r.id].status === 'available' &&
            !(cur[r.id].claim && cur[r.id].claim.who === 'me') && !ownChange(r, t));
          if (!hit) return;
          const was = prevStatus[hit.id];
          const claim = cur[hit.id].claim;
          const why = hit.type === 'reservable'
            ? (was === 'soon' ? 'a booking wasn’t checked in' : was === 'inuse' ? 'the booking ended' : 'it’s free now')
            : (claim && claim.action === 'left' ? 'a student marked it free' : 'it’s free now');
          notify('watch', hit.name + ' just opened up', why, hit.id);
          w.firedAt = t;
          w.firedRoom = hit.id;
          w.enabled = false; // "alerts once, then stops"
          changed = true;
        });
      }

      if (signedIn() && S().prefs.alertsOn) {
        PS.myBookings().forEach(b => {
          b.notified = b.notified || {};
          const r = PS.ROOM_BY_ID[b.roomId], start = PS.abs(b.day, b.start), state = PS.bookingState(b, t);
          if (S().prefs.remindSoon && state === 'upcoming' && start - t > 0 && start - t <= PS.EARLY_CHECKIN_MIN && !b.notified.soon && b.checkedInAt == null) {
            notify('soon', r.name + ' starts in ' + Math.ceil(start - t) + ' min', 'check-in is open, so scan the door code when you arrive', r.id);
            b.notified.soon = true; changed = true;
          }
          if (S().prefs.remindReleased && state === 'released' && t - (start + PS.CHECKIN_MIN) <= 60 && !b.notified.released) {
            notify('released', 'Your ' + r.name + ' booking was released', 'nobody checked in within ' + PS.CHECKIN_MIN + ' minutes', r.id);
            b.notified.released = true; changed = true;
          }
        });
      }

      prevStatus = {};
      for (const id in cur) prevStatus[id] = cur[id].status;
      if (changed) PS.save();
    } finally { scanning = false; }
  }

  function renderBanner() {
    if (!ui.banner) return '';
    const n = S().notifications.find(x => x.id === ui.banner.id);
    if (!n) return '';
    return '<button class="notif" data-action="notif-open" data-notif="' + n.id + '" aria-label="Notification: ' + esc(n.title) + ', ' + esc(n.detail) + '. Tap to view.">' +
      '<span class="app-ico" aria-hidden="true">P</span><span class="nb-body">' +
      '<span class="nb-top"><b>PackSpace</b><span>now</span></span>' +
      '<span class="nb-text"><b>' + esc(n.title) + '</b> — ' + esc(n.detail) + '. Tap to view.</span></span></button>';
  }

  /** Jump to a room's details from a notification or the inbox. */
  function openRoomById(id) {
    const r = PS.ROOM_BY_ID[id];
    if (ui.screen && ui.screen.timer) clearTimeout(ui.screen.timer);
    ui.screen = null; ui.dialog = null; ui.search = null;
    ui.tab = 'rooms';
    S().prefs.building = r.building;
    S().prefs.floor = r.floor;
    ui.sheet = { kind: 'room', id };
    ui.sheetAnim = true;
    sheetOpener = null;
    PS.save();
  }

  // ---------- Stage 5: Alerts screen (FR13) ----------

  const sw = (on, action, attrs, label) =>
    '<button class="switch" role="switch" aria-checked="' + on + '" aria-label="' + esc(label) + '" data-action="' + action + '" ' + attrs + '><span></span></button>';

  function watchLabel(w) {
    if (w.roomId) { const r = PS.ROOM_BY_ID[w.roomId]; return (isFav(r.id) ? '★ ' : '') + r.name; }
    return PS.BUILDINGS[w.building].short + ' · ' + (w.floor != null ? 'Floor ' + w.floor : 'all floors');
  }

  function watchSub(w, t) {
    if (w.firedAt != null) return 'Alerted at ' + PS.fmt(w.firedAt % PS.DAY) + ' · switch on to watch again';
    const when = w.window
      ? (w.window.day === Math.floor(t / PS.DAY) ? 'Today' : PS.dayName(w.window.day)) + ' ' + PS.fmt(w.window.from) + ' – ' + PS.fmtA(w.window.to)
      : 'Any time';
    return when + ' · alerts once, then stops';
  }

  function renderAlerts(t) {
    const head = '<div class="header"><h1>Alerts</h1></div>';
    if (!signedIn()) {
      return '<div class="scroll" data-scroll="alerts">' + head +
        '<div class="placeholder">' + icon('flag') + '<h2>Know when a room opens up</h2>Sign in to watch a building, floor or room and get one alert when it’s free.' +
        '<button class="btn" data-action="al-signin">Sign in with UNR NetID</button></div></div>';
    }
    const p = S().prefs;
    const watches = S().watches.map(w =>
      '<div class="al-row"><div class="al-main"><div class="al-title">' + esc(watchLabel(w)) + '</div><div class="al-sub">' + esc(watchSub(w, t)) +
      ' · <button class="link small" data-action="remove-watch" data-watch="' + w.id + '" aria-label="Remove watch ' + esc(watchLabel(w)) + '">Remove</button></div></div>' +
      sw(w.enabled, 'toggle-watch', 'data-watch="' + w.id + '"', 'Watch ' + watchLabel(w)) + '</div>').join('');
    const recent = S().notifications.slice().reverse().slice(0, 5);
    const inbox = recent.length
      ? '<div class="section-label">Recent</div><div class="rows">' + recent.map(n =>
          '<button class="al-row notif-row" data-action="notif-open" data-notif="' + n.id + '"><div class="al-main"><div class="al-title">' + esc(n.title) + '</div>' +
          '<div class="al-sub">' + esc(n.detail.charAt(0).toUpperCase() + n.detail.slice(1)) + ' · ' + PS.fmt(n.t % PS.DAY) + '</div></div>' + icon('chevronRight') + '</button>').join('') + '</div>'
      : '';
    return '<div class="scroll" data-scroll="alerts">' + head +
      '<div class="master"><div><b>All PackSpace alerts</b><small>One switch turns everything off</small></div>' + sw(p.alertsOn, 'toggle-master', '', 'All PackSpace alerts') + '</div>' +
      '<div class="' + (p.alertsOn ? '' : 'dim') + '">' +
        '<div class="section-label">Watching</div><div class="rows">' +
        (watches || '<div class="empty small">You’re not watching anything yet.</div>') + '</div>' +
        '<button class="btn outline" data-action="watch-new">' + icon('plus') + 'Watch a building, floor, or room</button>' +
        '<div class="section-label">Reminders</div><div class="rows">' +
          '<div class="al-row"><div class="al-main"><div class="al-title">Booking starts soon</div><div class="al-sub">' + PS.EARLY_CHECKIN_MIN + ' min before a reservation</div></div>' + sw(p.remindSoon, 'toggle-remind', 'data-value="remindSoon"', 'Booking starts soon') + '</div>' +
          '<div class="al-row"><div class="al-main"><div class="al-title">Booking auto-released</div><div class="al-sub">If you miss the ' + PS.CHECKIN_MIN + '-min check-in</div></div>' + sw(p.remindReleased, 'toggle-remind', 'data-value="remindReleased"', 'Booking auto-released') + '</div>' +
        '</div>' +
      '</div>' + inbox + '</div>';
  }

  // ----- add-a-watch sheet -----

  function newDraft(t) {
    const from = Math.max(PS.OPEN, Math.min(PS.CLOSE - 30, Math.floor((t % PS.DAY) / 30) * 30)); // the current half hour, so the window includes right now
    return { building: S().prefs.building, floor: null, roomId: null, anyTime: true, from, to: Math.min(PS.CLOSE, from + 120) };
  }

  function timeOptions(from, to, current) {
    let o = '';
    for (let m = from; m <= to; m += 30) o += '<option value="' + m + '"' + (m === current ? ' selected' : '') + '>' + PS.fmtA(m) + '</option>';
    return o;
  }

  function renderWatchSheet(t) {
    const d = ui.draft;
    const b = PS.BUILDINGS[d.building];
    const nowMin = Math.max(PS.OPEN, Math.min(PS.CLOSE - 30, Math.floor((t % PS.DAY) / 30) * 30));
    const rooms = PS.ROOMS.filter(r => r.building === d.building && (d.floor == null || r.floor === d.floor));
    const chips = (list, action, key, cur) => '<div class="chips" role="group">' + list.map(([v, l]) =>
      '<button class="chip" data-action="' + action + '" data-value="' + v + '" aria-pressed="' + (String(cur) === String(v)) + '">' + l + '</button>').join('') + '</div>';
    const sel = (id, change, body, label) => '<label class="selwrap"><span class="sr">' + label + '</span><select id="' + id + '" data-change="' + change + '">' + body + '</select>' + icon('chevronDown') + '</label>';
    const roomOpts = '<option value="">Any room</option>' + rooms.map(r => '<option value="' + r.id + '"' + (d.roomId === r.id ? ' selected' : '') + '>' + r.name + ' · ' + r.seats + ' seats' + (r.type === 'firstcome' ? ' · first-come' : '') + '</option>').join('');
    const scope = d.roomId ? PS.ROOM_BY_ID[d.roomId].name : b.short + (d.floor != null ? ' floor ' + d.floor : '');
    return sheetWrap('Watch a building, floor, or room',
      '<div class="sheet-head"><h2>Watch rooms</h2><button class="close-btn" data-action="sheet-close" aria-label="Close">' + icon('x') + '</button></div>' +
      '<div class="section-label">Building</div>' + chips(Object.values(PS.BUILDINGS).map(x => [x.id, x.name]), 'w-building', 'building', d.building) +
      '<div class="section-label">Floor</div>' + chips([['any', 'Any floor']].concat(b.floors.map(f => [f, 'Floor ' + f])), 'w-floor', 'floor', d.floor == null ? 'any' : d.floor) +
      '<div class="section-label">Room</div>' + sel('w-room', 'w-room', roomOpts, 'Room') +
      '<div class="section-label">When</div>' + chips([['any', 'Any time'], ['today', 'Today only']], 'w-when', 'when', d.anyTime ? 'any' : 'today') +
      (d.anyTime ? '' : '<div class="pair">' + sel('w-from', 'w-from', timeOptions(nowMin, PS.CLOSE - 30, d.from), 'From') + sel('w-to', 'w-to', timeOptions(d.from + 30, PS.CLOSE, d.to), 'To') + '</div>') +
      '<p class="hint">You’ll get one alert when ' + esc(scope) + ' has a room that opens up' + (d.anyTime ? '' : ' between ' + PS.fmtA(d.from) + ' and ' + PS.fmtA(d.to)) + ', then the watch stops.</p>' +
      '<button class="btn" data-action="w-save">Start watching</button>');
  }

  // ---------- Stage 5: Profile + demo tools ----------

  function renderProfile(t) {
    const u = S().user;
    const head = '<div class="header"><h1>Profile</h1></div>';
    const account = u
      ? '<div class="card acct"><div class="avatar" aria-hidden="true">' + esc((u.first[0] + u.last[0]).toUpperCase()) + '</div>' +
        '<div class="acct-main"><div class="al-title">' + esc(u.first + ' ' + u.last) + '</div><div class="al-sub">' + esc(u.netid) + ' · UNR NetID<br>' +
        (u.keep ? 'Signed in on this device' : 'Signed in until you close this tab') + '</div></div>' +
        '<button class="bk-btn" data-action="signout">Sign out</button></div>'
      : '<div class="card"><div class="al-title">You’re browsing without an account</div><div class="al-sub">Sign in to reserve, check in, update first-come rooms and set alerts.</div>' +
        '<button class="btn" data-action="profile-signin">Sign in with UNR NetID</button></div>';

    const favs = S().favorites.map(id => PS.ROOM_BY_ID[id]).filter(Boolean).map(r => ({ r, st: PS.roomStatus(r, t) }));
    const favHtml = '<div class="section-label">' + icon('star') + 'Favorites</div>' +
      (favs.length ? '<div class="rows">' + favs.map(rowHtml).join('') + '</div>' : '<div class="empty small">Star a room from its details to keep it here.</div>');

    const speed = S().clock.speed;
    const speeds = [[1, 'Real time'], [60, '1 min/sec'], [300, '5 min/sec']].map(([n, l]) => '<button data-action="speed" data-value="' + n + '" aria-pressed="' + (speed === n) + '">' + l + '</button>').join('');
    const jumps = [[10, '+10 min'], [30, '+30 min'], [120, '+2 hr']].map(([m, l]) => '<button class="bk-btn" data-action="jump" data-value="' + m + '">' + l + '</button>').join('');
    const tools = '<div class="section-label">Prototype tools</div><div class="card tools">' +
      '<div class="al-sub">Demo clock</div><div class="clock">' + PS.fmtA(Math.floor(t) % PS.DAY) + '</div>' +
      '<div class="al-sub tools-label">Speed</div><div class="seg" role="group" aria-label="Demo clock speed">' + speeds + '</div>' +
      '<div class="al-sub tools-label">Skip ahead</div><div class="bk-actions">' + jumps + '</div>' +
      '<p class="hint">Bookings auto-release, claims fade and alerts fire on this clock, so you can watch them happen without waiting.</p>' +
      '<a class="btn ghost" href="staff.html" target="_blank" rel="noopener">Open the staff console</a>' +
      '<button class="btn danger-outline" data-action="reset-ask">Reset demo data</button></div>';
    return '<div class="scroll" data-scroll="profile">' + head + account + favHtml + tools + '</div>';
  }

  function renderScreen(t) {
    const k = ui.screen.kind;
    if (k === 'signin') return renderSignIn();
    if (k === 'reserve') return renderReserve(t);
    if (k === 'confirm') return renderConfirm();
    return renderCheckIn(t);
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
      ? '[data-action="' + active.dataset.action + '"]' + ['key', 'value', 'room', 'start', 'day', 'dur', 'booking', 'watch', 'notif'].map(k => active.dataset[k] != null ? '[data-' + k + '="' + active.dataset[k] + '"]' : '').join('')
      : null;

    $phone.classList.toggle('dark', !!(ui.screen && ui.screen.kind === 'checkin'));
    if (ui.screen) {
      $app.innerHTML = renderScreen(t) + renderBanner();
      $app.querySelectorAll('[data-scroll]').forEach(el => { if (scrolls[el.dataset.scroll] != null) el.scrollTop = scrolls[el.dataset.scroll]; });
      if (ui.screen.reveal) {
        ui.screen.reveal = false;
        const grid = $app.querySelector('.time-grid'), chip = grid && grid.querySelector('.chip[aria-pressed="true"]');
        if (chip) grid.scrollTop = Math.max(0, chip.offsetTop - 6);
      }
      if (focusId) {
        const el = document.getElementById(focusId);
        if (el) { el.focus(); if (sel) el.setSelectionRange(sel[0], sel[1]); }
      } else if (focusAction) {
        const el = $app.querySelector(focusAction);
        if (el) el.focus();
      }
      ui.flash.clear();
      $time.textContent = PS.fmt(Math.floor(t) % PS.DAY);
      return;
    }

    let screen;
    if (ui.tab === 'rooms') screen = ui.search != null ? renderSearch(t) : renderRooms(t);
    else if (ui.tab === 'bookings') screen = renderBookings(t);
    else if (ui.tab === 'alerts') screen = renderAlerts(t);
    else screen = renderProfile(t);

    let sheet = '';
    if (ui.sheet && ui.sheet.kind === 'filters') sheet = renderFilterSheet(t);
    else if (ui.sheet && ui.sheet.kind === 'room') sheet = renderRoomSheet(t);
    else if (ui.sheet && ui.sheet.kind === 'watch') sheet = renderWatchSheet(t);

    $app.innerHTML = screen + renderTabbar() + sheet + (ui.dialog ? renderDialog() : '') + renderBanner();
    $app.querySelectorAll('[data-scroll], .sheet').forEach(el => { const k = el.dataset.scroll || 'sheet'; if (scrolls[k] != null) el.scrollTop = scrolls[k]; });
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { el.focus(); if (sel) el.setSelectionRange(sel[0], sel[1]); }
    } else if (focusAction) {
      const el = $app.querySelector(focusAction);
      if (el) el.focus();
    }
    if (ui.dialog && ui.dialog.focus) {
      ui.dialog.focus = false;
      const keep = document.getElementById('dlg-keep');
      if (keep) keep.focus({ preventScroll: true });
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
    // keep it clear of the buttons at the bottom of sheets, dialogs and full screens
    $toast.classList.toggle('top', !!(ui.sheet || ui.screen || ui.dialog));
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
    if (a === 'tab') { ui.tab = el.dataset.tab; ui.sheet = null; ui.dialog = null; if (ui.tab === 'alerts' && markRead()) PS.save(); else render(); }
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
    else if (a === 'later') {
      requireAuth('update a first-come room', () => toast(el.dataset.what + ' arrive' + (el.dataset.what.endsWith('s') ? '' : 's') + ' in Stage ' + el.dataset.stage));
    }

    // ----- Stage 3: sign-in -----
    else if (a === 'signin') doSignIn();
    else if (a === 'keep') { ui.keep = !ui.keep; render(); }
    else if (a === 'browse') leaveSignIn();

    // ----- Stage 3: reserve -----
    else if (a === 'reserve') {
      const id = el.dataset.room;
      requireAuth('reserve ' + PS.ROOM_BY_ID[id].name, () => openReserve(id));
    }
    else if (a === 'res-back') {
      const id = ui.screen.roomId, edit = ui.screen.editId;
      ui.screen = null;
      if (!edit) { ui.sheet = { kind: 'room', id }; ui.sheetAnim = true; }
      render();
    }
    else if (a === 'res-day') {
      const s = ui.screen, t = PS.now(), day = Number(el.dataset.day);
      s.day = day;
      const valid = s.start != null && !PS.conflicts(s.roomId, day, s.start, s.start + 15, s.editId || null, t).any && (day !== 0 || s.start >= quarter(t));
      if (!valid) s.start = firstFree(s.roomId, day, t, s.editId || null);
      s.reveal = true;
      render();
    }
    else if (a === 'res-start') { ui.screen.start = Number(el.dataset.start); render(); }
    else if (a === 'res-dur' || a === 'res-fit') { ui.screen.dur = Number(el.dataset.dur); render(); }
    else if (a === 'res-confirm') {
      const s = ui.screen, t = PS.now();
      if (s.start == null) return;
      if (s.day === 0 && s.start + s.dur <= t % PS.DAY) { toast('That time has already passed'); return; }
      if (s.editId) {
        const res = PS.moveBooking(s.editId, s.day, s.start, s.start + s.dur);
        if (!res.ok) { toast('That time was just taken. Pick another.'); render(); return; }
        ui.screen = null; ui.tab = 'bookings';
        toast('Moved to ' + PS.dayName(s.day).toLowerCase() + ' ' + PS.fmt(s.start) + '–' + PS.fmt(s.start + s.dur));
        render();
        return;
      }
      const res = PS.createBooking(s.roomId, s.day, s.start, s.start + s.dur);
      if (!res.ok) { toast('That time was just taken. Pick another.'); render(); return; }
      ui.screen = { kind: 'confirm', id: res.booking.id };
      render();
    }

    // ----- Stage 3: confirmation -----
    else if (a === 'add-cal') { const b = bookingById(ui.screen.id); downloadIcs(b, PS.ROOM_BY_ID[b.roomId]); }
    else if (a === 'share') { const b = bookingById(ui.screen.id); shareBooking(b, PS.ROOM_BY_ID[b.roomId]); }
    else if (a === 'confirm-done') { ui.screen = null; ui.tab = 'rooms'; render(); }

    // ----- Stage 3: check-in -----
    else if (a === 'checkin') openCheckIn(el.dataset.booking);
    else if (a === 'ci-close' || a === 'ci-done') { closeScreen(); if (a === 'ci-done') toast('Checked in. Enjoy your room!'); }
    else if (a === 'ci-confirm') finishCheckIn();
    else if (a === 'ci-rescan') { startScan(); render(); }
    else if (a === 'ci-wrong') {
      const s = ui.screen, own = bookingById(s.id).roomId;
      clearTimeout(s.timer);
      s.phase = 'wrong';
      s.scanRoom = PS.ROOMS.find(r => r.id !== own && r.building === PS.ROOM_BY_ID[own].building && r.type === 'reservable').id;
      render();
    }
    else if (a === 'ci-manual') {
      const s = ui.screen;
      clearTimeout(s.timer);
      s.phase = 'manual'; s.error = ''; s.manual = '';
      render();
      const input = document.getElementById('ci-code');
      if (input) input.focus();
    }
    else if (a === 'ci-camera') { startScan(); render(); }
    else if (a === 'ci-submit') submitCode();

    // ----- Stage 4: first-come claims -----
    else if (a === 'fc-using') claimRoom(el.dataset.room, 'using', false);
    else if (a === 'fc-renew') claimRoom(el.dataset.room, 'using', true);
    else if (a === 'fc-left') claimRoom(el.dataset.room, 'left', false);

    // ----- Stage 4: My Bookings -----
    else if (a === 'bk-signin') requireAuth('see your bookings', () => {});
    else if (a === 'bk-tab') { ui.bkTab = el.dataset.value; render(); }
    else if (a === 'bk-change') { const b = bookingById(el.dataset.booking); openReserve(b.roomId, { editId: b.id }); }
    else if (a === 'bk-cancel') openDialog('cancel', el.dataset.booking, el);
    else if (a === 'bk-end') openDialog('end', el.dataset.booking, el);
    else if (a === 'bk-rebook') {
      const b = bookingById(el.dataset.booking);
      openReserve(b.roomId, { prefill: { start: b.start, dur: b.end - b.start } });
    }
    else if (a === 'dlg-close') closeDialog();

    // ----- Stage 5: alerts, watches, notifications -----
    else if (a === 'al-signin' || a === 'profile-signin') requireAuth(a === 'al-signin' ? 'set up alerts' : 'get started', () => {});
    else if (a === 'toggle-master') { p.alertsOn = !p.alertsOn; PS.save(); toast(p.alertsOn ? 'Alerts are on' : 'All alerts are off'); }
    else if (a === 'toggle-remind') { p[el.dataset.value] = !p[el.dataset.value]; PS.save(); }
    else if (a === 'toggle-watch') {
      const w = S().watches.find(x => x.id === el.dataset.watch);
      w.enabled = !w.enabled;
      if (w.enabled) w.firedAt = null; // switching back on re-arms it
      PS.save();
    }
    else if (a === 'remove-watch') {
      const w = S().watches.find(x => x.id === el.dataset.watch);
      S().watches = S().watches.filter(x => x.id !== w.id);
      PS.save();
      toast('Stopped watching ' + watchLabel(w));
    }
    else if (a === 'watch-new') requireAuth('set up alerts', () => { ui.draft = newDraft(PS.now()); openSheet({ kind: 'watch' }, el); });
    else if (a === 'w-building') { ui.draft.building = el.dataset.value; ui.draft.floor = null; ui.draft.roomId = null; render(); }
    else if (a === 'w-floor') { ui.draft.floor = el.dataset.value === 'any' ? null : Number(el.dataset.value); ui.draft.roomId = null; render(); }
    else if (a === 'w-when') { ui.draft.anyTime = el.dataset.value === 'any'; render(); }
    else if (a === 'w-save') {
      const d = ui.draft, t = PS.now();
      const w = { id: PS.nextId('w'), building: d.building, floor: d.floor, roomId: d.roomId, window: d.anyTime ? null : { day: Math.floor(t / PS.DAY), from: d.from, to: d.to }, enabled: true, firedAt: null };
      S().watches.push(w);
      ui.sheet = null; ui.draft = null;
      PS.save();
      toast('Watching ' + watchLabel(w) + '. One alert, then it stops.');
    }
    else if (a === 'notif-open') {
      const n = S().notifications.find(x => x.id === el.dataset.notif);
      ui.banner = null;
      if (n) { n.read = true; if (n.roomId) { openRoomById(n.roomId); return; } }
      PS.save();
    }

    // ----- Stage 5: profile + demo tools -----
    else if (a === 'signout') { window.PackSpaceApp.signOut(); toast('Signed out'); }
    else if (a === 'speed') { PS.setSpeed(Number(el.dataset.value)); toast(el.dataset.value === '1' ? 'Demo clock back to real time' : 'Demo clock running at ' + (Number(el.dataset.value) / 60) + ' min per second'); }
    else if (a === 'jump') { PS.jump(Number(el.dataset.value)); toast('Demo clock moved ahead ' + (Number(el.dataset.value) >= 60 ? Number(el.dataset.value) / 60 + ' hr' : el.dataset.value + ' min')); }
    else if (a === 'reset-ask') openDialog('reset', null, el);
    else if (a === 'dlg-confirm' && ui.dialog.kind === 'reset') {
      PS.reset();
      ui.dialog = null; ui.sheet = null; ui.search = null; ui.banner = null; ui.draft = null;
      ui.tab = 'rooms'; ui.filters = NO_FILTERS(); ui.bkTab = 'upcoming'; ui.pending = null;
      ui.screen = { kind: 'signin' };
      seenNotifs.clear(); prevStatus = null;
      try { sessionStorage.removeItem('ps-session'); } catch (e) { /* ignore */ }
      render();
    }
    else if (a === 'dlg-confirm') {
      const d = ui.dialog, b = bookingById(d.id), name = PS.ROOM_BY_ID[b.roomId].name;
      ui.dialog = null;
      if (d.kind === 'cancel') { PS.cancelBooking(b.id, 'Cancelled by you'); toast(name + ' booking cancelled'); }
      else { PS.endEarly(b.id); toast(name + ' released. Thanks for freeing it up!'); }
      render();
    }
  });

  $app.addEventListener('input', e => {
    if (e.target.id === 'search-input') { ui.search = e.target.value; render(); }
    else if (e.target.id === 'ci-code') {
      // keep letters only, upper-cased, without re-rendering (so the caret stays put)
      const v = e.target.value.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 4);
      e.target.value = v;
      ui.screen.manual = v;
      if (ui.screen.error) { ui.screen.error = ''; const p = $app.querySelector('.ci-error'); if (p) p.remove(); e.target.setAttribute('aria-invalid', 'false'); }
    }
  });

  $app.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.id === 'ci-code') { e.preventDefault(); submitCode(); }
  });

  $app.addEventListener('change', e => {
    const el = e.target.closest('[data-change]');
    if (!el) return;
    if (el.dataset.change === 'w-room') { ui.draft.roomId = el.value || null; render(); }
    else if (el.dataset.change === 'w-from') { ui.draft.from = Number(el.value); if (ui.draft.to <= ui.draft.from) ui.draft.to = Math.min(PS.CLOSE, ui.draft.from + 30); render(); }
    else if (el.dataset.change === 'w-to') { ui.draft.to = Number(el.value); render(); }
    else if (el.dataset.change === 'floor') { S().prefs.floor = Number(el.value); PS.save(); }
    else if (el.dataset.change === 'sort') { ui.sort = el.value; render(); }
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (ui.dialog) closeDialog();
    else if (ui.screen) {
      const k = ui.screen.kind;
      if (k === 'signin') leaveSignIn();
      else if (k === 'reserve') $app.querySelector('[data-action="res-back"]').click();
      else if (k === 'confirm') { ui.screen = null; ui.tab = 'rooms'; render(); }
      else closeScreen();
    }
    else if (ui.sheet) closeSheet();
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
    // check-in countdown: update the number in place so a typed code isn't disturbed
    if (ui.screen && ui.screen.kind === 'checkin') {
      const cnt = document.getElementById('ci-count');
      const b = bookingById(ui.screen.id);
      if (cnt && b) {
        const st = ciStatus(b, t);
        if (st.remaining > 0 && (st.ok || st.early)) cnt.textContent = mmss(st.remaining);
        else render(); // window closed: show the released state
      }
    }
    if (ui.banner && Date.now() - ui.banner.shownAt >= 6000) { ui.banner = null; render(); }
    scanEvents();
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

  PS.subscribe(source => {
    if (source === 'remote') scanEvents();
    syncBanner();
    const t = PS.now();
    const snap = statusSnapshot(t);
    for (const id in snap) {
      if (lastStatus[id] !== undefined && lastStatus[id].split('|')[0] !== snap[id].split('|')[0]) ui.flash.add(id);
    }
    lastStatus = snap;
    render();
  });

  lastStatus = statusSnapshot(PS.now());
  scanEvents(); // first pass only records statuses so nothing fires on load
  render();
  setInterval(tick, 1000);

  // Small hook for testing from the console.
  window.PackSpaceApp = {
    ui, render,
    signOut() { S().user = null; try { sessionStorage.removeItem('ps-session'); } catch (e) { /* ignore */ } PS.save(); },
  };
})();
