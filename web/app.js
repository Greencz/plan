// The app on the phone: holds the state, answers taps, keeps the map and the screens in step, and works without signal.
import { solve, variants, nextUp, decode, local, T, llKey, metres } from './engine.js';
import { ops } from './ops.js';
import { createMap } from './map.js';
import { stepsOf, pointsOf, isRide } from './guide.js';
import * as V from './views.js';

const $ = q => document.querySelector(q), keep = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private */ } }, del(k) { try { localStorage.removeItem(k); } catch { /* same */ } } };
const Q = new URLSearchParams(location.search);
const A = { plans: keep.get('plans', []), owner: keep.get('owner', true), plan: null, state: { visits: {} }, legs: {}, S: null, groups: [], day: null, act: 0, step: null, steps: [], list: [], tab: Q.get('tab') || 'route', size: 'peek', panel: '', sim: { queue: {}, late: {} }, preview: {}, iso: null, live: {}, offline: false, saved: null, theme: keep.get('theme', ''), push: 'none', remind: true, skew: keep.get('skew', 0), queue: keep.get('queue', []), pushKey: null };
A.now = () => Date.now() + A.skew;
let map = null, seen = {}, picked = false;
const wide = () => innerWidth >= 900;
const dark = () => (A.theme ? A.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);

// ---- talking to the server
async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('api/' + path, { method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Plan': '1' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(25000) });
  if (r.status === 401) { location.href = 'login' + (A.plan ? '?plan=' + A.plan.id : ''); throw new Error('signed out'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `The server answered ${r.status}`), { status: r.status });
  return j;
}
const lost = e => !e.status;   // no answer at all, as opposed to a "no"
function take(id, v) {
  if (A.plan && A.plan.id !== id && !v.plan) return;
  A.skew = v.now - Date.now(); keep.set('skew', Math.abs(A.skew) > 90000 ? A.skew : 0); A.live = v.live; A.offline = false; A.saved = Date.now();
  if (v.plan) A.plan = v.plan;
  if (v.state) { A.state = v.state; for (const q of A.queue) if (q.plan === id) run(q.o); }
  if (v.legs) A.legs = v.legs;
  A.live.ok ||= Math.max(0, ...Object.values(A.legs).map(e => e.at || 0)) || null;
  seen = { rev: v.rev, lrev: v.lrev, prev: v.prev };
  keep.set('plan:' + id, { plan: A.plan, state: v.state || A.state, legs: A.legs, saved: A.saved, live: v.live });
}
const run = o => { try { ops[o.op](A.state, o, A.plan, { now: o.at || A.now(), rnd: () => Math.random().toString(16).slice(2, 10) }); return true; } catch (e) { toast(e.message); return false; } };
let pulling = null;
function pull() {
  if (!A.plan && !A.want) return Promise.resolve();
  const id = A.want || A.plan.id;
  return pulling ||= (async () => {
    try {
      await flush();
      const q = A.plan && A.plan.id === id ? new URLSearchParams(seen) : '';
      const v = await api(`plan/${id}?${q}`), news = v.plan || v.state || v.legs || A.offline;
      take(id, v); A.want = null;
      if (news) refresh(); else tickOver();
    } catch (e) { if (lost(e)) { if (!A.offline) { A.offline = true; tickOver(); } } else if (e.status !== 401) toast(e.message); } finally { pulling = null; }
  })();
}
/* A tap: change it here at once, then tell the server. Without signal it waits in a list that survives closing the app. */
function tap(o) {
  if (!A.owner) return;
  o = { ...o, at: Math.round(A.now()) };
  if (!run(o)) return;
  A.queue.push({ plan: A.plan.id, o }); keep.set('queue', A.queue);
  refresh();
  pull();
}
async function flush() {
  while (A.queue.length) {
    const id = A.queue[0].plan, n = A.queue.findIndex(q => q.plan !== id), batch = n < 0 ? A.queue.slice() : A.queue.slice(0, n);
    try { await api(`plan/${id}/op`, { method: 'POST', body: batch.map(q => q.o) }); } catch (e) { if (lost(e)) throw e; if (e.status !== 404) toast(e.message); }
    A.queue.splice(0, batch.length); keep.set('queue', A.queue); seen = { ...seen, rev: -1 };
  }
}
async function loadPlans() {
  const r = await api('plans');
  A.plans = r.plans; A.owner = r.owner; A.remind = r.remind; A.pushKey = r.push && r.push.key;
  keep.set('plans', r.plans); keep.set('owner', r.owner);
}
function openPlan(id) {
  const old = keep.get('plan:' + id, null);
  A.want = id; seen = {}; A.act = 0; A.step = null; picked = false; A.panel = ''; A.iso = null; A.sim = { queue: {}, late: {} }; A.preview = {}; A.search = null;
  if (old && old.plan) { Object.assign(A, { plan: old.plan, state: old.state, legs: old.legs, saved: old.saved, live: old.live || {} }); refresh(true); }
  keep.set('last', id);
  return pull();
}

// ---- working out what to show
function think() {
  const ms = A.now(), opt = { ...variants(A.plan, A.state)[0], ...A.preview };
  A.trying = Object.values(A.sim.queue).some(Boolean) || Object.values(A.sim.late).some(Boolean);
  A.S = solve(A.plan, A.state, A.legs, ms, { opt, sim: A.sim });
  A.groups = V.groups(A.S.plan, A.S);
  const today = local(ms, A.plan.tz).date;
  if (!picked || !A.day) A.day = A.groups.find(g => g.dates.includes(today)) || A.groups.find(g => g.dates.at(-1) >= today) || A.groups.at(-1);
  else A.day = A.groups.find(g => g.id === A.day.id) || A.groups[0];
  A.isToday = !!A.day && A.day.dates.includes(today);
  A.list = A.day ? V.entries(A.S, A.day) : [];
  A.up = nextUp(A.S);
  if (!picked && A.isToday && A.up) A.act = Math.max(0, A.list.findIndex(e => (A.up.it && e.it && e.it.id === A.up.it.id) || (A.up.tr && e.tr && e.tr.id === A.up.tr.id)));
  A.act = Math.min(A.act, Math.max(0, A.list.length - 1));
  A.steps = stepsOf(A.list[A.act], A.S.places);
  if (A.step != null) A.step = A.tab === 'route' && A.steps.length ? Math.min(A.step, A.steps.length - 1) : null;
}
const TABS = () => [['route', 'Route'], ...((A.plan.papers || []).length ? [['papers', 'Papers']] : []), ...(A.plan.stay ? [['stay', 'Stay']] : []), ['delays', 'Delays'], ['more', 'More']];
const VIEW = { route: V.routeView, papers: V.papersView, stay: V.stayView, delays: V.delaysView, more: V.moreView };
const same = {};
const fillIn = (el, h) => { const s = String(h); if (same[el.id] === s && el.childElementCount) return false; same[el.id] = s; el.innerHTML = s; return true; };
function heads() {
  fillIn($('#days'), V.daysBar(A).join(''));
  const c = V.chip(A), st = $('#stat'); st.className = 'stat ' + c.c; if (st.textContent !== c.t) st.textContent = c.t; st.hidden = !c.t || A.step != null;
  const read = A.state.read || 0, news = (A.state.alerts || []).filter(a => a.t > read && !['clock', 'test'].includes(a.cause)).length;
  fillIn($('#nav'), TABS().map(([k, n]) => `<button data-tab="${k}" aria-pressed="${k === A.tab}">${V.icon(k)}${n}${k === 'delays' && news ? `<i aria-label="${news} new"></i>` : ''}</button>`).join(''));
}
function body() {
  const b = $('#body'), y = b.scrollTop, cards = $('.cards'), x = cards ? cards.scrollLeft : 0, f = document.activeElement, was = f && b.contains(f) ? JSON.stringify(f.dataset) : null;
  if (!fillIn(b, VIEW[A.tab](A))) return;
  b.scrollTop = y;
  const c = $('.cards');
  if (c) { c.scrollLeft = x; c.addEventListener('scroll', swiped, { passive: true }); }
  if (was && was !== '{}') { const e = [...b.querySelectorAll('button,input,a')].find(e => JSON.stringify(e.dataset) === was); if (e) e.focus({ preventScroll: true }); }
  if (A.tab === 'papers') V.paperLines(A, $('#dia'));
}
/* fit: also move the map to what is shown */
function refresh(fit = false) {
  if (!A.plan) return;
  if (!TABS().some(t => t[0] === A.tab)) A.tab = 'route';
  document.title = A.plan.title;
  think(); heads(); body(); measure(); draw(fit);
}
/* Time passes: only countdowns change. Never while somebody is dragging or typing. */
function tickOver() { const f = document.activeElement; if (f && f.matches('#body input:not([type=checkbox])')) return; refresh(); }

// ---- the sheet
function measure() {
  const s = $('#sheet'); if (wide()) { s.style.removeProperty('--h'); return; }
  const cards = $('.cards') || $('.guide'), full = innerHeight - $('.top').getBoundingClientRect().bottom - 84 - (parseFloat(getComputedStyle($('#nav')).paddingBottom) || 0);
  const either = $('.either'), peek = A.tab === 'route' && cards ? Math.min(innerHeight * .56, 26 + 14 + (either ? either.offsetHeight + 12 : 0) + cards.offsetHeight) : Math.round(innerHeight * .5);
  A.h = Math.round(A.size === 'full' ? Math.max(full, peek) : Math.max(170, peek));
  s.style.setProperty('--h', A.h + 'px'); document.body.style.setProperty('--sheet', A.h + 'px');
}
function size(k) { A.size = k; document.body.dataset.size = k; measure(); }
(() => {
  const g = $('#grab'), s = $('#sheet'); let y = null, h = 0, d = 0;
  g.addEventListener('pointerdown', e => { if (wide()) return; y = e.clientY; h = s.offsetHeight; d = 0; s.classList.add('drag'); g.setPointerCapture(e.pointerId); });
  g.addEventListener('pointermove', e => { if (y == null) return; d = y - e.clientY; s.style.setProperty('--h', Math.max(120, Math.min(innerHeight - 190, h + d)) + 'px'); });
  const up = () => { if (y == null) return; y = null; s.classList.remove('drag'); if (Math.abs(d) >= 6) { size(d > 0 ? 'full' : 'peek'); draw(true); } };
  g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  g.addEventListener('click', () => { if (Math.abs(d) < 6) { size(A.size === 'full' ? 'peek' : 'full'); draw(true); } d = 0; });
})();
let sw;
function swiped(e) {
  const c = e.currentTarget; clearTimeout(sw);
  sw = setTimeout(() => { if (wide() || !c.isConnected) return; const mid = c.scrollLeft + c.clientWidth / 2, i = [...c.children].findIndex(k => k.offsetLeft - c.offsetLeft + k.offsetWidth > mid); if (i >= 0 && i !== A.act) choose(i, false); }, 120);
}
function choose(i, go = true) {
  A.act = i; walk(null); picked = true; A.panel = '';
  if (A.tab !== 'route') { A.tab = 'route'; size('peek'); }
  refresh(true);
  if (go) center();
}
/* The step you are at. It is remembered, because a phone often reopens the page after you have been in the metro. */
let watching = null;
function walk(n) {
  A.step = n;
  const e = A.list[A.act]; keep.set('step', n == null || !A.plan || !e ? null : { plan: A.plan.id, date: e.date, id: e.it ? e.it.id : e.tr.id, n });
  if (n == null && watching != null) { navigator.geolocation.clearWatch(watching); watching = null; }
}
function show(n, act = A.act) {
  if (act !== A.act) choose(act, false);
  const was = A.step; picked = true; A.panel = ''; A.tab = 'route'; walk(n); size('peek'); refresh(true); $('#body').scrollTop = 0;
  if (n == null && was != null) center();
}
function resume() {
  const k = keep.get('step', null); if (!k || !A.plan || k.plan !== A.plan.id || !A.isToday) return;
  const i = A.list.findIndex(e => e.date === k.date && (e.it ? e.it.id : e.tr.id) === k.id);
  if (i >= 0 && stepsOf(A.list[i], A.S.places).length > k.n) show(k.n, i); else keep.set('step', null);
}
function center() { const c = $('.cards'), e = c && c.children[A.act]; if (e && !wide()) c.scrollTo({ left: e.offsetLeft - c.offsetLeft - 13, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }

// ---- the map
function draw(fit) {
  if (!map || !A.S) return;
  const P = A.S.places, legs = [], pins = [], stops = A.list.filter(e => e.it && !e.it.by && !e.it.call), pts = [];
  const guided = A.tab === 'route' && A.step != null, tapped = n => () => show(n), stepAt = l => A.steps.findIndex(s => s.leg === l);
  const add = (leg, on, k) => { for (const l of (leg && leg.legs) || []) { const p = decode(l.p); if (p.length < 2 || (l.m === 'walk' && l.d < 90)) continue; const [c, d] = V.lineColor(l); legs.push({ pts: p, color: c, dark: d, walk: l.m === 'walk', on, k: on ? stepAt(l) : -1 }); if (on) { pts.push(...p.filter((_, i) => i % 5 === 0 || i === p.length - 1)); if (l.m !== 'walk' && k[0] !== 't') pins.push({ id: `b${k}-${l.dep}-${l.n}`, ll: p[0], cls: 'board', html: String(V.html`<i class="${l.n === 'B' && l.m === 'metro' ? 'dk' : ''}" style="background:${c}">${l.n}</i>`), label: `Show ${l.n} on the map`, on: tapped(stepAt(l)), z: 4 }); } } };
  const way = one => A.steps.forEach((s, i) => {
    const on = !one || i === A.step, ride = isRide(s), [c, d] = V.lineColor(s);
    if (s.pts.length > 1) legs.push({ pts: s.pts, color: c, dark: d, walk: !ride, on, k: i });
    if (on) pts.push(...pointsOf(s));
    if (ride || (one && Math.abs(i - A.step) < 2)) pins.push({ id: 'g' + i, ll: s.ll, cls: `${ride ? 'board' : 'num'} go ${one && on ? 'on' : ''}`, html: String(ride ? V.html`<i class="${s.n === 'B' && s.m === 'metro' ? 'dk' : ''}" style="background:${c}">${s.n}</i>` : V.html`<i>${i + 1}</i>`), label: `Step ${i + 1}: ${s.t}`, on: tapped(i), z: one && on ? 7 : ride ? 4 : 3 });
  });
  const base = P[A.S.plan.base || 'stay'];
  if (A.tab === 'stay' && A.plan.stay) {
    for (const o of A.plan.stay.offices || []) pins.push({ id: 'o' + o, ll: P[o].ll, cls: 'dot', html: String(V.html`<i></i>${wide() ? V.html`<b>${P[o].n}</b>` : ''}`), label: P[o].n, z: 1 });
    const s = V.searchOf(A), as = V.areasOf(A);
    as.forEach((a, i) => { pins.push({ id: 'a' + a.n, ll: a.ll, cls: 'area' + (a.n === s.area || (!s.area && !i) ? ' on' : ''), html: String(V.html`<i>${a.sum ?? '…'}</i>`), label: `${a.n}, ${a.sum} minutes`, on: () => pickArea(a.n), z: a.n === s.area || (!s.area && !i) ? 4 : 3 }); pts.push(a.ll); });
    for (const x of V.staysOf(A)) { pins.push({ id: 'f' + x.id, ll: x.ll, cls: `flat ${x.mark || ''} ${A.state.stay === x.id ? 'on' : ''}`, html: String(V.html`<i>${x.price ? V.money(x.price, '') : '★'}</i><b>${x.name}</b>`), label: x.name, on: () => { const e = document.querySelector(`[data-mark][data-id="${x.id}"]`); size('full'); if (e) e.closest('.flat').scrollIntoView({ block: 'center' }); }, z: 5 }); pts.push(x.ll); }
  } else if (guided) {
    // one step stands out, the rest of the way stays visible and can be tapped
    way(true);
    const e = A.list[A.act], to = P[e.it ? e.it.place : e.tr.trip.to];
    pins.push({ id: 'end', ll: to.ll, cls: 'city', html: String(V.html`<i></i><b>${to.n}</b>`), label: to.n, z: 2 });
  } else {
    const all = A.tab !== 'route';
    A.list.forEach((e, i) => {
      const on = !all && i === A.act;
      if (on && e.it && e.it.v.guide && A.steps.length) way(false);
      else if (e.tr) { if (e.tr.pick) add(e.tr.pick, on || (all && A.list.length === 1), 't' + i); if (on && e.tr.leg) add(e.tr.leg, on, 'l' + i); for (const k of ['from', 'to']) { const p = P[e.tr.trip[k]]; if (on || A.list.length === 1) { pins.push({ id: 'c' + e.tr.trip[k], ll: p.ll, cls: 'city' + (k === 'from' ? ' up' : ''), html: String(V.html`<i></i><b>${p.n}</b>`), z: 2 }); pts.push(p.ll); } } } else add(e.it.leg, on, 'v' + i);
    });
    if (base && stops.length) { const alone = stops.every(e => metres(P[e.it.place].ll, base.ll) > 700); pins.push({ id: 'base', ll: base.ll, cls: 'dot home', html: String(V.html`<i></i>${alone ? V.html`<b>${base.guess ? 'Start' : base.n}</b>` : ''}`), label: base.n, z: 1 }); }
    const at = {};
    stops.forEach((e, n) => { const k = llKey(P[e.it.place].ll), cur = at[k], i = A.list.indexOf(e), on = !all && i === A.act; if (cur) { cur.n.push(n + 1); if (on) cur.i = i; cur.on ||= on; } else at[k] = { n: [n + 1], i, on, e }; });
    for (const [k, x] of Object.entries(at)) { const p = P[x.e.it.place]; pins.push({ id: 's' + k, ll: p.ll, cls: `stop ${x.on ? 'on' : ''} ${x.e.it.st === 'missed' ? 'missed' : x.e.it.st === 'done' ? 'fin' : ''}`, html: String(V.html`<i>${x.n.join('·')}</i>${wide() ? V.html`<b>${p.n}</b>` : ''}`), label: p.n, on: () => choose(x.i), z: x.on ? 5 : 3 }); if (x.on) pts.push(p.ll); }
    if (!pts.length) { for (const x of Object.values(at)) pts.push(P[x.e.it.place].ll); if (base && stops.length) pts.push(base.ll); }
    if (!stops.length) for (const id of new Map(A.list.filter(e => e.it).map(e => [llKey(P[e.it.place].ll), e.it.place])).values()) { pins.push({ id: 'o' + id, ll: P[id].ll, cls: 'dot', html: String(V.html`<i></i><b>${P[id].n}</b>`), label: P[id].n, z: 1 }); if (!pts.includes(P[id].ll)) pts.push(P[id].ll); }   // somebody else does the round: only show where
  }
  if (A.me) pins.push({ id: 'me', ll: A.me, cls: 'me', html: '<i></i>', z: 6 });
  map.legs(legs); map.pins(pins);
  if (!pts.length && A.plan.center) pts.push(A.plan.center);
  if (fit) { const w = wide(), t = $('.top').getBoundingClientRect(); map.fit(pts, w ? { top: 156, bottom: 60, left: 520, right: 90 } : { top: t.bottom + 46, bottom: Math.min(A.h || 280, innerHeight * .56) + 66 + 62, left: 84, right: 92 }, guided ? { max: 17.2 } : {}); }
}
function startMap() {
  const p = A.plan;
  map = createMap($('#map'), { center: p.center || Object.values(p.places)[0]?.ll || [14.42, 50.08], dark: dark(), onTap: placed, onFail: () => { $('#nomap').hidden = false; $('#zoom').hidden = true; map = null; } });
  if (!map) return;
  map.raw.on('moveend', () => { const b = map.raw.getBounds(); A.bounds = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; if (A.tab === 'stay' && V.searchOf(A).area === 'map') { const a = $('#ab'); if (a) a.href = V.airbnb(A); } });
  draw(true);
  if (p.area) setTimeout(() => map && map.keep(p.area), 6000);
  window.planMap = map;
}
function placed(ll, k) {
  if (!A.placing) { if (k != null && A.tab === 'route') show(k); return; }
  const s = A.state.stays[A.placing], id = A.placing; A.placing = null; if (s) { tap({ op: 'stay', id, url: s.url, name: s.name, price: s.price, note: s.note, ll }); toast('Pin moved'); } size('peek'); }

// ---- small things
let tt;
function toast(t, act) { const e = $('#toast'); e.innerHTML = String(V.html`<span>${t}</span>${act ? V.html`<button class="btn">${act[0]}</button>` : ''}`); e.hidden = false; if (act) e.querySelector('button').onclick = act[1]; clearTimeout(tt); tt = setTimeout(() => { e.hidden = true; }, act ? 15000 : 4200); }
async function copy(t, b) { try { await navigator.clipboard.writeText(t); const o = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = o; }, 1500); } catch { toast('Could not copy. Hold the text to select it.'); } }
function speak(t) { if (!('speechSynthesis' in window)) return toast('This browser cannot read aloud'); const u = new SpeechSynthesisUtterance(t), v = speechSynthesis.getVoices().find(v => /^cs/i.test(v.lang)); u.lang = 'cs-CZ'; if (v) u.voice = v; u.rate = .88; speechSynthesis.cancel(); speechSynthesis.speak(u); }
const where = () => new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => ok([p.coords.longitude, p.coords.latitude]), () => no(new Error('Your position is not available. Allow it for this site.')), { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 }) : no(new Error('This browser does not know where you are.')));
const pickArea = n => { search(s => { s.area = n; }); };
let st;
function search(f, later) { const s = V.searchOf(A); f(s); A.search = s; clearTimeout(st); st = setTimeout(() => { tap({ op: 'search', ...s }); }, 700); if (later) { const a = $('#ab'); if (a) a.href = V.airbnb(A); } else { refresh(); } }
const cur = () => A.list[A.act] && A.list[A.act].it;
const visit = o => { const it = cur(); if (it) { A.panel = ''; tap({ op: 'visit', id: it.id, ...o }); } };

