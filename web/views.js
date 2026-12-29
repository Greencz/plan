// What each screen looks like. Pure functions from the app's state (A) to HTML; nothing here changes anything.
import { stepsOf, isRide } from './guide.js';
import { T, hm, dur, addDays, daysBetween, dowOf, windows, isOpenDay, nextUp, verdict, choiceOf, llKey } from './engine.js';

// ---- html`...` escapes everything put into it, unless it is html itself
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Safe(s);
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const put = v => (v == null || v === false || v === true ? '' : v instanceof Safe ? v.s : Array.isArray(v) ? v.map(put).join('') : esc(v));
// inside an attribute true and false are words (aria-pressed="false"); between tags they are nothing
export const html = (s, ...v) => new Safe(s.reduce((o, x, i) => o + (typeof v[i - 1] === 'boolean' && o.endsWith('="') ? v[i - 1] : put(v[i - 1])) + x));

// ---- words
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = d => `${DOW[dowOf(d)]} ${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]}`;
export const money = (n, cur = 'Kč') => `${Math.round(n).toLocaleString('en-US').replace(/,/g, ' ')} ${cur}`;
const list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1));
export const ago = ms => { const s = Math.max(0, ms / 1000); return s < 50 ? 'just now' : s < 5400 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };

// ---- colours of lines
const METRO = { A: ['#00834d', '#35c386'], B: ['#e2b400', '#f0c93a'], C: ['#d2003c', '#ff6b8d'] };
export function lineColor(l) {
  if (l.m === 'metro') return METRO[l.n] || ['#5b3ea8', '#a994ee'];
  return { tram: ['#8a1538', '#ff8fae'], bus: ['#0069b4', '#5bb4f5'], ferry: ['#00767d', '#4fc7cf'], funicular: ['#6b4a1d', '#d9a866'], train: ['#1d4fa3', '#86aeff'] }[l.m] || ['#10243a', '#ffffff'];
}
const badge = l => html`<span class="ln ${l.m === 'metro' && l.n === 'B' ? 'dk' : ''}" style="background:${lineColor(l)[0]}">${l.n}</span>`;
const word = l => ({ metro: 'Metro', tram: 'Tram', bus: 'Bus', ferry: 'Ferry', funicular: 'Funicular', train: 'Train' }[l.m] || '');
const rides = leg => (leg ? leg.legs.filter(l => l.m !== 'walk') : []);
const lateOf = l => (l.rt && l.sdep != null ? Math.round(l.dep - l.sdep) : 0);
const late = l => { const n = lateOf(l); return n >= 1 ? html`<span class="late">+${n} min</span>` : l.rt ? html`<span class="live">on time</span>` : ''; };
const badges = leg => { const r = rides(leg); return r.length ? r.map(l => html`${badge(l)}${late(l)}`) : leg && leg.legs.length ? html`<span class="wk">on foot</span>` : ''; };

const IC = {
  route: 'M9 20 3 17V4l6 3 6-3 6 3v13l-6-3-6 3zM9 7v13M15 4v13', papers: 'M14 3H6v18h12V7zM14 3v4h4M9 13h6M9 17h4', stay: 'M3 11 12 4l9 7M5 10v10h14V10M10 20v-6h4v6',
  delays: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', more: 'M5 7h14M5 12h14M5 17h14', me: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
};
export const icon = k => html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${IC[k]}"/></svg>`;

// ---- the days along the top
export function groups(plan, S) {
  const out = (plan.days || []).map(d => ({ ...d })), have = new Set(out.flatMap(d => d.dates));
  for (const d of S.days) if (!have.has(d.date) && (d.shown.length || d.trips.length)) out.push({ id: 'x' + d.date, dow: DOW[dowOf(d.date)], d: String(+d.date.slice(8)), title: day(d.date), dates: [d.date], extra: true });
  return out.sort((a, b) => (a.dates[0] < b.dates[0] ? -1 : 1)).map(g => ({ ...g, dow: g.dow || DOW[dowOf(g.dates[0])], d: g.d || String(+g.dates[0].slice(8)) }));
}
export function entries(S, g) {
  return S.days.filter(d => g.dates.includes(d.date)).flatMap(d => [...d.trips.filter(t => t.trip.kind === 'in').map(tr => ({ tr, date: d.date })), ...d.shown.map(it => ({ it, date: d.date })), ...d.trips.filter(t => t.trip.kind !== 'in').map(tr => ({ tr, date: d.date }))]);
}
export const daysBar = A => A.groups.map(g => { const v = verdict(A.S, g.dates); return html`<button data-day="${g.id}" aria-pressed="${g.id === A.day.id}"><small>${g.dow}</small><b>${g.d}</b>${v.c === 'bad' || v.c === 'warn' ? html`<i class="${v.c}" aria-label="needs a look"></i>` : ''}</button>`; });
export function chip(A) {
  const v = verdict(A.S, A.day.dates);
  if (A.trying) return { c: 'warn', t: `Trying it out: ${v.t || A.day.title}` };
  if (A.placing) return { c: 'warn', t: 'Tap the map where the flat is' };
  if (v.c === 'bad' || v.c === 'warn') return v;
  const n = A.isToday && nextUp(A.S);
  if (n && n.phase === 'before' && n.in < 600) return { c: 'ok', t: n.in < 1 ? 'Leave now' : `Leave in ${dur(n.in)}` };
  if (n && n.phase === 'call' && n.in < 600) return { c: 'ok', t: n.in < 1 || n.it.call === 'mail' ? `${reach(n.it)}: ${A.S.places[n.it.place].n}` : `${reach(n.it)} in ${dur(n.in)}` };
  if (n && n.phase === 'train') return { c: 'ok', t: `${n.tr.pick.n} in ${dur(n.in)}` };
  return v.t ? v : { c: '', t: A.day.title };
}

// ---- Route
const doneBy = (A, it) => A.state.visits && A.state.visits[it.id];
export const paperOf = (A, id) => (A.S.plan.papers || []).find(p => p.id === id);
const sure = (A, it) => it.work.filter(w => { const p = paperOf(A, w.p); return p && !p.steps[w.i].maybe; });
/* Papers this office may refuse. A to-do line with {maybe} in it is there only while one of them is still in the plan. */
const unsure = (A, it) => it.work.map(w => [paperOf(A, w.p), w.i]).filter(([p, i]) => p && p.steps[i].maybe).map(([p]) => 'the ' + (p.the || p.n.toLowerCase()));
const cost = (A, it) => (it.v.cost != null ? it.v.cost : (A.S.places[it.place].fee || 0) * sure(A, it).length);
const fill = (A, it, s) => s.replace('{papers}', list(sure(A, it).map(w => 'the ' + (paperOf(A, w.p).the || paperOf(A, w.p).n.toLowerCase()))) || 'the papers').replace('{maybe}', list(unsure(A, it))).replace('{cost}', money(cost(A, it), A.plan.currency)).replace('{n}', it.work.length);

