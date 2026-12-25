import test from 'node:test';
import assert from 'node:assert/strict';
import { solve } from '../web/engine.js';
import { card, detail, hoursView, groups, entries } from '../web/views.js';
import { example, tramEverywhere, MON, TUE, WED } from './help.mjs';

const app = (change = () => {}, date = MON, act = 0) => {
  const p = example(); change(p); const S = solve(p, {}, tramEverywhere(p, [MON, TUE, WED])), A = { plan: p, state: { visits: {} }, S, owner: true, act, panel: '', groups: groups(p, S), sim: {} };
  A.day = A.groups.find(g => g.dates.includes(date)); A.list = entries(S, A.day); return A;
};
const text = h => String(h).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('a card says when the office is open that day, and when the last entry is', () => {
  const A = app(), i = A.list.findIndex(e => e.it && e.it.place === 'hall');
  assert.match(text(card(A, A.list[i], i)), /Open 08:00–12:00, 13:00–17:00 .* to spare, last entry (11:30|16:30)/);
});
test('hours of a single date win, on the card and in the list, with their note', () => {
  const A = app(p => { p.places.hall.hours.dates = { [MON]: ['08:00-10:30-11:00'], [WED]: [] }; p.places.hall.hours.notes = { [WED]: 'Staff day' }; p.places.hall.web = 'https://example.org/hours'; });
  A.act = A.list.findIndex(e => e.it && e.it.place === 'hall');
  assert.match(text(card(A, A.list[A.act], A.act)), /Open 08:00–11:00 /);
  const d = String(detail(A)), t = text(d);
  assert.match(t, /Opening hours .*08:00–11:00 Special hours .* Closed Staff day .*Last entry is 30 minutes before closing/);
  assert.match(d, /<li class="on"><span>Mon 1 Mar<\/span>/); assert.match(d, /href="https:\/\/example\.org\/hours"/);
  assert.doesNotMatch(t, /Sun 7 Mar/);
});
test('a place without hours claims none, and one with a single date is silent about the others', () => {
  const none = app(p => { for (const k in p.places) delete p.places[k].hours; }); assert.doesNotMatch(text(card(none, none.list.find(e => e.it), 0)), /Open|Closed/); assert.equal(String(hoursView(none)), '');
  const one = app(p => { p.places.hall.hours = { dates: { [MON]: ['09:00-10:00'] } }; }); one.act = one.list.findIndex(e => e.it && e.it.place === 'hall');
  assert.equal((String(detail(one)).match(/<ul class="hours">.*?<\/ul>/s)[0].match(/<li/g) || []).length, 1);
});
test('the overview lists every office once, and joins two desks at one address', () => {
  const A = app(p => { p.places.hall.hours.for = 'Handing in'; p.places.desk = { ...p.places.hall, same: 'hall', hours: { for: 'Collecting', week: { 1: ['13:00-14:00'] } } }; }), t = text(hoursView(A));
  assert.equal((String(hoursView(A)).match(/<summary>/g) || []).length, new Set(A.S.days.flatMap(d => d.items).map(i => i.place)).size);
  assert.match(t, /Handing in .* Collecting /);
});
test('a margin of your own is not shown as a rule of the office', () => {
  const A = app(p => { p.places.hall.hours.margin = true; }); A.act = A.list.findIndex(e => e.it && e.it.place === 'hall');
  assert.match(text(card(A, A.list[A.act], A.act)), /to spare before (11:30|16:30)/); assert.doesNotMatch(text(detail(A)), /[Ll]ast entry/);
});
