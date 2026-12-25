import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCore } from '../server/core.mjs';
import { openStore } from '../server/store.mjs';
import { createTransit } from '../server/transit.mjs';
import { fetcher } from './mock-transit.mjs';
import { toMs } from '../web/engine.js';

export const example = () => ({ ...JSON.parse(fs.readFileSync(new URL('../plans/example.json', import.meta.url))), id: 'example' });
export const MON = '2027-03-01', TUE = '2027-03-02', WED = '2027-03-03';
export const at = (date, hhmm) => toMs(date, +hhmm.slice(0, 2) * 60 + +hhmm.slice(3), 'Europe/Prague');
export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plan-test-'));
/* the example, but starting far enough out that nobody would walk */
export const outside = () => { const p = example(); p.places.stay.ll = [16.545, 49.225]; return p; };
export function rig({ plan = outside(), when = at('2027-02-26', '12:00'), ctl = {}, cap } = {}) {
  const clock = { t: when }, now = () => clock.t, store = openStore(tmp(), { now }), sent = [], f = fetcher(ctl);
  store.savePlan(plan.id, plan);
  const transit = createTransit({ now, fetcher: f, cap, tz: plan.tz }), core = createCore({ store, transit, push: { send: async () => { sent.push(1); return 1; } }, now });
  return { clock, now, store, sent, core, ctl, transit, calls: () => f.n || 0, set: (d, h) => { clock.t = at(d, h); }, S: () => core.solutions(plan.id)[0], item: id => core.solutions(plan.id)[0].days.flatMap(d => d.items).filter(i => i.id === id).at(-1), alerts: () => store.state(plan.id).alerts || [], async settle(n = 3) { for (let i = 0; i < n; i++) await core.tick(20); }, stop: () => core.stop() };
}
/* legs made by hand: every pair of places, a tram every `every` minutes taking `run` */
export function tramEverywhere(plan, dates, { every = 10, run = 14, from = 300, to = 1300, n = '22', delay = () => 0, off = () => false } = {}) {
  const P = Object.values(plan.places), out = {}, ll = p => p.ll.map(x => x.toFixed(4)).join(',');
  for (const d of dates) for (const a of P) for (const b of P) if (a !== b) { const its = []; for (let t = from; t < to; t += every) { const x = delay(d, t); its.push({ dep: t + x, arr: t + run + x, legs: [{ m: 'tram', n, f: 'A', t: 'B', h: 'C', s: 3, dep: t + x, arr: t + run + x, sdep: t, sarr: t + run, trip: `${d}${t}`, p: '', ...(x ? { rt: 1 } : {}), ...(off(d, t) ? { x: 1 } : {}) }] }); } out[`${ll(a)}>${ll(b)}|${d}`] = { its, walk: null, at: 0 }; }
  return out;
}
