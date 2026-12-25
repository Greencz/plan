import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, at, MON, TUE, WED } from './help.mjs';
import { T, sigOf } from '../web/engine.js';
import { dropTwins, merge, retime, tidy, lineName, createTransit } from '../server/transit.mjs';
import { fetcher } from './mock-transit.mjs';

const lines = r => r.alerts().filter(a => a.kind === 'change').flatMap(a => a.lines.map(l => l.t));

test('the timetable is fetched once and then left alone', async () => {
  const r = rig(); await r.settle();
  assert.ok(r.item('a').leg.legs.length); assert.equal(r.S().days[0].items.some(i => i.leg && i.leg.est), false);
  const n = r.calls(); assert.ok(n > 0 && n < 12, `${n} calls`);
  await r.settle(); assert.equal(r.calls(), n); assert.equal(r.alerts().length, 0, 'loading is not news');
});
test('close to leaving it asks every minute, and a late tram changes the plan', async () => {
  const r = rig(); await r.settle(); r.set(MON, '07:18'); await r.settle(1);
  const leg = r.item('a').leg.legs.find(l => l.m !== 'walk'), dep = r.item('a').dep; r.ctl.late = { [`${leg.n}@${T(leg.sdep - 60)}`]: 25 };
  r.clock.t += 65000; await r.settle(2);
  assert.match(lines(r).join(' '), /New connection to City office: Metro A at \d\d:\d\d from Stop A one\. Leave at/);
  assert.equal(r.sent.length >= 1, true, 'and sent to the phone'); assert.ok(r.item('a').dep > dep); assert.ok(r.item('a').arr <= 480, 'still on time, with the next one');
});
test('a delay that costs time is told with both times', async () => {
  const r = rig(); await r.settle(); r.core.apply('example', { op: 'visit', id: 'a', do: 'done', got: ['form.0'], d: MON, t: 600 }); r.set(MON, '10:01'); await r.settle(3);
  const was = r.item('b').start; r.ctl.late = { A: 20, 22: 20 }; r.ctl.cancel = []; r.clock.t += 65000; await r.settle(2); assert.ok(Math.abs(r.item('b').start - was) <= 20);
});
test('a cancelled line gives another connection', async () => {
  const r = rig(); await r.settle(); r.set(MON, '07:15'); await r.settle(1);
  const n = r.item('a').leg.legs.find(l => l.m !== 'walk').n; r.ctl.cancel = [n]; r.clock.t += 65000; await r.settle(2);
  assert.notEqual(r.item('a').leg.legs.find(l => l.m !== 'walk').n, n); assert.match(lines(r).join(' '), /New connection to City office: Tram 22 .*Leave now\./);
});
test('"still waiting" re-plans at once, quietly, and can be taken back', async () => {
  const r = rig(); await r.settle(); r.set(MON, '16:00'); r.core.apply('example', { op: 'visit', id: 'a', do: 'wait', min: 150 });
  assert.equal(r.item('c').date, TUE);
  const a = r.alerts().at(-1); assert.equal(a.cause, 'You said it takes longer'); assert.match(a.lines.map(l => l.t).join(' '), /Post office moves from Mon 1 Mar to Tue 2 Mar/); assert.equal(r.sent.length, 0);
  r.core.apply('example', { op: 'undo', id: a.id }); assert.equal(r.item('c').date, MON); assert.throws(() => r.core.apply('example', { op: 'undo', id: a.id }), /no longer/);
});
test('a move forced by a delay can be undone: the stop stays and shows that it does not fit', async () => {
  const r = rig(); await r.settle(); const st = r.store.state('example'); r.set(MON, '08:30'); await r.settle(1);
  st.visits = { a: { d: MON, until: 1100 } }; st.rev++; r.core.check('example', 'live');
  const a = r.alerts().at(-1); assert.ok(a.undo && a.undo.op === 'pin');
  r.core.apply('example', { op: 'undo', id: a.id }); assert.equal(st.pin[a.undo.id], MON); const i = r.item(a.undo.id); assert.equal(i.date, MON); assert.equal(i.st, 'missed');
});
test('done stamps the papers, unticked ones wait for the next visit', async () => {
  const r = rig(); await r.settle(); r.set(MON, '08:35'); r.core.apply('example', { op: 'visit', id: 'a', do: 'done', got: ['form.0'] });
  assert.equal(r.S().papers[0].steps[0].done, true); assert.equal(r.item('a').st, 'done'); assert.equal(T(r.item('a').end), '08:35');
  r.core.apply('example', { op: 'visit', id: 'a', do: 'reset' }); assert.equal(r.S().papers[0].steps[0].done, false);
  r.core.apply('example', { op: 'visit', id: 'a', do: 'done', got: [] }); assert.equal(r.item('b').work.some(w => w.p === 'form'), false);
});
test('a tap made without signal counts from when it was made', async () => {
  const r = rig(); r.set(MON, '10:00'); r.core.apply('example', { op: 'visit', id: 'a', do: 'done', got: ['form.0'], at: at(MON, '08:31') });
  assert.equal(T(r.item('a').end), '08:31');
  r.core.apply('example', { op: 'visit', id: 'b', do: 'done', got: [], at: at(MON, '08:31') - 9 * 86400000 }); assert.equal(T(r.item('b').end), '10:00', 'but not from last week');
});
test('nonsense is refused', () => {
  const r = rig();
  for (const o of [null, { op: 'explode' }, { op: '__proto__' }, { op: 'visit', id: 'zz', do: 'done' }, { op: 'tick', k: '../x' }, { op: 'tick', k: '__proto__', v: 1 }, { op: 'pin', id: 'a', date: 'soon' }, { op: 'step', k: 'form.9', v: 1 }, { op: 'stay', url: 'javascript:alert(1)', ll: [1, 2] }, { op: 'stay', url: 'https://x.y/z' }, { op: 'trip', id: 'q' }]) assert.throws(() => r.core.apply('example', o), undefined, JSON.stringify(o));
  assert.throws(() => r.core.apply('nope', { op: 'read' }), /no such plan/);
});
test('reminders: ten minutes before leaving, and once when a stop should be over', async () => {
  const r = rig(); await r.settle(); const dep = r.item('a').dep; r.clock.t = at(MON, T(dep - 9)); await r.settle(2);
  assert.deepEqual(r.alerts().map(a => a.kind), ['leave']); assert.match(r.alerts()[0].title, /^Leave at/); assert.equal(r.core.lastAlert().title, r.alerts()[0].title);
  r.set(MON, '08:34'); await r.settle(3); assert.deepEqual(r.alerts().filter(a => a.kind === 'ask').map(a => a.title), ['Finished at City office?']);
  const q = rig(); q.store.settings.remind = false; await q.settle(); q.clock.t = at(MON, T(q.item('a').dep - 9)); await q.settle(1); assert.equal(q.alerts().length, 0);
});
test('the plan stays with the tram you took, and follows its delay', async () => {
  const r = rig(); await r.settle(); const leg = r.item('a').leg, sig = sigOf(leg), n = leg.legs.find(l => l.m !== 'walk').n;
  r.clock.t = at(MON, T(r.item('a').dep + 5)); await r.settle(1); assert.ok(r.store.state('example').on.a);
  r.ctl.late = { [n]: 7 }; r.clock.t += 65000; await r.settle(2);
  assert.equal(sigOf(r.item('a').leg), sig); assert.ok(r.item('a').arr >= leg.arr + 6, `${r.item('a').arr} against ${leg.arr}`);
});
test('a missed change on the way gives another way from that stop', async () => {
  const r = rig(); await r.settle(); r.set(MON, '07:19'); await r.settle(1); const k = Object.keys(r.store.cache('example').legs).find(k => k.endsWith(MON)), e = r.store.cache('example').legs[k], it = e.its.find(i => i.legs[1].sdep === r.item('a').leg.legs[1].sdep), l = it.legs[1];
  const end = it.legs.pop(); it.legs.push({ m: 'walk', f: '', t: '', dep: l.arr, arr: l.arr + 2, p: '' }, { m: 'bus', n: '99', f: 'Change', t: 'Door', h: 'x', s: 2, dep: l.arr + 3, arr: l.arr + 9, sdep: l.arr + 3, sarr: l.arr + 9, trip: 'gone', p: end.p }); it.arr = l.arr + 9; r.store.cache('example').rev++; await r.settle(1);
  r.ctl.late = { [`${l.n}@${T(l.sdep - 60)}`]: 6 }; r.clock.t = at(MON, T(l.dep + 1)); e.at = 0; r.store.cache('example').rev++; await r.settle(2); void end;
  const leg = r.item('a').leg; assert.equal(leg.legs.find(x => x.m !== 'walk').sdep, l.sdep, 'still on the first tram'); assert.equal(leg.legs.some(x => x.trip === 'gone'), false, 'the lost bus is replaced');
});
test('already on the tram when the change is lost: same tram, then another way from its stop', async () => {
  const r = rig(); await r.settle(); r.set(MON, '07:19'); await r.settle(1); const c = r.store.cache('example'), k = Object.keys(c.legs).find(k => k.endsWith(MON)), e = c.legs[k], it = e.its.find(i => i.legs[1].sdep === r.item('a').leg.legs[1].sdep), l = it.legs[1], end = it.legs.pop();
  it.legs.push({ m: 'walk', f: '', t: '', dep: l.arr, arr: l.arr + 1, p: '' }, { m: 'bus', n: '99', f: 'Change', t: 'Door', h: 'x', s: 2, dep: l.arr + 2, arr: l.arr + 4, sdep: l.arr + 2, sarr: l.arr + 4, trip: 'gone', p: end.p }); it.arr = l.arr + 4; c.rev++; await r.settle(1);
  assert.ok(r.item('a').leg.legs.some(x => x.trip === 'gone'), 'the plan uses the bus at first');
  r.clock.t = at(MON, T(l.dep + 8)); r.ctl.late = { [`${l.n}@${T(l.sdep - 60)}`]: 6 }; e.at = 0; c.rev++; await r.settle(2);
  const legs = r.item('a').leg.legs, ride = legs.find(x => x.m !== 'walk'); assert.equal(ride.trip, l.trip, 'still on that tram'); assert.equal(ride.arr, l.sarr + 6, 'six minutes late');
  assert.equal(legs.some(x => x.trip === 'gone'), false, 'the lost bus is not shown'); assert.ok(legs.length > legs.indexOf(ride) + 1, 'and there is a way on'); for (let i = 1; i < legs.length; i++) assert.ok(legs[i].dep >= legs[i - 1].arr - 1, 'every part starts after the one before');
});
test('what is heard about one tram counts for every journey that uses it', () => {
  const w = (dep, d) => ({ m: 'walk', dep, arr: dep + d }), v = (n, trip, dep, arr) => ({ m: 'tram', n, trip, sdep: dep, sarr: arr, dep, arr });
  const direct = { dep: 96, arr: 123, legs: [w(96, 4), v('22', 'x', 100, 120), w(120, 3)] }, tight = { dep: 96, arr: 130, legs: [w(96, 4), v('22', 'x', 100, 110), w(110, 2), v('9', 'y', 113, 130)] }, other = { dep: 105, arr: 125, legs: [v('6', 'z', 105, 125)] };
  const late = { ...v('22', 'x', 100, 120), dep: 105, arr: 125, rt: 1 }, out = retime([direct, tight, other], [late]);
  assert.deepEqual(out.map(i => [i.dep, i.arr]), [[101, 128], [105, 125]], 'the direct one is late, the tight change is gone, the other line is untouched');
  assert.deepEqual([direct.dep, direct.legs[1].dep], [96, 100], 'the old answer is not changed'); assert.equal(retime([tight], [{ ...late, rt: undefined }]).length, 1, 'planned times alone change nothing');
});
test('the daily limit holds, and a silent service leaves the old timetable standing', async () => {
  const r = rig({ cap: 2 }); await r.settle(4); assert.equal(r.calls(), 2); assert.match(r.core.live.err, /limit/);
  const q = rig(); await q.settle(); const dep = q.item('a').dep; q.ctl.down = true; q.set(MON, '07:00'); await q.settle(2); assert.equal(q.item('a').dep, dep); assert.match(q.core.live.err, /down/); assert.equal(lines(q).length, 0);
  const c = q.calls(); await q.settle(3); assert.ok(q.calls() - c <= 3, 'it does not hammer a service that is down');
});
test('flats get travel times to every office', async () => {
  const p = { ...(await import('./help.mjs')).example(), stay: { from: MON, to: WED, city: 'Brno', offices: ['hall', 'lib'], areas: [] } }, r = rig({ plan: p });
  r.core.apply('example', { op: 'stay', url: 'https://www.airbnb.com/rooms/1234567890123456789?check_in=x', name: ' Loft ', price: '5400', ll: [16.61, 49.2] });
  await new Promise(ok => setTimeout(ok, 60)); const s = r.store.state('example').stays.a1234567890123456789; assert.equal(s.name, 'Loft'); assert.equal(s.price, 5400); assert.ok(s.t.hall > 0 && s.t.lib > 0);
  r.core.apply('example', { op: 'live', id: 'a1234567890123456789' }); assert.deepEqual(r.S().places.stay.ll, [16.61, 49.2]);
  r.core.apply('example', { op: 'unstay', id: 'a1234567890123456789' }); assert.equal(r.store.state('example').stay, null);
});
test('a normal busy day stays far below the limit', async () => {
  const r = rig(); await r.settle(); const n0 = r.calls(); let t = at(MON, '05:00'); for (; t < at(MON, '19:00'); t += 60000) { r.clock.t = t; await r.core.tick(); } const n = r.calls() - n0; assert.ok(n < 300, `${n} requests`); assert.ok(n > 40, `${n} requests`);
});
test('trains: names people know, twins dropped, vanished connections forgotten', () => {
  assert.equal(lineName({ mode: 'LONG_DISTANCE', routeShortName: 'Ex1', displayName: 'Ex1 (EC 140)' }), 'EC 140'); assert.equal(lineName({ mode: 'LONG_DISTANCE', routeShortName: 'IC', displayName: 'IC 114 Cracovia (Px61)' }), 'IC 114 Cracovia'); assert.equal(lineName({ mode: 'TRAM', routeShortName: '22' }), '22');
  const tr = (n, sdep, trip) => ({ dep: sdep, arr: sdep + 200, legs: [{ m: 'train', n, sdep, dep: sdep, arr: sdep + 200, trip }] });
  assert.deepEqual(dropTwins([tr('LEO 1260', 798, 'pl-x'), tr('LE 1260', 801, 'cz-CZPTT_1'), tr('SC 506', 798, 'cz-CZPTT_2')]).map(i => i.legs[0].n), ['LE 1260', 'SC 506']);
  const old = [tr('a', 100, '1'), tr('b', 110, '2'), tr('c', 120, '3'), tr('d', 300, '4')]; assert.deepEqual(merge(old, [tr('a', 100, '1'), tr('c', 120, '3')], 90).map(i => i.legs[0].n), ['a', 'c', 'd']);
});
test('a real answer from the service is read correctly', () => {
  const it = tidy({ startTime: '2027-03-01T06:10:00Z', endTime: '2027-03-01T06:40:00Z', legs: [{ mode: 'TRAM', from: { name: 'A' }, to: { name: 'B' }, startTime: '2027-03-01T06:14:00Z', endTime: '2027-03-01T06:30:00Z', scheduledStartTime: '2027-03-01T06:10:00Z', scheduledEndTime: '2027-03-01T06:26:00Z', realTime: true, routeShortName: '9', headsign: 'C', intermediateStops: [{}, {}], tripId: 'x' }] }, MON, 'Europe/Prague');
  assert.deepEqual([it.legs[0].sdep, it.legs[0].dep, it.legs[0].s, it.legs[0].rt], [430, 434, 3, 1]);
});
test('every request says who is asking', async () => {
  let h; const t = createTransit({ tz: 'Europe/Prague', agent: 'plan-app/1.0', fetcher: async (u, o) => { h = o.headers; return { ok: true, json: async () => ({ itineraries: [] }) }; } }); await t.plan([16.6, 49.1], [16.7, 49.2], MON, { t: 500 }); assert.equal(h['User-Agent'], 'plan-app/1.0'); assert.equal(typeof fetcher, 'function');
});
test('news about one tram reaches every journey that uses it, and lost changes are dropped', () => {
  const leg = (m, n, dep, arr, trip, more = {}) => ({ m, n, dep, arr, sdep: dep, sarr: arr, trip, ...more }), walk = (dep, arr) => ({ m: 'walk', dep, arr });
  const tight = { dep: 440, arr: 468, legs: [walk(440, 444), leg('metro', 'A', 444, 459, 'a'), walk(459, 461), leg('bus', '99', 462, 468, 'b')] };
  const roomy = { dep: 440, arr: 486, legs: [walk(440, 444), leg('metro', 'A', 444, 459, 'a'), walk(459, 461), leg('bus', '99', 480, 486, 'c')] };
  const other = { dep: 446, arr: 465, legs: [walk(446, 450), leg('metro', 'A', 450, 465, 'd')] };
  const out = retime([tight, roomy, other], [leg('metro', 'A', 450, 465, 'a', { sdep: 444, sarr: 459, rt: 1 })]);
  assert.deepEqual(out.map(i => i.legs.filter(l => l.trip).map(l => l.trip).join('+')), ['a+c', 'd']);
  assert.deepEqual([out[0].dep, out[0].legs[1].dep, out[0].legs[2].arr, out[0].arr], [446, 450, 467, 486]); assert.equal(out[1], other);
});
