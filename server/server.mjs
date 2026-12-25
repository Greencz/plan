// The web server. No dependencies.
//
//   PLAN_PASSWORD    the password (required, 10 characters or more)
//   PORT, HOST       where to listen (default 8080 on every address of the machine or container)
//   DATA_DIR         plans, ticks, settings and the cookie-signing secret (default ./data)
//   TRANSIT_URL      the journey service (default https://api.transitous.org)
//   TRANSIT_AGENT    how this app introduces itself to it. Their rules ask for a name, a version and a way to reach you.
//   TRANSIT_CAP      most requests a day (default 600; they ask to be told above 720)
//   PUSH_CONTACT     mailto: or https: address for push services (default a placeholder)
//   PLAN_NOW         pretend it is this moment when the server starts, for trying things out
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';
import { createTransit } from './transit.mjs';
import { createPush } from './push.mjs';
import { createCore } from './core.mjs';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const COOKIE = 'plan_s', GUEST = 'plan_g', SESSION_DAYS = 90;
const WINDOW = 10 * 60 * 1000, PER_ADDRESS = 8, OVERALL = 200;   // wrong passwords allowed per ten minutes
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };
const TILES = 'https://tiles.openfreemap.org';
const CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", `img-src 'self' data: blob: ${TILES}`, `connect-src 'self' ${TILES}`, "worker-src 'self' blob:", "font-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');