// ---- notifications
const pushKey = () => Uint8Array.from(atob(A.pushKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
/* A subscription made with other keys (the server was set up again) can no longer be written to. */
const ours = s => { const k = s && s.options && s.options.applicationServerKey; return !!s && (!k || !A.pushKey || String(new Uint8Array(k)) === String(pushKey())); };
async function pushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { A.push = 'none'; return; }
  if (Notification.permission === 'denied') { A.push = 'denied'; return; }
  const r = await navigator.serviceWorker.getRegistration(), s = r && await r.pushManager.getSubscription();
  A.push = ours(s) && Notification.permission === 'granted' ? 'on' : 'off';
}
async function pushDo(k, b) {
  b.disabled = true;
  try {
    const r = await navigator.serviceWorker.ready;
    if (k === 'on') {
      if (await Notification.requestPermission() !== 'granted') { A.push = 'denied'; return refresh(); }
      const old = await r.pushManager.getSubscription(); if (old && !ours(old)) await old.unsubscribe();
      const s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey() });
      await api('push', { method: 'POST', body: { endpoint: s.endpoint } });
      await api('push/test', { method: 'POST', body: { plan: A.plan.id } });
    } else if (k === 'test') { const x = await api('push/test', { method: 'POST', body: { plan: A.plan.id } }); toast(x.sent ? 'Sent. It should arrive in a few seconds.' : 'No phone took the message.'); } else {
      const s = await r.pushManager.getSubscription();
      if (s) { await api('push', { method: 'DELETE', body: { endpoint: s.endpoint } }); await s.unsubscribe(); }
    }
    await pushState();
  } catch (e) { toast('Notifications did not work: ' + e.message); } finally { b.disabled = false; same.body = ''; refresh(); }
}

