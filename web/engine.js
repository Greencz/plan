// The planner. Pure: no clock, no network, no storage, so the server and the phone run the very same code.
//
//   solve(plan, state, legs, nowMs)  ->  what happens on each day, what every paper needs next, which journeys to look up
//
// All times are minutes after local midnight of a date in the plan's time zone (they may run past 1440).
//
// How it thinks
//   - a visit has candidate days. One that no longer fits a day moves to its next candidate day.
//   - a paper is a chain of steps, each at a place. A visit does whatever papers have their next step there, so when
//     something slips, a later visit to the same place picks it up without any special case.
//   - a day first runs in the planned order. Only when something does not fit are other orders tried.

export const hm = s => +s.slice(0, 2) * 60 + +s.slice(3, 5);
export const T = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
export const dur = m => { m = Math.max(0, Math.round(m)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const DAY = 86400000;
export const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const dowOf = date => new Date(date + 'T12:00:00Z').getUTCDay();
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY);

const fmts = new Map();
export function local(ms, tz) {
  let f = fmts.get(tz);
  if (!f) fmts.set(tz, f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));
  const p = Object.fromEntries(f.formatToParts(ms).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute + +p.second / 60 };
}
export function toMs(date, min, tz) {
  const guess = Date.parse(date + 'T00:00:00Z') + min * 60000;
  const off = at => { const l = local(at, tz); return Date.parse(l.date + 'T00:00:00Z') + l.min * 60000 - at; };
  const once = guess - off(guess);
  return guess - off(once);
}
// minutes after midnight of `date` for a moment in time
export const minsOn = (ms, date, tz) => { const l = local(ms, tz); return l.min + daysBetween(date, l.date) * 1440; };

// ---- places
const span = s => { const [a, b, c] = s.split('-'); return [hm(a), hm(b), hm(c || b)]; };
/* When a place takes people on a date: [[from, last entry, closes], ...]. No hours written down means any time. */
export function windows(place, date) {
  const h = place && place.hours;
  if (!h) return [[0, 1439, 1439]];
  const list = h.dates && h.dates[date] ? h.dates[date] : (h.week && h.week[dowOf(date)]) || [];
  return list.map(span);
}
export const isOpenDay = (place, date) => windows(place, date).length > 0;
export const llKey = ll => ll[0].toFixed(4) + ',' + ll[1].toFixed(4);
export const legKey = (a, b, date) => `${llKey(a)}>${llKey(b)}|${date}`;
export function metres(a, b) {
  const k = Math.PI / 180, x = (b[0] - a[0]) * k * Math.cos((a[1] + b[1]) / 2 * k), y = (b[1] - a[1]) * k;
  return Math.hypot(x, y) * 6371000;
}

// the day a step is ready again: "days" counts days on which the place is open
function readyAfter(place, date, min, takes) {
  if (!takes) return { date, min };
  let d = date, left = takes.days || 0;
  for (let i = 0; left > 0 && i < 60; i++) { d = addDays(d, 1); if (isOpenDay(place, d)) left--; }
  return { date: d, min: takes.from ? hm(takes.from) : (windows(place, d)[0] || [0])[0] };
}
const before = (a, b) => a.date < b.date || (a.date === b.date && a.min <= b.min);

// ---- journeys
const sigOf = it => it.legs.filter(l => l.m !== 'walk').map(l => `${l.n}@${l.sdep}`).join('+') || 'walk';
export { sigOf };
const walkMin = it => it.legs.reduce((n, l) => n + (l.m === 'walk' ? l.arr - l.dep : 0), 0);
const changes = it => Math.max(0, it.legs.filter(l => l.m !== 'walk').length - 1);
const cancelled = it => it.legs.some(l => l.x);
const guessMin = (a, b) => { const d = metres(a, b); return Math.round(d < 900 ? d * 1.25 / 75 : 8 + d * 1.3 / 260); };

