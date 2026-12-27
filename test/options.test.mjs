import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, variants, resolve, checkPlan, nextUp, needs, T } from '../web/engine.js';
import { routeView, papersView, card, groups, entries } from '../web/views.js';
import { example, outside, rig, at, tramEverywhere, MON, TUE, WED } from './help.mjs';

/* the example with three ways to go: both days, a phone call instead of the library, or only Wednesday */
const three = (p = example()) => {
  p.places.lib.tel = '+420 123 456 789';
  p.options = [
    { id: 'trip', label: 'Trip', q: 'Which trip?', dates: [MON, TUE, WED], choices: [{ id: 'both', n: 'Both days', x: 'Two days.' }, { id: 'call', n: 'Call first', x: 'One call.' }, { id: 'wed', n: 'Only Wednesday', x: 'One day.' }], compare: [['Trips', '2', '1', '1']] },
    { id: 'who', q: 'Who posts it?', choices: [{ id: 'me', n: 'I do', x: 'Me.' }, { id: 'you', n: 'You do', x: 'You.' }], alt: [{ opt: { trip: 'wed' }, q: 'Who posts it on Wednesday?' }] }];
  p.visits.find(v => v.id === 'b').opt = { trip: ['both', 'call'] };
  p.visits.push({ id: 'ring', at: 'lib', call: true, ask: true, days: [TUE], dur: 10, what: 'Ask about the printer', do: ['Ask'], opt: { trip: ['call', 'wed'] }, alt: [{ opt: { trip: 'wed' }, what: 'Ask about Wednesday' }] });
  p.days[0].alt = [{ opt: { trip: 'wed' }, title: 'Nothing today' }];
  p.papers[0].alt = [{ opt: { trip: 'wed' }, n: 'Late form' }];
  p.days.push({ id: 'wed', title: 'Last day', dates: [WED] });
  return p;
};
const run = (p, opt, now = null) => solve(p, {}, tramEverywhere(p, [MON, TUE, WED]), now, { opt });
const ids = (S, d) => S.days.find(x => x.date === d).items.map(i => i.id);
const app = (p, opt, date, state = {}, now = null) => {
  const S = solve(p, state, tramEverywhere(p, [MON, TUE, WED]), now, { opt }), A = { plan: p, state: { visits: {}, ...state }, S, owner: true, act: 0, panel: '', groups: groups(S.plan, S), sim: {} };
  A.day = A.groups.find(g => g.dates.includes(date)); A.list = entries(S, A.day); return A;
};
const text = h => String(h).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('every open question multiplies the ways, a decided one does not', () => {
  const p = three(); checkPlan(p);
  assert.equal(variants(p, {}).length, 6); assert.deepEqual(variants(p, {})[0], { trip: 'both', who: 'me' });
  assert.equal(variants(p, { opt: { trip: 'wed' } }).length, 2);
});
test('a stop can belong to several choices, and the words follow the choice', () => {
  const p = three(), both = run(p, { trip: 'both', who: 'me' }), call = run(p, { trip: 'call', who: 'me' }), wed = run(p, { trip: 'wed', who: 'me' });
  assert.ok(ids(both, MON).includes('b')); assert.ok(ids(call, MON).includes('b')); assert.ok(!ids(wed, MON).includes('b'));
  assert.deepEqual([both, call, wed].map(S => ids(S, TUE).includes('ring')), [false, true, true]);
  const words = S => S.days.flatMap(d => d.items).find(i => i.id === 'ring').v.what;
  assert.equal(words(call), 'Ask about the printer'); assert.equal(words(wed), 'Ask about Wednesday');
  assert.deepEqual([both, wed].map(S => S.plan.days[0].title), ['Errands', 'Nothing today']); assert.equal(wed.papers[0].p.n, 'Late form');
  assert.equal(resolve(p, { trip: 'wed', who: 'me' }).options[1].q, 'Who posts it on Wednesday?'); assert.equal(p.days[0].title, 'Errands', 'the plan itself is not changed');
});
test('a call has a time but no journey, and moves nothing else', () => {
  const p = three(); p.visits.push({ id: 'tue', at: 'post', always: true, days: [TUE], from: '10:30', dur: 15, what: 'Buy stamps', do: ['Buy'] });
  const bare = run(p, { trip: 'both', who: 'me' }), S = run(p, { trip: 'call', who: 'me' }), get = (X, id) => X.days.flatMap(d => d.items).find(i => i.id === id), ring = get(S, 'ring');
  assert.equal(T(ring.start), '10:00'); assert.equal(ring.work.length, 0);
  assert.equal(get(S, 'tue').start, get(bare, 'tue').start); assert.deepEqual(get(S, 'tue').leg.legs, get(bare, 'tue').leg.legs, 'still from your place, not from the library');
  assert.equal(needs(S).filter(n => n.date === TUE).length, needs(bare).filter(n => n.date === TUE).length, 'no journey is looked up for a call');
});
test('the call is next until the line closes, then it is not in the way', () => {
  const p = three(), o = { trip: 'call', who: 'me' };
  assert.equal(nextUp(run(p, o, at(TUE, '09:30'))).phase, 'call'); assert.equal(nextUp(run(p, o, at(TUE, '09:30'))).in, 30);
  assert.equal(nextUp(run(p, o, at(TUE, '15:00'))).phase, 'call'); assert.equal(nextUp(run(p, o, at(TUE, '19:30'))), null);
  p.visits.push({ id: 'tue', at: 'post', always: true, days: [TUE], from: '10:30', dur: 15, what: 'Buy stamps', do: ['Buy'] });
  const dep = run(p, o).days.find(d => d.date === TUE).items.find(i => i.id === 'tue').dep, n = nextUp(run(p, o, at(TUE, T(dep - 5))));
  assert.equal(n.it.id, 'tue', 'time to leave wins over an open call');
});
test('a reminder to call comes once, when the line opens, with the number', async () => {
  const r = rig({ plan: three(outside()) }); await r.settle(); r.core.apply('example', { op: 'opt', k: 'trip', v: 'call' }); r.set(TUE, '09:50'); await r.settle(1);
  const calls = () => r.alerts().filter(a => /^Call: /.test(a.title || '')); assert.equal(calls().length, 0);
  r.set(TUE, '10:01'); await r.settle(1); r.clock.t += 65000; await r.settle(1);
  assert.equal(calls().length, 1); assert.match(calls()[0].lines[0].t, /\+420 123 456 789\. Ask about the printer/);
});
test('until it is decided, reminders follow the first choice', async () => {
  const r = rig({ plan: three(outside()) }); await r.settle(); r.set(TUE, '10:01'); await r.settle(1);
  assert.equal(r.alerts().filter(a => /^Call: /.test(a.title || '')).length, 0);
});
test('the switch shows on each of its days with every choice, the comparison and a way to decide', () => {
  const p = three();
  for (const d of [MON, TUE, WED]) {
    const h = String(routeView(app(p, { trip: 'wed', who: 'me' }, d))), t = text(h);
    assert.match(t, /Which trip\? Both days Call first Only Wednesday/); assert.equal((h.match(/data-preview="trip"/g) || []).length, 3);
    assert.match(h, /data-v="wed" aria-pressed="true"/); assert.match(t, /All 3 stay here until you decide\. Until then, reminders follow “Both days”/); assert.match(t, /Trips 2 1 1/); assert.match(t, /Decide: Only Wednesday/);
  }
  assert.match(text(papersView(app(p, { trip: 'wed', who: 'me' }, MON))), /Which trip\? .*Late form/);
});
test('a decided switch is gone and can be opened again', () => {
  const h = String(routeView(app(three(), { trip: 'call', who: 'me' }, TUE, { opt: { trip: 'call' } }))), t = text(h);
  assert.doesNotMatch(h, /data-preview="trip"/); assert.match(t, /Which trip\? You decided: Call first \. ?Show all again/);
});
test('a call card has a number to tap and no route', () => {
  const A = app(three(), { trip: 'call', who: 'me' }, TUE), i = A.list.findIndex(e => e.it && e.it.id === 'ring'), h = String(card(A, A.list[i], i));
  assert.match(h, /href="tel:\+420123456789"/); assert.match(text(h), /By phone, no trip/); assert.doesNotMatch(text(h), /Tram|Walk/);
});
test('a plan that names a choice nobody can pick is refused', () => {
  const no = (f, re) => { const p = three(); f(p); assert.throws(() => checkPlan(p), re); };
  no(p => { p.visits[0].opt = { trip: ['both', 'nope'] }; }, /belongs to a choice that does not exist: trip nope/);
  no(p => { p.days[0].alt = [{ opt: { other: 'x' }, title: 'X' }]; }, /does not exist: other x/);
  no(p => { p.days[0].alt = [{ title: 'X' }]; }, /must say which choice/);
  no(p => { p.visits[0].alt = [{ opt: { trip: 'wed' }, days: [WED] }]; }, /may not change its place, days or id/);
  no(p => { p.papers[0].alt = [{ opt: { trip: 'wed' }, steps: p.papers[0].steps.slice(1) }]; }, /may not change the order of its steps/);
});

