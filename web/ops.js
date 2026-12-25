// Every change somebody can make to a plan's state. The phone runs these at once, so a tap shows without waiting and
// works without signal; the server runs the same ones when they arrive.
import { local } from './engine.js';

const ID = /^[a-z0-9][a-z0-9_-]{0,59}$/i, DATE = /^\d{4}-\d\d-\d\d$/;
export const clean = (s, n) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n);
export const fail = m => { const e = new Error(m); e.status = 400; throw e; };

export const ops = {
  tick(st, o, plan, ctx) { if (!ID.test(o.k)) fail('bad key'); st.ticks ||= {}; if (o.v) st.ticks[o.k] = 1; else delete st.ticks[o.k]; },
  step(st, o, plan, ctx) {
    const m = String(o.k).match(/^([a-z0-9_-]+)\.(\d+)$/i), p = m && (plan.papers || []).find(p => p.id === m[1]);
    if (!p || !p.steps[+m[2]]) fail('no such step');
    st.steps ||= {};
    const l = local(ctx.now, plan.tz);
    if (o.v) { for (let i = 0; i <= +m[2]; i++) st.steps[`${p.id}.${i}`] ||= { d: l.date, t: Math.round(l.min) }; } else for (let i = +m[2]; i < p.steps.length; i++) delete st.steps[`${p.id}.${i}`];
  },
  drop(st, o, plan, ctx) { if (!(plan.papers || []).some(p => p.id === o.id)) fail('no such paper'); st.dropped ||= {}; if (o.v) st.dropped[o.id] = 1; else delete st.dropped[o.id]; },
  visit(st, o, plan, ctx) {
    const v = plan.visits.find(v => v.id === o.id); if (!v) fail('no such stop');
    const l = local(ctx.now, plan.tz), min = Math.round(l.min), x = ((st.visits ||= {})[v.id] ||= {});
    const n = k => (o[k] == null ? null : Math.max(0, Math.min(2880, +o[k] || 0)));
    if (o.do === 'arrive') { x.arr = min; x.d = l.date; }
    else if (o.do === 'wait') { x.d = l.date; x.until = min + n('min'); delete x.done; }
    else if (o.do === 'leave') { x.leave = min + (n('min') || 0); if (st.on) delete st.on[v.id]; }
    else if (o.do === 'here') { if (!Array.isArray(o.ll) || !o.ll.every(Number.isFinite)) fail('no position'); x.here = { ll: [+o.ll[0].toFixed(5), +o.ll[1].toFixed(5)], t: min + 1 }; if (st.on) delete st.on[v.id]; }
    else if (o.do === 'done') {
      const d = DATE.test(o.d || '') ? o.d : l.date, t = o.d && o.d !== l.date ? n('t') ?? 720 : min;
      for (const k of Object.keys(st.steps || {})) if (st.steps[k].v === v.id) delete st.steps[k];
      x.done = t; x.d = d; delete x.until;
      st.steps ||= {};
      for (const k of o.got || []) { const m = String(k).match(/^([a-z0-9_-]+)\.(\d+)$/i), p = m && (plan.papers || []).find(p => p.id === m[1]); if (p && p.steps[+m[2]]) st.steps[k] = { d, t, v: v.id }; }
      for (const k of o.refused || []) if ((plan.papers || []).some(p => p.id === k)) (st.dropped ||= {})[k] = 1;
    } else if (o.do === 'reset') { delete st.visits[v.id]; for (const k of Object.keys(st.steps || {})) if (st.steps[k].v === v.id) delete st.steps[k]; if (st.on) delete st.on[v.id]; }
    else fail('do what?');
  },
  pin(st, o, plan, ctx) { if (!plan.visits.some(v => v.id === o.id)) fail('no such stop'); st.pin ||= {}; if (o.date == null) delete st.pin[o.id]; else { if (!DATE.test(o.date)) fail('bad date'); st.pin[o.id] = o.date; } if (st.skip) delete st.skip[o.id]; },
  skip(st, o, plan, ctx) { if (!plan.visits.some(v => v.id === o.id)) fail('no such stop'); st.skip ||= {}; if (o.v) st.skip[o.id] = 1; else delete st.skip[o.id]; },
  /* "Not ready yet": the papers waiting at a place are ready at another time */
  ready(st, o, plan, ctx) { if (!DATE.test(String(o.at || '').slice(0, 10)) || !/T\d\d:\d\d$/.test(o.at)) fail('bad time'); st.ready ||= {}; for (const k of o.keys || []) if (/^[a-z0-9_-]+\.\d+$/i.test(k)) st.ready[k] = o.at; },
  unready(st, o, plan, ctx) { for (const k of o.keys || []) if (st.ready) delete st.ready[k]; },
  trip(st, o, plan, ctx) { if (!(plan.trips || []).some(t => t.id === o.id)) fail('no such journey'); st.trips ||= {}; if (o.dep == null) delete st.trips[o.id]; else { if (!/^\d\d:\d\d$/.test(o.dep)) fail('bad time'); st.trips[o.id] = o.dep; } },
  opt(st, o, plan, ctx) { const q = (plan.options || []).find(q => q.id === o.k); if (!q || (o.v != null && !q.choices.some(c => c.id === o.v))) fail('no such choice'); st.opt ||= {}; if (o.v == null) delete st.opt[o.k]; else st.opt[o.k] = o.v; },
  search(st, o, plan, ctx) { const n = v => Math.max(0, Math.min(1e6, Math.round(+v || 0))); st.search = { max: n(o.max), type: clean(o.type, 40), am: (Array.isArray(o.am) ? o.am : []).slice(0, 12).map(a => clean(a, 20)), flex: !!o.flex, area: clean(o.area, 60) }; },
  stay(st, o, plan, ctx) {
    let url; try { url = new URL(clean(o.url, 600)); } catch { fail('That does not look like a link.'); }
    if (!/^https?:$/.test(url.protocol)) fail('That does not look like a link.');
    if (!Array.isArray(o.ll) || o.ll.length !== 2 || !o.ll.every(Number.isFinite)) fail('Put it on the map first.');
    const room = url.hostname.includes('airbnb') && url.pathname.match(/\/rooms\/(?:plus\/)?(\d+)/), id = o.id && ID.test(o.id) ? o.id : room ? 'a' + room[1] : 's' + ctx.rnd();
    st.stays ||= {};
    if (!st.stays[id] && Object.keys(st.stays).length >= 60) fail('That is a lot of flats. Remove some first.');
    const was = st.stays[id] || { at: ctx.now }, ll = o.ll.map(x => +(+x).toFixed(5));
    st.stays[id] = { ...was, url: url.href, name: clean(o.name, 80) || (room ? `Airbnb ${room[1].slice(-4)}` : url.hostname.replace(/^www\./, '')), price: o.price ? Math.max(0, Math.min(1e6, Math.round(+o.price || 0))) : null, note: clean(o.note, 600), ll, ...(was.ll && String(was.ll) === String(ll) ? {} : { t: null }) };
  },
  mark(st, o, plan, ctx) { const s = st.stays && st.stays[o.id]; if (!s) fail('no such flat'); if (!['yes', 'maybe', 'no', null].includes(o.v)) fail('bad mark'); s.mark = o.v; },
  unstay(st, o, plan, ctx) { if (st.stays) delete st.stays[o.id]; if (st.stay === o.id) st.stay = null; },
  live(st, o, plan, ctx) { if (o.id != null && !(st.stays && st.stays[o.id])) fail('no such flat'); st.stay = o.id ?? null; },
  read(st, o, plan, ctx) { st.read = ctx.now; },
};
/* one tap taken back: the same fields as they were */
export const FIELDS = { visit: ['visits', 'steps', 'on', 'dropped'], pin: ['pin', 'skip'], skip: ['skip'], ready: ['ready'], trip: ['trips'], step: ['steps'] };