/* One journey from a to b. `by`: be there by then (leave as late as possible). `t`: do not leave before. */
export function travel(a, b, date, { t = null, by = null, lock = null, live = null, rides = null }, legs) {
  const need = { a, b, date, t, by };
  if (metres(a, b) < 40) { const at = t ?? by; return { dep: at, arr: at, legs: [], need: null, here: true }; }
  const e = legs[legKey(a, b, date)];
  const walk = e && e.walk;
  const walked = at => ({ dep: at, arr: at + walk.dur, legs: [{ m: 'walk', f: '', t: '', dep: at, arr: at + walk.dur, p: walk.p, d: walk.dist }], need });
  let its = ((e && e.its) || []).filter(i => !cancelled(i));
  if (rides && rides.length) {   // the way somebody wrote down, as long as it runs at all
    const same = its.filter(i => { const r = i.legs.filter(l => l.m !== 'walk'); return rides.every((x, n) => r[n] && r[n].m + r[n].n === x) && (t == null || i.dep >= t - .01) && (by == null || i.arr <= by); });
    if (same.length) its = same;
  }
  let best = null, bs = Infinity;
  if (lock && live != null) {   // the tram you were going to take: if it has left, you are on it; if not, only what can still be caught counts
    const ride = i => i.legs.find(l => l.m !== 'walk');
    const mine = i => ride(i) && `${ride(i).n}@${ride(i).sdep}` === lock, on = its.filter(i => mine(i) && ride(i).dep <= live).sort((x, y) => x.arr - y.arr)[0];
    if (on) return { ...on, need };
    const still = its.filter(i => mine(i) || i.dep >= live - 2);
    if (still.length) its = still;
  }
  if (by != null) {
    for (const i of its) if (i.arr <= by && (t == null || i.dep >= t)) { const s = by - i.dep + changes(i) * 4 + Math.max(0, walkMin(i) - 12) * .4; if (s < bs) { bs = s; best = i; } }
    if (walk && (t == null || by - walk.dur >= t) && walk.dur <= 45 && walk.dur + Math.max(0, walk.dur - 12) * .6 <= bs + 1) return walked(by - walk.dur);
    if (best) return { ...best, need };
    if (t == null) t = its.length ? Math.min(...its.map(i => i.dep)) : null;   // nothing arrives in time: the first one there is
  }
  if (t != null) {
    best = null; bs = Infinity;
    for (const i of its) if (i.dep >= t - .01) { const s = i.arr + changes(i) * 3 + Math.max(0, walkMin(i) - 12) * .4; if (s < bs) { bs = s; best = i; } }
    // a long walk is only an answer when the trams of that hour are known too
    if (walk && walk.dur <= (best || !its.length ? 60 : 20) && t + walk.dur + Math.max(0, walk.dur - 12) * .6 <= bs) return walked(t);
    // the timetable we hold may simply not reach this far yet: then say so rather than wait for a tram an hour away
    if (best && best.dep - t <= 45) return { ...best, need };
  }
  const known = its.length ? its.map(i => i.arr - i.dep).sort((x, y) => x - y)[its.length >> 1] : null;
  const len = known ?? (walk ? Math.min(walk.dur, guessMin(a, b)) : guessMin(a, b));
  const dep = t ?? by - len;
  return { dep, arr: dep + len, legs: [], est: true, need };
}

// every order of a day's visits, except that two visits to the same place keep their own order
const permute = function* (list, fixed = []) {
  if (!list.length) { yield fixed; return; }
  for (let i = 0; i < list.length; i++) {
    if (list.slice(0, i).some(v => v.at === list[i].at)) continue;
    yield* permute([...list.slice(0, i), ...list.slice(i + 1)], [...fixed, list[i]]);
  }
};

export const choiceOf = (plan, state, k) => (state.opt && state.opt[k]) || null;
/* every way the open questions could still go, one assignment each */
export function variants(plan, state) {
  let out = [{}];
  for (const o of plan.options || []) {
    const picked = choiceOf(plan, state, o.id), ids = picked ? [picked] : o.choices.map(c => c.id);
    out = out.flatMap(v => ids.map(id => ({ ...v, [o.id]: id })));
  }
  return out;
}

/* Does something belong to this choice? { trip: 'a' } or { trip: ['a', 'b'] } */
const fits = (opt, O) => !opt || Object.entries(opt).every(([k, c]) => (Array.isArray(c) ? c.includes(O[k]) : O[k] === c));
/* `alt` holds other words or values for some choices: [{ opt, ...what differs }] */
function altOf(x, O) { if (!x.alt) return x; const { alt, ...own } = x, { opt, ...other } = alt.find(a => fits(a.opt, O)) || {}; return { ...own, ...other }; }
/* The plan as it reads under one set of choices */
export function resolve(plan, O) {
  const each = k => (plan[k] || []).filter(x => k === 'options' || fits(x.opt, O)).map(x => altOf(x, O));
  return { ...altOf(plan, O), visits: each('visits'), trips: each('trips'), days: each('days'), papers: each('papers'), options: each('options') };
}

export function placesOf(plan, state) {
  const P = { ...plan.places };
  const s = state.stays && state.stay && state.stays[state.stay];
  if (s && s.ll && P.stay) P.stay = { ...P.stay, ll: s.ll, n: 'Your place', a: s.name || P.stay.a, guess: false };
  return P;
}

