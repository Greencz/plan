// Journeys from Transitous (https://transitous.org), a free community service: timetables plus live delays.
// Be light on it: a hard limit per day, one request at a time, and nothing is asked twice while it is fresh.
import { minsOn, toMs } from '../web/engine.js';
import { slim } from './lines.mjs';

const MODES = { WALK: 'walk', SUBWAY: 'metro', TRAM: 'tram', BUS: 'bus', COACH: 'bus', FERRY: 'ferry', FUNICULAR: 'funicular', CABLE_CAR: 'funicular', AERIAL_LIFT: 'funicular' };
const mode = m => MODES[m] || (/RAIL|DISTANCE|TRAIN/.test(m) ? 'train' : m === 'SUBURBAN' ? 'train' : 'bus');
const OPS = [[/České dráhy|^ČD/i, 'ČD'], [/regiojet/i, 'RegioJet'], [/leo express/i, 'Leo Express'], [/pkp/i, 'PKP Intercity']];

export function lineName(l) {
  const short = (l.routeShortName || '').trim(), full = (l.displayName || short).trim();
  if (mode(l.mode) !== 'train') return short || full;
  const inside = full.match(/\(([A-Za-z]{1,4} ?\d+)\)/);                 // "Ex1 (EC 140)" is the EC 140
  if (inside && !/^Px/.test(inside[1])) return inside[1];
  return full.replace(/\s*\([^)]*\)/g, '').trim() || short || 'Train';
}

/* One itinerary in the app's own short form. Times are minutes after midnight of `date`. */
export function tidy(it, date, tz) {
  const at = s => Math.round(minsOn(Date.parse(s), date, tz));
  const legs = it.legs.map(l => {
    const m = mode(l.mode), g = l.legGeometry || {};
    const o = { m, f: l.from.name === 'START' ? '' : l.from.name || '', t: l.to.name === 'END' ? '' : l.to.name || '', dep: at(l.startTime), arr: at(l.endTime), p: g.precision && g.precision !== 6 ? '' : slim(g.points, m === 'train' ? .0008 : .00002) };
    if (m === 'walk') { o.d = Math.round(l.distance || 0); return o; }
    Object.assign(o, { n: lineName(l), h: l.headsign || '', s: (l.intermediateStops || []).length + 1, sdep: at(l.scheduledStartTime || l.startTime), sarr: at(l.scheduledEndTime || l.endTime), trip: l.tripId || '' });
    if (l.realTime) o.rt = 1;
    if (l.cancelled || (l.from && l.from.cancelled) || (l.to && l.to.cancelled)) o.x = 1;
    if (l.from && l.from.track && m === 'train') { o.trk = l.from.track; if (l.from.scheduledTrack && l.from.scheduledTrack !== l.from.track) o.trk0 = l.from.scheduledTrack; }
    if (m === 'train') { const op = OPS.find(o => o[0].test(l.agencyName || '')); o.op = op ? op[1] : l.agencyName || ''; }
    return o;
  });
  return { dep: at(it.startTime), arr: at(it.endTime), legs };
}

const main = it => it.legs.find(l => l.m !== 'walk');
const number = n => (String(n).match(/\d+/) || [''])[0];
/* Several feeds can carry the same train. Keep the one from the Czech national timetable. */
export function dropTwins(its) {
  const out = [];
  for (const i of its) {
    const a = main(i);
    const twin = a && a.m === 'train' ? out.findIndex(o => { const b = main(o); return b && b.m === 'train' && number(b.n) && number(b.n) === number(a.n) && Math.abs(b.sdep - a.sdep) <= 8; }) : -1;
    if (twin < 0) { out.push(i); continue; }
    const score = x => x.legs.filter(l => l.m !== 'walk').length * 10 - (/CZPTT/.test(main(x).trip) ? 5 : 0);
    if (score(i) < score(out[twin])) out[twin] = i;
  }
  return out;
}

/* Puts a fresh answer into what is already known. A connection the answer should contain but does not is gone. */
export function merge(old, fresh, nowMin, asked = null) {
  const same = i => i.legs.filter(l => l.m !== 'walk').map(l => l.trip || `${l.n}@${l.sdep}`).join('+');
  const got = new Set(fresh.map(same));
  const from = Math.min(asked ?? Infinity, ...fresh.map(i => i.dep)), to = Math.max(...fresh.map(i => i.dep));
  const keep = (old || []).filter(i => !got.has(same(i)) && !(i.dep > from && i.dep < to && (nowMin == null || i.dep > nowMin)));
  return [...retime(keep, fresh.flatMap(i => i.legs)), ...fresh].sort((a, b) => a.dep - b.dep).slice(-60);
}
/* One tram can be part of several known journeys. What is heard about it in one counts for all of them,
   and a journey whose change can no longer be caught is dropped. */