// ---- forms
const dlg = $('#dlg'), form = $('#form');
function open(k, id) { form.dataset.k = k; form.dataset.id = id || ''; form.innerHTML = String(V.forms[k](A, id)); if (!dlg.open) dlg.showModal(); form.scrollTop = 0; }
const val = n => (form.elements[n] ? form.elements[n].value.trim() : '');
const wrong = t => { const e = form.querySelector('.err'); if (e) { e.textContent = t; e.hidden = false; e.scrollIntoView({ block: 'nearest' }); } else toast(t); };
async function savePlan(p) { const v = await api('plan/' + p.id, { method: 'PUT', body: p }); seen = {}; take(p.id, v); await loadPlans(); same.body = ''; refresh(true); }
const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'place';
form.addEventListener('submit', async e => {
  e.preventDefault();
  const k = form.dataset.k, id = form.dataset.id, ll = val('ll') ? val('ll').split(',').map(Number) : null;
  try {
    if (k === 'stay') { tap({ op: 'stay', ...(id ? { id } : {}), url: val('url'), name: val('name'), price: val('price'), note: val('note'), ll }); }
    else if (k === 'plan') {
      if (!ll) return wrong('Search for the place where you start, and tap it in the list.');
      if (val('to') < val('from')) return wrong('The last day is before the first one.');
      const days = []; for (let d = val('from'), i = 0; d <= val('to') && i < 31; i++) { days.push({ id: 'd' + d, title: '', dates: [d] }); d = new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10); }
      const r = await api('plans', { method: 'POST', body: { v: 1, title: val('title'), tz: val('tz') || Intl.DateTimeFormat().resolvedOptions().timeZone, base: 'base', center: ll, places: { base: { n: val('place') || 'Start', ll } }, days: days.map(d => ({ ...d, title: V.day(d.dates[0]) })), papers: [], trips: [], visits: [] } });
      await loadPlans(); dlg.close(); A.tab = 'route'; await openPlan(r.id); map && map.forget(); size('peek'); refresh(true); return;
    } else if (k === 'json') { let p; try { p = JSON.parse(form.elements.json.value); } catch (x) { return wrong('This is not valid text: ' + x.message); } await savePlan({ ...p, id: A.plan.id }); }
    else if (k === 'stop') {
      if (!ll) return wrong('Search for the address and tap it in the list.');
      const p = structuredClone(A.plan), old = p.visits.find(v => v.id === id), lines = form.elements.do.value.split('\n').map(s => s.trim()).filter(Boolean);
      const v = old || { id: 'v' + Math.random().toString(36).slice(2, 8), days: [], always: true };
      let pid = v.at;
      if (!pid) { pid = slug(val('name')); for (let i = 2; p.places[pid]; i++) pid = slug(val('name')) + '-' + i; p.places[pid] = {}; v.at = pid; }
      const P = p.places[pid]; P.n = val('name'); P.ll = ll; if (val('a')) P.a = val('a');
      const d = val('day'), was = id ? V.forms && (A.state.pin && A.state.pin[id]) || (old && old.days[0]) : null;
      if (!old) v.days = [d]; else if (d !== was) v.days = [d, ...v.days.filter(x => x > d)];
      const f = form.elements.from, l = form.elements.last;
      if (f.value !== f.defaultValue || l.value !== l.defaultValue || (d !== was && f.value && !P.hours)) { P.hours ||= { dates: {} }; P.hours.dates ||= {}; if (f.value && l.value) P.hours.dates[d] = [`${f.value}-${l.value}`]; else if (!f.value && !l.value) delete P.hours.dates[d]; else return wrong('Give both times, or neither.'); if (!Object.keys(P.hours.dates).length && !P.hours.week) delete P.hours; }
      // no opening hours: a stop added for today starts from now, any other day from the morning
      if (!P.hours && (!old || (old.always && d !== was))) { const n = local(A.now(), A.plan.tz); if (n.date === d) v.from = T(Math.min(1435, Math.ceil(n.min / 5) * 5)); else delete v.from; }
      Object.assign(v, { dur: +val('dur') || 0, what: val('what'), do: lines, miss: val('miss') });
      if (!old) p.visits.push(v);
      await savePlan(p);
      if (d !== was && A.state.pin && A.state.pin[v.id]) tap({ op: 'pin', id: v.id, date: null });
    }
    dlg.close();
  } catch (x) { wrong(lost(x) ? 'No connection. Try again when you have signal.' : x.message); }
});
form.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if ('close' in d) dlg.close();
  else if (d.open) open(d.open, d.id);
  else if (d.ll) { form.elements.ll.value = d.ll; form.querySelectorAll('[data-ll]').forEach(x => x.setAttribute('aria-pressed', x === b)); }
  else if ('find' in d) lookUp();
  else if (d.found) { const f = JSON.parse(d.found); for (const [k, v] of [['ll', f.ll.join(',')], ['a', f.a ? `${f.n}, ${f.a}` : f.n], ['place', f.n], ['tz', f.tz]]) if (form.elements[k]) form.elements[k].value = v; form.querySelectorAll('.found button,[data-ll]').forEach(x => x.setAttribute('aria-pressed', x === b)); }
  else if (d.removeStay) { if (sure(b)) { tap({ op: 'unstay', id: d.removeStay }); dlg.close(); } }
  else if (d.removeStop) { if (sure(b)) { const p = structuredClone(A.plan); p.visits = p.visits.filter(v => v.id !== d.removeStop); try { await savePlan(p); dlg.close(); } catch (x) { wrong(x.message); } } }
  else if ('removePlan' in d) { if (sure(b)) { try { await api('plan/' + A.plan.id, { method: 'DELETE', body: {} }); keep.del('plan:' + A.plan.id); await loadPlans(); dlg.close(); A.plan = null; same.body = ''; await openPlan(A.plans[0].id); refresh(true); } catch (x) { wrong(x.message); } } }
});
const sure = b => { if (b.dataset.sure) return true; b.dataset.sure = 1; b.textContent = 'Tap again to remove'; return false; };
async function lookUp() {
  const q = val('q'), box = form.querySelector('.found'); if (q.length < 3) return;
  box.textContent = 'Searching';
  try { const { found } = await api('find?q=' + encodeURIComponent(q)); box.innerHTML = String(V.html`${found.map(f => V.html`<button type="button" role="option" data-found="${JSON.stringify(f)}"><b>${f.n}</b><span>${f.a}</span></button>`)}`) || 'Nothing found. Try the street and the city.'; } catch (x) { box.textContent = lost(x) ? 'No connection.' : x.message; }
}
form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.name === 'q') { e.preventDefault(); lookUp(); } });
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