export function solve(plan, state = {}, legs = {}, nowMs = null, { opt = null, sim = {} } = {}) {
  const tz = plan.tz || 'Europe/Prague', now = nowMs == null ? null : local(nowMs, tz);
  const O = opt || variants(plan, state)[0];
  plan = resolve(plan, O);
  const P = placesOf(plan, state), vs = state.visits || {}, visits = plan.visits;
  const index = new Map(visits.map((v, i) => [v.id, v.order ?? i]));
  const papers = plan.papers || [], stepName = (p, i) => `${p.id}.${i}`;
  const isPast = date => now && date < now.date, isToday = date => now && date === now.date;

  // where each paper stands: the steps ticked off, then whatever the visits below do
  const start = {};
  for (const p of papers) {
    const got = state.steps || {}, hist = [];
    let i = 0, ready = null;
    while (i < p.steps.length && got[stepName(p, i)]) {
      const g = got[stepName(p, i)], s = p.steps[i];
      hist.push({ i, done: true, date: g.d, min: g.t, v: g.v || null });
      ready = g.d ? readyAfter(P[s.at], g.d, g.t || 0, s.takes) : null;
      i++;
    }
    const over = state.ready && state.ready[stepName(p, i)];
    if (over) ready = { date: over.slice(0, 10), min: hm(over.slice(11)) };
    start[p.id] = { i, ready, hist, off: !!(state.dropped && state.dropped[p.id]) };
  }
  const clone = ps => Object.fromEntries(Object.entries(ps).map(([k, v]) => [k, { ...v, hist: v.hist.slice() }]));
  // papers whose next step is at this place, with the moment they are ready for it
  const waitingAt = (v, ps) => papers.filter(p => !ps[p.id].off && ps[p.id].i < p.steps.length).flatMap(p => {
    const s = p.steps[ps[p.id].i];
    return s.at === v.at && (!s.only || s.only.includes(v.id)) && (!v.does || !s.k || v.does.includes(s.k)) ? [{ p, i: ps[p.id].i, ready: ps[p.id].ready }] : [];
  });

  const base = plan.base || 'stay';
  function simDay(date, order, ps0, begin, assumeLeft) {
    const ps = clone(ps0), items = [];
    let pos = begin.pos, t = begin.t, score = 0, prevBy = null;
    for (const v of order) {
      const pl = P[v.at], st = vs[v.id] || {}, it = { id: v.id, v, date, place: v.at, by: v.by || null, call: v.call || false, work: [] };
      items.push(it);
      if (st.done != null && st.d === date) {
        it.st = 'done'; it.end = st.done; it.start = st.arr != null ? st.arr : Math.max(0, st.done - (v.dur || 30));
        it.work = papers.flatMap(p => p.steps.flatMap((s, i) => { const g = (state.steps || {})[stepName(p, i)]; return g && g.v === v.id ? [{ p: p.id, i }] : []; }));
        if (!v.by && !v.call) { pos = v.at; t = st.done; }
        continue;
      }
      // papers ticked as collected today: that is where you are now
      for (const p of isToday(date) ? papers : []) p.steps.forEach((s, i) => { const g = (state.steps || {})[stepName(p, i)]; if (s.k === 'out' && g && !g.v && g.d === date && g.t > (t ?? 0)) { pos = s.at; t = g.t; } });
      const twin = v.spare && items.find(i => i !== it && i.place === v.at && !i.v.spare);
      const all = v.call || (twin && !['ok', 'tight', 'done'].includes(twin.st)) ? [] : waitingAt(v, ps),   // a second round needs a first one
         wins = v.call === 'mail' ? [[0, 1439]] : windows(pl, date);   // an email needs no opening hours
      const last = wins.length ? wins[wins.length - 1][1] : -1;
      const today = all.filter(c => !c.ready || c.ready.date < date || (c.ready.date === date && c.ready.min <= last));
      if (!v.ask && !v.always && !v.call && papers.length && !today.length) {
        // nothing to bring. "notready" when something will be, later on
        it.st = all.length && all.some(c => c.ready && c.ready.date > date) ? 'notready' : 'nothing';
        it.waits = all.map(c => ({ p: c.p.id, i: c.i, ready: c.ready }));
        if (wins.length && all.some(c => c.ready && c.ready.date === date)) { it.st = 'missed'; it.why = 'late'; it.cut = last; }   // the papers get free only after closing time
        continue;
      }
      if (!wins.length) { it.st = 'missed'; it.why = 'closed'; it.lost = today.length; continue; }
      const from = Math.max(v.from ? hm(v.from) : v.call === 'mail' || (!pl.hours && t == null) ? 540 : 0, ...today.filter(c => c.ready && c.ready.date === date).map(c => c.ready.min));
      const q = (sim.queue && sim.queue[v.id]) || 0, late = (sim.late && sim.late[v.id]) || 0;
      if (v.call) {   // a phone call: a time, no journey, and nothing changes hands
        const w = wins.find(w => Math.max(w[0], from, isToday(date) ? now.min : 0) <= w[1]);
        if (!w) { it.st = 'missed'; it.why = 'late'; continue; }
        it.start = Math.max(w[0], from, v.at_time ? hm(v.at_time) : 0); it.end = it.start + (v.dur || 10); it.cut = w[1]; it.slack = w[1] - it.start; it.st = 'ok';
      } else if (v.by) {   // somebody else goes: a time, no journey
        const w = wins.find(w => Math.max(w[0], from, v.at_time ? hm(v.at_time) : 0) <= w[1]);
        if (!w) { it.st = 'missed'; it.why = 'late'; continue; }
        it.start = Math.max(w[0], from, v.at_time ? hm(v.at_time) : 0, prevBy || 0); it.end = it.start + (v.dur || 30); prevBy = it.end; it.cut = w[1]; it.slack = w[1] - it.start; it.st = 'ok';
      } else {
        const leave = isToday(date) && st.leave != null ? st.leave : null;
        let leg = null, w = null, k = -1;
        for (let n = 0; n < wins.length && !w; n++) {
          const target = Math.max(wins[n][0], from);
          if (target > wins[n][1]) continue;
          let a = P[pos], opts;
          if (st.here && isToday(date)) { a = { ll: st.here.ll }; opts = { t: st.here.t }; }
          else if (leave != null) opts = { t: Math.max(leave, t ?? 0) };
          else if (t == null) { opts = { by: target - (v.early ?? 10) }; if (isToday(date) && !assumeLeft) opts.t = now.min; }
          else if (target - t >= 150 && P[base] && pos !== base) { a = P[base]; opts = { by: target - (v.early ?? 10), t: t + 10 }; }   // a long gap: back to base first
          else opts = { t: t + 2 };
          if (v.guide) opts.rides = v.guide.filter(s => s.n).map(s => s.m + s.n);
          const on = state.on && state.on[v.id];
          if (on && on.d === date && isToday(date)) { opts.lock = on.k; opts.live = now.min; }
          // too late for one session: you are on your way already, so the next one starts from the same arrival
          const j = leg || travel(a.ll, pl.ll, date, opts, legs), arr = st.arr != null && st.d === date ? st.arr : j.arr + late;
          if (Math.max(arr, target) <= wins[n][1]) { leg = j; w = wins[n]; k = n; it.arr = arr; it.via ??= a === P[base] && pos !== base ? base : null; it.start = Math.max(arr, target); }
          else { leg = j; it.arr = arr; it.via = a === P[base] && pos !== base ? base : null; }
        }
        it.leg = leg; it.dep = leg ? leg.dep : null;
        if (!w) { it.st = 'missed'; it.why = 'late'; it.cut = last; it.lost = today.length; it.waits = today.map(c => ({ p: c.p.id, i: c.i })); continue; }
        it.k = k; it.cut = w[1]; it.slack = w[1] - it.start; it.wait = it.start - it.arr;
        let end = it.start + (v.dur || 30) + q;
        if (isToday(date)) {
          if (st.until != null) { end = Math.max(st.until, it.start); it.until = st.until; if (end < now.min) it.confirm = true; }
          else if (it.start <= now.min) {
            it.here = true;
            if (end < now.min) { it.confirm = true; end = Math.min(now.min, end + 30); }
          }
        } else if (isPast(date)) it.confirm = true;
        it.end = end; it.arrived = st.arr != null && st.d === date;
        it.st = it.slack < 30 && !it.arrived ? 'tight' : 'ok';
        if (it.slack < 10 && !it.arrived) score -= 6; else if (it.slack < 20 && !it.arrived) score -= 2;
        pos = v.at; t = end;
      }
      it.work = today.filter(c => !c.ready || c.ready.date < date || c.ready.min <= it.start).map(c => ({ p: c.p.id, i: c.i }));
      for (const c of it.work) {
        const p = papers.find(x => x.id === c.p), s = p.steps[c.i];
        ps[p.id].hist.push({ i: c.i, done: false, date, min: it.end, v: v.id });
        ps[p.id].i++; ps[p.id].ready = readyAfter(pl, date, it.end, s.takes);
        score += 10;
      }
      if (v.ask || v.always || !papers.length) score += 4;
    }
    return { items, ps, pos, t, score };
  }

  // ---- which day each visit is on
  const at = {}, moves = [], queue = {};
  for (const v of visits) {
    const st = vs[v.id] || {}; let d = st.done != null && st.d ? st.d : (state.pin && state.pin[v.id]) || v.days[0];
    if (v.call && st.done == null && isPast(d)) d = v.days.find(x => !isPast(x) && (v.call === 'mail' || isOpenDay(P[v.at], x))) || d;   // not sent or not called yet: still to do today
    if (state.skip && state.skip[v.id]) continue;
    at[v.id] = d; (queue[d] ||= []).push(v);
  }
  const trips = plan.trips;
  const dates = new Set([...Object.keys(queue), ...trips.map(x => x.date), ...(plan.days || []).flatMap(d => d.dates)]);
  const byDate = {}, order = [...dates].sort();
  let ps = start;
  for (let n = 0; n < order.length; n++) {
    const date = order[n], out = byDate[date] = { date, items: [], trips: [] };
    // a train that brings you here in the morning comes before the visits
    let begin = { pos: P[base] ? base : (queue[date] && queue[date][0] ? queue[date][0].at : null), t: null };
    for (const x of trips.filter(x => x.date === date && x.kind === 'in')) {
      const tr = pickTrip(x, date, null); out.trips.push(tr);
      if (queue[date] && queue[date].some(v => !v.by && !v.call)) begin = { pos: x.to, t: tr.pick ? tr.pick.arr : null };
    }
    const list = (queue[date] || []).slice().sort((a, b) => index.get(a.id) - index.get(b.id));
    const done = list.filter(v => (vs[v.id] || {}).done != null).sort((a, b) => vs[a.id].done - vs[b.id].done);
    const open = list.filter(v => !done.includes(v));
    let best = simDay(date, [...done, ...open], ps, begin, true);
    const lost = r => r.items.some(i => i.st === 'missed' && !i.v.spare);
    if (lost(best) && open.length > 1 && open.length <= 7 && !isPast(date)) {
      // what is already under way today stays where it is; the rest may swap
      const going = isToday(date) ? best.items.filter(i => open.includes(i.v) && (i.arrived || (i.dep != null && i.dep <= now.min && i.st !== 'missed') || (vs[i.id] || {}).leave != null)).map(i => i.v) : [];
      const free = open.filter(v => !going.includes(v));
      const rank = o => { let c = 0; for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++) if (index.get(o[i].id) > index.get(o[j].id)) c++; return c; };
      let key = [best.score, 0, -(best.t || 0)];
      for (const o of permute(free)) {
        const r = simDay(date, [...done, ...going, ...o], ps, begin, going.length > 0);
        const k = [r.score, -rank(o), -(r.t || 0)];
        if (k[0] > key[0] || (k[0] === key[0] && (k[1] > key[1] || (k[1] === key[1] && k[2] > key[2])))) { best = r; key = k; }
      }
    }
    out.items = best.items; ps = best.ps;
    for (const it of best.items) {
      // nothing to bring today because an earlier stop slipped: go along to the next day too
      if (it.st === 'nothing' && !it.v.spare && it.v.days.some(d => d > date) && papers.some(p => !ps[p.id].off && p.steps.some((s, i) => i > ps[p.id].i && s.at === it.v.at && (!s.only || s.only.includes(it.id)) && (!it.v.does || !s.k || it.v.does.includes(s.k))))) { it.st = 'missed'; it.why = 'before'; }
      if (it.st !== 'missed' && it.st !== 'notready') continue;
      if (it.v.spare && it.st === 'missed') { it.st = 'nothing'; continue; }
      if (state.pin && state.pin[it.id] === date) { it.pinned = true; continue; }   // "keep it here": show that it does not fit, do not move it
      const next = it.v.days.find(d => d > date && isOpenDay(P[it.v.at], d));
      if (next) {
        it.to = next; it.moved = true; at[it.id] = next; (queue[next] ||= []).push(it.v);
        moves.push({ id: it.id, from: date, to: next, why: it.st === 'notready' ? 'notready' : it.why });
        if (!dates.has(next)) { dates.add(next); order.push(next); order.sort(); }
      }
    }
    out.end = best.t; out.pos = best.pos;
    // the train home leaves from wherever the day ends, on the last of its days that still has a visit
    for (const x of trips.filter(x => x.kind === 'home')) {
      const mine = d => (queue[d] || []).some(v => !v.by && !v.call && !(state.skip && state.skip[v.id]));
      const goes = [...(x.dates || [x.date])].reverse().find(mine) || x.date;
      if (goes !== date) continue;
      const need = best.t == null ? null : { from: best.pos, t: best.t };
      out.trips.push(pickTrip(x, date, need));
    }
    for (const x of trips.filter(x => x.date === date && x.kind !== 'in' && x.kind !== 'home')) out.trips.push(pickTrip(x, date, null));
  }

  function pickTrip(x, date, from) {
    const a = P[x.from], b = P[x.to], e = legs[legKey(a.ll, b.ll, date)], all = ((e && e.its) || []).slice().sort((p, q) => p.dep - q.dep);
    const want = (state.trips && state.trips[x.id]) || x.pick || null, buffer = x.buffer ?? 12;
    let leg = null, free = 0;
    if (from && from.from && P[from.from]) { leg = travel(P[from.from].ll, a.ll, date, { t: from.t + 2 }, legs); free = leg.arr + buffer; }
    const opts = all.map(i => { const l = i.legs.find(l => l.m !== 'walk') || i.legs[0]; return { ...i, dep: l.dep, arr: i.legs.filter(l => l.m !== 'walk').at(-1)?.arr ?? i.arr, sdep: l.sdep ?? l.dep, sarr: i.legs.filter(l => l.m !== 'walk').at(-1)?.sarr ?? i.arr, n: l.n, op: l.op || '', x: cancelled(i), ok: !cancelled(i) && l.dep >= free, rt: l.rt }; });
    const wanted = want && opts.find(o => T(o.sdep) === want), pick = wanted && wanted.ok ? wanted : opts.find(o => o.ok && (!wanted || o.sdep > wanted.sdep)) || (wanted ? null : opts.find(o => o.ok)) || null;
    return { trip: x, id: x.id, date, opts, want, wanted: wanted || null, pick, changed: !!(pick && want && T(pick.sdep) !== want), lost: !!(opts.length && !pick), leg, need: { a: a.ll, b: b.ll, date, t: null, by: null, rail: true, from: x.after || null } };
  }

  // ---- what each visit that fell out leaves to a later one
  const flat = Object.values(byDate).flatMap(d => d.items);
  const doing = flat.filter(i => i.work.length && i.st !== 'missed');
  for (const it of flat) {
    if (it.to || !(it.st === 'missed' || it.st === 'notready')) continue;
    const later = doing.find(o => o.id !== it.id && o.place === it.place && o.date >= it.date && (it.waits || []).some(w => o.work.some(x => x.p === w.p && x.i === w.i)));
    if (later) it.then = { id: later.id, date: later.date, start: later.start };
  }
  const outPapers = papers.map(p => {
    const s = ps[p.id], from = start[p.id];
    return { id: p.id, p, off: s.off, at: from.i, steps: p.steps.map((x, i) => { const h = s.hist.find(h => h.i === i); return { ...x, i, done: !!(h && h.done), date: h ? h.date : null, min: h ? h.min : null, v: h ? h.v : null, confirm: !!(h && !h.done && h.v && flat.some(f => f.id === h.v && f.date === h.date && f.confirm)) }; }), complete: s.i >= p.steps.length };
  });
  const days = Object.values(byDate).sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const d of days) d.shown = d.items.filter(i => i.st !== 'nothing' && !(i.st === 'notready' && !i.to && !(state.pin && state.pin[i.id])));
  return { days, papers: outPapers, moves, places: P, opt: O, now, plan };
}

