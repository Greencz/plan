// Everything between the files and the web: applies what people tap, keeps journeys fresh, notices when the plan
// had to change, and says so.
import crypto from 'node:crypto';
import { solve, variants, needs, nextUp, snapshot, local, legKey, llKey, T, hm, daysBetween, checkPlan, decode, metres } from '../web/engine.js';
import { merge, retime } from './transit.mjs';
import { ops, FIELDS, fail, clean } from '../web/ops.js';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const say = d => { const x = new Date(d + 'T12:00:00Z'); return `${DOW[x.getUTCDay()]} ${x.getUTCDate()} ${MON[x.getUTCMonth()]}`; };
const VEH = { metro: 'metro', tram: 'tram', bus: 'bus', train: '', ferry: 'ferry', funicular: 'funicular' };
const lineOf = l => `${VEH[l.m] || ''} ${l.n}`.trim();
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const legLine = leg => { const l = leg && leg.legs.find(l => l.m !== 'walk'); return l ? `${cap(lineOf(l))} at ${T(l.dep)} from ${l.f}` : leg && leg.legs.length ? `Walk, ${Math.round(leg.arr - leg.dep)} min` : ''; };

/* What is worth telling somebody, comparing what they were last told with how things stand now. */
export function changes(told, snap, S, today, min) {
  const out = [], next = structuredClone(told), P = S.places, items = S.days.flatMap(d => d.items), name = id => { const i = items.find(i => i.id === id); return i ? P[i.place].n : id; };
  for (const [id, b] of Object.entries(snap.v)) {
    const a = told.v[id], it = items.find(i => i.id === id && i.date === b.d);
    if (!a) {
      if (it && it.v.spare) out.push({ c: 'warn', t: `A second round at ${name(id)} is planned for ${say(b.d)}, ${T(b.s)}.` });
      next.v[id] = b; continue;
    }
    if (b.st === 'done') { next.v[id] = b; continue; }
    const soon = b.d === today, near = soon && b.dep != null && b.dep - min < 180;
    if (a.d !== b.d) {
      out.push({ c: b.st === 'missed' ? 'bad' : 'warn', t: b.st === 'missed' ? `${name(id)} no longer fits on ${say(a.d)}.` : `${name(id)} moves from ${say(a.d)} to ${say(b.d)}, ${T(b.s)}.`, undo: { op: 'pin', id, date: a.d }, move: 1 });
      next.v[id] = b;
    } else if (a.st !== 'missed' && b.st === 'missed') {
      out.push({ c: 'bad', t: `${name(id)} does not fit on ${say(b.d)} any more.${b.then ? ` The papers go there on ${say(b.then.date)} instead.` : it && it.v.miss ? ` ${it.v.miss}` : ''}`, offer: it && (it.v.offer || []).map(d => ({ n: `Go on ${say(d)}`, op: { op: 'pin', id, date: d } })) });
      next.v[id] = b;
    } else if (a.st === 'missed' && b.st !== 'missed') { out.push({ c: 'ok', t: `${name(id)} fits again: ${say(b.d)}, ${T(b.s)}.` }); next.v[id] = b; }
    else if (near && b.s != null && a.s != null && Math.abs(b.s - a.s) >= 10) { out.push({ c: 'warn', t: `${name(id)} is now at ${T(b.s)}, it was ${T(a.s)}.${it && it.leg && b.dep > min ? ` ${legLine(it.leg)}.` : ''}` }); next.v[id] = b; }
    else if (near && a.sig && b.sig && a.sig !== b.sig && a.dep != null && b.dep > min - 3) { out.push({ c: 'warn', t: `New connection to ${name(id)}: ${legLine(it.leg)}. ${b.dep <= min + 1 ? 'Leave now.' : `Leave at ${T(b.dep)}.`}` }); next.v[id] = b; }
    else if (near && a.sig && b.sig && a.sig !== b.sig && it && it.arr > min) {   // already on the way: a change does not work out
      const l = it.leg.legs.find(l => l.m !== 'walk' && l.dep >= min);
      if (l) out.push({ c: 'warn', t: `On the way to ${name(id)}: change to ${lineOf(l)} at ${T(l.dep)} from ${l.f}. You are there at ${T(it.arr)}.` });
      next.v[id] = b;
    }
    else if (near && b.dep > min && a.dep != null && Math.abs(b.dep - a.dep) >= 5) { out.push({ c: 'warn', t: `Leave for ${name(id)} at ${T(b.dep)}, not ${T(a.dep)}.` }); next.v[id] = b; }
    else if (!near) next.v[id] = b;   // far off: small changes are not news
  }
  for (const id of Object.keys(told.v)) if (!snap.v[id]) delete next.v[id];
  for (const [id, b] of Object.entries(snap.t)) {
    const a = told.t[id], tr = S.days.flatMap(d => d.trips).find(t => t.id === id), what = tr ? tr.trip.n || 'Train' : 'Train';
    if (!a) { next.t[id] = b; continue; }
    if (b.x && !a.x) out.push({ c: 'bad', t: `${what}: ${tr.wanted.n} at ${tr.want} is cancelled.${b.pick ? ` Next one: ${b.n} at ${b.pick}.` : ''}` });
    else if (a.pick !== b.pick || a.d !== b.d) out.push({ c: b.pick ? 'warn' : 'bad', t: b.pick ? `${what} is now ${b.n} on ${say(b.d)} at ${b.pick}${a.pick ? `, it was ${a.d !== b.d ? say(a.d) + ' ' : ''}${a.pick}` : ''}.` : `${what}: no train left that you can reach.` });
    else if (Math.abs(b.late - a.late) >= 5) out.push({ c: b.late >= 5 ? 'warn' : 'ok', t: b.late >= 5 ? `${b.n} runs ${b.late} min late. It leaves at ${T(b.dep)}.` : `${b.n} is back on time: ${b.pick}.` });
    else continue;
    next.t[id] = b;
  }
  for (const id of Object.keys(told.t)) if (!snap.t[id]) delete next.t[id];
  return { out, next };
}