const sha = t => crypto.createHash('sha256').update(t).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function loginPage(message, plan) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light dark">
<title>Plan</title><link rel="icon" href="icons/icon.svg"><link rel="stylesheet" href="login.css"></head><body>
<form method="post" action="login"><img src="icons/icon.svg" width="56" height="56" alt="">
<h1>Plan</h1><p>This plan is private. Enter the password to open it.</p>
${message ? `<div class="err" role="alert">${esc(message)}</div>` : ''}
<input type="hidden" name="plan" value="${esc(plan)}">
<label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Open</button></form></body></html>`;
}

export function createApp({ dataDir, password, now = Date.now, delay = 400, log = console.log, transit = null, transitOptions = {}, push = null, pushContact }) {
  if (!password || password.length < 10) throw new Error('PLAN_PASSWORD must be set, 10 characters or more');
  const store = openStore(dataDir, { log, now }), set = store.settings;
  if (!set.secret) { set.secret = crypto.randomBytes(32).toString('hex'); store.saveSettings(); }
  transit ||= createTransit({ now, log, count: (set.asked ||= { day: '', n: 0 }), onCount: c => { if (c.n % 10 === 1) store.saveSettings(); }, ...transitOptions });
  push ||= createPush({ settings: set, save: store.saveSettings, contact: pushContact, now, log });
  const core = createCore({ store, transit, push, now, log });

  // ---- who is asking: "owner" with the password, "guest" with a read-only link to one plan, or nobody
  const key = Buffer.concat([Buffer.from(set.secret, 'hex'), sha(password)]);
  const sign = t => crypto.createHmac('sha256', key).update(String(t)).digest('base64url');
  const cookieOf = (req, name) => { const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]{1,200})`)); return m ? m[1] : ''; };
  function who(req) {
    const o = cookieOf(req, COOKIE).match(/^(\d{10,16})\.([\w-]{43})$/);
    if (o && +o[1] > now() && same(o[2], sign(o[1]))) return { owner: true };
    const g = cookieOf(req, GUEST);
    if (/^[\w-]{20,60}$/.test(g)) for (const id of store.plans.keys()) { const s = store.state(id).share; if (s && same(s, g)) return { guest: id }; }
    return {};
  }
  const https = req => req.headers['x-forwarded-proto'] === 'https' || /"scheme":"https"/.test(req.headers['cf-visitor'] || '');
  const cookie = (req, name, value, age) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${https(req) ? '; Secure' : ''}`;

  // ---- wrong-password counting, per visitor address and overall
  const fails = new Map(); let allFails = [];
  const address = req => req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';
  const recent = l => l.filter(t => t > now() - WINDOW);
  const blocked = ip => recent(fails.get(ip) || []).length >= PER_ADDRESS || (allFails = recent(allFails)).length >= OVERALL;
  const failed = ip => { fails.set(ip, [...recent(fails.get(ip) || []), now()]); allFails.push(now()); if (fails.size > 2000) for (const [k, v] of fails) if (!recent(v).length) fails.delete(k); };

  // ---- answers
  const BASE = { 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': CSP, 'Permissions-Policy': 'camera=(), microphone=(), payment=()' };
  function send(req, res, status, headers, body) {
    const h = { ...BASE, 'Cache-Control': 'no-store', ...headers };
    if (typeof body === 'string' && body.length > 1400 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { body = zlib.gzipSync(body, { level: 5 }); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; }
    res.writeHead(status, h); res.end(req.method === 'HEAD' ? undefined : body);
  }
  const json = (req, res, status, o) => send(req, res, status, { 'Content-Type': 'application/json; charset=utf-8' }, JSON.stringify(o));
  const text = (req, res, status, t) => send(req, res, status, { 'Content-Type': 'text/plain; charset=utf-8' }, t + '\n');
  const html = (req, res, status, t, extra) => send(req, res, status, { 'Content-Type': 'text/html; charset=utf-8', ...extra }, t);
  const go = (req, res, to, extra) => send(req, res, 303, { Location: to, ...extra }, '');
  const read = (req, limit) => new Promise((ok, no) => { let n = 0; const parts = []; req.on('data', d => { n += d.length; if (n > limit) { no(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else parts.push(d); }); req.on('end', () => ok(Buffer.concat(parts).toString('utf8'))); req.on('error', no); });
  const body = async (req, limit = 65536) => { try { return JSON.parse(await read(req, limit)); } catch (e) { throw Object.assign(new Error(e.status ? 'too large' : 'unreadable'), { status: e.status || 400 }); } };
  // a JSON body plus a header that a plain web form cannot send: another site cannot change anything on your behalf
  const fromTheApp = req => req.headers['x-plan'] === '1' && (/^application\/json/.test(req.headers['content-type'] || '') || req.method === 'DELETE');

  // ---- the app's own files. Nothing private is in them, so they need no password.
  const files = new Map();
  let print = '';
  const version = () => { if (!print) { const h = crypto.createHash('sha1'); for (const f of fs.readdirSync(WEB, { recursive: true }).map(String).sort()) if (/\.\w+$/.test(f) && !/(^|\/)\./.test(f)) h.update(f).update(fs.readFileSync(path.join(WEB, f))); print = h.digest('hex').slice(0, 12); } return print; };
  function asset(req, res, name) {
    const abs = path.join(WEB, name);
    if (!abs.startsWith(WEB) || /(^|\/)\./.test(name)) return text(req, res, 404, 'not found');
    let st; try { st = fs.statSync(abs); if (!st.isFile()) throw 0; } catch { return text(req, res, 404, 'not found'); }
    let f = files.get(name);
    if (!f || f.at !== st.mtimeMs || f.size !== st.size) {
      let buf = fs.readFileSync(abs);
      if (name === 'sw.js') buf = Buffer.from(buf.toString('utf8').replace('__VERSION__', version()));
      const type = TYPES[path.extname(name)] || 'application/octet-stream';
      files.set(name, f = { at: st.mtimeMs, size: st.size, buf, type, gz: /text|javascript|json|svg/.test(type) ? zlib.gzipSync(buf, { level: 9 }) : null, etag: `"${crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 16)}"` });
    }
    const h = { ...BASE, 'Cache-Control': /^(vendor|fonts)\//.test(name) ? 'public, max-age=2592000' : 'no-cache', ETag: f.etag, 'Content-Type': f.type, Vary: 'Accept-Encoding' };
    if (name === 'sw.js') h['Service-Worker-Allowed'] = '/';
    if ((req.headers['if-none-match'] || '').replace(/^W\//, '') === f.etag) { res.writeHead(304, h); return res.end(); }
    const gz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || ''), out = gz ? f.gz : f.buf;
    res.writeHead(200, { ...h, ...(gz ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': out.length });
    res.end(req.method === 'HEAD' ? undefined : out);
  }

  async function handle(req, res) {
    let url, p; try { url = new URL(req.url, 'http://x'); p = decodeURIComponent(url.pathname); } catch { return text(req, res, 400, 'bad request'); }
    const get = req.method === 'GET' || req.method === 'HEAD';
    if (p === '/health') return text(req, res, 200, 'ok');
    const planOf = v => (/^[a-z0-9-]{1,61}$/.test(v || '') ? v : '');

    // Cloudflare says how the visitor came. Without encryption the password would travel in the open, so nothing is served.
    if (/"scheme":"http"/.test(req.headers['cf-visitor'] || '') && /^[\w.-]+$/.test(req.headers.host || '')) return go(req, res, `https://${req.headers.host}${get ? url.pathname + url.search : '/login'}`);
    if (p === '/login') {
      if (get) return who(req).owner ? go(req, res, './') : html(req, res, 200, loginPage('', planOf(url.searchParams.get('plan'))));
      if (req.method !== 'POST') return text(req, res, 405, 'method not allowed');
      const ip = address(req);
      if (blocked(ip)) return html(req, res, 429, loginPage('Too many wrong passwords. Wait ten minutes and try again.', ''), { 'Retry-After': '600' });
      const form = new URLSearchParams(await read(req, 4096)), to = planOf(form.get('plan'));
      if (!same(form.get('password') || '', password)) { failed(ip); log(`wrong password from ${ip}`); await new Promise(r => setTimeout(r, delay)); return html(req, res, 401, loginPage('That is not the password.', to)); }
      const exp = now() + SESSION_DAYS * 86400000;
      log(`signed in from ${ip}`);
      return go(req, res, './' + (to ? '?plan=' + to : ''), { 'Set-Cookie': cookie(req, COOKIE, `${exp}.${sign(exp)}`, SESSION_DAYS * 86400) });
    }
    if (p === '/logout' && req.method === 'POST') return go(req, res, 'login', { 'Set-Cookie': [cookie(req, COOKIE, 'x', 0), cookie(req, GUEST, 'x', 0)], 'Clear-Site-Data': '"cache", "storage"' });
    const link = p.match(/^\/s\/([\w-]{20,60})$/);
    if (link && get) {
      const ip = address(req);
      if (blocked(ip)) return text(req, res, 429, 'too many tries, wait ten minutes');
      for (const id of store.plans.keys()) { const s = store.state(id).share; if (s && same(s, link[1])) return go(req, res, '../', { 'Set-Cookie': cookie(req, GUEST, s, SESSION_DAYS * 86400) }); }
      failed(ip);
      return html(req, res, 404, '<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="../login.css"><form><h1>This link is switched off</h1><p>Ask for a new one.</p></form>');
    }

    const me = who(req), signed = me.owner || me.guest;
    if (p === '/' || p === '/index.html') { if (!get) return text(req, res, 405, 'method not allowed'); return signed ? asset(req, res, 'index.html') : go(req, res, 'login' + (planOf(url.searchParams.get('plan')) ? '?plan=' + url.searchParams.get('plan') : '')); }
    if (!p.startsWith('/api/')) return get ? asset(req, res, p.slice(1)) : text(req, res, 405, 'method not allowed');

    // ---- everything below is private
    if (!signed) return json(req, res, 401, { error: 'signed out' });
    if (!get && !fromTheApp(req)) return json(req, res, 400, { error: 'send JSON with the X-Plan header' });
    if (!get && !me.owner) return json(req, res, 403, { error: 'This link can look, not change.' });

    if (p === '/api/plans' && get) return json(req, res, 200, { owner: !!me.owner, plans: core.list().filter(x => me.owner || x.id === me.guest), push: me.owner ? { key: push.key, n: push.count() } : null, remind: set.remind !== false });
    if (p === '/api/plans' && req.method === 'POST') { const b = await body(req, 400000); return json(req, res, 200, { id: core.create(b) }); }
    if (p === '/api/alert' && get) return json(req, res, 200, me.owner ? core.lastAlert() || {} : {});
    if (p === '/api/find' && get) { if (!me.owner) return json(req, res, 403, { error: 'no' }); const q = (url.searchParams.get('q') || '').trim().slice(0, 120); return json(req, res, 200, { found: q.length < 3 ? [] : await transit.places(q) }); }
    if (p === '/api/push') { const b = await body(req, 4096); if (req.method === 'POST') { if (!push.add(b.endpoint)) return json(req, res, 400, { error: 'This browser uses a notification service the app does not know.' }); return json(req, res, 200, { n: push.count() }); } if (req.method === 'DELETE') { push.remove(b.endpoint); return json(req, res, 200, { n: push.count() }); } }
    if (p === '/api/push/test' && req.method === 'POST') { const b = await body(req, 1024); const id = store.plans.has(b.plan) ? b.plan : [...store.plans.keys()][0]; const st = store.state(id); st.alerts = [...(st.alerts || []), { id: crypto.randomBytes(5).toString('hex'), t: now(), kind: 'test', c: 'ok', cause: 'test', title: 'Notifications work', lines: [{ c: 'ok', t: 'You will hear from this app when the plan changes.' }] }].slice(-60); st.rev++; store.saveState(id); return json(req, res, 200, { sent: await push.send(true) }); }
    if (p === '/api/settings' && req.method === 'POST') { const b = await body(req, 1024); if (typeof b.remind === 'boolean') { set.remind = b.remind; store.saveSettings(); } return json(req, res, 200, { remind: set.remind !== false }); }

    const m = p.match(/^\/api\/plan\/([a-z0-9][a-z0-9-]{0,60})(?:\/(op|share))?$/);
    if (!m || !store.plans.has(m[1]) || (me.guest && me.guest !== m[1])) return json(req, res, 404, { error: 'not found' });
    const id = m[1], q = k => url.searchParams.get(k) ?? undefined, seen = { rev: q('rev'), lrev: q('lrev'), prev: q('prev'), reader: !me.owner };
    if (!m[2] && get) return json(req, res, 200, core.view(id, seen));
    if (!m[2] && req.method === 'PUT') { core.savePlan(id, await body(req, 400000)); log(`plan ${id} edited`); return json(req, res, 200, core.view(id, seen)); }
    if (!m[2] && req.method === 'DELETE') { store.removePlan(id); log(`plan ${id} moved to the removed folder`); return json(req, res, 200, {}); }
    if (m[2] === 'op' && req.method === 'POST') { const b = await body(req); for (const o of Array.isArray(b) ? b.slice(0, 200) : [b]) core.apply(id, o); return json(req, res, 200, core.view(id, seen)); }
    if (m[2] === 'share') { const st = store.state(id); if (req.method === 'POST') { await body(req, 1024); st.share = crypto.randomBytes(18).toString('base64url'); } else if (req.method === 'DELETE') st.share = null; else return json(req, res, 405, { error: 'no' }); st.rev++; store.saveState(id); log(`read-only link ${st.share ? 'made' : 'switched off'}`); return json(req, res, 200, core.view(id, seen)); }
    return json(req, res, 405, { error: 'method not allowed' });
  }
  return {
    core, store, push, transit,
    handle: (req, res) => handle(req, res).catch(e => {
      const code = e.status || (e.message && !/^Cannot|undefined/.test(e.message) && e.constructor === Error ? 400 : 500);
      if (code === 500) log('error', req.method, req.url.split('?')[0], e.stack || e.message);
      if (!res.headersSent) json(req, res, code, { error: code === 500 ? 'Something went wrong on the server.' : e.message }); else res.end();
    }),
  };
}

export async function listen(opts, port, host) {
  const app = createApp(opts), server = http.createServer(app.handle);
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, host, ok); });
  return { server, ...app };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env, start = Date.now(), fake = env.PLAN_NOW ? Date.parse(env.PLAN_NOW) : null;
  const now = fake ? () => fake + Date.now() - start : Date.now;
  let app;
  try {
    app = await listen({ dataDir: path.resolve(env.DATA_DIR || 'data'), password: env.PLAN_PASSWORD || '', now, pushContact: env.PUSH_CONTACT || undefined, transitOptions: { ...(env.TRANSIT_URL ? { base: env.TRANSIT_URL } : {}), ...(env.TRANSIT_AGENT ? { agent: env.TRANSIT_AGENT } : {}), ...(env.TRANSIT_CAP ? { cap: +env.TRANSIT_CAP } : {}) } }, +env.PORT || 8080, env.HOST);
  } catch (e) { console.error(e.message); process.exit(1); }
  app.core.start();
  console.log(`Plan on port ${+env.PORT || 8080}, ${app.store.plans.size} plan(s)${fake ? ', pretending it is ' + new Date(fake).toISOString() : ''}`);
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { app.core.stop(); app.store.saveSettings(); app.server.close(); process.exit(0); });
}