/* The one thing to do next, for the top of the screen and for reminders. */
export function nextUp(S) {
  if (!S.now) return null;
  const { date, min } = S.now, d = S.days.find(x => x.date === date);
  if (!d) return null;
  for (const it of d.items) {
    if (it.by || it.st === 'done' || it.st === 'nothing' || it.st === 'missed' || it.st === 'notready') continue;
    if (it.call) {   // until the line closes, unless it is time to go somewhere
      if (min <= it.cut && !d.items.some(x => !x.by && !x.call && ['ok', 'tight'].includes(x.st) && x.end > min && x.dep - min <= 20)) return { it, phase: 'call', in: it.start - min };
      continue;
    }
    if (min < it.dep) return { it, phase: 'before', in: it.dep - min };
    if (!it.arrived && min < it.arr) return { it, phase: 'going', in: it.arr - min };
    return { it, phase: it.confirm ? 'confirm' : 'there', in: it.end - min };
  }
  const tr = d.trips.find(x => x.pick && x.pick.arr > min);
  if (!tr) return null;
  if (tr.leg && !tr.leg.here && min < tr.leg.dep) return { tr, phase: 'before', in: tr.leg.dep - min };
  return { tr, phase: min < tr.pick.dep ? 'train' : 'aboard', in: (min < tr.pick.dep ? tr.pick.dep : tr.pick.arr) - min };
}

