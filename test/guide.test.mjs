import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, checkPlan } from '../web/engine.js';
import { stepsOf, isRide, pointsOf } from '../web/guide.js';
import { card, routeView, groups, entries } from '../web/views.js';
import { encode } from '../server/lines.mjs';
import { example, tramEverywhere, MON, TUE, WED } from './help.mjs';

const text = h => String(h).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const app = (change = () => {}, legs = p => tramEverywhere(p, [MON, TUE, WED])) => {
  const p = example(); change(p); const S = solve(p, {}, legs(p)), A = { plan: p, state: { visits: {} }, S, owner: true, act: 0, step: null, panel: '', groups: groups(p, S), sim: {} };
  A.day = A.groups.find(g => g.dates.includes(MON)); A.list = entries(S, A.day); A.act = A.list.findIndex(e => e.it && e.it.place === 'hall'); return A;
};
const guide = p => { const v = p.visits.find(v => v.at === 'hall'); v.guide = [{ m: 'ticket', ll: p.places.stay.ll, t: 'Buy a ticket' }, { m: 'tram', n: '22', t: 'Tram 22 to the square', p: encode([p.places.stay.ll, p.places.hall.ll]) }, { t: 'Through the gate', ll: p.places.hall.ll }]; };

test('a journey from the timetable becomes steps with a place on the map', () => {
  const a = [16.6, 49.2], b = [16.61, 49.2], it = { st: 'ok', place: 'x', v: {}, leg: { legs: [
    { m: 'walk', f: '', t: 'Park', dep: 480, arr: 485, d: 400, p: encode([a, b]) }, { m: 'metro', n: 'C', h: 'Letňany', f: 'Park', t: 'Square', s: 1, dep: 486, arr: 488, p: encode([b, a]) },
    { m: 'walk', f: 'Square', t: 'Square', dep: 488, arr: 490, d: 60, p: '' }, { m: 'metro', n: 'B', h: 'Zličín', f: 'Square', t: 'Gate', s: 5, dep: 492, arr: 500, p: encode([a, b]) }, { m: 'walk', f: 'Gate', t: '', dep: 500, arr: 504, d: 300, p: encode([b, a]) }] } };
  const s = stepsOf({ it }, { x: { n: 'Office', a: 'High Street 1', ll: a } });
  assert.deepEqual(s.map(x => x.t), ['Walk to Park', 'Metro C towards Letňany', 'Change at Square', 'Metro B towards Zličín', 'Walk to Office']);
  assert.match(s[1].x, /Get off after 1 stop, at Square/); assert.match(s[2].x, /to metro B/); assert.match(s[4].x, /High Street 1/);
  assert.ok(s.every(x => x.ll && pointsOf(x).length)); assert.deepEqual(s[2].ll, a);
});
test('a written guide wins, and takes its times from the live connection', () => {
  const A = app(guide), s = stepsOf(A.list[A.act], A.S.places);
  assert.deepEqual(s.map(x => x.t), ['Buy a ticket', 'Tram 22 to the square', 'Through the gate']);
  assert.ok(s[1].leg && s[1].leg.dep >= 300); assert.equal(s.filter(isRide).length, 1);
});
test('a written guide is left out when the journey starts somewhere else', () => {
  const A = app(p => { guide(p); p.visits.find(v => v.at === 'hall').guide[0].ll = [10, 50]; });
  assert.doesNotMatch(stepsOf(A.list[A.act], A.S.places).map(x => x.t).join(), /Buy a ticket/);
});
test('the lines of a written guide are kept while they run, even when another way is a little quicker', () => {
  const its = (n, run) => { const o = []; for (let t = 300; t < 1300; t += 2) o.push({ dep: t, arr: t + run, legs: [{ m: 'tram', n, f: 'A', t: 'B', h: 'C', s: 3, dep: t, arr: t + run, sdep: t, sarr: t + run, p: '' }] }); return o; };
  const legs = keep => p => { const l = tramEverywhere(p, [MON, TUE, WED]); for (const e of Object.values(l)) e.its = [...(keep ? its('22', 14) : []), ...its('5', 9)]; return l; };
  const line = A => A.list[A.act].it.leg.legs[0].n;
  assert.equal(line(app(guide, legs(true))), '22'); assert.equal(line(app(guide, legs(false))), '5'); assert.equal(line(app(() => {}, legs(true))), '5');
});
test('stops that are done, missed or a call have no way to show', () => {
  const A = app(), e = A.list[A.act];
  for (const st of ['done', 'missed']) assert.deepEqual(stepsOf({ it: { ...e.it, st } }, A.S.places), []);
  assert.deepEqual(stepsOf({ it: { ...e.it, call: true } }, A.S.places), []);
  assert.doesNotMatch(String(card(A, { ...e, it: { ...e.it, st: 'done', end: 600 } }, A.act)), /data-way/);
});
test('the card offers the way, and the guide replaces the cards one step at a time', () => {
  const A = app(guide); assert.match(String(routeView(A)), new RegExp(`data-way="${A.act}"`));
  A.step = 0; let h = String(routeView(A)); assert.match(text(h), /Step 1 of 3 .*Buy a ticket/); assert.match(h, /data-go="-1" disabled/); assert.doesNotMatch(h, /class="cards"/);
  A.step = 1; assert.match(text(routeView(A)), /Tram 22 to the square .*Leaves \d\d:\d\d , there at \d\d:\d\d/);
  A.step = 2; h = String(routeView(A)); assert.match(text(h), /Finish/); assert.match(h, /data-step="2" aria-current="step"/);
});
test('a guide without a title or a place is refused in words', () => {
  const p = example(); p.visits[0].guide = [{ t: 'Somewhere' }]; assert.throws(() => checkPlan(p), /needs a title "t" and a place/);
  p.visits[0].guide = 'left, then right'; assert.throws(() => checkPlan(p), /must be a list of steps/);
  p.visits[0].guide = [{ t: 'Here', ll: [16.6, 49.2] }]; assert.ok(checkPlan(p));
});
