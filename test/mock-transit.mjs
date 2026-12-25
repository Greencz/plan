// A pretend journey service with the same answers as the real one, for tests and for trying delays by hand.
//   node test/mock-transit.mjs 4291        then e.g.  curl -d '{"late":{"22":12},"cancel":["A"]}' localhost:4291/control
// "22" is the whole line, "22@06:20" one tram by its planned time in UTC.
// Between any two places runs metro A every 6 minutes and tram 22 every 10; far apart, a train every hour.
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { encode } from '../server/lines.mjs';

export function answer(ctl = {}) {
  const late = new Proxy({}, { get: (_, k) => (ctl.late || {})[k] }), cancel = { includes: n => (ctl.cancel || []).includes(n) }, iso = ms => new Date(ms).toISOString().slice(0, 19) + 'Z', M = 60000;
  const dist = (a, b) => Math.hypot((b[0] - a[0]) * 71500, (b[1] - a[1]) * 111320);
  const line = (n, mode, every, speed, extra) => ({ n, mode, every, speed, extra });
  function ride(a, b, l, dep) {
    const d = dist(a, b), w = l.mode === 'LONG_DISTANCE' ? 2 : 4, run = Math.round(d / l.speed) + 2, x = late[`${l.n}@${iso(dep).slice(11, 16)}`] || late[l.n] || 0, at = dep + x * M, off = cancel.includes(l.n);
    const mid = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], g = (p, q) => ({ points: encode([p, q]), precision: 6 });
    const stop = (name, p, arr, dp, sa, sd) => ({ name, lat: p[1], lon: p[0], ...(arr ? { arrival: iso(arr), scheduledArrival: iso(sa) } : {}), ...(dp ? { departure: iso(dp), scheduledDeparture: iso(sd) } : {}), track: '2', scheduledTrack: '2' });
    const wk = (from, to, s, e, p, q) => ({ mode: 'WALK', from: { name: from, lat: p[1], lon: p[0] }, to: { name: to, lat: q[1], lon: q[0] }, startTime: iso(s), endTime: iso(e), scheduledStartTime: iso(s), scheduledEndTime: iso(e), distance: (e - s) / M * 75, legGeometry: g(p, q) });
    const A = mid(.06), B = mid(.94), arr = at + run * M, id = `${iso(dep).slice(0, 16)}_${l.n.replace(/\W/g, '')}_${a.map(v => v.toFixed(3))}_${b.map(v => v.toFixed(3))}`;
    return { trip: { id, l, A, B, at, arr, dep, run }, startTime: iso(at - w * M), endTime: iso(arr + w * M), duration: (run + 2 * w) * 60, legs: [
      wk('START', `Stop ${l.n} one`, at - w * M, at, a, A),
      { mode: l.mode, from: stop(`Stop ${l.n} one`, A, null, at, null, dep), to: stop(`Stop ${l.n} two`, B, arr, null, dep + run * M, null), startTime: iso(at), endTime: iso(arr), scheduledStartTime: iso(dep), scheduledEndTime: iso(dep + run * M), realTime: !!(x || ctl.live), cancelled: off, headsign: 'Far end', routeShortName: l.n, displayName: l.n, agencyName: l.extra || 'City', tripId: id, intermediateStops: [{}, {}], legGeometry: g(A, B) },
      wk(`Stop ${l.n} two`, 'END', arr, arr + w * M, B, b)] };
  }
  const trips = new Map();
  return (path, q) => {
    const ll = s => s.split(',').map(Number).reverse();
    if (path === '/api/v5/plan') {
      const a = ll(q.get('fromPlace')), b = ll(q.get('toPlace')), t = Date.parse(q.get('time')), n = +q.get('numItineraries') || 5, by = q.get('arriveBy') === 'true', d = dist(a, b), far = d > 60000;
      const ls = far ? [line('EC 1', 'LONG_DISTANCE', 60, 1700, 'České dráhy, a.s.')] : [line('A', 'SUBWAY', 6, 420), line('22', 'TRAM', 10, 260)], its = [];
      for (const l of ls) for (let k = -60; k <= 60; k++) { const step = l.every * M, dep = Math.floor(t / step) * step + k * step, i = ride(a, b, l, dep); trips.set(i.trip.id, i); const s = Date.parse(i.startTime), e = Date.parse(i.endTime); if (by ? e <= t && s > t - 7200000 : s >= t && s < t + (far ? 5 : 1.5) * 3600000) its.push(i); }
      its.sort((x, y) => (by ? Date.parse(y.startTime) - Date.parse(x.startTime) : Date.parse(x.endTime) - Date.parse(y.endTime)));
      const w = Math.round(d * 1.25 / 75);
      return { itineraries: its.slice(0, n).map(({ trip, ...i }) => i).sort((x, y) => (x.startTime < y.startTime ? -1 : 1)), direct: d < 4000 ? [{ duration: w * 60, legs: [{ mode: 'WALK', distance: d * 1.25, legGeometry: { points: encode([a, b]), precision: 6 }, from: { name: 'START' }, to: { name: 'END' }, startTime: iso(t), endTime: iso(t + w * M) }] }] : [] };
    }
    if (path === '/api/v5/trip') { const o = trips.get(q.get('tripId')); if (!o) return { legs: [] }; const x = (late[`${o.trip.l.n}@${iso(o.trip.dep).slice(11, 16)}`] || late[o.trip.l.n] || 0) * M, leg = structuredClone(o.legs[1]); leg.realTime = true; leg.cancelled = cancel.includes(o.trip.l.n); leg.from.departure = iso(o.trip.dep + x); leg.to.arrival = iso(o.trip.dep + o.trip.run * M + x); leg.intermediateStops = []; return { legs: [leg] }; }
    if (path === '/api/v1/geocode') return [{ type: 'ADDRESS', name: q.get('text'), street: 'Main Street', houseNumber: '5', lat: 49.195, lon: 16.608, tz: 'Europe/Prague', areas: [{ name: 'Brno', adminLevel: 8, default: true }] }];
    if (path === '/api/v1/one-to-all') { const c = ll(q.get('one')), all = []; for (let x = -8; x <= 8; x++) for (let y = -8; y <= 8; y++) { const p = [c[0] + x * .006, c[1] + y * .004]; all.push({ place: { lat: p[1], lon: p[0] }, duration: Math.min(50, 3 + Math.round(dist(c, p) / 300)) }); } return { all }; }
    return null;
  };
}
/* fetch, but answered here */
export const fetcher = ctl => { const a = answer(ctl), f = async url => { const u = new URL(url); f.n = (f.n || 0) + 1; if (ctl.down) throw new Error('down'); const j = a(u.pathname, u.searchParams); return { ok: !!j, status: j ? 200 : 404, json: async () => j }; }; return f; };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ctl = {}, a = answer(ctl);
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/control') { let s = ''; req.on('data', d => { s += d; }).on('end', () => { for (const k of Object.keys(ctl)) delete ctl[k]; Object.assign(ctl, JSON.parse(s || '{}')); res.end(JSON.stringify(ctl) + '\n'); }); return; }
    if (ctl.down) { res.statusCode = 503; return res.end('down'); }
    const j = a(u.pathname, u.searchParams); res.statusCode = j ? 200 : 404; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(j || {}));
  }).listen(+process.argv[2] || 4291, '127.0.0.1');
}
