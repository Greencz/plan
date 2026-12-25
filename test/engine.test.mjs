import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, T, local, toMs, minsOn, windows, nextUp, verdict, needs, checkPlan, decode, travel, snapshot, variants, legKey } from '../web/engine.js';
import { encode, thin } from '../server/lines.mjs';
import { example, tramEverywhere, at, MON, TUE, WED } from './help.mjs';

const days = [MON, TUE, WED], setup = o => { const p = example(); return [p, tramEverywhere(p, days, o)]; };
const get = (S, id, date) => S.days.flatMap(d => d.items).filter(i => i.id === id && (!date || i.date === date)).at(-1);

test('times survive the change to summer time', () => {
  assert.equal(new Date(toMs('2027-03-28', 60, 'Europe/Prague')).toISOString(), '2027-03-28T00:00:00.000Z');
  assert.equal(new Date(toMs('2027-03-28', 600, 'Europe/Prague')).toISOString(), '2027-03-28T08:00:00.000Z');
  assert.equal(new Date(toMs('2027-07-01', 600, 'Africa/Cairo')).toISOString(), '2027-07-01T07:00:00.000Z');
  assert.equal(local(Date.parse('2026-12-31T23:30:00Z'), 'Europe/Prague').date, '2027-01-01');
  assert.equal(Math.round(minsOn(Date.parse('2027-01-01T00:10:00Z'), '2026-12-31', 'Europe/Prague')), 1510);
});
test('an ordinary day fits, in order, and leaves in time to be early', () => {
  const [p, L] = setup(), S = solve(p, {}, L), a = get(S, 'a');
  assert.deepEqual(S.days[0].items.map(i => i.id), ['a', 'b', 'c']);
  assert.equal(T(a.start), '08:00'); assert.ok(a.arr <= 465 && a.arr > 450);
  assert.equal(T(get(S, 'b').start), '10:00', 'waits for the library to open');
  assert.deepEqual(get(S, 'c').work.map(w => w.p), ['form', 'photo']);
  assert.equal(verdict(S, [MON]).t, 'Everything fits');
  assert.ok(S.papers.every(x => x.complete));
});
test('a queue pushes the day back, a long one into the afternoon session', () => {
  const [p, L] = setup();
  const S = solve(p, {}, L, null, { sim: { late: { a: 260 } } });
  assert.equal(T(get(S, 'a').start), '13:00'); assert.equal(get(S, 'a').k, 1);
  assert.ok(get(S, 'c').start > get(S, 'a').start);
});
test('what no longer fits moves to its next open day, and the papers with it', () => {
  const [p, L] = setup(), S = solve(p, {}, L, null, { sim: { late: { a: 700 } } });
  assert.equal(get(S, 'a', MON).st, 'missed'); assert.equal(get(S, 'a', MON).to, WED, 'closed on Tuesday, so Wednesday');
  assert.deepEqual(S.moves.map(m => m.id), ['a']);
});
test('another order is tried when the planned one loses a stop', () => {
  const [p, L] = setup();
  p.papers = []; p.places.post.hours = { dates: { [MON]: ['08:00-08:45'] } }; p.visits[2].days = [MON]; p.visits[1].days = [MON];
  const S = solve(p, {}, L);
  assert.ok(['ok', 'tight'].includes(get(S, 'c').st)); assert.ok(get(S, 'c').start < get(S, 'a').start, 'the post office that closes first goes first');
});
test('a second round appears only when it is needed', () => {
  const [p, L] = setup();
  p.visits.push({ id: 'a2', at: 'hall', days: [MON], spare: true, dur: 20 }); p.papers[1].steps = [{ at: 'lib', n: 'x' }, { at: 'hall', n: 'y' }];
  const S = solve(p, {}, L);
  assert.deepEqual(get(S, 'a2').work.map(w => w.p), ['photo']);
  p.papers[1].steps.pop();
  assert.equal(get(solve(p, {}, L), 'a2').st, 'nothing');
});
test('something not ready yet waits for its day', () => {
  const [p, L] = setup();
  p.papers[0].steps[0].takes = { days: 1, from: '09:00' };
  const S = solve(p, {}, L);   // the stamp is only ready on Wednesday, the next day the office is open
  assert.deepEqual(get(S, 'b').work.map(w => w.p), ['photo']);
  assert.equal(S.papers[0].complete, false);
  const S2 = solve(p, { ready: { 'form.1': `${MON}T09:30` } , steps: { 'form.0': { d: MON, t: 490, v: 'a' } }, visits: { a: { done: 490, d: MON } } }, L);
  assert.deepEqual(get(S2, 'b').work.map(w => w.p), ['form', 'photo']);
});
test('a cancelled tram is never offered, a late one counts with its real time', () => {
  const p = example(), L = tramEverywhere(p, days, { off: (d, t) => t >= 430 && t <= 460, delay: (d, t) => (t === 420 ? 9 : 0) }), a = get(solve(p, {}, L), 'a');
  assert.equal(a.leg.legs[0].sdep, 420); assert.equal(a.leg.legs[0].dep, 429); assert.equal(a.arr, 443);
});
test('silence never moves a stop to another day', () => {
  const [p, L] = setup();
  for (const h of ['08:40', '11:00', '16:00', '23:30']) { const S = solve(p, {}, L, at(MON, h)); assert.equal(S.moves.length, 0, h); assert.ok(get(S, 'a').confirm, h); }
  assert.equal(solve(p, {}, L, at(TUE, '09:00')).moves.length, 0);
});
test('"still waiting" is what does move it', () => {
  const [p, L] = setup(), S = solve(p, { visits: { a: { d: MON, until: 690 } } }, L, at(MON, '09:00'));
  assert.equal(get(S, 'a').end, 690); assert.ok(get(S, 'b').start >= 690);
  const late = solve(p, { visits: { a: { d: MON, until: 1110 } } }, L, at(MON, '16:30'));
  assert.equal(get(late, 'b', MON).to, TUE); assert.equal(get(late, 'c', MON).to, TUE, 'and what depends on it goes along');
  assert.ok(late.papers.every(x => x.complete), 'so everything still gets done');
});
test('what to do now follows the clock', () => {
  const [p, L] = setup(), on = h => nextUp(solve(p, {}, L, at(MON, h)));
  assert.equal(on('06:30').phase, 'before'); assert.equal(on('07:34').phase, 'going'); assert.equal(on('08:10').phase, 'there'); assert.equal(on('08:33').phase, 'confirm');
  const S = solve(p, { visits: { a: { done: 505, d: MON } } }, L, at(MON, '08:26'));
  assert.equal(nextUp(S).it.id, 'b');
});
test('the train home: the one you picked, or the next one you can reach', () => {
  const [p, L] = setup();
  p.places.far = { n: 'Far town', ll: [18.2, 49.8] }; p.places.sta = { n: 'Station', ll: [16.6125, 49.1905] };
  p.trips = [{ id: 'home', from: 'sta', to: 'far', date: MON, dates: [MON, TUE], kind: 'home', pick: '12:00' }];
  const all = tramEverywhere(p, days, { every: 60, run: 120, n: 'EC 1' }), l2 = { ...tramEverywhere(p, days), ...Object.fromEntries(Object.entries(all).filter(([k]) => k.includes('>18.2000'))) };
  const trip = S => S.days.flatMap(d => d.trips).at(-1);
  assert.equal(T(trip(solve(p, {}, l2)).pick.sdep), '12:00');
  const S = solve(p, {}, l2, null, { sim: { queue: { c: 60 } } });
  assert.equal(T(trip(S).pick.sdep), '13:00'); assert.ok(trip(S).changed);
  const moved = solve(p, { pin: { c: TUE } }, l2); assert.equal(trip(moved).date, TUE, 'a stop on the next day takes the train with it');
});
test('two ways of doing January are both worked out', () => {
  const p = example(); p.options = [{ id: 'x', q: '?', choices: [{ id: 'me', n: '' }, { id: 'you', n: '' }] }]; p.visits[0].opt = { x: 'me' };
  assert.deepEqual(variants(p, {}), [{ x: 'me' }, { x: 'you' }]); assert.deepEqual(variants(p, { opt: { x: 'you' } }), [{ x: 'you' }]);
  assert.equal(get(solve(p, { opt: { x: 'you' } }, {}), 'a'), undefined);
});
test('without a timetable the plan still stands, with estimates, and says what to look up', () => {
  const p = example(), S = solve(p, {}, {});
  assert.equal(verdict(S, [MON]).t, 'Everything fits'); assert.ok(needs(S).every(n => n.est)); assert.equal(needs(S).length, 3);
});
test('map lines keep their shape', () => {
  const pts = Array.from({ length: 400 }, (_, i) => [14 + i / 1000, 50 + Math.sin(i / 40) / 100]), back = decode(encode(pts));
  assert.equal(back.length, 400); assert.ok(back.every((q, i) => Math.abs(q[0] - pts[i][0]) < 1e-5 && Math.abs(q[1] - pts[i][1]) < 1e-5));
  const t = thin(pts, .0002); assert.ok(t.length < 80); assert.deepEqual([t[0], t.at(-1)], [pts[0], pts.at(-1)]);
  assert.deepEqual(decode(encode([[-0.1, -33.9], [-0.2, 33.9]])), [[-0.1, -33.9], [-0.2, 33.9]]);
});
test('a pasted plan is checked in plain words', () => {
  assert.ok(checkPlan(example()));
  const broken = f => () => { const p = example(); f(p); checkPlan(p); };
  assert.throws(broken(p => { p.title = ''; }), /title/); assert.throws(broken(p => { p.visits[0].at = 'moon'; }), /does not exist/); assert.throws(broken(p => { p.visits[1].id = 'a'; }), /share the id/);
  assert.throws(broken(p => { p.places.hall.ll = [200, 0]; }), /position/); assert.throws(broken(p => { p.places.hall.hours.week[1] = ['8-12']; }), /Opening hours/); assert.throws(broken(p => { p.tz = 'Mars/One'; }), /time zone/); assert.throws(() => checkPlan([]), /object/);
});
test('walking wins when it is short, and one address needs no journey', () => {
  const a = [16.6, 49.19], b = [16.604, 49.192], L = { '16.6000,49.1900>16.6040,49.1920|2027-03-01': { its: [], walk: { dur: 6, dist: 400, p: '' } } };
  const j = travel(a, b, MON, { by: 480 }, L); assert.equal(j.dep, 474); assert.equal(j.legs[0].m, 'walk'); assert.ok(travel(a, a, MON, { t: 500 }, {}).here);
});
test('opening hours: a date beats the weekday, an empty list means closed', () => {
  const h = { hours: { week: { 1: ['08:00-11:45-12:00'] }, dates: { [MON]: [] } } };
  assert.deepEqual(windows(h, MON), []); assert.deepEqual(windows(h, '2027-03-08'), [[480, 705, 720]]); assert.deepEqual(windows({}, MON), [[0, 1439, 1439]]);
});
test('a snapshot does not change when nothing did', () => { const [p, L] = setup(); assert.deepEqual(snapshot(solve(p, {}, L)), snapshot(solve(p, {}, L))); });
test('a long walk is not offered just because later trams are not loaded yet', () => {
  const a = [16.6, 49.2], b = [16.64, 49.21], tram = dep => ({ dep, arr: dep + 18, legs: [{ m: 'tram', n: '1', f: 'A', t: 'B', dep, arr: dep + 18, sdep: dep, sarr: dep + 18, trip: 't' + dep, p: '' }] }), k = legKey(a, b, '2027-03-01'), walk = { dur: 47, p: '', dist: 3500 };
  const go = (its, w, t) => travel(a, b, '2027-03-01', { t }, { [k]: { its, walk: w, at: 1 } });
  assert.equal(go([tram(520), tram(530)], walk, 600).est, true, 'nothing known for ten o\'clock: ask first');
  assert.equal(go([tram(520), tram(605)], walk, 600).legs[0].m, 'tram'); assert.equal(go([], walk, 600).legs[0].m, 'walk', 'no trams at all: walk');
  assert.equal(go([tram(520)], { ...walk, dur: 15 }, 600).legs[0].m, 'walk', 'a short walk needs no tram');
});
test('a first stop without opening hours starts in the morning, not at midnight', () => {
  const plan = { v: 1, id: 'x', title: 'X', tz: 'Europe/Prague', base: 'base', center: [16.6, 49.2], places: { base: { n: 'Start', ll: [16.6, 49.2] }, lib: { n: 'Library', ll: [16.62, 49.21] } }, days: [{ id: 'd', title: 'D', dates: [MON] }], papers: [], trips: [], visits: [{ id: 'a', at: 'lib', days: [MON], always: true, dur: 30 }] };
  assert.equal(T(solve(plan, {}, {}).days[0].items[0].start), '09:00');
  plan.visits[0].from = '14:05'; const late = solve(plan, {}, {}, at(MON, '14:00')).days[0].items[0]; assert.ok(late.start >= 845 && late.st === 'ok' && !late.confirm, 'the form gives a stop added this afternoon a start from now');
});
test('a web page of a place must be https', () => {
  const p = example(); p.places.hall.web = 'https://example.org/hours'; assert.ok(checkPlan(p));
  p.places.hall.web = 'javascript:alert(1)'; assert.throws(() => checkPlan(p), /must start with https/);
});