const reach = it => (it.call === 'mail' ? 'Email' : 'Call');
function goLine(it, steps = []) {
  if (it.call) return html`<div class="go"><span class="wk">By ${it.call === 'mail' ? 'email' : 'phone'}, no trip</span></div>`;
  if (it.by) return html`<div class="go"><span class="wk">Done by: ${it.by}</span></div>`;
  if (!it.leg || it.st === 'done') return '';
  if (it.leg.here) return html`<div class="go"><span class="wk">You are already there</span></div>`;
  const g = it.v.guide && steps.length ? steps.filter(isRide) : null;   // a written guide names its own lines
  return html`<div class="go">Leave ${T(it.dep)} ${g ? g.map(s => html`${badge(s)}${s.leg ? late(s.leg) : ''}`) : badges(it.leg)} <span class="wk">${it.leg.est ? 'about ' : ''}${dur(it.arr - it.dep)}</span></div>`;
}
// ---- opening hours
const ranges = w => w.map(x => `${T(x[0])}–${T(x[2])}`).join(', ');
const allDay = w => w.length === 1 && w[0][0] === 0 && w[0][1] >= 1439;
export const openOn = (P, date) => { const w = windows(P, date); return !P.hours || allDay(w) ? '' : w.length ? ranges(w) : 'Closed'; };
function hoursLine(P, date) { const o = openOn(P, date); return o ? html`<div class="hrs">${o === 'Closed' ? 'Closed that day' : html`Open <b>${o}</b>`}</div>` : ''; }
/* hours.margin: the last entry is the owner's own caution, not a rule of the office, so it is never shown as one. */
/* One line per day. A place with hours for single dates only says nothing about the other days. Closed weekends are left out. */
function hoursRows(P, from, to, mark) {
  const h = P.hours, out = [];
  for (let d = from; d <= to && out.length < 21; d = addDays(d, 1)) {
    const own = h.dates && h.dates[d], w = openOn(P, d), usual = ((h.week || {})[dowOf(d)] || []).join();
    if ((!h.week && !own) || (w === 'Closed' && !own && [0, 6].includes(dowOf(d)))) continue;
    const note = (h.notes || {})[d] || (h.week && own && own.length && own.join() !== usual ? 'Special hours' : '');
    out.push(html`<li class="${d === mark ? 'on' : ''}"><span>${day(d)}</span><div><b class="${w === 'Closed' ? 'no' : ''}">${w || 'Any time'}</b>${note ? html`<small>${note}</small>` : ''}</div></li>`);
  }
  return out.length ? html`<ul class="hours">${out}</ul>` : '';
}
function hoursBlock(A, key, from, to, mark) {
  const P = A.S.places[key], h = P.hours; if (!h) return '';
  const all = [...Object.values(h.week || {}), ...Object.values(h.dates || {})].flat().map(x => x.split('-')), gap = new Set(all.map(x => (x[2] ? hm(x[2]) - hm(x[1]) : 0))), g = gap.size === 1 ? [...gap][0] : 0;
  return html`${h.for ? html`<h4>${h.for}</h4>` : ''}${hoursRows(P, from, to, mark)}${g && !h.margin ? html`<p class="hint">Last entry is ${g} minutes before closing.</p>` : ''}`;
}
const twins = (A, key) => { const P = A.S.places, base = P[key].same || key; return Object.keys(P).filter(k => P[k].hours && (k === base || P[k].same === base)); };
const source = P => (P.web ? html`<div class="row">${link(P.web, 'Check on their page')}</div>` : '');
function hoursOf(A, it) {
  const P = A.S.places[it.place]; if (!openOn(P, it.date)) return '';
  const mon = addDays(it.date, -((dowOf(it.date) + 6) % 7)), keys = twins(A, it.place).sort((a, b) => (b === it.place) - (a === it.place));
  return html`<h3>Opening hours</h3>${keys.map(k => hoursBlock(A, k, mon, addDays(mon, 6), it.date))}${source(P)}`;
}
/* Every office of the plan with its hours on the days of the plan */
export function hoursView(A) {
  const S = A.S, dates = A.groups.flatMap(g => g.dates).sort(), seen = new Set(), rows = [];
  for (const it of S.days.flatMap(d => d.items)) {
    const P = S.places[it.place], base = P.same || it.place;
    if (seen.has(base) || !openOn(P, it.date)) continue;
    seen.add(base);
    rows.push(html`<details class="ho"><summary><b>${P.n}</b><span>${day(it.date)}: ${openOn(P, it.date)}</span></summary><p>${S.places[base].a || P.a || ''}</p>${twins(A, base).map(k => hoursBlock(A, k, dates[0], dates.at(-1), ''))}${source(P)}</details>`);
  }
  return rows.length ? html`<h3>Opening hours</h3>${rows}` : '';
}

