import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { listen } from '../server/server.mjs';
import { makeKeys, vapid, goodEndpoint, createPush } from '../server/push.mjs';
import { openStore } from '../server/store.mjs';
import { example, tmp, rig, at, MON } from './help.mjs';
import { fetcher } from './mock-transit.mjs';

const PW = 'correct horse battery', clock = { t: at(MON, '06:00') };
let app, url, dir, jar;
const start = async d => { const a = await listen({ dataDir: d, password: PW, now: () => clock.t, delay: 0, log: () => {}, transitOptions: { fetcher: fetcher({}) } }, 0, '127.0.0.1'); return [a, `http://127.0.0.1:${a.server.address().port}`]; };
const get = (p, h = {}) => fetch(url + p, { redirect: 'manual', headers: h });
const login = (pw, ip = '1.1.1.1') => fetch(url + '/login', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip }, body: new URLSearchParams({ password: pw }) });
const send = (p, body, h = {}, method = 'POST') => fetch(url + p, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', 'X-Plan': '1', Cookie: jar, ...h }, body: JSON.stringify(body) });

before(async () => { dir = tmp(); fs.mkdirSync(path.join(dir, 'plans')); fs.writeFileSync(path.join(dir, 'plans/example.json'), JSON.stringify(example())); fs.writeFileSync(path.join(dir, 'plans/second.json'), JSON.stringify({ ...example(), title: 'Second' })); [app, url] = await start(dir); jar = (await login(PW)).headers.get('set-cookie').split(';')[0]; });
after(() => { app.core.stop(); app.server.close(); });

test('nothing private without the password', async () => {
  for (const p of ['/', '/index.html']) { const r = await get(p); assert.equal(r.status, 303); assert.match(r.headers.get('location'), /^login/); }
  for (const p of ['/api/plans', '/api/plan/example', '/api/alert', '/api/find?q=abc', '/api/nothing']) { const r = await get(p); assert.equal(r.status, 401, p); assert.doesNotMatch(await r.text(), /Brno|City office/); }
  assert.equal((await fetch(url + '/api/plan/example/op', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Plan': '1' }, body: '{"op":"read"}' })).status, 401);
  assert.equal((await get('/health')).status, 200);
});
test('the app files are public, carry no plan, and nothing outside them can be read', async () => {
  for (const p of ['/app.js', '/app.css', '/manifest.webmanifest', '/icons/icon-192.png', '/vendor/maplibre-gl.mjs', '/login.css']) assert.equal((await get(p)).status, 200, p);
  for (const p of ['/../server/server.mjs', '/..%2fserver%2fserver.mjs', '/%2e%2e/package.json', '/.git/config', '/data/settings.json', '/plans/example.json', '/vendor']) assert.equal((await get(p)).status, 404, p);
  const sw = await (await get('/sw.js')).text(); assert.doesNotMatch(sw, /__VERSION__/); const list = [...sw.match(/FILES = \[(.*?)\]/s)[1].matchAll(/'([^']+)'/g)].map(m => m[1]).filter(f => f !== './'); for (const f of list) assert.equal((await get('/' + f)).status, 200, f);
  const a = await get('/app.js'); assert.equal((await get('/app.js', { 'If-None-Match': a.headers.get('etag') })).status, 304);
});
test('signing in, and the cookie it gives', async () => {
  assert.equal((await login('wrong', '9.9.9.1')).status, 401);
  const r = await login(PW), c = r.headers.get('set-cookie'); assert.equal(r.status, 303); assert.match(c, /HttpOnly; SameSite=Lax/);
  const s = await fetch(url + '/login', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' }, body: new URLSearchParams({ password: PW, plan: '//evil.example' }) }); assert.match(s.headers.get('set-cookie'), /; Secure/); assert.equal(s.headers.get('location'), './');
  assert.equal((await get('/', { Cookie: c.split(';')[0] })).status, 200); const v = c.match(/plan_s=(\d+)\.([\w-]+)/); assert.equal((await get('/api/plans', { Cookie: `plan_s=${+v[1] + 1}.${v[2]}` })).status, 401, 'a cookie cannot be made longer');
  const t = clock.t; clock.t += 91 * 86400000; assert.equal((await get('/api/plans', { Cookie: c.split(';')[0] })).status, 401, 'and it runs out'); clock.t = t;
});
test('eight wrong tries and that address waits ten minutes', async () => {
  for (let i = 0; i < 8; i++) assert.equal((await login('nope' + i, '5.5.5.5')).status, 401);
  assert.equal((await login(PW, '5.5.5.5')).status, 429, 'even with the right one'); assert.equal((await login(PW, '5.5.5.6')).status, 303, 'others are not held up');
  const t = clock.t; clock.t += 601000; assert.equal((await login(PW, '5.5.5.5')).status, 303); clock.t = t;
});
test('another website cannot change anything', async () => {
  const f = (h, b = '{"op":"read"}') => fetch(url + '/api/plan/example/op', { method: 'POST', headers: { Cookie: jar, ...h }, body: b });
  assert.equal((await f({ 'Content-Type': 'application/json' })).status, 400); assert.equal((await f({ 'Content-Type': 'text/plain', 'X-Plan': '1' })).status, 400); assert.equal((await f({ 'Content-Type': 'application/json', 'X-Plan': '1' })).status, 200);
  const h = (await get('/', { Cookie: jar })).headers; assert.match(h.get('content-security-policy'), /default-src 'self'.*frame-ancestors 'none'/); assert.match(h.get('x-robots-tag'), /noindex/);
});
test('a view sends only what changed', async () => {
  const v = await (await get('/api/plan/example', { Cookie: jar })).json(); assert.ok(v.plan && v.state && v.legs);
  const w = await (await get(`/api/plan/example?rev=${v.rev}&lrev=${v.lrev}&prev=${v.prev}`, { Cookie: jar })).json(); assert.ok(!w.plan && !w.state && !w.legs);
  const x = await (await send(`/api/plan/example/op?rev=${v.rev}&lrev=${v.lrev}&prev=${v.prev}`, { op: 'tick', k: 'a-0', v: 1 })).json(); assert.equal(x.state.ticks['a-0'], 1); assert.ok(!x.plan); assert.equal(x.state.told, undefined);
  assert.equal((await send('/api/plan/example/op', { op: 'nope' })).status, 400); assert.equal((await send('/api/plan/nope/op', { op: 'read' })).status, 404);
});
test('the read-only link: sees one plan, changes nothing, and stops when switched off', async () => {
  const s = (await (await send('/api/plan/example/share', {})).json()).state.share; assert.ok(s.length >= 20);
  const r = await get('/s/' + s); assert.equal(r.status, 303); const g = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await get('/', { Cookie: g })).status, 200); const l = await (await get('/api/plans', { Cookie: g })).json(); assert.equal(l.owner, false); assert.deepEqual(l.plans.map(p => p.id), ['example']); assert.equal(l.push, null);
  const v = await (await get('/api/plan/example', { Cookie: g })).json(); assert.ok(v.plan); assert.equal(v.state.share, undefined, 'the link itself is not shown'); assert.equal((await get('/api/plan/second', { Cookie: g })).status, 404);
  for (const [p, m] of [['/api/plan/example/op', 'POST'], ['/api/plan/example', 'PUT'], ['/api/plan/example', 'DELETE'], ['/api/plan/example/share', 'DELETE'], ['/api/plans', 'POST'], ['/api/push', 'POST'], ['/api/settings', 'POST']]) assert.equal((await send(p, { op: 'read' }, { Cookie: g }, m)).status, 403, m + p);
  assert.equal((await get('/api/find?q=abcd', { Cookie: g })).status, 403);
  await send('/api/plan/example/share', {}, {}, 'DELETE'); assert.equal((await get('/api/plan/example', { Cookie: g })).status, 401); assert.equal((await get('/s/' + s)).status, 404); assert.equal((await get('/s/' + 'x'.repeat(24))).status, 404);
});
test('plans: make, edit, refuse a broken one, remove but keep a copy', async () => {
  const { id } = await (await send('/api/plans', { ...example(), title: 'Víkend v Brně' })).json(); assert.equal(id, 'vikend-v-brne'); assert.equal((await (await send('/api/plans', { ...example(), title: 'Víkend v Brně' })).json()).id, 'vikend-v-brne-2');
  assert.equal((await send('/api/plan/' + id, { ...example(), title: 'New name', id: '../../x' }, {}, 'PUT')).status, 200); assert.ok(fs.existsSync(path.join(dir, 'plans', id + '.json')));
  const bad = await send('/api/plan/' + id, { title: 'x' }, {}, 'PUT'); assert.equal(bad.status, 400); assert.match((await bad.json()).error, /time zone|places/);
  assert.equal((await send('/api/plan/' + id, {}, {}, 'DELETE')).status, 200); assert.equal((await get('/api/plan/' + id, { Cookie: jar })).status, 404); assert.ok(fs.readdirSync(path.join(dir, 'removed')).some(f => f.startsWith(id)));
  assert.deepEqual((await (await get('/api/find?q=Main', { Cookie: jar })).json()).found[0].ll, [16.608, 49.195]);
});
test('a restart remembers everything; a new password signs everybody out', async () => {
  await send('/api/plan/example/op', { op: 'tick', k: 'b-1', v: 1 }); const [b, u2] = await start(dir), old = url; url = u2;
  assert.equal((await (await get('/api/plan/example', { Cookie: jar })).json()).state.ticks['b-1'], 1); b.core.stop(); b.server.close(); url = old;
  const c = await listen({ dataDir: dir, password: 'another password', now: () => clock.t, log: () => {}, transitOptions: { fetcher: fetcher({}) } }, 0, '127.0.0.1'); assert.equal((await fetch(`http://127.0.0.1:${c.server.address().port}/api/plans`, { headers: { Cookie: jar } })).status, 401); c.core.stop(); c.server.close();
  await assert.rejects(listen({ dataDir: tmp(), password: 'short' }, 0), /PLAN_PASSWORD/);
});
test('a file that cannot be read is put aside, not lost', () => { const d = tmp(); fs.mkdirSync(path.join(d, 'state')); fs.writeFileSync(path.join(d, 'state/x.json'), '{half'); const s = openStore(d); assert.deepEqual(s.state('x').alerts, []); assert.ok(fs.readdirSync(path.join(d, 'state')).some(f => f.includes('unreadable'))); });
test('notifications: signed as browsers expect, nothing inside, dead phones forgotten, only real push services', async () => {
  const k = makeKeys(), h = vapid('https://fcm.googleapis.com/fcm/send/abc', k, 'mailto:a@b.c', 1e12), [, t, key] = h.match(/^vapid t=(.+), k=(.+)$/), [a, b, s] = t.split('.'); assert.equal(Buffer.from(key, 'base64url').length, 65);
  assert.ok(crypto.verify('sha256', Buffer.from(`${a}.${b}`), { key: crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: k.priv.x, y: k.priv.y }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))); assert.deepEqual(JSON.parse(Buffer.from(b, 'base64url')), { aud: 'https://fcm.googleapis.com', exp: 1e9 + 43200, sub: 'mailto:a@b.c' });
  assert.ok(goodEndpoint('https://web.push.apple.com/x')); for (const e of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/', 'https://127.0.0.1/', 'x']) assert.equal(goodEndpoint(e), false, e);
  const seen = [], p = createPush({ settings: {}, save() {}, fetcher: async (u, o) => { seen.push([u, o]); return { ok: !u.endsWith('dead'), status: u.endsWith('dead') ? 410 : 201 }; } }); p.add('https://fcm.googleapis.com/fcm/send/live'); p.add('https://fcm.googleapis.com/fcm/send/dead'); assert.equal(await p.send(), 1); assert.equal(p.count(), 1); assert.equal(seen[0][1].body, undefined);
  assert.equal((await send('/api/push', { endpoint: 'https://evil.example/' })).status, 400);
});
test('no notification without news', async () => { const r = rig(); await r.settle(5); assert.equal(r.sent.length, 0); });
test('notifications are signed with the real time, even while another day is acted out', async () => {
  let auth; const p = createPush({ settings: {}, save() {}, now: () => Date.now() + 5 * 86400000, fetcher: async (u, o) => { auth = o.headers.Authorization; return { ok: true, status: 201 }; } }); p.add('https://fcm.googleapis.com/fcm/send/live'); await p.send();
  const { exp } = JSON.parse(Buffer.from(auth.match(/t=[^.]+\.([^.]+)\./)[1], 'base64url')); assert.ok(exp * 1000 > Date.now() && exp * 1000 < Date.now() + 86400000, 'push services refuse more than a day ahead');
});
test('a visitor without encryption is sent to https before any page or password', async () => {
  const via = (scheme, p, o = {}) => new Promise((ok, no) => { const u = new URL(url), r = http.request({ host: u.hostname, port: u.port, path: p, method: o.method || 'GET', headers: { host: 'plan.example.org', 'cf-visitor': `{"scheme":"${scheme}"}` } }, x => { x.resume(); ok([x.statusCode, x.headers.location]); }); r.on('error', no); r.end(); });
  assert.deepEqual(await via('http', '/login?plan=example'), [303, 'https://plan.example.org/login?plan=example']);
  assert.deepEqual(await via('http', '/login', { method: 'POST' }), [303, 'https://plan.example.org/login']);
  assert.equal((await via('https', '/login'))[0], 200);
  assert.equal((await get('/login')).status, 200);
});
