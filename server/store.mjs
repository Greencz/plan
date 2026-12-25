// Plans and everything ticked on them, as JSON files in one folder. A file is written next to the old one and then
// swapped in, so a crash can never leave half a file. One that cannot be read is put aside, never deleted.
import fs from 'node:fs';
import path from 'node:path';

export function openStore(dir, { log = () => {}, now = Date.now } = {}) {
  for (const d of ['', 'plans', 'state', 'cache']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const file = (kind, id) => path.join(dir, kind, id + '.json');
  const read = (f, fallback) => {
    if (!fs.existsSync(f)) return fallback;
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {
      const aside = f.replace(/\.json$/, `.unreadable-${now()}`);
      fs.renameSync(f, aside);
      log(`${path.basename(f)} could not be read (${e.message}); kept as ${path.basename(aside)}`);
      return fallback;
    }
  };
  const write = (f, obj, space) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, space), { mode: 0o600 }); fs.renameSync(tmp, f); };
  const plans = new Map(), states = new Map(), caches = new Map();
  for (const f of fs.readdirSync(path.join(dir, 'plans')).filter(f => /^[a-z0-9][a-z0-9-]{0,60}\.json$/.test(f))) { const p = read(path.join(dir, 'plans', f), null); if (p) plans.set(f.slice(0, -5), { ...p, id: f.slice(0, -5) }); }
  const settings = read(path.join(dir, 'settings.json'), {});
  return {
    dir, plans, settings,
    saveSettings() { write(path.join(dir, 'settings.json'), settings, 1); },
    savePlan(id, p) { plans.set(id, p); write(file('plans', id), p, 1); },
    /* A removed plan is moved to a folder called removed, so it can come back. */
    removePlan(id) { fs.mkdirSync(path.join(dir, 'removed'), { recursive: true }); for (const k of ['plans', 'state']) if (fs.existsSync(file(k, id))) fs.renameSync(file(k, id), path.join(dir, 'removed', `${id}.${k}.${now()}.json`)); plans.delete(id); states.delete(id); },
    state(id) { if (!states.has(id)) states.set(id, { rev: 0, alerts: [], ...read(file('state', id), {}) }); return states.get(id); },
    saveState(id) { write(file('state', id), states.get(id), 1); },
    cache(id) { if (!caches.has(id)) caches.set(id, { legs: {}, ...read(file('cache', id), {}) }); return caches.get(id); },
    saveCache(id) { write(file('cache', id), caches.get(id)); },
  };
}