/* How a day looks in one line. */
export function verdict(S, dates) {
  const ds = S.days.filter(d => dates.includes(d.date)), its = ds.flatMap(d => d.items), P = S.places;
  const miss = its.find(i => i.st === 'missed' && i.why !== 'before') || its.find(i => i.st === 'missed'), nr = its.find(i => i.st === 'notready' && i.to), tr = ds.flatMap(d => d.trips).find(t => t.lost || t.changed), tight = its.find(i => i.st === 'tight');
  if (miss) return { c: 'bad', t: miss.why === 'closed' ? `${P[miss.place].n} is closed that day` : `${P[miss.place].n} does not fit any more`, it: miss };
  if (nr) return { c: 'warn', t: `${P[nr.place].n} is not ready yet`, it: nr };
  if (tr && tr.lost) return { c: 'bad', t: 'No train left that you can reach', tr };
  if (tight) return { c: 'warn', t: `Tight at ${P[tight.place].n}`, it: tight };
  if (tr) return { c: 'warn', t: `${tr.want && T(tr.pick.sdep) < tr.want ? 'Earlier' : 'Later'} train: ${T(tr.pick.dep)}`, tr };
  const late = its.filter(i => i.leg && i.st !== 'done').flatMap(i => i.leg.legs).find(l => l.rt && l.dep - l.sdep >= 3);
  if (late) return { c: 'warn', t: `${late.n} runs ${Math.round(late.dep - late.sdep)} min late, still fits` };
  return its.length ? { c: 'ok', t: its.every(i => i.st === 'done') ? 'All done' : 'Everything fits' } : { c: '', t: '' };
}