function status(A, it) {
  if (it.st === 'done') return html`<div class="slack ok">Done at ${T(it.end)}</div>`;
  if (it.to) return html`<div class="slack ${it.st === 'missed' ? 'bad' : 'warn'}">Moved to ${day(it.to)}</div>`;
  if (it.st === 'missed') return html`<div class="slack bad">${it.then ? `The papers go there on ${day(it.then.date)}` : it.v.miss || 'Pick another day below'}</div>`;
  if (it.st === 'notready') return html`<div class="slack warn">Nothing is ready to collect yet</div>`;
  if (it.v.aim) return html`<div class="slack warn">Not confirmed yet</div>`;
  if (it.by || it.call) return '';
  const w = windows(A.S.places[it.place], it.date);
  if (!w.length || (w[0][0] === 0 && w[0][1] >= 1439)) return '';
  return html`<div class="slack ${it.st === 'tight' ? 'warn' : 'ok'}">${dur(it.slack)} to spare${!A.S.places[it.place].hours.margin && w.some(x => x[1] === it.cut && x[2] > x[1]) ? `, last entry ${T(it.cut)}` : ` before ${T(it.cut)}`}</div>`;
}
function nowLine(A, e) {
  if (!A.isToday || !A.up) return '';
  const u = A.up;
  if (!((u.it && e.it && u.it.id === e.it.id) || (u.tr && e.tr && u.tr.id === e.tr.id))) return '';
  const t = { before: u.in < 1 ? 'Leave now' : `Leave in ${dur(u.in)}`, going: `On the way, there in ${dur(u.in)}`, there: `You are here, about ${dur(u.in)} more`, confirm: 'Finished here?', call: u.it && u.it.call === 'mail' ? 'To send today' : u.in < 1 ? 'Call now' : `Call in ${dur(u.in)}`, train: `Leaves in ${dur(u.in)}`, aboard: `On board, there in ${dur(u.in)}` }[u.phase];
  return html`<div class="now ${u.phase}">${t}</div>`;
}
const dial = P => P.tel && html`<a class="btn p" href="tel:${P.tel.replace(/ /g, '')}">Call ${P.tel.replace('+420 ', '')}</a>`;
const letter = it => (it.v.say && it.v.say[0]) || {};
const write = (it, P) => html`<a class="btn p" href="mailto:${P.mail}?subject=${encodeURIComponent(it.v.subject || '')}&amp;body=${encodeURIComponent((letter(it).cs || letter(it).en || '').replace(/\n/g, '\r\n'))}">Write the email</a>`;
const contact = (it, P) => (it.call === 'mail' ? write(it, P) : dial(P));
function nowActs(A, e) {
  if (e.it && e.it.call) return ['done', 'missed'].includes(e.it.st) ? '' : html`<div class="acts">${contact(e.it, A.S.places[e.it.place])}</div>`;
  if (!A.owner || !e.it || e.it.by || !A.isToday || !A.up || !A.up.it || A.up.it.id !== e.it.id) return '';
  const p = A.up.phase;
  return html`<div class="acts">${p === 'before' ? html`<button class="btn" data-panel="leave">Leaving later</button><button class="btn" data-do="arrive">I am there</button>` : p === 'going' ? html`<button class="btn" data-panel="leave">I missed it</button><button class="btn p" data-do="arrive">I am there</button>` : html`<button class="btn" data-panel="wait">Still waiting</button><button class="btn p" data-panel="done">Done here</button>`}</div>`;
}
const wayButton = (steps, i) => (steps.length ? html`<div class="acts way"><button class="btn" data-way="${i}">Show the way on the map</button></div>` : '');
// ---- one step of a journey at a time, while the map shows it
const mark = (s, i) => (isRide(s) ? badge(s) : html`<span class="num">${i + 1}</span>`);
function stepTime(A, s) {
  const l = s.leg; if (!l || !isRide(s) || (A.isToday && A.S.now && l.dep < A.S.now.min - 1)) return '';
  return html`<p class="when">Leaves <b>${T(l.dep)}</b>, there at <b>${T(l.arr)}</b> ${late(l)}</p>`;
}
export function guide(A) {
  const e = A.list[A.act], steps = stepsOf(e, A.S.places), i = Math.min(A.step, steps.length - 1), s = steps[i], last = i === steps.length - 1, it = e.it;
  const first = steps.findIndex(isRide), ask = A.owner && A.isToday && it && first >= 0 && i <= first && !stepTime(A, steps[first]);
  const end = last && A.owner && A.isToday && it && !it.arrived;
  return html`<div class="guide"><div class="gh"><span>Step ${i + 1} of ${steps.length}</span><button class="btn" data-way="">Close</button></div>
<div class="gb" aria-hidden="true">${steps.map((x, n) => html`<i class="${n < i ? 'past' : n === i ? 'on' : ''}"></i>`)}</div>
<div aria-live="polite"><h2>${mark(s, i)}<span>${s.t}</span></h2>${s.x ? html`<p>${s.x}</p>` : ''}${stepTime(A, s)}</div>
${ask ? html`<div class="row"><button class="btn" data-next-ride>Show the next departures</button></div>` : ''}
<div class="gn"><button class="btn" data-go="-1" ${i ? '' : raw('disabled')}>Back</button>${end ? html`<button class="btn p" data-do="arrive">I am there</button>` : last ? html`<button class="btn p" data-way="">Finish</button>` : html`<button class="btn p" data-go="1">Next</button>`}</div></div>`;
}
const stepList = (A, steps) => html`<ol class="steps">${steps.map((s, i) => html`<li><button data-step="${i}" ${A.step === i ? raw('aria-current="step"') : ''}>${mark(s, i)}<span><b>${s.t}</b>${s.x ? html`<small>${s.x}</small>` : ''}</span><time>${s.leg && isRide(s) ? T(s.leg.dep) : ''}</time></button></li>`)}</ol>`;
export function card(A, e, i) {
  const on = i === A.act;
  if (e.tr) {
    const t = e.tr, x = t.pick;
    return html`<div class="card${on ? ' on' : ''}"><button class="cb" data-card="${i}">${nowLine(A, e)}<div class="h"><span class="t ${x ? '' : 'bad'}">${x ? T(x.dep) : t.opts.length ? 'No train' : '…'}</span><h3>${t.trip.n || 'Journey'}</h3></div>
<p>${A.S.places[t.trip.from].n} to ${A.S.places[t.trip.to].n}</p>${x ? html`<div class="go">${badge(x.legs.find(l => l.m !== 'walk') || x)}${late(x.legs.find(l => l.m !== 'walk') || {})} <span class="wk">arrives ${T(x.arr)}, ${dur(x.arr - x.dep)}</span></div>` : html`<div class="go"><span class="wk">${t.opts.length ? 'Nothing you can still reach' : 'Loading the timetable'}</span></div>`}${t.changed ? html`<div class="slack warn">You had picked ${t.want}</div>` : ''}</button>${x && !(A.isToday && A.S.now && x.arr <= A.S.now.min) ? wayButton(stepsOf(e, A.S.places), i) : ''}</div>`;
  }
  const it = e.it, P = A.S.places[it.place], steps = stepsOf(e, A.S.places), big = it.st === 'missed' ? (it.to ? 'Moved' : 'Missed') : it.st === 'notready' ? 'Not yet' : it.call === 'mail' ? 'Email' : T(it.start);
  return html`<div class="card${on ? ' on' : ''}"><button class="cb" data-card="${i}">${nowLine(A, e)}<div class="h"><span class="t ${it.st === 'missed' ? 'bad' : ''}">${big}</span><h3>${P.n}</h3></div>
<p>${A.day.dates.length > 1 ? day(it.date) + '. ' : ''}${it.v.what || ''}</p>${it.st === 'missed' || it.st === 'notready' ? '' : goLine(it, steps)}${it.st === 'done' || it.call === 'mail' ? '' : hoursLine(P, it.date)}${status(A, it)}</button>${wayButton(steps, i)}${nowActs(A, e)}</div>`;
}
function legRows(leg) {
  return leg.legs.filter(l => l.arr - l.dep > 0 || l.m !== 'walk').map((l, i, all) => l.m === 'walk'
    ? html`<li class="leg w"><time>${T(l.dep)}</time><s></s><div><b>Walk ${Math.max(1, Math.round(l.arr - l.dep))} min</b><span>${i === all.length - 1 ? 'to the door' : l.f && l.f === l.t ? 'change at ' + l.t : l.t ? 'to ' + l.t : ''}</span></div></li>`
    : html`<li class="leg" style="--c:${lineColor(l)[0]};--d:${lineColor(l)[1]}"><time>${T(l.dep)}${lateOf(l) >= 1 ? html`<del>${T(l.sdep)}</del>` : ''}</time><s></s><div><b>${badge(l)} ${l.f}</b><span>${l.trk && l.m === 'train' ? `Platform ${l.trk}. ` : ''}${l.s} ${l.s === 1 ? 'stop' : 'stops'} to ${l.t}, direction ${l.h}</span></div></li>`);
}
const cz = d => `${+d.slice(8)}.${+d.slice(5, 7)}.${d.slice(0, 4)}`;
export function idos(A, it) {
  const r = rides(it.leg); if (A.plan.tz !== 'Europe/Prague' || !r.length) return '';
  return `https://idos.cz/${A.plan.transit === 'pid' ? 'pid' : 'vlakyautobusymhdvse'}/spojeni/vysledky/?date=${cz(it.date)}&time=${T(r[0].dep)}&f=${encodeURIComponent(r[0].f)}&t=${encodeURIComponent(r.at(-1).t)}`;
}
const idosTrip = (A, t, x) => A.plan.tz === 'Europe/Prague' ? `https://idos.cz/vlakyautobusymhdvse/spojeni/vysledky/?date=${cz(t.date)}&time=${T(x.sdep)}&f=${encodeURIComponent(A.S.places[t.trip.from].idos || A.S.places[t.trip.from].n)}&t=${encodeURIComponent(A.S.places[t.trip.to].idos || A.S.places[t.trip.to].n)}` : '';
const gmaps = (a, b) => `https://www.google.com/maps/dir/?api=1&origin=${a[1]},${a[0]}&destination=${b[1]},${b[0]}&travelmode=transit`;
const link = (href, text, cls = '') => html`<a class="btn ${cls}" target="_blank" rel="noopener" href="${href}">${text}</a>`;
const check = (k, t, on, off) => html`<label class="ck"><input type="checkbox" data-tick="${k}" ${on ? raw('checked') : ''} ${off ? raw('disabled') : ''}><span>${t}</span></label>`;
const MIN = [10, 20, 30, 45, 60, 90, 120];

function panel(A, it) {
  if (!A.panel || !A.owner) return '';
  const k = A.panel;
  if (k === 'wait') return html`<div class="panel"><h3>How much longer?</h3><div class="chips">${MIN.map(m => html`<button data-wait="${m}">${dur(m)}</button>`)}</div><p>The rest of the day moves with it.</p></div>`;
  if (k === 'leave') return html`<div class="panel"><h3>When do you leave?</h3><div class="chips">${[0, 5, 10, 15, 20, 30, 45, 60].map(m => html`<button data-leave="${m}">${m ? 'In ' + dur(m) : 'Now'}</button>`)}</div></div>`;
  if (k === 'done') {
    const w = it.st === 'done' ? it.work : it.work.length ? it.work : [];
    return html`<div class="panel"><h3>${w.length ? 'What did you get done?' : it.call ? (it.call === 'mail' ? 'Sent it?' : 'Finished the call?') : 'Finished here?'}</h3>${w.map(x => { const p = paperOf(A, x.p), s = p.steps[x.i]; return html`<label class="ck"><input type="checkbox" data-got="${x.p}.${x.i}" ${s.maybe ? '' : raw('checked')} ${s.maybe ? raw(`data-maybe="${esc(x.p)}"`) : ''}><span><b>${p.n}</b><small>${s.n}${s.maybe ? '. Leave this empty if they refused.' : ''}</small></span></label>`; })}<div class="row"><button class="btn p" data-save-done>Save</button><button class="btn" data-panel="">Cancel</button></div></div>`;
  }
  if (k === 'move') {
    const P = A.S.places[it.place], from = A.S.now ? A.S.now.date : it.date, opts = [];
    for (let d = it.date < from ? from : it.date, n = 0; opts.length < 6 && n < 21; n++, d = addDays(d, 1)) if (isOpenDay(P, d)) opts.push(d);
    return html`<div class="panel"><h3>Which day?</h3><div class="chips">${opts.map(d => html`<button data-move="${d}" aria-pressed="${d === it.date}">${day(d)}<small>${windows(P, d).map(w => `${T(w[0])} to ${T(w[2])}`).join(', ')}</small></button>`)}</div><div class="row"><button class="btn" data-skip>Take this stop out</button><button class="btn" data-panel="">Cancel</button></div></div>`;
  }
  if (k === 'notready') {
    const P = A.S.places[it.place], opts = [];
    for (let d = it.date, n = 0; opts.length < 4 && n < 14; n++, d = addDays(d, 1)) for (const w of windows(P, d)) if (d > it.date || w[1] > it.start + 30) opts.push([d, d > it.date ? w[0] : Math.min(w[1], Math.ceil((it.start + 45) / 15) * 15)]);
    return html`<div class="panel"><h3>When will it be ready?</h3><div class="chips">${opts.slice(0, 4).map(([d, m]) => html`<button data-ready="${d}T${T(m)}">${day(d)}, ${T(m)}</button>`)}</div></div>`;
  }
  return '';
}