// ---- taps
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || form.contains(b)) return;
  const d = b.dataset, has = k => k in d;
  if (has('way')) { if (d.way === '') show(null); else show(0, +d.way); }
  else if (has('go')) show(A.step + +d.go);
  else if (has('step')) show(+d.step);
  else if (has('nextRide')) { visit({ do: 'leave', min: 0 }); toast('Looking up the next departures'); setTimeout(pull, 2500); setTimeout(pull, 6000); }
  else if (d.day) { walk(null); A.day = A.groups.find(g => g.id === d.day); picked = true; A.act = 0; A.panel = ''; if (A.tab !== 'route' && A.tab !== 'delays') { A.tab = 'route'; size('peek'); } same.body = ''; refresh(true); $('#body').scrollTop = 0; const c = $('.cards'); if (c) c.scrollLeft = 0; if (A.isToday && A.up) { picked = false; refresh(true); center(); } }
  else if (d.tab) { walk(null); A.tab = d.tab; A.panel = ''; size(d.tab === 'papers' || d.tab === 'more' ? 'full' : 'peek'); $('#body').scrollTop = 0; same.body = ''; refresh(true); if (d.tab === 'delays' && A.owner && (A.state.alerts || []).some(a => a.t > (A.state.read || 0))) setTimeout(() => A.tab === 'delays' && tap({ op: 'read' }), 2500); }
  else if (has('card')) { const i = +d.card; if (i === A.act && !wide()) { size(A.size === 'full' ? 'peek' : 'full'); if (A.size === 'peek') $('#body').scrollTop = 0; draw(true); } else choose(i); }
  else if (has('panel')) { A.panel = A.panel === d.panel ? '' : d.panel; if (b.closest('.acts')) size('full'); refresh(); const p = $('.panel'); if (p) p.scrollIntoView({ block: 'center' }); }
  else if (d.do === 'arrive') { if (A.step != null) show(null); visit({ do: 'arrive' }); }
  else if (d.do === 'reset') visit({ do: 'reset' });
  else if (d.wait) { visit({ do: 'wait', min: +d.wait }); told(); }
  else if (d.leave) { visit({ do: 'leave', min: +d.leave }); told(); }
  else if (has('saveDone')) {
    const it = cur(), got = [...document.querySelectorAll('[data-got]')].filter(x => x.checked).map(x => x.dataset.got), no = [...document.querySelectorAll('[data-maybe]')].filter(x => !x.checked).map(x => x.dataset.maybe);
    const past = A.S.now && it.date !== A.S.now.date;
    visit({ do: 'done', got, refused: no, ...(past ? { d: it.date, t: Math.round(it.end ?? it.start ?? 720) } : {}) }); picked = false; refresh(true); center();
  } else if (d.move) { const it = cur(); A.panel = ''; tap({ op: 'pin', id: it.id, date: d.move }); follow(it.id); }
  else if (d.keep) { tap({ op: 'pin', id: d.keep, date: d.date }); }
  else if (has('skip')) { const it = cur(); A.panel = ''; tap({ op: 'skip', id: it.id, v: 1 }); toast('Taken out. You can put it back under More, Edit stops.'); }
  else if (d.ready) { const it = cur(), keys = (it.work.length ? it.work : it.waits || []).map(w => `${w.p}.${w.i}`); A.panel = ''; tap({ op: 'ready', keys, at: d.ready }); told(); }
  else if (d.trip) tap({ op: 'trip', id: d.trip, dep: d.dep });
  else if (d.preview) { A.preview[d.preview] = d.v; A.act = 0; refresh(true); }
  else if (d.opt) { A.preview = {}; A.act = 0; tap({ op: 'opt', k: d.opt, v: d.v || null }); toast(d.v ? 'Decided. You can change it here any time.' : 'Not decided yet. All choices are back.'); }
  else if (d.copy) copy(d.copy, b);
  else if (d.speak) speak(d.speak);
  else if (d.here) { b.disabled = true; try { const ll = await where(); A.me = ll; tap({ op: 'visit', id: d.here, do: 'here', ll }); toast('Looking for a route from where you are'); } catch (x) { toast(x.message); } b.disabled = false; }
  else if (d.iso) { A.iso = A.iso === d.iso ? null : d.iso; if (A.tab !== 'papers') { A.tab = 'papers'; A.iso = d.iso; size('full'); $('#body').scrollTop = 0; } same.body = ''; refresh(); }
  else if (d.goto) { const g = A.groups.find(g => g.dates.includes(d.date)); if (g) { A.day = g; picked = true; A.tab = 'route'; think(); A.act = Math.max(0, A.list.findIndex(e => e.it && e.it.id === d.goto)); size('peek'); same.body = ''; refresh(true); $('#body').scrollTop = 0; center(); } }
  else if (d.drop) tap({ op: 'drop', id: d.drop, v: d.v ? 1 : 0 });
  else if (has('type')) search(s => { s.type = d.type; });
  else if (d.am) search(s => { s.am = s.am.includes(d.am) ? s.am.filter(x => x !== d.am) : [...s.am, d.am]; });
  else if (has('flex')) search(s => { s.flex = !s.flex; });
  else if (d.area) pickArea(d.area);
  else if (d.sort) { A.sort = d.sort; refresh(); }
  else if (d.mark) tap({ op: 'mark', id: d.id, v: b.getAttribute('aria-pressed') === 'true' ? null : d.mark });
  else if (has('live')) { tap({ op: 'live', id: d.live || null }); toast(d.live ? 'Routes now start here' : 'Routes start near the station again'); }
  else if (d.place) { A.placing = d.place; size('peek'); $('#body').scrollTop = 0; refresh(true); toast('Tap the map where the flat is'); }
  else if (d.open) open(d.open, d.id);
  else if (d.undo) { try { const v = await api(`plan/${A.plan.id}/op`, { method: 'POST', body: { op: 'undo', id: d.undo } }); seen = {}; take(A.plan.id, v); refresh(true); await pull(); } catch (x) { toast(lost(x) ? 'No connection. Undo needs signal.' : x.message); } }
  else if (d.offer) { const o = JSON.parse(d.offer); tap(o); follow(o.id); }
  else if (has('reset')) { A.sim = { queue: {}, late: {} }; refresh(true); }
  else if (d.plan) { if (d.plan !== A.plan.id) { A.tab = 'route'; A.day = null; size('peek'); same.body = ''; await openPlan(d.plan); map && map.forget(); refresh(true); } }
  else if (d.push) pushDo(d.push, b);
  else if (d.share) {
    try {
      if (d.share === 'copy') return copy(new URL('s/' + A.state.share, location.href.split('?')[0]).href, b);
      const v = await api(`plan/${A.plan.id}/share`, { method: d.share === 'on' ? 'POST' : 'DELETE', body: {} }); seen = {}; take(A.plan.id, v); refresh(); await pull();
    } catch (x) { toast(lost(x) ? 'This needs signal.' : x.message); }
  } else if (has('theme')) { A.theme = d.theme; keep.set('theme', A.theme); look(); refresh(); }
  else if (has('install')) { if (A.install) { A.install.prompt(); A.install = null; refresh(); } }
  else if (has('logout')) { for (const k of Object.keys(localStorage)) if (k !== 'theme') localStorage.removeItem(k); const f = document.createElement('form'); f.method = 'post'; f.action = 'logout'; document.body.append(f); f.submit(); }
  else if (d.zoom) map && map.zoom(+d.zoom);
  else if (b.id === 'me') { try { A.me = await where(); draw(false); map.raw.easeTo({ center: A.me, zoom: Math.max(15, map.raw.getZoom()) }); if (A.step != null && watching == null) watching = navigator.geolocation.watchPosition(p => { A.me = [p.coords.longitude, p.coords.latitude]; draw(false); }, () => {}, { enableHighAccuracy: true, maximumAge: 5000 }); } catch (x) { toast(x.message); } }
  else if (b.id === 'stat') { if (A.placing) { A.placing = null; refresh(); return; } const v = V.chip(A); if (v.it) { const i = A.list.findIndex(e => e.it && e.it.id === v.it.id); if (i >= 0) return choose(i); } A.tab = 'delays'; size('peek'); same.body = ''; refresh(true); }
});
const told = () => { const v = V.chip(A); toast(v.c === 'bad' || v.c === 'warn' ? v.t : 'The rest of the day still fits'); };
function follow(id) { const g = A.groups.find(g => V.entries(A.S, g).some(e => e.it && e.it.id === id && !e.it.to)); if (g) { A.day = g; picked = true; think(); A.act = Math.max(0, A.list.findIndex(e => e.it && e.it.id === id)); refresh(true); center(); } }
document.addEventListener('input', e => {
  const t = e.target, d = t.dataset, out = t.parentNode.querySelector('output');
  if ('max' in d) { const v = +t.value >= 20000 ? 0 : +t.value; out.textContent = v ? V.money(v, A.plan.currency) : 'Any price'; search(s => { s.max = v; }, true); }
  else if (d.sim) { A.sim[d.sim][d.id] = +t.value; out.textContent = t.value + ' min'; think(); heads(); draw(false); }
});
document.addEventListener('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.tick) tap({ op: 'tick', k: d.tick, v: t.checked ? 1 : 0 });
  else if (d.step) tap({ op: 'step', k: d.step, v: t.checked ? 1 : 0 });
  else if (d.sim) { same.body = ''; refresh(); }
  else if ('remind' in d) { try { const r = await api('settings', { method: 'POST', body: { remind: t.checked } }); A.remind = r.remind; } catch (x) { t.checked = !t.checked; toast(lost(x) ? 'This needs signal.' : x.message); } }
});

