// Phone notifications (Web Push) without a library. The message itself carries nothing: the phone wakes up, asks this
// server what is new over its own signed-in connection, and shows that. So no plan details pass through Google or Apple.
import crypto from 'node:crypto';

const b64 = b => Buffer.from(b).toString('base64url');
export function makeKeys() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const j = publicKey.export({ format: 'jwk' });
  return { priv: privateKey.export({ format: 'jwk' }), pub: b64(Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')])) };
}
export function vapid(endpoint, keys, contact, nowMs) {
  const head = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: contact }));
  const key = crypto.createPrivateKey({ key: keys.priv, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64(sig)}, k=${keys.pub}`;
}
// only the push services browsers really use, so a subscription can never point this server somewhere else
const HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function goodEndpoint(s) { try { const u = new URL(s); return u.protocol === 'https:' && !u.port && s.length < 1000 && HOSTS.some(h => h.test(u.hostname)); } catch { return false; } }

export function createPush({ settings, save, contact = 'mailto:plan-app@example.com', fetcher = fetch, now = Date.now, clock = Date.now, log = () => {} }) {   // clock: push services check the signature against the real time, even while PLAN_NOW acts out another day
  if (!settings.push) { settings.push = { keys: makeKeys(), subs: [] }; save(); }
  const S = settings.push;
  return {
    key: S.keys.pub,
    has: e => S.subs.some(s => s.e === e),
    count: () => S.subs.length,
    add(e) { if (!goodEndpoint(e)) return false; if (!S.subs.some(s => s.e === e)) { S.subs.push({ e, t: now() }); S.subs = S.subs.slice(-12); save(); } return true; },
    remove(e) { const n = S.subs.length; S.subs = S.subs.filter(s => s.e !== e); if (S.subs.length !== n) save(); },
    async send(urgent = true) {
      const res = await Promise.all(S.subs.map(async s => {
        try {
          const r = await fetcher(s.e, { method: 'POST', headers: { TTL: '3600', Urgency: urgent ? 'high' : 'normal', 'Content-Length': '0', Authorization: vapid(s.e, S.keys, contact, clock()) }, signal: AbortSignal.timeout(15000) });
          if (r.status === 404 || r.status === 410) return { s, gone: true };
          if (!r.ok) log('push refused', r.status);
          return { s, ok: r.ok };
        } catch (e) { log('push failed', e.message); return { s }; }
      }));
      for (const r of res) if (r.gone) this.remove(r.s.e);
      return res.filter(r => r.ok).length;
    },
  };
}