export function detail(A) {
  const e = A.list[A.act];
  if (!e) return html`<div class="sec"><h2>${A.day.title}</h2><p>${A.day.sum || 'Nothing planned.'}</p>${A.owner && A.plan.id ? html`<div class="row"><button class="btn p" data-open="stop">Add a stop</button></div>` : ''}</div>`;
  return e.tr ? tripDetail(A, e.tr) : stopDetail(A, e.it);
}
function tripDetail(A, t) {
  const P = A.S.places, x = t.pick, soon = t.opts.filter(o => !x || o !== x);
  return html`<div class="sec">${A.day.sum ? html`<p class="lead">${A.day.sum}</p>` : ''}<h2>${x ? `${x.n}, ${T(x.dep)}` : t.trip.n}</h2>${x ? html`<p>${x.op ? x.op + '. ' : ''}${T(x.dep)} from ${P[t.trip.from].n}, ${T(x.arr)} at ${P[t.trip.to].n}.${x.legs.filter(l => l.m !== 'walk').length > 1 ? ' With a change.' : ' No change.'}</p>` : ''}
${t.trip.note && x && !t.changed ? html`<p class="tip">${t.trip.note}</p>` : ''}
<div class="row">${x && idosTrip(A, t, x) ? link(idosTrip(A, t, x), 'Open in IDOS', 'p') : ''}</div>
${t.leg && t.leg.legs.length ? html`<h3>To the station</h3><ol class="legs">${legRows(t.leg)}</ol>` : t.leg && t.leg.est ? html`<h3>To the station</h3><p>About ${dur(t.leg.arr - t.leg.dep)}.</p>` : ''}
${soon.length ? html`<h3>Other trains</h3><ul class="tr">${t.opts.map(o => html`<li class="${o === x ? 'on' : ''} ${o.ok ? '' : 'off'}"><div><b>${T(o.dep)}</b><span>${T(o.arr)}</span></div><div><b>${o.n}</b><span>${[o.op, dur(o.arr - o.dep), o.x ? 'cancelled' : !o.ok ? 'too early for you' : '', lateOf({ ...o, rt: o.rt }) >= 1 ? `${lateOf({ ...o })} min late` : '', (t.trip.notes || {})[T(o.sdep)]].filter(Boolean).join('. ')}</span></div>${o === x ? html`<em>Chosen</em>` : A.owner && o.ok ? html`<button class="btn" data-trip="${t.id}" data-dep="${T(o.sdep)}">Take it</button>` : ''}</li>`)}</ul>` : ''}</div>`;
}
function stopDetail(A, it) {
  const v = it.v, P = A.S.places[it.place], done = it.st === 'done', here = A.isToday && !it.by && !it.call, t = A.state.ticks || {};
  const words = v.say && (v.say.find(s => s.papers && s.papers.length === it.work.length && s.papers.every(p => it.work.some(w => w.p === p))) || v.say.find(s => !s.papers)) || P.say;
  const papers = it.work.map(w => paperOf(A, w.p)).filter(Boolean), c = cost(A, it), io = idos(A, it), from = it.leg && it.leg.need && it.leg.need.a;
  const steps = stepsOf(A.list[A.act], A.S.places), collect = it.work.some(w => paperOf(A, w.p).steps[w.i].k === 'out') || it.st === 'notready';
  return html`<div class="sec"><h2>${it.call ? `${reach(it)}: ${P.n}` : P.n}</h2><p>${it.call ? it.v.what || '' : P.a || ''}</p>${P.note ? html`<p class="tip">${P.note}</p>` : ''}
${panel(A, it)}
${A.owner && !A.panel ? html`<div class="row">${it.call && !done ? contact(it, P) : ''}${done ? html`<button class="btn" data-do="reset">Not done after all</button>` : html`${it.st === 'missed' || it.st === 'notready' ? '' : html`<button class="btn ${it.confirm ? 'p' : ''}" data-panel="done">Done</button>`}${here && it.st !== 'missed' ? html`<button class="btn" data-panel="wait">Still waiting</button>` : ''}${collect ? html`<button class="btn" data-panel="notready">Not ready yet</button>` : ''}<button class="btn" data-panel="move">Another day</button>`}${it.to ? html`<button class="btn" data-keep="${it.id}" data-date="${it.date}">Keep it on ${day(it.date)}</button>` : ''}${it.st === 'missed' ? (v.offer || []).map(d => html`<button class="btn p" data-move="${d}">Go on ${day(d)}</button>`) : ''}</div>` : ''}
${it.st === 'missed' && v.miss ? html`<p class="tip">${v.miss}</p>` : ''}
${v.do && v.do.length ? html`<h3>To do</h3>${v.do.map((d, i) => (d.includes('{maybe}') && !unsure(A, it).length ? '' : check(`${v.id}-${i}`, fill(A, it, d), t[`${v.id}-${i}`], !A.owner)))}` : ''}
${done || it.call === 'mail' ? '' : hoursOf(A, it)}
${it.call === 'mail' ? html`<h3>The email</h3><div class="say mail"><b>${v.subject || ''}</b><p lang="${words.cs ? 'cs' : 'en'}">${words.cs || words.en}</p></div><div class="row"><button class="btn" data-copy="${words.cs || words.en}">Copy</button></div>${words.cs && words.en ? html`<h3>In English</h3><p class="pre">${words.en}</p>` : ''}` : words && (words.cs || words.en) && !it.by ? html`<h3>Say this</h3><div class="say">${words.cs ? html`<q lang="cs">${words.cs}</q><small>${words.en}</small>` : html`<q lang="en">${words.en}</q><small>They answer in English.</small>`}</div><div class="row"><button class="btn" data-copy="${words.cs || words.en}">Copy</button>${words.cs ? html`<button class="btn" data-speak="${words.cs}">Hear it</button>` : ''}</div>` : ''}
${it.leg && !done ? html`<h3>How to get there</h3>${it.via ? html`<p>You have time to go back to your place first.</p>` : ''}${steps.length ? stepList(A, steps) : html`<p>${it.leg.here ? 'You are already at this address.' : `About ${dur(it.arr - it.dep)}. The exact connection is loading.`}</p>`}<div class="row">${io ? link(io, 'Open in IDOS') : ''}${from ? link(gmaps(from, P.ll), 'Google Maps') : ''}${here && A.owner ? html`<button class="btn" data-here="${it.id}">From where I am</button>` : ''}</div>` : ''}
${c ? html`<h3>Cost</h3><p>${money(c, A.plan.currency)}</p>` : ''}
${papers.length ? html`<h3>Papers to bring</h3><div class="tags">${papers.map(p => html`<button class="tag" data-iso="${p.id}" style="--c:${p.color}">${p.n}</button>`)}</div>` : ''}
${v.miss && it.st !== 'missed' && !done ? html`<h3>If it goes wrong</h3><p>${v.miss}</p>` : ''}
${P.tel || P.mail ? html`<h3>Contact</h3><div class="row">${P.tel ? html`<a class="btn" href="tel:${P.tel.replace(/ /g, '')}">Call ${P.tel.replace('+420 ', '')}</a>` : ''}${P.mail ? html`<a class="btn" href="mailto:${P.mail}">Email</a>` : ''}</div>` : ''}</div>`;
}

