import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../web/sw.js', import.meta.url), 'utf8');
/* runs the worker's activate step with pretend pages: one that answers, one that runs old code */
async function activate(kept) {
  const on = {}, went = [], page = (name, answers) => ({ url: 'https://x/' + name, postMessage: (m, [port]) => { if (answers) port.postMessage('ok'); }, navigate: async u => { went.push(u); } });
  const self = { addEventListener: (k, f) => { on[k] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {}, matchAll: async () => [page('new', true), page('old', false)] } }, names = new Set(kept);
  const caches = { keys: async () => [...names], delete: async k => names.delete(k) };
  vm.runInNewContext(code, { self, caches, MessageChannel, setTimeout: (f, ms) => setTimeout(f, ms / 20), Date, URL, location: { origin: 'https://x' }, fetch: async () => {}, Response, Error, Promise });
  await new Promise(done => on.activate({ waitUntil: p => p.then(done) }));
  return { went, names: [...names] };
}
test('after an update, a page that runs old code is opened again, a new one is left alone', async () => {
  const r = await activate(['shell-old', 'shell-__VERSION__', 'map-1']);
  assert.deepEqual(r.went, ['https://x/old']); assert.deepEqual(r.names, ['shell-__VERSION__', 'map-1']);
});
test('the first visit is not reloaded', async () => { assert.deepEqual((await activate(['shell-__VERSION__'])).went, []); });