/* The journeys this solution rests on, for the server to look up and keep fresh. */
export function needs(S) {
  const out = [];
  for (const d of S.days) {
    for (const it of d.items) if (it.leg && it.leg.need && it.st !== 'done' && !it.arrived) out.push({ ...it.leg.need, dep: it.dep, arr: it.arr, est: !!it.leg.est, trips: it.leg.legs.filter(l => l.trip).map(l => l.trip), board: (it.leg.legs.find(l => l.trip) || {}).dep ?? null, v: it.id });
    for (const x of d.trips) {
      out.push({ ...x.need, dep: x.pick ? x.pick.dep : null, arr: x.pick ? x.pick.arr : null, est: !x.opts.length, trips: x.pick ? x.pick.legs.filter(l => l.trip).map(l => l.trip) : [], board: x.pick ? x.pick.dep : null, trip: x.id });
      if (x.leg && x.leg.need) out.push({ ...x.leg.need, dep: x.leg.dep, arr: x.leg.arr, est: !!x.leg.est, trips: [], trip: x.id });
    }
  }
  return out;
}

/* A small picture of a solution, kept to notice what changed later. */
export function snapshot(S) {
  const v = {}, t = {}, papers = {};
  for (const d of S.days) {
    for (const i of d.items) if (['ok', 'tight', 'missed', 'done'].includes(i.st)) v[i.id] = { d: i.date, s: i.st === 'missed' ? null : Math.round(i.start), dep: i.dep == null ? null : Math.round(i.dep), st: i.st === 'tight' ? 'ok' : i.st, sig: i.leg && !i.leg.est ? sigOf(i.leg) : null, to: i.to || null, then: i.then || null };
    for (const x of d.trips) if (x.opts.length) t[x.id] = { d: d.date, pick: x.pick ? T(x.pick.sdep) : null, dep: x.pick ? Math.round(x.pick.dep) : null, n: x.pick ? x.pick.n : null, late: x.wanted ? Math.round(x.wanted.dep - x.wanted.sdep) : 0, x: !!(x.wanted && x.wanted.x) };
  }
  for (const p of S.papers) papers[p.id] = p.steps.filter(s => s.date).length;
  return { v, t, papers };
}