const mail = { id: 'post', at: 'hall', call: 'mail', days: [MON, TUE, WED], dur: 10, what: 'Send the photos', subject: 'Form & photo', do: ['Send'], say: [{ cs: 'Dobrý den,\n\nposílám fotky.', en: 'Here are the photos.' }] };
const mailed = () => { const p = example(); p.places.hall.mail = 'hall@example.org'; p.visits.unshift(structuredClone(mail)); return p; };
test('an email needs no papers and no open office, and stays on the list until it is sent', () => {
  const p = mailed(), find = (now, st = {}) => { const S = solve(p, st, tramEverywhere(p, [MON, TUE, WED]), now); return S.days.flatMap(d => d.items.map(i => [d.date, i])).filter(([, i]) => i.id === 'post' && i.st !== 'nothing'); };
  checkPlan(p);
  let [[d, i]] = find(at(MON, '07:00')); assert.equal(d, MON); assert.equal(T(i.start), '09:00'); assert.equal(i.st, 'ok');
  [[d, i]] = find(at(TUE, '20:00')); assert.equal(d, TUE, 'the city office is closed on Tuesday, an email does not mind'); assert.equal(i.st, 'ok');
  const sent = find(at(TUE, '20:00'), { visits: { post: { d: MON, done: 600 } } }); assert.deepEqual(sent.map(([x, y]) => [x, y.st]), [[MON, 'done']]);
});
test('the email card opens the mail app with the text, and has no hours and no route', () => {
  const p = mailed(), A = app(p, {}, MON), i = A.list.findIndex(e => e.it && e.it.id === 'post'), h = String(card(A, A.list[i], i));
  assert.match(h, /href="mailto:hall@example\.org\?subject=Form%20%26%20photo&amp;body=Dobr%C3%BD%20den%2C%0D%0A%0D%0Apos/); assert.match(text(h), /Email City office .*By email, no trip/); assert.doesNotMatch(text(h), /Open |Leave |09:00/);
  A.act = i; const t = text(routeView(A)); assert.match(t, /Email: City office/); assert.match(t, /The email Form & photo|The email Form &amp; photo/); assert.match(t, /In English Here are the photos/); assert.doesNotMatch(t, /Say this|Opening hours/);
  assert.match(text(papersView(A)), /Mon 1 Mar .*Email: City office Send the photos/);
});
test('an email without an address or a text is refused', () => {
  const p = mailed(); delete p.places.hall.mail; assert.throws(() => checkPlan(p), /needs an address/);
  const q = mailed(); q.visits[0].say = []; assert.throws(() => checkPlan(q), /needs an address on its place and a text/);
});
test('papers ticked as collected say where you are, so the next journey starts there and then', () => {
  const p = outside(); p.papers = [{ id: 'form', n: 'Form', steps: [{ at: 'lib', k: 'out', n: 'Collected' }, { at: 'post', n: 'Sent' }] }]; p.visits = [{ id: 'c', at: 'post', days: [MON], dur: 15, what: 'Send', do: [] }];
  const S = solve(p, { steps: { 'form.0': { d: MON, t: 780 } } }, tramEverywhere(p, [MON]), at(MON, '13:01')), c = S.days[0].items[0];
  assert.ok(c.dep >= 780, `leaves at ${T(c.dep)}`); assert.deepEqual(c.leg.need.a, p.places.lib.ll);
});

test('a paper they may refuse is named as such, goes all the way if they take it, and leaves the plan if they do not', () => {
  const p = example(), n = p.papers[0].steps.length, stop = p.visits.find(v => v.at === p.papers[0].steps[0].at);
  p.papers.push({ ...structuredClone(p.papers[0]), id: 'extra', n: 'Extra sheet', the: 'extra sheet' }); p.papers.at(-1).steps[0].maybe = true;
  stop.do = ['Hand over {papers}', 'Hand over {maybe} too. They may refuse it', 'Pay'];
  const ends = solve(p, {}, tramEverywhere(p, [MON, TUE, WED])).papers.at(-1).steps.at(-1).date;
  p.headline = 'Everything on time'; p.headlineWhen = { [`${p.papers[0].id}.${n - 1}`]: ends, [`extra.${n - 1}`]: ends };
  const see = st => { const A = app(p, {}, MON, st); A.act = A.list.findIndex(e => e.it && e.it.id === stop.id); return [text(papersView(A)), text(routeView(A)), A]; };
  let [papers, route, A] = see({});
  assert.match(papers, /Everything on time/); assert.match(papers, new RegExp(`Extra sheet 0 of ${n} done, not certain`));
  assert.match(route, /Hand over the extra sheet too\. They may refuse it/); assert.doesNotMatch(route, /Hand over the [^.]*extra sheet(?! too)/);
  A.panel = 'done'; assert.match(text(routeView(A)), /Leave this empty if they refused/);
  [papers, route] = see({ dropped: { extra: 1 } });
  assert.match(papers, /Everything on time/); assert.match(papers, /Extra sheet Not accepted/); assert.doesNotMatch(route, /refuse|extra sheet|\{maybe\}/);
});