// ---- open choices: every way stays in the plan until one is picked
const optionsOf = A => A.S.plan.options || [];
const isOpen = (A, o) => !choiceOf(A.plan, A.state, o.id);
const onDay = (A, o) => (o.dates ? A.day.dates.some(d => o.dates.includes(d)) : A.S.days.some(d => A.day.dates.includes(d.date) && d.items.some(i => i.v.opt && i.v.opt[o.id])));
const shownOf = (A, o) => o.choices.find(c => c.id === A.S.opt[o.id]);
/* What else this screen depends on: an open choice asked about on other days */
const depends = (A, q) => optionsOf(A).slice(0, q ? optionsOf(A).indexOf(q) : undefined).filter(o => o !== q && o.label && isOpen(A, o) && !onDay(A, o)).map(o => html`<p>${o.label}: <b>${shownOf(A, o).n}</b></p>`);
const chooser = (A, q, under = '') => html`<div class="either"><h2>${q.q}</h2>${under}<div class="seg${q.choices.length > 2 ? ' many' : ''}">${q.choices.map(c => html`<button data-preview="${q.id}" data-v="${c.id}" aria-pressed="${c.id === A.S.opt[q.id]}">${c.n}</button>`)}</div></div>`;
const compare = (A, q) => (q.compare ? html`<table class="cmp"><thead><tr>${q.choices.map(c => html`<th scope="col" class="${c.id === A.S.opt[q.id] ? 'on' : ''}">${c.n}</th>`)}</tr></thead><tbody>${q.compare.map(([l, ...v]) => html`<tr class="l"><th scope="row" colspan="${q.choices.length}">${l}</th></tr><tr>${v.map((x, i) => html`<td class="${q.choices[i].id === A.S.opt[q.id] ? 'on' : ''}">${x}</td>`)}</tr>`)}</tbody></table>` : '');
function deciding(A, q) {
  const cur = shownOf(A, q), first = q.choices[0], n = q.choices.length;
  return html`<div class="after"><p>${cur.x} ${n === 2 ? 'Both ways stay' : `All ${n} stay`} here until you decide.${cur !== first ? ` Until then, reminders follow “${first.n}”.` : ''}</p>${compare(A, q)}${A.owner ? html`<button class="btn p" data-opt="${q.id}" data-v="${cur.id}">Decide: ${cur.n}</button>` : ''}</div>`;
}
const decided = A => optionsOf(A).filter(o => !isOpen(A, o) && onDay(A, o)).map(o => html`<div class="after"><p>${o.q} You decided: <b>${o.choices.find(c => c.id === choiceOf(A.plan, A.state, o.id)).n}</b>.</p>${A.owner ? html`<button class="btn" data-opt="${o.id}" data-v="">Show ${o.choices.length === 2 ? 'both' : 'all'} again</button>` : ''}</div>`);
export function routeView(A) {
  if (A.step != null) return html`${guide(A)}<div class="sec"><h3>All steps</h3>${stepList(A, stepsOf(A.list[A.act], A.S.places))}</div>`;
  const q = optionsOf(A).find(o => isOpen(A, o) && onDay(A, o)), under = depends(A, q);
  return html`${q ? chooser(A, q, under) : under.length ? html`<div class="either">${under}</div>` : ''}<div class="cards">${A.list.map((e, i) => card(A, e, i))}</div>${q ? deciding(A, q) : ''}${decided(A)}${detail(A)}`;
}

// ---- Papers: every paper is a line, every office a station
/* The plan's own headline holds only while its promise does. After that, say what is true now. */
function headline(A) {
  const at = k => { const [p, i] = k.split('.'), x = A.S.papers.find(x => x.id === p); return x && x.steps[+i]; };
  const live = A.S.papers.filter(p => !p.off && !p.steps.every(s => s.maybe)), left = live.filter(p => !p.complete || p.steps.some(s => !s.done));
  if (!left.length && live.length) return ['Every paper is finished', ''];
  /* A paper they refused is out of the promise, the others still have to keep it. */
  const H = A.S.plan, when = Object.entries(H.headlineWhen || {}).filter(([k]) => !A.S.papers.some(p => p.off && p.id === k.split('.')[0]));
  if (H.headline && when.every(([k, d]) => at(k) && at(k).date === d)) return [H.headline, when.some(([k]) => at(k).done) ? '' : H.headlineNote || ''];
  const open = left.filter(p => p.steps.some(s => !s.date)), end = left.filter(p => !open.includes(p)).map(p => p.steps.at(-1).date).sort().at(-1);
  return [open.length ? `${list(open.map(p => p.p.n))}: a step has no visit yet` : `All papers can be finished by ${day(end)}`, end && open.length ? `The rest can be finished by ${day(end)}.` : 'The plan changed. This is what still works.'];
}
export function papersView(A) {
  const S = A.S, ps = S.papers, iso = A.iso && ps.find(p => p.id === A.iso);
  const row = [];
  for (const g of A.groups) {
    const es = entries(S, g).filter(e => e.tr || e.it.work.length || e.it.v.ask || e.it.call || e.it.st === 'missed' || e.it.st === 'notready');
    if (!es.length) continue;
    row.push(html`<h3 class="dh">${g.dates.length > 1 ? `${g.d} ${MON[+g.dates[0].slice(5, 7) - 1]}` : day(g.dates[0])}<span>${g.extra ? '' : g.title}</span></h3>`);
    for (const e of es) {
      if (e.tr) { if (e.tr.pick) row.push(html`<div class="rw train"><b>${e.tr.trip.n}</b><span>${T(e.tr.pick.dep)} ${e.tr.pick.n}</span></div>`); continue; }
      const it = e.it, off = iso && !it.work.some(w => w.p === iso.id);
      const mark = it.st === 'missed' ? 'miss' : it.st === 'done' ? 'done' : it.confirm ? 'ask' : '';
      row.push(html`<button class="rw ${off ? 'dim' : ''} ${mark}" data-goto="${it.id}" data-date="${it.date}" data-ps="${it.work.map(w => w.p).join(' ')}" data-mark="${mark}"><b>${it.st === 'missed' || it.call === 'mail' ? '' : html`<time>${T(it.start)}</time> `}${it.call ? reach(it) + ': ' : ''}${S.places[it.place].n}</b><span>${it.st === 'missed' ? (it.to ? `Moved to ${day(it.to)}` : 'Too late that day') : `${g.dates.length > 1 ? day(it.date) + '. ' : ''}${it.v.what}`}</span></button>`);
    }
  }
  const next = p => p.steps.find(s => !s.done);
  const line = p => {
    if (p.off) return 'Not accepted. Ask what they would take instead.';
    const n = next(p); if (!n) return 'Finished.';
    return html`Next: <b>${n.n}</b>${n.date ? `, ${day(n.date)}` : '. No visit is planned for this yet.'}`;
  };
  const [head, under] = headline(A), q = optionsOf(A).find(o => o.label && isOpen(A, o));
  return html`${q ? chooser(A, q) : ''}<div class="sec"><h2>${head}</h2>${under ? html`<p>${under}</p>` : ''}
<div class="pp">${ps.map(p => html`<button data-iso="${p.id}" style="--c:${p.p.color}" aria-pressed="${!!iso && iso.id === p.id}" class="${iso && iso.id !== p.id ? 'off' : ''}"><i></i><span><b>${p.p.n}</b><small>${p.off ? 'Not accepted' : `${p.steps.filter(s => s.done).length} of ${p.steps.length} done${p.steps.some(s => s.maybe && !s.done) ? ', not certain' : ''}`}</small></span></button>`)}</div>
${iso ? html`<div class="one" style="--c:${iso.p.color}"><h3>${iso.p.n}</h3><p>${line(iso)}</p>${iso.p.note ? html`<p>${iso.p.note}</p>` : ''}${(iso.p.done || []).map(d => html`<div class="ck fixed"><i class="yes"></i><span>${d}</span></div>`)}${iso.steps.map(s => html`<label class="ck"><input type="checkbox" data-step="${iso.id}.${s.i}" ${s.done ? raw('checked') : ''} ${A.owner ? '' : raw('disabled')}><span>${s.n}<small>${s.done ? `${s.date ? day(s.date) : 'Done'}` : s.date ? `Planned ${day(s.date)}, ${T(s.min)}` : 'Not planned yet'}</small></span></label>`)}${A.owner && iso.steps.some(s => s.maybe) ? html`<div class="row"><button class="btn" data-drop="${iso.id}" data-v="${iso.off ? '' : 1}">${iso.off ? 'Ask again after all' : 'They refused it'}</button></div>` : ''}</div>` : html`<p class="hint">Tap a paper to see its stamps and tick them off.</p>`}
<div class="dia" id="dia">${row}<div class="rw goal"><b>${A.plan.goal || 'Finished'}</b><span>${A.plan.goalNote || ''}</span></div></div></div>`;
}
/* The lines are drawn once the rows have their real heights. */
export function paperLines(A, box) {
  const S = A.S, rows = [...box.children].filter(e => e.tagName !== 'svg' && e.tagName !== 'SVG'), ps = S.papers.filter(p => !p.off || p.steps.some(s => s.done));
  if (!rows.length || !ps.length) return;
  const gap = 27, X = Object.fromEntries(ps.map((p, i) => [p.id, 20 + i * gap])), top = box.getBoundingClientRect().top, mid = e => { const r = e.getBoundingClientRect(); return r.top - top + r.height / 2; };
  const W = 20 + (ps.length - 1) * gap + 20, H = box.scrollHeight, stops = rows.filter(r => r.dataset.ps), goal = mid(rows.at(-1)), first = mid(rows[0]);
  const op = id => (A.iso && A.iso !== id ? .18 : 1);
  let g = '';
  for (const p of ps) {
    const mine = stops.filter(r => r.dataset.ps.split(' ').includes(p.id)), whole = p.steps.every(s => s.date) && p.steps.length > 1, end = whole || !mine.length ? goal : mid(mine.at(-1)), x = X[p.id];
    g += `<g style="--c:${esc(p.p.color)}" class="pl" opacity="${op(p.id)}"><path d="M${x} ${first}V${end}"/><circle cx="${x}" cy="${first}" r="8"/>${whole || !mine.length ? `<circle cx="${x}" cy="${end}" r="8"/>` : ''}</g>`;
  }
  for (const r of rows.filter(r => r.dataset.goto)) {
    const ids = ps.map(p => p.id).filter(id => r.dataset.ps.split(' ').includes(id)), y = mid(r), m = r.dataset.mark;
    if (!ids.length) { g += m === 'miss' ? '' : `<g class="q" opacity="${A.iso ? .3 : 1}"><circle cx="${W / 2}" cy="${y}" r="15"/><text x="${W / 2}" y="${y + 6}">?</text></g>`; continue; }
    const a = X[ids[0]], b = X[ids.at(-1)];
    g += `<g class="st ${m}" opacity="${A.iso && !ids.includes(A.iso) ? .35 : 1}"><rect x="${a - 15}" y="${y - 15}" width="${b - a + 30}" height="30" rx="15"/>${ids.map(id => (m === 'done' ? `<path d="M${X[id] - 6} ${y}l4 5 8-10"/>` : `<circle cx="${X[id]}" cy="${y}" r="6.5" style="--c:${esc(ps.find(p => p.id === id).p.color)}"/>`)).join('')}</g>`;
  }
  box.querySelector('svg')?.remove();
  box.style.setProperty('--w', W + 'px');
  box.insertAdjacentHTML('beforeend', `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${g}</svg>`);
}