// ---- decoding the map lines (Google polyline, precision 6)
const lines = new Map();
export function decode(s) {
  if (!s) return [];
  if (lines.has(s)) return lines.get(s);
  const out = [];
  let i = 0, la = 0, lo = 0;
  while (i < s.length) {
    const o = [];
    for (let k = 0; k < 2; k++) { let v = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; v += (b & 31) * 2 ** sh; sh += 5; } while (b >= 32); o.push(v % 2 ? -(v + 1) / 2 : v / 2); }
    la += o[0]; lo += o[1]; out.push([lo / 1e6, la / 1e6]);
  }
  if (lines.size > 600) lines.clear();
  lines.set(s, out);
  return out;
}

/* Checks a plan somebody typed or pasted, and says in words what is wrong. */
export function checkPlan(p) {
  const bad = m => { throw new Error(m); };
  if (!p || typeof p !== 'object' || Array.isArray(p)) bad('The plan must be an object.');
  if (typeof p.title !== 'string' || !p.title.trim()) bad('The plan needs a title.');
  try { new Intl.DateTimeFormat('en', { timeZone: p.tz }); } catch { bad(`Unknown time zone: ${p.tz}`); }
  if (!p.places || typeof p.places !== 'object') bad('The plan needs places.');
  const isDate = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d));
  const okSpan = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d(-([01]\d|2[0-3]):[0-5]\d)?$/.test(s) && span(s)[0] <= span(s)[1];
  for (const [k, x] of Object.entries(p.places)) {
    if (!/^[a-z0-9_-]{1,40}$/i.test(k)) bad(`Place id "${k}" may only use letters, digits, - and _.`);
    if (!x || typeof x.n !== 'string' || !x.n) bad(`Place "${k}" needs a name.`);
    if (!Array.isArray(x.ll) || x.ll.length !== 2 || !x.ll.every(Number.isFinite) || Math.abs(x.ll[0]) > 180 || Math.abs(x.ll[1]) > 85) bad(`Place "${x.n}" needs a position [longitude, latitude].`);
    for (const list of [...Object.values((x.hours && x.hours.week) || {}), ...Object.values((x.hours && x.hours.dates) || {})]) if (!Array.isArray(list) || !list.every(okSpan)) bad(`Opening hours of "${x.n}" must look like "08:00-11:45".`);
    if (x.web != null && !/^https:\/\/[^\s"<>]+$/.test(x.web)) bad(`The web page of "${x.n}" must start with https://.`);
  }
  const ids = new Set();
  if (!Array.isArray(p.visits)) bad('The plan needs a list of stops.');
  for (const v of p.visits) {
    if (!v || !/^[a-z0-9_-]{1,40}$/i.test(v.id || '')) bad('Every stop needs an id.');
    if (ids.has(v.id)) bad(`Two stops share the id "${v.id}".`);
    ids.add(v.id);
    if (!p.places[v.at]) bad(`Stop "${v.id}" points to a place that does not exist: ${v.at}`);
    if (!Array.isArray(v.days) || !v.days.length || !v.days.every(isDate)) bad(`Stop "${v.id}" needs at least one day like 2026-12-28.`);
    if (v.call === 'mail' && !(p.places[v.at].mail && v.say && v.say[0] && (v.say[0].cs || v.say[0].en))) bad(`Email "${v.id}" needs an address on its place and a text in "say".`);
    if (v.guide != null) {
      if (!Array.isArray(v.guide) || !v.guide.length) bad(`The guide of stop "${v.id}" must be a list of steps.`);
      for (const s of v.guide) if (!s || typeof s.t !== 'string' || !s.t || !(typeof s.p === 'string' && s.p ? decode(s.p).length : Array.isArray(s.ll) && s.ll.length === 2 && s.ll.every(Number.isFinite))) bad(`Every guide step of stop "${v.id}" needs a title "t" and a place on the map: "ll" or "p".`);
    }
    if (v.dur != null && !(v.dur >= 0 && v.dur <= 1440)) bad(`Stop "${v.id}" has an impossible length.`);
  }
  const asked = new Map((p.options || []).map(o => [o.id, new Set((o.choices || []).map(c => c.id))]));
  const okOpt = (opt, who) => { for (const [k, c] of Object.entries(opt || {})) for (const one of [c].flat()) if (!asked.has(k) || !asked.get(k).has(one)) bad(`${who} belongs to a choice that does not exist: ${k} ${one}`); };
  for (const [x, who] of [[p, 'The plan'], ...(p.visits || []).map(v => [v, `Stop "${v.id}"`]), ...(p.trips || []).map(t => [t, `Journey "${t.id}"`]), ...(p.days || []).map(d => [d, `Day "${d.title || d.id}"`]), ...(p.papers || []).map(x => [x, `Paper "${x.n}"`]), ...(p.options || []).map(o => [o, `Choice "${o.q}"`])]) {
    okOpt(x.opt, who);
    if (x.alt != null && !Array.isArray(x.alt)) bad(`${who}: "alt" must be a list.`);
    for (const a of x.alt || []) {
      if (!a || !a.opt) bad(`${who}: every "alt" must say which choice it is for.`);
      okOpt(a.opt, who);
      if (a.steps && (a.steps.length !== x.steps.length || a.steps.some((s, i) => s.at !== x.steps[i].at))) bad(`${who}: another choice may not change the order of its steps.`);
      if (a.at || a.days || a.id) bad(`${who}: another choice may not change its place, days or id. Make a second one instead.`);
    }
  }
  for (const x of p.papers || []) {
    if (!x.id || !x.n || !Array.isArray(x.steps)) bad('Every paper needs an id, a name and steps.');
    for (const s of x.steps) if (!p.places[s.at]) bad(`Paper "${x.n}" has a step at a place that does not exist: ${s.at}`);
  }
  for (const x of p.trips || []) if (!p.places[x.from] || !p.places[x.to] || !isDate(x.date)) bad(`Journey "${x.id}" needs two places and a date.`);
  for (const d of p.days || []) if (!Array.isArray(d.dates) || !d.dates.length || !d.dates.every(isDate)) bad('Every day needs dates.');
  return p;
}