// ---- light and dark
function look() { document.documentElement.dataset.theme = dark() ? 'dark' : 'light'; $('meta[name=theme-color]').content = dark() ? '#17212b' : '#eef1ee'; if (map) map.theme(dark()); }
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!A.theme) look(); });
addEventListener('resize', () => { measure(); if (map) { map.resize(); map.forget(); draw(true); } if (A.tab === 'papers' && $('#dia')) V.paperLines(A, $('#dia')); });
addEventListener('beforeinstallprompt', e => { e.preventDefault(); A.install = e; if (A.tab === 'more') refresh(); });
addEventListener('online', () => pull()); addEventListener('offline', () => { A.offline = true; if (A.plan) refresh(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });

// ---- start
(async () => {
  $('#me').innerHTML = String(V.icon('me')); look();
  const want = Q.get('plan') || keep.get('last', null);
  if (Q.toString()) history.replaceState(null, '', './');
  if (want && keep.get('plan:' + want, null)) openPlan(want);
  try { await loadPlans(); } catch (e) { if (!lost(e)) toast(e.message); A.offline = lost(e); }
  const id = A.plans.some(p => p.id === want) ? want : A.plans[0] && (A.plans.find(p => p.to >= local(A.now(), 'Europe/Prague').date) || A.plans[0]).id;
  if (!id) { $('#body').innerHTML = A.offline ? '<p class="load">No connection yet. Try again when you have signal.</p>' : '<p class="load">There is no plan yet.</p>'; if (!A.offline && A.owner) { A.plan = { id: '', tz: 'Europe/Prague', places: {}, visits: [], title: 'Plan' }; think(); open('plan'); } return; }
  if (!A.plan || A.plan.id !== id) await openPlan(id); else { if (id !== want) await openPlan(id); await pull(); }
  refresh(true); startMap();
  resume(); if (A.act) center();
  await pushState(); if (A.tab === 'more') refresh();
  setInterval(() => { if (!document.hidden) pull(); }, 15000);
  setInterval(() => { if (!document.hidden && A.plan) tickOver(); }, 20000);
  setTimeout(pull, 4000);
})();
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) return; if (performance.now() < 20000 && !document.querySelector('dialog[open]')) location.reload(); else toast('A new version is ready', ['Reload', () => location.reload()]); });
  navigator.serviceWorker.addEventListener('message', e => { if (e.ports[0]) return e.ports[0].postMessage('ok'); if (e.data === 'alerts' && A.plan) { A.tab = 'delays'; size('peek'); same.body = ''; } pull(); });
}
window.planApp = A;