// ---- Stay
export const AM = { self: ['Self check-in', 51], wifi: ['Wi-Fi', 4], kitchen: ['Kitchen', 8], washer: ['Washer', 33], desk: ['Workspace', 47], lift: ['Lift', 21], heat: ['Heating', 30] };
export const TYPES = [['Entire home/apt', 'Whole flat'], ['Private room', 'Private room'], ['', 'Either']];
export const searchOf = A => A.search || (A.state.search ? { ...A.state.search } : { max: A.plan.stay.max, type: A.plan.stay.type, am: [...(A.plan.stay.am || [])], flex: !!A.plan.stay.flex, area: '' });
export const total = t => { const v = Object.values(t || {}); return v.length && v.every(x => x != null) ? v.reduce((a, b) => a + b, 0) : null; };
export function areasOf(A) { return (A.plan.stay.areas || []).map(a => ({ ...a, sum: total(a.t) })).sort((a, b) => (a.sum ?? 999) - (b.sum ?? 999)); }
export function airbnb(A) {
  const s = searchOf(A), st = A.plan.stay, q = new URLSearchParams(), as = areasOf(A), a = as.find(a => a.n === s.area) || as[0];
  q.set('checkin', st.from); q.set('checkout', st.to); q.set('adults', st.adults || 1);
  if (s.max) q.set('price_max', s.max);
  q.set('currency', st.currency || 'CZK');
  if (s.type) q.append('room_types[]', s.type);
  for (const k of s.am) if (AM[k]) q.append('amenities[]', AM[k][1]);
  if (s.flex) q.set('flexible_cancellation', 'true');
  const b = s.area === 'map' && A.bounds ? A.bounds : a ? [a.ll[0] - .0115, a.ll[1] - .0075, a.ll[0] + .0115, a.ll[1] + .0075] : null;
  if (b) { q.set('search_by_map', 'true'); q.set('ne_lat', b[3].toFixed(4)); q.set('ne_lng', b[2].toFixed(4)); q.set('sw_lat', b[1].toFixed(4)); q.set('sw_lng', b[0].toFixed(4)); q.set('zoom', '15'); }
  return `https://www.airbnb.com/s/${encodeURIComponent(st.city)}/homes?${q}`;
}
export function staysOf(A) {
  const l = Object.entries(A.state.stays || {}).map(([id, s]) => ({ id, ...s, sum: total(s.t) })), k = A.sort || 'time', rank = { yes: 0, maybe: 1, no: 3 };
  return l.sort((a, b) => (k === 'mark' ? (rank[a.mark] ?? 2) - (rank[b.mark] ?? 2) : k === 'price' ? (a.price ?? 1e9) - (b.price ?? 1e9) : (a.sum ?? 1e9) - (b.sum ?? 1e9)));
}
export function stayView(A) {
  const s = searchOf(A), st = A.plan.stay, as = areasOf(A), a = as.find(x => x.n === s.area) || (s.area === 'map' ? null : as[0]), P = A.S.places, n = daysBetween(st.from, st.to), saved = staysOf(A);
  const times = t => list((st.offices || []).filter(o => t && t[o] != null).map(o => `${P[o].n} ${t[o]} min`));
  return html`<div class="sec">${A.S.plan.stayNote ? html`<p class="tip first">${A.S.plan.stayNote}</p>` : ''}<h2>Stay ${+st.from.slice(8)} to ${day(st.to).slice(4)}</h2>
<label class="sl">Most for ${n === 1 ? 'the night' : `all ${n} nights`} <output>${s.max ? money(s.max, A.plan.currency) : 'Any price'}</output><input type="range" min="1500" max="20000" step="250" value="${s.max || 20000}" data-max aria-label="Most for the whole stay"></label>
<div class="chips">${TYPES.map(t => html`<button data-type="${t[0]}" aria-pressed="${s.type === t[0]}">${t[1]}</button>`)}</div>
<div class="chips">${Object.keys(AM).map(k => html`<button data-am="${k}" aria-pressed="${s.am.includes(k)}">${AM[k][0]}</button>`)}<button data-flex aria-pressed="${s.flex}">Free cancellation</button></div>
<h3>Where</h3><p>Minutes in total to every office and the station. Lower is better. The small rings on the map are the offices.</p>
<div class="chips">${as.map(x => html`<button data-area="${x.n}" aria-pressed="${!!a && a.n === x.n}">${x.n.split(',')[0]} <b>${x.sum ?? ''}</b></button>`)}<button data-area="map" aria-pressed="${s.area === 'map'}">What the map shows</button></div>
${a ? html`<p class="near"><b>${a.n}.</b> ${times(a.t)}.</p>` : ''}
<div class="row"><a class="btn p wide" id="ab" target="_blank" rel="noopener" href="${airbnb(A)}">Search on Airbnb</a></div>
<p class="hint">Airbnb shows the live prices and what is free. It does not let other apps read them.</p>
<h2 class="gap">Flats you saved</h2>
${A.owner ? html`<div class="row"><button class="btn" data-open="stay">Paste a flat</button></div>` : ''}
${saved.length > 1 ? html`<div class="chips small">${[['time', 'Shortest trips'], ['price', 'Cheapest'], ['mark', 'My favourites']].map(k => html`<button data-sort="${k[0]}" aria-pressed="${(A.sort || 'time') === k[0]}">${k[1]}</button>`)}</div>` : ''}
${saved.map(x => html`<article class="flat ${x.mark || ''} ${A.state.stay === x.id ? 'on' : ''}"><div class="fh"><h3>${x.name}</h3>${x.price ? html`<b>${money(x.price, A.plan.currency)}</b>` : ''}</div><p>${x.t ? html`${x.sum != null ? html`<b>${x.sum} min in total.</b> ` : ''}${times(x.t)}.` : 'Working out the travel times.'}</p>${x.note ? html`<p>${x.note}</p>` : ''}${A.state.stay === x.id ? html`<p class="ok"><b>All routes start here.</b></p>` : ''}
<div class="seg">${[['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']].map(m => html`<button data-mark="${m[0]}" data-id="${x.id}" aria-pressed="${x.mark === m[0]}" ${A.owner ? '' : raw('disabled')}>${m[1]}</button>`)}</div>
<div class="row">${link(x.url, 'Open')}${A.owner ? html`<button class="btn" data-live="${A.state.stay === x.id ? '' : x.id}">${A.state.stay === x.id ? 'Not staying here' : 'I stay here'}</button><button class="btn" data-place="${x.id}">Move the pin</button><button class="btn" data-open="stay" data-id="${x.id}">Edit</button>` : ''}</div></article>`)}
${saved.length ? html`<p class="hint">Airbnb does not say the exact address before you book, so pins are approximate.</p>` : html`<p class="hint">Copy a link on Airbnb or Booking and paste it here. You see it on the map with the travel time to every office.</p>`}</div>`;
}

