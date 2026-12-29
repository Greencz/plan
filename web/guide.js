// A journey as steps you can walk through on the map. A stop may bring its own steps (`guide` in the plan), with words
// and lines somebody checked; every other journey is cut into steps from the timetable. Pure functions, no screen here.
import { decode, metres } from './engine.js';

const WORD = { metro: 'Metro', tram: 'Tram', bus: 'Bus', ferry: 'Ferry', funicular: 'Funicular', train: 'Train' };
const NEAR = 500;   // metres: further than this from its first point, a written guide no longer fits where you are
export const isRide = s => !!WORD[s.m];

function written(it) {
  const g = it.v.guide, first = g && g[0] && (g[0].ll || decode(g[0].p)[0]), from = it.leg && it.leg.need && it.leg.need.a;
  if (!first || (from && metres(from, first) > NEAR)) return null;
  const live = ((it.leg && it.leg.legs) || []).filter(l => l.m !== 'walk');
  return g.map(s => {
    const pts = s.p ? decode(s.p) : [], i = s.n ? live.findIndex(l => l.m === s.m && l.n === s.n) : -1;
    return { m: s.m || 'walk', n: s.n || '', t: s.t, x: s.x || '', pts, ll: s.ll || pts[0], leg: i < 0 ? null : live.splice(i, 1)[0] };
  });
}
function timetable(leg, end) {
  const out = []; let at = null;
  const legs = ((leg && leg.legs) || []).filter(l => l.arr - l.dep > 0 || l.m !== 'walk');
  legs.forEach((l, i) => {
    const pts = decode(l.p), ll = pts[0] || at, next = legs[i + 1], min = Math.max(1, Math.round(l.arr - l.dep));
    at = pts.at(-1) || at;
    if (l.m !== 'walk') out.push({ m: l.m, n: l.n, t: `${WORD[l.m] || 'Ride'} ${l.n}${l.h ? ' towards ' + l.h : ''}`, x: `${l.trk && l.m === 'train' ? `Platform ${l.trk}. ` : ''}Get on at ${l.f}. Get off after ${l.s} ${l.s === 1 ? 'stop' : 'stops'}, at ${l.t}.`, pts, ll, leg: l });
    else if (l.f && l.f === l.t) out.push({ m: 'walk', n: '', t: `Change at ${l.t}`, x: `${min} min on foot${next ? `, to ${(WORD[next.m] || 'line').toLowerCase()} ${next.n}` : ''}.`, pts, ll, leg: l });
    else out.push({ m: 'walk', n: '', t: `Walk to ${next ? l.t || 'the stop' : end.n}`, x: `${min} min${l.d ? `, ${l.d < 950 ? Math.round(l.d / 10) * 10 + ' m' : (l.d / 1000).toFixed(1) + ' km'}` : ''}.${next || !end.a ? '' : ` ${end.a}`}`, pts, ll, leg: l });
  });
  // a step without a line of its own starts where the next one does
  for (let i = out.length - 1; i >= 0; i--) out[i].ll ||= out[i + 1] && out[i + 1].ll;
  return out.filter(s => s.ll);
}

/* The steps of one card: a stop, or a train with the way to its station. [] when there is nothing to show. */
export function stepsOf(e, places) {
  if (!e) return [];
  if (e.tr) { const P = places[e.tr.trip.from], Q = places[e.tr.trip.to]; return [...timetable(e.tr.leg, P), ...timetable(e.tr.pick, Q)]; }
  const { it } = e;
  if (it.by || it.call || ['done', 'missed', 'notready', 'nothing'].includes(it.st) || (it.leg && it.leg.here)) return [];
  return written(it) || timetable(it.leg, places[it.place]);
}
/* What the map has to show for one step: its line, or the point where it happens. */
export const pointsOf = s => (s.pts.length > 1 ? s.pts : [s.ll]);