export function retime(its, heard) {
  const live = new Map(heard.filter(l => l.trip && l.rt).map(l => [l.trip, { d: l.dep - l.sdep, a: l.arr - l.sarr, x: l.x }]));
  return its.flatMap(i => {
    if (!i.legs.some(l => live.has(l.trip))) return [i];
    const legs = i.legs.map(l => { const h = live.get(l.trip); return h ? { ...l, dep: l.sdep + h.d, arr: l.sarr + h.a, rt: 1, ...(h.x ? { x: 1 } : {}) } : { ...l }; });
    const first = legs.findIndex(l => l.m !== 'walk');
    for (let k = first - 1, t = legs[first].dep; k >= 0; k--) { const d = legs[k].arr - legs[k].dep; legs[k].arr = t; legs[k].dep = t -= d; }
    let t = legs[first].arr;
    for (const l of legs.slice(first + 1)) {
      if (l.m === 'walk') { const d = l.arr - l.dep; l.dep = t; l.arr = t += d; } else { if (t - 1 > l.dep) return []; t = l.arr; }
    }
    return [{ ...i, legs, dep: legs[0].dep, arr: legs.at(-1).arr }];
  });
}

export function createTransit({ base = 'https://api.transitous.org', agent = 'plan-app/1.0', tz, cap = 600, now = Date.now, fetcher = fetch, log = () => {}, count = { day: '', n: 0 }, onCount = () => {} }) {
  let line = Promise.resolve();
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const left = () => (count.day === today() ? cap - count.n : cap);
  function ask(path, params) {
    const go = async () => {
      if (left() <= 0) throw new Error('daily limit reached');
      if (count.day !== today()) { count.day = today(); count.n = 0; }
      count.n++; onCount(count);
      const r = await fetcher(`${base}${path}?${new URLSearchParams(params)}`, { headers: { 'User-Agent': agent, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`the timetable service answered ${r.status}`);
      return r.json();
    };
    const p = line.then(go, go);
    line = p.catch(e => log('transit', path, e.message));
    return p;
  }
  const ll = p => `${p[1].toFixed(6)},${p[0].toFixed(6)}`;
  return {
    left, count,
    /* Journeys around a moment: { its, walk } */
    async plan(a, b, date, { t = null, by = null, rail = false, n = 6 }, zone = tz) {
      const at = by != null && t == null ? by : t ?? by;
      const j = await ask('/api/v5/plan', { fromPlace: ll(a), toPlace: ll(b), time: new Date(toMs(date, at, zone)).toISOString().slice(0, 19) + 'Z', arriveBy: String(by != null && t == null), numItineraries: String(n), ...(rail ? { transitModes: 'RAIL' } : {}) });
      const its = dropTwins((j.itineraries || []).map(i => tidy(i, date, zone)).filter(i => i.legs.some(l => l.m !== 'walk') && i.arr - i.dep < 900));
      const d = (j.direct || []).filter(x => x.legs.length === 1 && x.legs[0].mode === 'WALK').sort((x, y) => x.duration - y.duration)[0];
      const walk = d && !rail ? { dur: Math.max(1, Math.round(d.duration / 60)), dist: Math.round(d.legs[0].distance || 0), p: slim((d.legs[0].legGeometry || {}).points, .00002) } : null;
      return { its, walk };
    },
    /* Where one tram or train is now: stop name -> times */
    async trip(id, date, zone = tz) {
      const j = await ask('/api/v5/trip', { tripId: id });
      const l = (j.legs || [])[0];
      if (!l) return null;
      const at = s => (s ? Math.round(minsOn(Date.parse(s), date, zone)) : null);
      const stops = [l.from, ...(l.intermediateStops || []), l.to].map(s => ({ n: s.name, dep: at(s.departure), arr: at(s.arrival), sdep: at(s.scheduledDeparture), sarr: at(s.scheduledArrival), x: !!s.cancelled, trk: s.track || '' }));
      return { rt: !!l.realTime, x: !!l.cancelled, stops };
    },
    async places(text) {
      const j = await ask('/api/v1/geocode', { text });
      return (j || []).filter(x => Number.isFinite(x.lat)).slice(0, 8).map(x => ({ n: x.name, a: [x.street && x.type === 'ADDRESS' && x.name === x.street ? '' : x.street, x.houseNumber, ...(x.areas || []).filter(a => a.default || a.adminLevel <= 4).map(a => a.name)].filter(Boolean).join(', '), ll: [x.lon, x.lat], tz: x.tz || '' }));
    },
    /* Minutes from every stop around to one place, for an ordinary weekday morning */
    async reach(place, date, min, zone = tz) {
      const j = await ask('/api/v1/one-to-all', { one: ll(place), time: new Date(toMs(date, min, zone)).toISOString().slice(0, 19) + 'Z', maxTravelTime: '50', arriveBy: 'true' });
      const seen = new Map();
      for (const x of j.all || []) { const k = x.place.lon.toFixed(4) + ',' + x.place.lat.toFixed(4), d = Math.round(x.duration > 50 ? x.duration / 60 : x.duration); if (!seen.has(k) || seen.get(k) > d) seen.set(k, d); }
      return [...seen].map(([k, d]) => [...k.split(',').map(Number), d]);
    },
  };
}