export function createCore({ store, transit, push, now = Date.now, log = () => {} }) {
  const live = { ok: null, err: '', rt: null };
  const solved = new Map();
  const getPlan = id => { const p = store.plans.get(id); if (!p) { const e = new Error('no such plan'); e.status = 404; throw e; } return p; };
  const legsOf = id => store.cache(id).legs;
  function solutions(id) {
    const plan = getPlan(id), state = store.state(id), c = store.cache(id), key = `${plan.edited || 0}|${state.rev}|${c.rev || 0}|${Math.floor(now() / 15000)}`;
    const hit = solved.get(id);
    if (hit && hit.key === key) return hit.all;
    const all = variants(plan, state).map(opt => solve(plan, state, c.legs, now(), { opt }));
    solved.set(id, { key, all });
    return all;
  }

  function note(id, cause, lines, { quiet = false, undo = null, kind = 'change', title = '' } = {}) {
    const state = store.state(id);
    const bad = lines.some(l => l.c === 'bad');
    const a = { id: crypto.randomBytes(5).toString('hex'), t: now(), kind, cause, c: bad ? 'bad' : lines.some(l => l.c === 'warn') ? 'warn' : 'ok', title: title || (bad ? 'The plan had to change' : lines[0].c === 'ok' ? 'Good news' : 'Plan updated'), lines, undo };
    state.alerts = [...(state.alerts || []), a].slice(-60);
    const what = `${kind}: ${lines.length} line(s)`;
    if (!quiet && push) push.send(true).then(n => log(`${what}, reached ${n} phone(s)`), e => log(`${what}, not sent: ${e.message}`)); else log(what);
    return a;
  }
  /* Compares with what was last told. Returns true if there was news. */
  function check(id, cause, opts = {}) {
    const state = store.state(id), S = solutions(id)[0], snap = snapshot(S), l = S.now;
    if (!state.told) { state.told = snap; return false; }
    const { out, next } = changes(state.told, snap, S, l.date, l.min);
    state.told = next;
    if (!out.length) return false;
    const undo = opts.undo || (cause === 'live' ? (out.find(o => o.undo) || {}).undo : null) || null;
    note(id, cause, out.map(({ c, t, offer }) => ({ c, t, ...(offer && offer.length ? { offer } : {}) })), { ...opts, undo });
    return true;
  }
  function remind(id) {
    const state = store.state(id);
    if (store.settings.remind === false) return;
    const S = solutions(id)[0], n = nextUp(S);
    if (!n || !S.now) return;
    const P = S.places, seen = (state.reminded ||= {}), once = k => { if (seen[k]) return false; seen[k] = now(); return true; };
    const today = S.now.date;
    if (n.phase === 'before' && n.in <= 11 && n.in > 0) {
      const id2 = n.it ? n.it.id : n.tr.id, leg = n.it ? n.it.leg : n.tr.leg, dep = n.it ? n.it.dep : n.tr.leg.dep, to = n.it ? P[n.it.place].n : `${n.tr.pick.n} at ${T(n.tr.pick.dep)}`;
      if (leg && !leg.est && once(`leave ${id2} ${today}`)) { note(id, 'clock', [{ c: 'ok', t: `${legLine(leg)}. To ${to}.` }], { kind: 'leave', title: `Leave at ${T(dep)}` }); return true; }
    }
    if (n.phase === 'train' && n.in <= 45 && n.in > 0 && once(`train ${n.tr.id} ${today}`)) { note(id, 'clock', [{ c: 'ok', t: `${n.tr.pick.n} at ${T(n.tr.pick.dep)}${n.tr.pick.legs.find(l => l.trk) ? ', platform ' + n.tr.pick.legs.find(l => l.trk).trk : ''}, arrives ${T(n.tr.pick.arr)}.` }], { kind: 'leave', title: n.tr.trip.n || 'Your train' }); return true; }
    if (n.phase === 'call' && n.in <= 0 && n.in > -30 && once(`call ${n.it.id} ${today}`)) { const p = P[n.it.place]; note(id, 'clock', [{ c: 'ok', t: [n.it.call === 'mail' ? 'The text is ready in the app' : p.tel, n.it.v.what].filter(Boolean).join('. ') }], { kind: 'leave', title: `${n.it.call === 'mail' ? 'Email' : 'Call'}: ${p.n}` }); return true; }
    if (n.phase === 'confirm' && once(`confirm ${n.it.id} ${today}`)) { note(id, 'clock', [{ c: 'warn', t: 'Tap Done, or say how much longer it takes, and the rest of the day follows.' }], { kind: 'ask', title: `Finished at ${P[n.it.place].n}?` }); return true; }
    return false;
  }

  // ---- journeys
  const wait = n => { const d = n.until; return n.arrives < -8 ? Infinity : d <= 25 ? 60 : d <= 120 ? 300 : n.today ? 1800 : d < 2880 ? 21600 : 43200; };
  function due(id) {
    const c = store.cache(id), out = new Map(), t = now(), l = local(t, getPlan(id).tz);
    for (const S of solutions(id)) for (const n of needs(S)) {
      if (metres(n.a, n.b) > 1500000) continue;
      const k = legKey(n.a, n.b, n.date), e = c.legs[k], dd = daysBetween(l.date, n.date);
      if (dd < 0 || dd > 60) continue;
      n.until = dd * 1440 + (n.dep ?? 720) - l.min; n.arrives = dd * 1440 + (n.arr ?? 1440) - l.min; n.today = dd === 0; n.k = k;
      const want = Math.round((n.t ?? n.by ?? 0) / 10), tried = e && e.tried && e.tried[want];
      const missing = !e || (n.est && (!tried || t - tried > 600000));
      const old = e ? (t - e.at) / 1000 >= wait(n) : true;
      if (missing || old) { const p = missing ? n.until - 100000 : n.until; if (!out.has(k + want) || out.get(k + want).p > p) out.set(k + want, { ...n, p, missing }); }
    }
    return [...out.values()].sort((a, b) => a.p - b.p);
  }
  async function look(id, n) {
    const plan = getPlan(id), c = store.cache(id), l = local(now(), plan.tz), e = (c.legs[n.k] ||= { its: [], walk: null, at: 0, tried: {} });
    const nowMin = n.today ? l.min : null, want = Math.round((n.t ?? n.by ?? 0) / 10);
    let asked = null;
    const add = r => { if (r.its.length) e.its = merge(e.its, r.its, nowMin, asked); if (r.walk) e.walk = r.walk; for (const i of r.its) if (i.legs.some(l => l.rt)) live.rt = now(); };
    if (n.today && n.board != null && n.board <= l.min + 1 && n.arrives > 0 && n.trips.length) await follow(plan, e, n, l.min);
    else if (n.rail) {
      let t = n.today && n.dep != null ? Math.max(l.min - 5, n.dep - 40) : hm(n.from || '05:00');
      if (n.today && e.its.length === 0) t = Math.max(hm(n.from || '05:00'), l.min - 5);
      const pages = e.its.length && n.today ? 1 : 3;
      for (let i = 0; i < pages; i++) { const r = await transit.plan(n.a, n.b, n.date, { t, rail: true, n: 6 }, plan.tz); asked = t; add(r); const last = Math.max(0, ...r.its.map(i => i.dep)); if (!r.its.length || last >= 1260 || last <= t) break; t = last + 1; }
    } else if (n.today && n.until <= 45) { asked = Math.max(l.min - 1, Math.min(n.dep, n.t ?? n.dep) - 8); add(await transit.plan(n.a, n.b, n.date, { t: asked }, plan.tz)); }
    else add(await transit.plan(n.a, n.b, n.date, { t: n.by != null ? null : n.t, by: n.by }, plan.tz));
    e.at = now(); e.tried = { ...(e.tried || {}), [want]: now() };
  }
  /* You are on the way: ask where these very trams and trains are, and patch the journey. */
  async function follow(plan, e, n, min) {
    const it = e.its.find(i => i.legs.some(l => l.trip && n.trips.includes(l.trip)) && Math.abs(i.dep - n.dep) < 90 && n.trips.every(t => i.legs.some(l => l.trip === t)));
    if (!it) return;
    for (let i = 0; i < it.legs.length; i++) {
      const l = it.legs[i];
      if (!l.trip || l.arr < min - 2) continue;
      const r = await transit.trip(l.trip, n.date, plan.tz);
      if (!r) continue;
      const a = r.stops.find(s => s.n === l.f), b = r.stops.findLast(s => s.n === l.t);
      if (a && a.dep != null) { l.dep = a.dep; if (a.trk && l.m === 'train') l.trk = a.trk; }
      if (b && b.arr != null) l.arr = b.arr;
      if (r.rt) { l.rt = 1; live.rt = now(); }
      if (r.x || (a && a.x) || (b && b.x)) l.x = 1;
      const nx = it.legs.findIndex((x, k) => k > i && x.m !== 'walk');
      const walk = it.legs.slice(i + 1, nx < 0 ? undefined : nx).reduce((s, w) => s + (w.arr - w.dep), 0);
      if (nx > 0 && l.arr + Math.max(0, walk - 1) > it.legs[nx].dep) {   // the change is missed: find another way from there
        const from = decode(l.p).at(-1);
        if (from) { const p = await transit.plan(from, n.b, n.date, { t: l.arr + 1 }, plan.tz), best = p.its.filter(x => !x.legs.some(q => q.x)).sort((x, y) => x.arr - y.arr)[0]; if (best) { const rest = best.legs.slice(); if (rest[0] && rest[0].m === 'walk') rest[0] = { ...rest[0], f: l.t }; it.legs = [...it.legs.slice(0, i + 1), ...rest]; } }
        break;
      }
      if (nx < 0) { let t = l.arr; for (const w of it.legs.slice(i + 1)) { const d = w.arr - w.dep; w.dep = t; w.arr = t += d; } }
      if (l.dep > min + 15) break;
    }
    it.arr = it.legs.at(-1).arr;
    e.its = e.its.flatMap(i => i === it ? [i] : retime([i], it.legs));
  }

  // ---- how long from a flat to each office, from tables fetched once
  async function reach(id, ll) {
    const plan = getPlan(id), s = plan.stay, out = {};
    if (!s || !s.offices) return out;
    const day = (plan.visits[0] && plan.visits[0].days[0]) || s.from, c = store.cache('_reach');
    for (const o of s.offices) {
      const P = plan.places[o]; if (!P) continue;
      const k = llKey(P.ll);
      if (!c[k]) { c[k] = await transit.reach(P.ll, day, 540, plan.tz); store.saveCache('_reach'); }
      let best = metres(ll, P.ll) * 1.3 / 75;
      for (const [x, y, d] of c[k]) { const m = metres(ll, [x, y]); if (m < 800) best = Math.min(best, d + m * 1.3 / 75); }
      out[o] = best > 90 ? null : Math.round(best);
    }
    return out;
  }

  let timer = null, busy = false, again = false;
  async function tick(limit = 8) {
    if (busy) { again = true; return; }
    busy = true;
    try {
      for (const id of store.plans.keys()) {
        let n = 0, dirty = false;
        for (let round = 0; round < 3 && n < limit; round++) {
          const list = due(id);
          if (!list.length) break;
          for (const x of list.slice(0, limit - n)) {
            n++;
            try { await look(id, x); live.ok = now(); live.err = ''; dirty = true; const c = store.cache(id); c.rev = (c.rev || 0) + 1; } catch (e) { live.err = e.message; const e2 = store.cache(id).legs[x.k]; if (e2) { e2.at = Math.max(e2.at, now() - Math.max(0, wait(x) - 120) * 1000); e2.tried = { ...(e2.tried || {}), [Math.round((x.t ?? x.by ?? 0) / 10)]: now() }; } round = 9; break; }
          }
        }
        if (dirty) { trim(id); store.saveCache(id); }
        intend(id);
        const st = store.state(id), news = check(id, 'live'), rung = remind(id);
        if (news || rung) st.rev++;
        if (news || rung || dirty || !st.saved) { st.saved = 1; store.saveState(id); }
      }
    } catch (e) { log('tick', e.stack || e.message); } finally { busy = false; }
    if (again) { again = false; setTimeout(tick, 200).unref(); }
  }
  /* Remembers which tram or train you are about to take, so that once it has left the plan stays with it. */
  function intend(id) {
    const st = store.state(id), n = nextUp(solutions(id)[0]);
    if (!n || !n.it || !n.it.leg || n.it.leg.est || !['before', 'going'].includes(n.phase)) return;
    const l = n.it.leg.legs.find(l => l.m !== 'walk'), k = l ? `${l.n}@${l.sdep}` : null, cur = (st.on ||= {})[n.it.id];
    if (k ? !cur || cur.k !== k || cur.d !== n.it.date : cur) { if (k) st.on[n.it.id] = { d: n.it.date, k }; else delete st.on[n.it.id]; st.rev++; st.saved = 0; }
  }
  function trim(id) {
    const c = store.cache(id), l = local(now(), getPlan(id).tz), keys = Object.keys(c.legs);
    for (const k of keys) if (daysBetween(k.slice(-10), l.date) > 3) delete c.legs[k];
    const left = Object.entries(c.legs).sort((a, b) => b[1].at - a[1].at);
    for (const [k] of left.slice(90)) delete c.legs[k];
  }

  // ---- what people tap (web/ops.js does the work, here it is told about)
  const CAUSE = { visit: o => ({ wait: 'You said it takes longer', leave: 'You leave later', here: 'You asked for a new route', done: 'You ticked a stop off', reset: 'You reopened a stop' }[o.do] || ''), pin: () => 'You moved a stop', skip: () => 'You took a stop out', ready: () => 'Something was not ready', trip: () => 'You picked another train', opt: () => 'You made a choice', live: () => 'You chose where to stay' };
  // a tap made without signal arrives later, with the time it was made
  const ctx = o => ({ now: Number.isFinite(o.at) && o.at <= now() && now() - o.at < 36 * 3600000 ? o.at : now(), rnd: () => crypto.randomBytes(4).toString('hex') });
  function apply(id, o) {
    const plan = getPlan(id), st = store.state(id);
    if (!o || typeof o !== 'object') fail('unreadable');
    if (o.op === 'undo') {
      const a = (st.alerts || []).find(a => a.id === o.id);
      if (!a || !a.undo || a.undone) fail('That can no longer be taken back.');
      if (a.undo.back) Object.assign(st, structuredClone(a.undo.back)); else ops[a.undo.op](st, a.undo, plan, ctx({}));
      a.undone = now(); st.rev++;
      check(id, 'You took a change back', { quiet: true, title: 'Taken back' });
      store.saveState(id); poke();
      return;
    }
    if (!Object.hasOwn(ops, o.op)) fail('unknown change');
    if (FIELDS[o.op]) for (const a of st.alerts || []) if (a.undo && a.undo.back) a.undo = null;   // only the latest tap can be taken back
    const back = FIELDS[o.op] ? structuredClone(Object.fromEntries(FIELDS[o.op].map(k => [k, st[k] || {}]))) : null;
    ops[o.op](st, o, plan, ctx(o));
    st.rev++;
    if (CAUSE[o.op]) check(id, CAUSE[o.op](o), { quiet: true, undo: back ? { back } : null });
    store.saveState(id);
    if (o.op === 'stay') for (const [k, f] of Object.entries(st.stays)) if (!f.t) reach(id, f.ll).then(t => { if (store.state(id).stays[k] === f) { f.t = t; st.rev++; store.saveState(id); } }).catch(e => log('reach', e.message));
    if (CAUSE[o.op]) poke();
  }
  let pokeT = null;
  const poke = () => { clearTimeout(pokeT); pokeT = setTimeout(() => tick(8), 60); pokeT.unref?.(); };

  return {
    live, tick, poke, solutions, apply, reach, check,
    list: () => [...store.plans.values()].map(p => { const ds = [...(p.days || []).flatMap(d => d.dates), ...p.visits.flatMap(v => v.days.slice(0, 1)), ...(p.trips || []).map(t => t.date)].sort(); return { id: p.id, title: p.title, from: ds[0] || null, to: ds.at(-1) || null, stops: p.visits.length }; }).sort((a, b) => ((b.to || '') < (a.to || '') ? -1 : 1)),
    view(id, { rev, lrev, prev, reader = false } = {}) {
      const plan = getPlan(id), st = store.state(id), c = store.cache(id), out = { now: now(), rev: st.rev, lrev: c.rev || 0, prev: plan.edited || 0, live: { ...live, left: transit ? transit.left() : 0 } };
      if (String(prev) !== String(out.prev)) out.plan = plan;
      if (String(rev) !== String(st.rev)) { const { told, reminded, saved, share, ...rest } = st; out.state = { ...rest, alerts: (rest.alerts || []).map(a => ({ ...a, undo: a.undo && !a.undone ? 1 : 0 })), ...(reader ? {} : { share: share || null }) }; }
      if (String(lrev) !== String(out.lrev)) out.legs = Object.fromEntries(Object.entries(c.legs).map(([k, e]) => [k, { its: e.its, walk: e.walk, at: e.at }]));
      return out;
    },
    savePlan(id, p) { checkPlan(p); const { id: _, ...rest } = p; store.savePlan(id, { ...rest, id, edited: now() }); const st = store.state(id); delete st.told; st.rev++; store.saveState(id); poke(); },
    create(p) {
      const slug = clean(p.title, 60).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'plan';
      let id = slug; for (let i = 2; store.plans.has(id); i++) id = `${slug}-${i}`;
      this.savePlan(id, p); return id;
    },
    lastAlert() {
      let best = null; for (const id of store.plans.keys()) for (const a of store.state(id).alerts || []) if (!best || a.t > best.a.t) best = { id, a };
      return best && now() - best.a.t < 3600000 ? { title: best.a.title, body: best.a.lines.map(l => l.t).join('\n'), tag: best.a.kind === 'change' ? 'change' : best.a.kind, url: `./?plan=${best.id}` } : null;
    },
    start() { const loop = async () => { await tick(); timer = setTimeout(loop, 20000); }; loop(); },
    stop() { clearTimeout(timer); clearTimeout(pokeT); },
  };
}
