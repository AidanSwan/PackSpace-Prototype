/*
 * PackSpace simulated backend.
 *
 * The real system would sit on UNR's reservation service (FR19, Level 3).
 * For the prototype everything lives in localStorage: the room dataset,
 * bookings, first-come claims, staff closures, alert watches and a demo
 * clock. Both the student app and the staff console read the same state,
 * and a `storage` event keeps open tabs in sync, which is how "live" status
 * is simulated.
 *
 * Room and booking status is always *derived* from the data and the demo
 * clock (never stored), so auto-release and the 2-hour first-come fade
 * happen on their own as time passes.
 */
(function (global) {
  'use strict';

  const KEY = 'packspace-state-v1';
  const OPEN = 8 * 60;            // buildings open 8:00 AM
  const CLOSE = 22 * 60;          // and close 10:00 PM
  const CHECKIN_MIN = 15;         // FR10: auto-release after 15 min
  const EARLY_CHECKIN_MIN = 10;   // door code accepted 10 min before start
  const FC_FADE_MIN = 120;        // FR12: claims fade after 2 hours
  const FC_REMIND_MIN = 105;      // remind 15 min before the fade
  const SOON_MIN = 30;            // "Reserved soon" window
  const MAX_DURATION = 120;       // library policy: 2 hours per booking
  const DEMO_START = 10 * 60 + 2; // demo day starts at 10:02 AM
  const DAY = 1440;

  const BUILDINGS = {
    KC: { id: 'KC', name: 'Knowledge Center', short: 'KC', floors: [2, 3, 4] },
    PSAC: { id: 'PSAC', name: 'PSAC', long: 'Pennington Student Achievement Center', short: 'PSAC', floors: [2, 3] },
  };

  // [building, number, floor, grid slot (0-8; 4 is the stairs), seats, type, whiteboard, display, outlets]
  const ROOM_ROWS = [
    ['KC', '204', 2, 0, 4, 'R', 1, 0, 4], ['KC', '206', 2, 1, 6, 'R', 1, 1, 6], ['KC', '208', 2, 2, 8, 'R', 1, 1, 8],
    ['KC', '210', 2, 3, 4, 'F', 1, 0, 2], ['KC', '212', 2, 5, 4, 'F', 1, 0, 4],
    ['KC', '214', 2, 6, 2, 'F', 0, 0, 2], ['KC', '216', 2, 7, 2, 'F', 1, 0, 2], ['KC', '218', 2, 8, 6, 'R', 1, 1, 6],
    ['KC', '302', 3, 0, 4, 'R', 1, 0, 4], ['KC', '304', 3, 1, 6, 'R', 1, 1, 4], ['KC', '306', 3, 2, 4, 'F', 1, 0, 2],
    ['KC', '308', 3, 3, 4, 'R', 0, 1, 4], ['KC', '310', 3, 5, 8, 'R', 1, 1, 8], ['KC', '312', 3, 6, 2, 'F', 0, 0, 2],
    ['KC', '314', 3, 8, 6, 'R', 1, 1, 6],
    ['KC', '402', 4, 0, 4, 'R', 1, 0, 2], ['KC', '404', 4, 1, 4, 'F', 1, 0, 2], ['KC', '406', 4, 2, 6, 'R', 1, 1, 6],
    ['KC', '408', 4, 3, 4, 'R', 1, 0, 4], ['KC', '410', 4, 6, 2, 'F', 0, 0, 2], ['KC', '412', 4, 8, 6, 'R', 0, 1, 4],
    ['PSAC', '202', 2, 0, 4, 'R', 0, 1, 2], ['PSAC', '204', 2, 1, 4, 'R', 1, 0, 4], ['PSAC', '206', 2, 2, 8, 'R', 1, 1, 8],
    ['PSAC', '208', 2, 3, 4, 'F', 1, 1, 4], ['PSAC', '210', 2, 5, 6, 'R', 1, 0, 4], ['PSAC', '212', 2, 6, 4, 'R', 0, 0, 2],
    ['PSAC', '214', 2, 8, 2, 'F', 0, 0, 2],
    ['PSAC', '307', 3, 0, 4, 'R', 1, 0, 4], ['PSAC', '309', 3, 2, 4, 'F', 1, 0, 2], ['PSAC', '311', 3, 3, 6, 'R', 0, 1, 4],
    ['PSAC', '313', 3, 5, 8, 'R', 1, 1, 8], ['PSAC', '315', 3, 6, 4, 'R', 1, 0, 2],
  ];

  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function roomCode(id) {
    let h = hash(id + ':door'), s = '';
    for (let i = 0; i < 4; i++) { s += LETTERS[h % LETTERS.length]; h = Math.floor(h / LETTERS.length) + 7919 * (i + 1); }
    return s;
  }

  const ROOMS = ROOM_ROWS.map(([b, num, floor, slot, seats, t, wb, disp, outlets]) => ({
    id: b + num,
    name: b + ' ' + num,
    building: b,
    floor, slot, seats,
    type: t === 'R' ? 'reservable' : 'firstcome',
    whiteboard: !!wb, display: !!disp, outlets,
    doorCode: roomCode(b + num),
  }));
  const ROOM_BY_ID = Object.fromEntries(ROOMS.map(r => [r.id, r]));

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  const abs = (day, min) => day * DAY + min;

  // ---------- Seed data ----------

  function seed() {
    const rnd = mulberry32(420620);
    const pick = arr => arr[Math.floor(rnd() * arr.length)];
    let seq = 1;
    const st = {
      version: 1,
      clock: { anchorReal: Date.now(), anchorMin: DEMO_START, speed: 1 },
      user: null,
      prefs: {
        seenWelcome: false, building: 'KC', floor: 2, view: 'map',
        alertsOn: true, remindSoon: true, remindReleased: true,
      },
      favorites: ['PSAC208', 'KC412'],
      bookings: [],
      claims: {},
      closures: [],
      watches: [],
      notifications: [],
      nextActivity: DEMO_START + 6,
      seq: 0,
    };

    const add = (roomId, day, start, end, user, extra) => {
      const b = Object.assign({
        id: 'b' + (seq++), roomId, day, start, end, user,
        willCheckIn: true, checkedInAt: null, cancelledAt: null, cancelReason: null,
        code: 'PS-' + Array.from({ length: 4 }, () => pick('ABCDEFGHJKMNPQRSTUVWXYZ23456789'.split(''))).join(''),
        notified: {},
      }, extra || {});
      st.bookings.push(b);
      return b;
    };

    // Carlos's own bookings (the persona from the P2 scenarios).
    add('KC412', 1, 14 * 60, 15 * 60 + 30, 'me');
    add('PSAC204', -1, 13 * 60, 14 * 60, 'me', { checkedInAt: abs(-1, 13 * 60 + 4) });
    add('KC304', -2, 16 * 60, 17 * 60, 'me', { willCheckIn: false });
    add('KC206', -4, 11 * 60, 12 * 60 + 30, 'me', { cancelledAt: abs(-5, 20 * 60) });
    add('PSAC311', -6, 9 * 60, 10 * 60 + 30, 'me', { checkedInAt: abs(-6, 9 * 60 + 2) });

    // Hand-placed bookings so the opening screens match the P3 mockups.
    const fixed = {
      PSAC204: [[8 * 60 + 30, 9 * 60 + 30], [11 * 60 + 30, 13 * 60 + 30], [15 * 60, 16 * 60]],
      KC208: [[10 * 60 + 30, 12 * 60]],
      KC206: [[9 * 60 + 30, 11 * 60]],
      KC204: [[11 * 60, 12 * 60]],
      KC412: [[9 * 60, 11 * 60 + 30]],
      KC314: [[9 * 60 + 50, 11 * 60 + 30, false]],   // never checked in: auto-releases at 10:05
      KC310: [[10 * 60 + 15, 11 * 60 + 45, false]],  // auto-releases at 10:30
      PSAC311: [[14 * 60 + 30, 16 * 60]],
      PSAC206: [[9 * 60, 10 * 60 + 45]],
      PSAC210: [[10 * 60 + 20, 11 * 60 + 20]],
    };
    for (const [roomId, list] of Object.entries(fixed)) {
      for (const [s, e, will] of list) add(roomId, 0, s, e, 'other', { willCheckIn: will !== false });
    }

    // Random fill for the rest of today and the next two days.
    const busy = (roomId, day, s, e) => st.bookings.some(b => b.roomId === roomId && b.day === day && b.start < e && s < b.end);
    for (const r of ROOMS) {
      if (r.type !== 'reservable') continue;
      for (let day = 0; day <= 2; day++) {
        let t = OPEN + pick([0, 0, 30, 60]);
        if (day === 0 && fixed[r.id]) t = 16 * 60 + 30; // keep the hand-placed morning intact
        if (day === 0 && r.id === 'KC218') t = 17 * 60;  // closed for display repair until 5 PM
        while (t < CLOSE) {
          t += pick([0, 15, 30, 45, 60, 90, 120, 150]);
          const dur = pick([30, 60, 60, 90, 120]);
          if (t + dur > CLOSE) break;
          if (!busy(r.id, day, t, t + dur) && rnd() < (day === 0 ? 0.8 : 0.6)) {
            add(r.id, day, t, t + dur, 'other', { willCheckIn: rnd() < 0.85 });
          }
          t += dur;
        }
      }
    }

    // First-come rooms: crowd-sourced updates from other students.
    const claim = (roomId, list) => { st.claims[roomId] = list.map(([t, action, who]) => ({ t: abs(0, t), action, who: who || 'other' })); };
    claim('KC210', [[8 * 60 + 15, 'using'], [9 * 60, 'left'], [9 * 60 + 20, 'using']]);
    claim('KC212', [[7 * 60 + 40 + 30, 'using'], [8 * 60 + 51, 'left'], [9 * 60 + 5, 'using'], [9 * 60 + 50, 'left']]);
    claim('KC214', [[9 * 60 + 30, 'left']]);
    claim('KC216', [[9 * 60 + 40, 'using']]);
    claim('KC306', [[8 * 60 + 5, 'using']]);           // goes stale at 10:05 and fades to Unknown
    claim('KC404', [[8 * 60 + 40, 'using'], [9 * 60 + 15, 'left']]);
    claim('KC410', [[9 * 60 + 55, 'using']]);
    claim('PSAC208', [[8 * 60 + 30, 'using'], [9 * 60 + 50, 'left']]);
    claim('PSAC214', [[9 * 60 + 10, 'using']]);
    claim('PSAC309', [[9 * 60 + 45, 'left']]);
    // KC312 has no updates today: it shows as Unknown.

    st.closures.push({ id: 'c' + (seq++), roomId: 'KC218', from: abs(0, 8 * 60), to: abs(0, 17 * 60), reason: 'Display repair', createdAt: abs(-1, 15 * 60) });

    st.watches.push({ id: 'w' + (seq++), building: 'KC', floor: 3, roomId: null, window: { day: 0, from: 10 * 60, to: 12 * 60 }, enabled: true, firedAt: null });
    st.watches.push({ id: 'w' + (seq++), building: 'PSAC', floor: 2, roomId: 'PSAC208', window: null, enabled: false, firedAt: null });

    st.seq = seq;
    return st;
  }

  // ---------- Persistence ----------

  let state = null;
  const listeners = new Set();

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1) { state = parsed; return state; }
      }
    } catch (e) { /* storage unavailable or corrupt: fall through to a fresh seed */ }
    state = seed();
    save();
    return state;
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* private mode: keep in memory */ }
    listeners.forEach(fn => fn('local'));
  }

  function reset() {
    state = seed();
    save();
  }

  window.addEventListener('storage', e => {
    if (e.key !== KEY || !e.newValue) return;
    try { state = JSON.parse(e.newValue); } catch (err) { return; }
    listeners.forEach(fn => fn('remote'));
  });

  function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function nextId(prefix) { return prefix + (state.seq++); }

  // ---------- Demo clock ----------

  function now() {
    const c = state.clock;
    return c.anchorMin + (Date.now() - c.anchorReal) / 60000 * c.speed;
  }
  function nowMin() { return Math.floor(now()); }
  function setSpeed(speed) {
    const n = now();
    state.clock = { anchorReal: Date.now(), anchorMin: n, speed };
    save();
  }
  function jump(minutes) {
    state.clock.anchorMin += minutes;
    save();
  }

  // ---------- Derived state ----------

  function closureAt(roomId, t) {
    return state.closures.find(c => c.roomId === roomId && c.from <= t && t < c.to) || null;
  }
  function closuresOverlapping(roomId, from, to) {
    return state.closures.filter(c => c.roomId === roomId && c.from < to && from < c.to);
  }

  function isCheckedIn(b) {
    return b.user === 'me' ? b.checkedInAt != null : b.willCheckIn;
  }

  /**
   * upcoming  – in the future
   * awaiting  – started, inside the 15-minute check-in window
   * inuse     – started and checked in
   * done      – ended after being used
   * released  – nobody checked in within 15 minutes (FR10)
   * cancelled – cancelled by the student or by a staff closure
   */
  function bookingState(b, t) {
    if (t == null) t = now();
    if (b.cancelledAt != null) return 'cancelled';
    const s = abs(b.day, b.start), e = abs(b.day, b.end);
    const checked = isCheckedIn(b);
    if (b.endedAt != null && t >= b.endedAt) return 'done';
    if (t < s) return 'upcoming';
    if (checked) return t < e ? 'inuse' : 'done';
    if (t < s + CHECKIN_MIN && t < e) return 'awaiting';
    return 'released';
  }

  /** Bookings that still hold their slot (used for overlap checks and timelines). */
  function holdsSlot(b, t) {
    const st = bookingState(b, t);
    if (st === 'upcoming' || st === 'awaiting' || st === 'inuse') return true;
    return false;
  }

  function bookingEndAbs(b) {
    return b.endedAt != null ? Math.min(b.endedAt, abs(b.day, b.end)) : abs(b.day, b.end);
  }

  /** Active (slot-holding) bookings for a room on a day, sorted. */
  function roomBookings(roomId, day, t) {
    return state.bookings
      .filter(b => b.roomId === roomId && b.day === day && holdsSlotOrPast(b, t))
      .sort((a, b) => a.start - b.start);
  }
  function holdsSlotOrPast(b, t) {
    const st = bookingState(b, t);
    return st !== 'cancelled' && st !== 'released';
  }

  function lastClaim(roomId) {
    const list = state.claims[roomId];
    return list && list.length ? list[list.length - 1] : null;
  }

  /**
   * Live status for a room at time t (today).
   * Returns { status: available|soon|inuse|closed|unknown, label, short, freeUntil, ... }
   */
  function roomStatus(room, t) {
    if (t == null) t = now();
    const minute = ((t % DAY) + DAY) % DAY;
    const day = Math.floor(t / DAY);
    const closure = closureAt(room.id, t);
    if (closure) {
      return { status: 'closed', label: 'Closed · ' + closure.reason, short: 'Closed', closure, until: closure.to };
    }
    if (minute < OPEN || minute >= CLOSE) {
      return { status: 'closed', label: 'Building closed', short: 'Closed' };
    }

    if (room.type === 'firstcome') {
      const c = lastClaim(room.id);
      if (!c || t - c.t >= FC_FADE_MIN) {
        return { status: 'unknown', label: c ? 'Unknown · no update in 2 hr' : 'Unknown · no updates today', short: 'Unknown', claim: c };
      }
      if (c.action === 'left') {
        const ago = Math.max(0, Math.round(t - c.t));
        return { status: 'available', label: 'Free · ' + agoText(ago), short: 'Free · ' + agoText(ago), claim: c, since: c.t };
      }
      const who = c.who === 'me' ? 'you' : 'a student';
      const since = firstUsingSince(room.id);
      return { status: 'inuse', label: 'In use · ' + who + ', since ' + fmt(since % DAY), short: 'Since ' + fmt(since % DAY), claim: c, mine: c.who === 'me', since };
    }

    const todays = state.bookings.filter(b => b.roomId === room.id && b.day === day);
    const active = todays.find(b => {
      const st = bookingState(b, t);
      return st === 'inuse' || st === 'awaiting';
    });
    if (active) {
      const st = bookingState(active, t);
      if (st === 'awaiting') {
        return {
          status: 'soon', label: 'Reserved · check-in by ' + fmt(active.start + CHECKIN_MIN), short: 'Check in by ' + fmt(active.start + CHECKIN_MIN),
          booking: active, mine: active.user === 'me',
        };
      }
      return { status: 'inuse', label: 'In use · until ' + fmt(active.end), short: 'Until ' + fmt(active.end), booking: active, mine: active.user === 'me', until: abs(day, active.end) };
    }
    const next = todays
      .filter(b => bookingState(b, t) === 'upcoming')
      .sort((a, b) => a.start - b.start)[0];
    const nextClosure = state.closures
      .filter(c => c.roomId === room.id && c.from > t)
      .sort((a, b) => a.from - b.from)[0];
    let freeUntil = abs(day, CLOSE);
    if (next) freeUntil = Math.min(freeUntil, abs(day, next.start));
    if (nextClosure) freeUntil = Math.min(freeUntil, nextClosure.from);
    if (next && abs(day, next.start) - t <= SOON_MIN) {
      return { status: 'soon', label: 'Booked ' + fmt(next.start) + ' · free for ' + Math.max(0, Math.round(abs(day, next.start) - t)) + ' min', short: 'Booked ' + fmt(next.start), booking: next, mine: next.user === 'me', freeUntil };
    }
    const untilTxt = freeUntil >= abs(day, CLOSE) ? 'close' : fmt(freeUntil % DAY);
    return { status: 'available', label: 'Available now · free until ' + untilTxt, short: 'Free til ' + untilTxt, freeUntil };
  }

  function firstUsingSince(roomId) {
    const list = state.claims[roomId] || [];
    // walk back over consecutive using/renew updates by the same person
    let i = list.length - 1;
    const who = list[i].who;
    while (i > 0 && list[i - 1].action !== 'left' && list[i - 1].who === who) i--;
    return list[i].t;
  }

  /** Overlapping holds for a proposed booking. */
  function conflicts(roomId, day, start, end, excludeId, t) {
    const from = abs(day, start), to = abs(day, end);
    const bookings = state.bookings.filter(b => b.id !== excludeId && b.roomId === roomId && b.day === day &&
      holdsSlot(b, t) && b.start < end && start < b.end);
    const closures = closuresOverlapping(roomId, from, to);
    return { bookings, closures, any: bookings.length > 0 || closures.length > 0 };
  }

  /** The first moment after `start` at which the room stops being free. */
  function freeUntilFrom(roomId, day, start, excludeId, t) {
    let limit = CLOSE;
    for (const b of state.bookings) {
      if (b.id === excludeId || b.roomId !== roomId || b.day !== day || !holdsSlot(b, t)) continue;
      if (b.end > start && b.start < limit) limit = Math.max(start, b.start);
    }
    for (const c of state.closures) {
      if (c.roomId !== roomId) continue;
      if (c.to > abs(day, start) && c.from < abs(day, limit)) limit = Math.max(start, c.from - day * DAY);
    }
    return limit;
  }

  function myBookings() { return state.bookings.filter(b => b.user === 'me'); }

  // ---------- Mutations ----------

  function createBooking(roomId, day, start, end) {
    const t = now();
    const c = conflicts(roomId, day, start, end, null, t);
    if (c.any) return { ok: false, conflicts: c };
    const b = {
      id: nextId('b'), roomId, day, start, end, user: 'me', willCheckIn: false,
      checkedInAt: null, cancelledAt: null, cancelReason: null,
      code: 'PS-' + Array.from({ length: 4 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join(''),
      notified: {}, createdAt: t,
    };
    state.bookings.push(b);
    save();
    return { ok: true, booking: b };
  }

  function moveBooking(id, day, start, end) {
    const b = state.bookings.find(x => x.id === id);
    if (!b) return { ok: false };
    const c = conflicts(b.roomId, day, start, end, id, now());
    if (c.any) return { ok: false, conflicts: c };
    Object.assign(b, { day, start, end, notified: {} });
    save();
    return { ok: true, booking: b };
  }

  function cancelBooking(id, reason) {
    const b = state.bookings.find(x => x.id === id);
    if (!b) return;
    b.cancelledAt = now();
    b.cancelReason = reason || null;
    save();
  }

  function checkIn(id) {
    const b = state.bookings.find(x => x.id === id);
    if (!b) return;
    b.checkedInAt = now();
    save();
  }

  function endEarly(id) {
    const b = state.bookings.find(x => x.id === id);
    if (!b) return;
    b.endedAt = now();
    // the rest of the slot is released: shorten the booking so the room frees up now
    const minute = Math.ceil(b.endedAt - b.day * DAY);
    b.end = Math.max(b.start + 1, Math.min(b.end, minute));
    save();
  }

  function addClaim(roomId, action, who, renewed) {
    if (!state.claims[roomId]) state.claims[roomId] = [];
    const claim = { t: now(), action, who: who || 'me' };
    if (renewed) claim.renewed = true; // "Still here": keeps the original since-time, restarts the fade
    state.claims[roomId].push(claim);
    if (state.claims[roomId].length > 30) state.claims[roomId].splice(0, state.claims[roomId].length - 30);
    save();
  }

  /**
   * FR18: close a room for [from, to). A booking that starts before the closure and
   * keeps at least 15 minutes is cut short at the closure start; every other booking
   * in the range is cancelled. Returns both lists so the caller can notify students.
   */
  function closeRoom(roomId, from, to, reason) {
    const t = now();
    const { cancelled, shortened } = closureImpact(roomId, from, to, t);
    for (const b of cancelled) {
      b.cancelledAt = t;
      b.cancelReason = 'Room closed by staff: ' + reason;
    }
    for (const b of shortened) {
      b.originalEnd = b.end;
      b.end = from - b.day * DAY;
      b.shortenReason = 'Ends early: room closed by staff (' + reason + ')';
    }
    state.closures.push({ id: nextId('c'), roomId, from, to, reason, createdAt: t });
    save();
    return { cancelled, shortened };
  }

  function affectedByClosure(roomId, from, to, t) {
    return state.bookings.filter(b => b.roomId === roomId && holdsSlot(b, t) &&
      abs(b.day, b.start) < to && from < abs(b.day, b.end))
      .sort((a, b) => abs(a.day, a.start) - abs(b.day, b.start));
  }

  function closureImpact(roomId, from, to, t) {
    const cancelled = [], shortened = [];
    for (const b of affectedByClosure(roomId, from, to, t)) {
      if (from - abs(b.day, b.start) >= CHECKIN_MIN) shortened.push(b);
      else cancelled.push(b);
    }
    return { cancelled, shortened };
  }

  function reopen(closureId) {
    const t = now();
    const c = state.closures.find(x => x.id === closureId);
    if (!c) return;
    if (c.from > t) state.closures = state.closures.filter(x => x.id !== closureId);
    else c.to = Math.floor(t); // ends now (rounding up would keep it closed until the next minute)
    save();
  }

  // ---------- Formatting ----------

  function fmt(min) {
    min = Math.round(min);
    let h = Math.floor(min / 60) % 24, m = min % 60;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + ':' + String(m).padStart(2, '0');
  }
  function fmtA(min) {
    min = Math.round(min);
    const h = Math.floor(min / 60) % 24;
    return fmt(min) + (h < 12 ? ' AM' : ' PM');
  }
  function fmtShortHour(min) {
    const h = Math.floor(min / 60) % 24;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + (h < 12 ? 'a' : 'p');
  }
  function agoText(m) {
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    const h = Math.floor(m / 60);
    return h + ' hr ago';
  }
  function durText(m) {
    if (m < 60) return m + ' min';
    return (m / 60) + ' hr';
  }

  /** Calendar date for a demo day offset (day 0 is the real current date). */
  function dateFor(day) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + day);
    return d;
  }
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dayChip(day) {
    const d = dateFor(day);
    return (day === 0 ? 'Today · ' : '') + WD[d.getDay()] + ' ' + d.getDate();
  }
  function dayName(day) {
    if (day === 0) return 'Today';
    if (day === 1) return 'Tomorrow';
    if (day === -1) return 'Yesterday';
    const d = dateFor(day);
    if (day > 1 && day < 7) return WD_LONG[d.getDay()];
    return WD[d.getDay()] + ', ' + MONTHS[d.getMonth()] + ' ' + d.getDate();
  }
  function dateLabel(day) {
    const d = dateFor(day);
    return MONTHS[d.getMonth()] + ' ' + d.getDate();
  }

  global.PS = {
    KEY, OPEN, CLOSE, CHECKIN_MIN, EARLY_CHECKIN_MIN, FC_FADE_MIN, FC_REMIND_MIN, SOON_MIN, MAX_DURATION, DAY,
    BUILDINGS, ROOMS, ROOM_BY_ID,
    get state() { return state; },
    load, save, reset, subscribe, nextId,
    now, nowMin, setSpeed, jump,
    abs, bookingState, holdsSlot, roomBookings, roomStatus, lastClaim, conflicts, freeUntilFrom, myBookings,
    closureAt, affectedByClosure, closureImpact, bookingEndAbs,
    createBooking, moveBooking, cancelBooking, checkIn, endEarly, addClaim, closeRoom, reopen,
    fmt, fmtA, fmtShortHour, agoText, durText, dateFor, dayChip, dayName, dateLabel, WD, MONTHS,
  };
})(window);