// ---- Delays
/* The next journey: while you stand at an office, that is the way on from there. */
function nextRide(S) {
  const u = nextUp(S);
  if (!u || !u.it || !['there', 'confirm', 'call'].includes(u.phase)) return u;
  const d = S.days.find(x => x.date === S.now.date), it = d.items.slice(d.items.indexOf(u.it) + 1).find(x => !x.by && !x.call && !['done', 'nothing', 'missed', 'notready'].includes(x.st));
  if (it) return { it, phase: 'before' };
  const tr = d.trips.find(x => x.pick && x.pick.arr > S.now.min);
  return tr ? { tr, phase: tr.leg && !tr.leg.here ? 'before' : 'train' } : null;
}
export function delaysView(A) {
  const S = A.S, l = A.live || {}, u = nextRide(S), leg = u && (u.it ? u.it.leg : u.tr.pick), al = [...(A.state.alerts || [])].reverse();
  const fresh = l.ok ? ago(A.now() - l.ok) : null, stops = A.list.filter(e => e.it && !e.it.by && !e.it.call && e.it.st !== 'done').map(e => e.it);
  return html`<div class="sec"><h2>${A.offline ? 'No connection' : l.err && (!l.ok || A.now() - l.ok > 900000) ? 'Live times are not answering' : 'Watching your connections'}</h2>
<p>${A.offline ? `Showing what was known ${A.saved ? ago(Date.now() - A.saved) : 'last time'}. Your taps are kept and sent later.` : fresh ? `Timetable checked ${fresh}. Delays show up on the day, from about an hour before you leave.` : 'Loading the timetable.'}</p>
${u && leg ? html`<div class="paper"><h3>${u.it ? `Next: ${S.places[u.it.place].n}` : `${u.tr.trip.n}`}</h3><div class="go">${u.phase === 'before' ? `Leave ${T(u.it ? u.it.dep : u.tr.leg.dep)}` : ''} ${badges(leg)}</div>${rides(leg).some(l => l.rt) ? html`<div class="slack ${rides(leg).some(l => lateOf(l) >= 3) ? 'warn' : 'ok'}">Live: ${rides(leg).some(l => lateOf(l) >= 1) ? list(rides(leg).filter(l => lateOf(l) >= 1).map(l => `${l.n} is ${lateOf(l)} min late`)) : 'everything on time'}</div>` : html`<div class="slack wk">By the timetable, no live signal yet</div>`}</div>` : ''}
<h3>What changed</h3>
${al.length ? html`<ol class="log">${al.slice(0, 30).map(a => html`<li class="${a.c}"><time>${stamp(A, a.t)}</time><div><b>${a.title}</b>${a.lines.map(x => html`<p>${x.t}</p>${A.owner && !a.undone && x.offer ? html`<div class="row">${x.offer.map(o => html`<button class="btn" data-offer="${JSON.stringify(o.op)}">${o.n}</button>`)}</div>` : ''}`)}${a.cause && !['live', 'clock', 'test'].includes(a.cause) ? html`<small>${a.cause}</small>` : ''}${a.undone ? html`<small>Taken back</small>` : a.undo && A.owner ? html`<div class="row"><button class="btn" data-undo="${a.id}">Undo</button></div>` : ''}</div></li>`)}</ol>` : html`<p>Nothing so far. When a delay breaks the plan, the new plan shows up here and on your phone.</p>`}
${stops.length ? html`<h3>What if?</h3><p>Try a delay on ${A.day.title === day(A.day.dates[0]) ? 'this day' : day(A.day.dates[0])}. Nothing is saved.</p>${stops.map(it => html`<label class="sl">Late to ${S.places[it.place].n} <output>${(A.sim.late[it.id] || 0)} min</output><input type="range" min="0" max="180" step="5" value="${A.sim.late[it.id] || 0}" data-sim="late" data-id="${it.id}"></label><label class="sl">Extra queue there <output>${(A.sim.queue[it.id] || 0)} min</output><input type="range" min="0" max="240" step="10" value="${A.sim.queue[it.id] || 0}" data-sim="queue" data-id="${it.id}"></label>`)}<div class="row"><button class="btn" data-reset>Back to the real plan</button></div>` : ''}</div>`;
}
const stamp = (A, t) => { const s = new Intl.DateTimeFormat('en-GB', { timeZone: A.plan.tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t); return s.replace(',', ''); };

// ---- More
export function moreView(A) {
  const c = (A.S.days || []).flatMap(d => d.items).filter(i => i.work.length && i.st !== 'missed').map(i => [i, cost(A, i)]).filter(x => x[1]), sum = c.reduce((n, x) => n + x[1], 0);
  const swap = html`<div class="seg">${[['', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(t => html`<button data-theme="${t[0]}" aria-pressed="${(A.theme || '') === t[0]}">${t[1]}</button>`)}</div>`;
  return html`<div class="sec">${A.owner ? html`<h2>Plans</h2><ul class="plans">${A.plans.map(p => html`<li><button data-plan="${p.id}" aria-pressed="${p.id === A.plan.id}"><b>${p.title}</b><span>${p.from ? (p.from === p.to ? day(p.from) : `${day(p.from)} to ${day(p.to)}`) : ''}, ${p.stops} ${p.stops === 1 ? 'stop' : 'stops'}</span></button></li>`)}</ul><div class="row"><button class="btn" data-open="plan">New plan</button><button class="btn p" data-open="stops">Edit stops</button></div>` : html`<h2>${A.plan.title}</h2><p>You are looking through a read-only link. Only the owner can change things.</p>`}
${hoursView(A)}
${c.length ? html`<h3>Costs</h3><ul class="cost">${c.map(([i, n]) => html`<li><span>${day(i.date)}, ${A.S.places[i.place].n}</span><b>${money(n, A.plan.currency)}</b></li>`)}<li class="sum"><span>Together</span><b>${money(sum, A.plan.currency)}</b></li></ul>` : ''}${(A.plan.facts || []).map(f => html`<p class="hint">${f}</p>`)}
${A.owner ? html`<h3>Notifications</h3><p>${{ on: 'This phone gets a message when the plan changes and ten minutes before you leave.', off: 'Get a message when the plan changes and ten minutes before you leave.', denied: 'Your browser blocks notifications for this site. Allow them in its site settings.', none: 'This browser cannot show notifications here. On an iPhone, add the app to the home screen first.' }[A.push]}</p><div class="row">${A.push === 'off' ? html`<button class="btn p" data-push="on">Turn on</button>` : A.push === 'on' ? html`<button class="btn" data-push="test">Send a test</button><button class="btn" data-push="off">Turn off here</button>` : ''}</div>
<label class="ck"><input type="checkbox" data-remind ${A.remind ? raw('checked') : ''}><span>Remind me when to leave</span></label>
<h3>Read-only link</h3><p>${A.state.share ? 'Anyone with this link can follow the plan, without the password. They cannot change anything.' : 'Let somebody follow the plan without the password. They cannot change anything.'}</p><div class="row">${A.state.share ? html`<button class="btn p" data-share="copy">Copy the link</button><button class="btn" data-share="off">Switch it off</button>` : html`<button class="btn" data-share="on">Make a link</button>`}</div>` : ''}
<h3>Look</h3>${swap}
${A.install ? html`<h3>Put it on your phone</h3><div class="row"><button class="btn p" data-install>Install as an app</button></div>` : ''}
<h3>Where the data comes from</h3><p>Journeys and delays: <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous and its sources</a>, a community service without guarantees. Map: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a>, data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>. IDOS opens in its own page.</p>
${A.owner ? html`<div class="row"><button class="btn" data-open="json">Edit as text</button><button class="btn" data-logout>Sign out</button></div>` : ''}</div>`;
}

// ---- forms, in a sheet of their own
const field = (label, input, hint) => html`<label class="f"><span>${label}</span>${input}${hint ? html`<small>${hint}</small>` : ''}</label>`;
const top = t => html`<header><h2>${t}</h2><button type="button" class="x" data-close aria-label="Close">✕</button></header>`;
const find = label => html`<div class="f"><span>${label}</span><div class="find"><input type="search" name="q" placeholder="Street, office, station" autocomplete="off" enterkeyhint="search"><button type="button" class="btn" data-find>Find</button></div><div class="found" role="listbox"></div></div>`;
export const forms = {
  stay(A, id) {
    const s = id && A.state.stays[id], as = areasOf(A);
    return html`${top(s ? 'Edit the flat' : 'Paste a flat')}${field('Link', html`<input name="url" type="url" required value="${s ? s.url : ''}" placeholder="https://www.airbnb.com/rooms/…" inputmode="url">`)}<div class="two">${field('Name', html`<input name="name" maxlength="80" value="${s ? s.name : ''}" placeholder="Studio near the park">`)}${field('Price for the stay', html`<input name="price" type="number" min="0" step="1" inputmode="numeric" value="${s && s.price ? s.price : ''}">`)}</div>${field('Note', html`<textarea name="note" rows="2" maxlength="600">${s ? s.note : ''}</textarea>`)}
<div class="f"><span>Where is it?</span><small>The link does not say. Pick the area, search the street, or save it and move the pin on the map.</small><div class="chips">${as.map((a, i) => html`<button type="button" data-ll="${a.ll.join(',')}" aria-pressed="${s ? llKey(s.ll) === llKey(a.ll) : a.n === searchOf(A).area || (!i && !searchOf(A).area)}">${a.n.split(',')[0]}</button>`)}</div></div>${find('Or search')}<input type="hidden" name="ll" value="${(s ? s.ll : (as.find(a => a.n === searchOf(A).area) || as[0] || { ll: A.plan.center }).ll).join(',')}">
<p class="err" hidden></p><footer>${s ? html`<button type="button" class="btn bad" data-remove-stay="${id}">Remove</button>` : ''}<button class="btn p">${s ? 'Save' : 'Put it on the map'}</button></footer>`;
  },
  plan(A) {
    const t = A.S.now ? A.S.now.date : new Date().toISOString().slice(0, 10);
    return html`${top('New plan')}${field('Name', html`<input name="title" required maxlength="60" placeholder="Weekend by the lake">`)}<div class="two">${field('From', html`<input name="from" type="date" required value="${t}">`)}${field('To', html`<input name="to" type="date" required value="${addDays(t, 1)}">`)}</div>${find('Where do you start each day?')}<input type="hidden" name="ll"><input type="hidden" name="place"><input type="hidden" name="tz"><p class="err" hidden></p><footer><button class="btn p">Create</button></footer>`;
  },
  stops(A) {
    const P = A.plan.places;
    return html`${top('Stops')}<p>Tap a stop to change its day, length or text.</p>${optionsOf(A).filter(o => o.label && isOpen(A, o)).map(o => html`<p>${o.label}: <b>${shownOf(A, o).n}</b></p>`)}${A.groups.map(g => html`<h3>${g.dates.length > 1 ? `${g.title}` : day(g.dates[0])}</h3><ul class="plans">${A.S.plan.visits.filter(v => g.dates.includes((A.state.pin && A.state.pin[v.id]) || v.days[0])).map(v => html`<li><button type="button" data-open="stop" data-id="${v.id}"><b>${P[v.at].n}</b><span>${v.what || ''}${v.spare ? '. Only if needed' : ''}${v.by ? '. ' + v.by : ''}${A.state.skip && A.state.skip[v.id] ? '. Taken out' : ''}</span></button></li>`)}</ul>`)}<footer><button type="button" class="btn p" data-open="stop">Add a stop</button></footer>`;
  },
  stop(A, id) {
    const v = id && A.S.plan.visits.find(v => v.id === id), P = v ? A.plan.places[v.at] : null, d = v ? (A.state.pin && A.state.pin[v.id]) || v.days[0] : A.day.dates[0], w = P && P.hours ? windows(P, d) : [];
    return html`${top(v ? P.n : 'New stop')}${v ? '' : field('Name', html`<input name="name" required maxlength="60" placeholder="City library">`)}${v ? field('Name', html`<input name="name" required maxlength="60" value="${P.n}">`) : ''}${find(v ? 'Change the address' : 'Address')}<p class="chosen">${v ? P.a || '' : ''}</p><input type="hidden" name="ll" value="${P ? P.ll.join(',') : ''}"><input type="hidden" name="a" value="${P ? P.a || '' : ''}">
<div class="two">${field('Day', html`<input name="day" type="date" required value="${d}">`)}${field('Minutes there', html`<input name="dur" type="number" min="0" max="1440" step="5" inputmode="numeric" value="${v ? v.dur ?? 30 : 30}">`)}</div><div class="two">${field('Open from', html`<input name="from" type="time" value="${w[0] ? T(w[0][0]) : ''}">`)}${field('Last entry', html`<input name="last" type="time" value="${w[0] ? T(w.at(-1)[1]) : ''}">`)}</div>${w.length > 1 ? html`<small>This place opens twice that day (${w.map(x => `${T(x[0])} to ${T(x[2])}`).join(', ')}). Leave the times alone to keep that.</small>` : html`<small>Leave the times empty if it does not matter.</small>`}
${field('What for', html`<input name="what" maxlength="120" value="${v ? v.what || '' : ''}">`)}${field('To do, one per line', html`<textarea name="do" rows="4">${v && v.do ? v.do.join('\n') : ''}</textarea>`)}${field('If it goes wrong', html`<input name="miss" maxlength="200" value="${v ? v.miss || '' : ''}">`)}
<p class="err" hidden></p><footer>${v ? html`<button type="button" class="btn bad" data-remove-stop="${v.id}">Remove</button>` : ''}<button class="btn p">Save</button></footer>`;
  },
  json(A) { return html`${top('Edit as text')}<p>The whole plan: places, opening hours, papers and stops. It is checked before it is saved.</p><textarea name="json" class="code" spellcheck="false" rows="18">${JSON.stringify(A.plan, null, 1)}</textarea><p class="err" hidden></p><footer>${A.plans.length > 1 ? html`<button type="button" class="btn bad" data-remove-plan>Remove this plan</button>` : ''}<button class="btn p">Save</button></footer>`; },
};
export { hm };
