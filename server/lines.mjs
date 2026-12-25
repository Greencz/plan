// Map lines get thinned out before they are kept: a train across the country does not need ten thousand points.
import { decode } from '../web/engine.js';

export function encode(pts) {
  let out = '', la = 0, lo = 0;
  const one = v => { v = v < 0 ? -v * 2 - 1 : v * 2; let s = ''; while (v >= 32) { s += String.fromCharCode((32 | (v % 32)) + 63); v = Math.floor(v / 32); } return s + String.fromCharCode(v + 63); };
  for (const [x, y] of pts) { const a = Math.round(y * 1e6), o = Math.round(x * 1e6); out += one(a - la) + one(o - lo); la = a; lo = o; }
  return out;
}
export function thin(p, tol) {
  if (p.length < 3) return p;
  const k = Math.cos(p[0][1] * Math.PI / 180), keep = new Set([0, p.length - 1]), st = [[0, p.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(), ax = p[a][0] * k, ay = p[a][1], dx = p[b][0] * k - ax, dy = p[b][1] - ay, L = dx * dx + dy * dy;
    let m = 0, mi = 0;
    for (let i = a + 1; i < b; i++) { const x = p[i][0] * k, y = p[i][1], u = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0, d = Math.hypot(x - ax - u * dx, y - ay - u * dy); if (d > m) { m = d; mi = i; } }
    if (m > tol) { keep.add(mi); st.push([a, mi], [mi, b]); }
  }
  return [...keep].sort((a, b) => a - b).map(i => p[i]);
}
export const slim = (s, tol) => (s ? encode(thin(decode(s), tol)) : '');
