/*
 * PackSpace student app.
 *
 * Stage 1: app shell, bottom tabs, live floor-plan map (FR2, FR4),
 * list view grouped by status (FR3) and the favorites strip (FR11).
 *
 * Rendering is deliberately simple: each state change re-renders the
 * current screen from a template string, and clicks are handled by one
 * delegated listener that reads data-action attributes.
 */
(function () {
  'use strict';

  PS.load();
  const S = () => PS.state;

  const ui = {
    tab: 'rooms',
    sort: 'status',
    flash: new Set(),   // rooms whose status just changed (pulse once)
  };

  const STATUS_ICON = { available: 'check', soon: 'clock', inuse: 'x', closed: 'dash', unknown: 'question' };
  const STATUS_NAME = { available: 'Available', soon: 'Reserved soon', inuse: 'In use', closed: 'Closed', unknown: 'Unknown' };
  const STATUS_ORDER = ['available', 'soon', 'inuse', 'unknown', 'closed'];
  const SECTION_NAME = { available: 'Available now', soon: 'Reserved soon', inuse: 'In use', unknown: 'Unknown (first-come)', closed: 'Closed' };

  const $app = document.getElementById('app');
  const $time = document.getElementById('sb-time');
  const $toast = document.getElementById('toast');

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Helpers ----------

  function statusPill(st, text) {
    return '<span class="pill s-' + st.status + '">' + icon(STATUS_ICON[st.status]) + esc(text || st.short) + '</span>';
  }

  function amenityText(r) {
    const a = [];
    if (r.whiteboard) a.push('Whiteboard');
    if (r.display) a.push('Display');
    if (r.outlets >= 4) a.push('Outlets');
    if (r.type === 'firstcome') a.push('First-come');
    return a.join(', ');
  }

  function isFav(id) { return S().favorites.includes(id); }

  // ---------- Screens ----------

  function renderHeader() {
    const u = S().user;
    return '<div class="header">' +
      '<div><div class="hello">Hi, ' + esc(u ? u.first : 'there') + '</div><h1>Study rooms</h1></div>' +
      '<div class="header-actions">' +
        '<button class="icon-btn" data-action="soon" data-what="Search" aria-label="Search rooms">' + icon('search') + '</button>' +
        '<button class="icon-btn" data-action="soon" data-what="Filters" aria-label="Filter rooms">' + icon('filter') + '</button>' +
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

  function renderMap(t) {
    const p = S().prefs;
    const b = PS.BUILDINGS[p.building];
    const rooms = PS.ROOMS.filter(r => r.building === b.id && r.floor === p.floor);
    const bySlot = {};
    rooms.forEach(r => { bySlot[r.slot] = r; });

    let cells = '';
    for (let i = 0; i < 9; i++) {
      if (i === 4) { cells += '<div class="core">Stairs /<br>elevators</div>'; continue; }
      const r = bySlot[i];
      if (!r) { cells += '<div class="empty-slot"></div>'; continue; }
      const st = PS.roomStatus(r, t);
      const label = r.name + ', ' + STATUS_NAME[st.status] + ', ' + r.seats + ' seats' + (r.type === 'firstcome' ? ', first-come' : '');
      cells += '<button class="tile ' + st.status + (ui.flash.has(r.id) ? ' flash' : '') + '" data-action="room" data-room="' + r.id + '" aria-label="' + esc(label) + '">' +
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
      '<div class="plan"><div class="plan-head"><span><b>' + b.short + ' · Floor ' + p.floor + '</b> · <span class="live">updated live</span></span><small>FC = first-come</small></div>' +
      '<div class="grid">' + cells + '</div></div>' +
      '<div class="legend">' + ['available', 'soon', 'inuse', 'closed', 'unknown'].map(s =>
        '<span class="pill s-' + s + '">' + icon(STATUS_ICON[s]) + STATUS_NAME[s] + '</span>').join('') + '</div>';
  }

  function renderList(t) {
    const rooms = PS.ROOMS.map(r => ({ r, st: PS.roomStatus(r, t) }));
    const rowHtml = ({ r, st }) =>
      '<button class="row" data-action="room" data-room="' + r.id + '">' +
        '<div class="row-main"><div class="row-title">' + r.name + (isFav(r.id) ? '<span class="star">' + icon('star') + '</span>' : '') + '</div>' +
        '<div class="row-sub">' + r.building + ' · Fl ' + r.floor + ' · ' + r.seats + ' seats' + (amenityText(r) ? ' · ' + amenityText(r) : '') + '</div></div>' +
        statusPill(st) + '</button>';

    const sortSel = '<label class="sort-select"><select data-change="sort" aria-label="Sort rooms">' +
      [['status', 'Available first'], ['name', 'Room name'], ['seats', 'Most seats']].map(([v, l]) =>
        '<option value="' + v + '"' + (ui.sort === v ? ' selected' : '') + '>Sort: ' + l + '</option>').join('') +
      '</select>' + icon('chevronDown') + '</label>';
    const sortName = { status: 'available first', name: 'room name', seats: 'most seats' }[ui.sort];

    let body;
    if (ui.sort === 'status') {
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

    return '<div class="list-meta"><span><b>' + rooms.length + ' rooms</b> · sorted: ' + sortName + '</span>' + sortSel + '</div>' + body;
  }

  function renderRooms(t) {
    const p = S().prefs;
    return '<div class="scroll" data-scroll="rooms-' + p.view + '">' +
      renderHeader() + renderFavorites(t) + renderViewToggle() +
      (p.view === 'map' ? renderMap(t) : renderList(t)) +
      '</div>';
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
    // keep scroll positions across re-renders
    const scrolls = {};
    $app.querySelectorAll('[data-scroll]').forEach(el => { scrolls[el.dataset.scroll] = el.scrollTop; });

    let screen;
    if (ui.tab === 'rooms') screen = renderRooms(t);
    else if (ui.tab === 'bookings') screen = renderPlaceholder('My bookings', 4, 'bookings', 'Upcoming bookings, history, change time and cancel.');
    else if (ui.tab === 'alerts') screen = renderPlaceholder('Alerts', 5, 'flag', 'Watch a building, floor or room and get one alert when it opens up.');
    else screen = renderPlaceholder('Profile', 5, 'user', 'Sign-in, favorites and demo clock controls.');

    $app.innerHTML = screen + renderTabbar();
    $app.querySelectorAll('[data-scroll]').forEach(el => { if (scrolls[el.dataset.scroll] != null) el.scrollTop = scrolls[el.dataset.scroll]; });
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

  // ---------- Events ----------

  $app.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const p = S().prefs;
    if (a === 'tab') { ui.tab = el.dataset.tab; render(); }
    else if (a === 'view') { p.view = el.dataset.view; PS.save(); }
    else if (a === 'building') {
      p.building = el.dataset.building;
      if (!PS.BUILDINGS[p.building].floors.includes(p.floor)) p.floor = PS.BUILDINGS[p.building].floors[0];
      PS.save();
    }
    else if (a === 'room') toast(PS.ROOM_BY_ID[el.dataset.room].name + ' details arrive in Stage 2');
    else if (a === 'soon') toast(el.dataset.what + ' arrive in Stage 2');
  });

  $app.addEventListener('change', e => {
    const el = e.target.closest('[data-change]');
    if (!el) return;
    if (el.dataset.change === 'floor') { S().prefs.floor = Number(el.value); PS.save(); }
    else if (el.dataset.change === 'sort') { ui.sort = el.value; render(); }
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
