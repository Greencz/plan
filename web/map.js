// The map: MapLibre over OpenFreeMap's street data, drawn in the app's own calm colours so that the route stands out.
import * as gl from './vendor/maplibre-gl.mjs';

const TILES = 'https://tiles.openfreemap.org';
const C = {
  light: { land: '#eef1ee', park: '#cde4c2', wood: '#d6e6cc', water: '#afd6ee', build: '#e2e5e2', road: '#ffffff', edge: '#d5dad6', major: '#ffe9bd', medge: '#ecd199', path: '#ffffff', rail: '#b3bbc2', tram: '#d9c3c9', text: '#33475b', soft: '#5d7081', blue: '#2b6d99', halo: '#ffffff', casing: '#ffffff' },
  dark: { land: '#17212b', park: '#1d3428', wood: '#1b2f27', water: '#12344b', build: '#1f2b36', road: '#33424f', edge: '#17212b', major: '#4d4a3a', medge: '#17212b', path: '#2a3844', rail: '#4a5966', tram: '#4b3a42', text: '#d5dfe8', soft: '#a3b3c1', blue: '#8fc3e6', halo: '#141d26', casing: '#0c141b' },
};
const nm = ['coalesce', ['get', 'name'], ['get', 'name:latin']];
const w = (...s) => ['interpolate', ['exponential', 1.5], ['zoom'], ...s];
function style(k) {
  const c = C[k], cls = (...x) => ['match', ['get', 'class'], x, true, false], T = 'transportation';
  const line = (id, filter, color, width, extra = {}) => ({ id, type: 'line', source: 'osm', 'source-layer': T, filter, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...extra } });
  const label = (id, layer, filter, size, color, extra = {}, paint = {}) => ({ id, type: 'symbol', source: 'osm', 'source-layer': layer, ...(filter ? { filter } : {}), layout: { 'text-field': nm, 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 7, ...extra }, paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.6, ...paint } });
  return {
    version: 8, glyphs: TILES + '/fonts/{fontstack}/{range}.pbf',
    sources: { osm: { type: 'vector', url: TILES + '/planet' }, legs: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      { id: 'wood', type: 'fill', source: 'osm', 'source-layer': 'landcover', filter: cls('wood', 'grass'), paint: { 'fill-color': ['match', ['get', 'subclass'], ['park', 'garden', 'forest', 'recreation_ground', 'village_green'], c.park, c.wood], 'fill-opacity': .8 } },
      { id: 'park', type: 'fill', source: 'osm', 'source-layer': 'park', filter: cls('national_park', 'nature_reserve'), paint: { 'fill-color': c.park, 'fill-opacity': .4 } },
      { id: 'green', type: 'fill', source: 'osm', 'source-layer': 'landuse', filter: cls('cemetery', 'pitch', 'stadium'), paint: { 'fill-color': c.park, 'fill-opacity': .6 } },
      { id: 'water', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      { id: 'stream', type: 'line', source: 'osm', 'source-layer': 'waterway', paint: { 'line-color': c.water, 'line-width': w(8, .6, 16, 5) } },
      { id: 'build', type: 'fill', source: 'osm', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.build, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
      line('path', ['all', cls('path', 'pedestrian'), ['!=', ['get', 'subclass'], 'platform']], c.path, w(13, .6, 18, 6), { 'line-opacity': .8 }),
      line('road-edge', cls('minor', 'service', 'tertiary', 'secondary'), c.edge, w(12, .8, 14, 3, 18, 22)),
      line('major-edge', cls('motorway', 'trunk', 'primary'), c.medge, w(6, .8, 12, 4, 18, 30)),
      line('road', cls('minor', 'service', 'tertiary', 'secondary'), c.road, w(12, .5, 14, 2.2, 18, 19)),
      line('major', cls('motorway', 'trunk', 'primary'), c.major, w(6, .5, 12, 2.8, 18, 26)),
      line('rail', ['all', cls('rail'), ['!=', ['get', 'subclass'], 'tram']], c.rail, w(6, .4, 14, 1.6, 18, 3)),
      line('tram', ['any', ['==', ['get', 'subclass'], 'tram']], c.tram, w(12, .6, 18, 2.6), { 'line-opacity': .8 }),
      { id: 'border', type: 'line', source: 'osm', 'source-layer': 'boundary', filter: ['<=', ['get', 'admin_level'], 2], paint: { 'line-color': c.soft, 'line-width': 1.4, 'line-opacity': .6 } },
      // the journeys sit above the streets and below the names
      { id: 'casing', type: 'line', source: 'legs', filter: ['==', ['get', 'walk'], 0], layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'on'] }, paint: { 'line-color': c.casing, 'line-width': ['case', ['==', ['get', 'on'], 1], 10.5, 6], 'line-opacity': ['case', ['==', ['get', 'on'], 1], 1, .75] } },
      { id: 'ride', type: 'line', source: 'legs', filter: ['==', ['get', 'walk'], 0], layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'on'] }, paint: { 'line-color': ['get', k === 'dark' ? 'd' : 'c'], 'line-width': ['case', ['==', ['get', 'on'], 1], 6.5, 3], 'line-opacity': ['case', ['==', ['get', 'on'], 1], 1, .5] } },
      { id: 'walk', type: 'line', source: 'legs', filter: ['==', ['get', 'walk'], 1], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': k === 'dark' ? '#ffffff' : '#10243a', 'line-width': ['case', ['==', ['get', 'on'], 1], 5, 3], 'line-dasharray': [.05, 1.9], 'line-opacity': ['case', ['==', ['get', 'on'], 1], 1, .4] } },
      { ...label('street', 'transportation_name', cls('primary', 'secondary', 'tertiary', 'minor', 'trunk', 'pedestrian'), w(13, 11, 18, 15), c.soft, { 'symbol-placement': 'line', 'text-rotation-alignment': 'map', 'symbol-spacing': 320 }), minzoom: 13.5 },
      { ...label('river', 'water_name', null, 13, c.blue, { 'symbol-placement': 'line-center' }), minzoom: 9 },
      { ...label('stops', 'poi', ['all', cls('railway', 'bus'), ['<=', ['coalesce', ['get', 'rank'], 99], 60]], 12, c.soft, { 'text-padding': 6 }), minzoom: 15.5 },
      { ...label('quarter', 'place', cls('suburb', 'quarter', 'neighbourhood'), 13, c.soft, { 'text-font': ['Noto Sans Bold'], 'text-letter-spacing': .04, 'text-padding': 10 }), minzoom: 11.5, maxzoom: 15.5 },
      { ...label('town', 'place', cls('town', 'village'), w(8, 12, 13, 16), c.text, { 'text-padding': 8 }), minzoom: 9, maxzoom: 14 },
      { ...label('city', 'place', cls('city'), w(5, 14, 12, 21), c.text, { 'text-font': ['Noto Sans Bold'] }), maxzoom: 12.5 },
    ],
  };
}
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createMap(el, { center, zoom = 12.5, dark = false, onTap = () => {}, onFail = () => {} }) {
  let m;
  try {
    gl.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.mjs', import.meta.url).href);
    m = new gl.Map({ container: el, style: style(dark ? 'dark' : 'light'), center, zoom, minZoom: 4, maxZoom: 18.5, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, fadeDuration: calm() ? 0 : 200 });
  } catch (e) { onFail(e); return null; }
  m.touchZoomRotate.disableRotation(); m.keyboard.disableRotation?.();
  let legs = [], ready = false, last = null;
  const data = () => ({ type: 'FeatureCollection', features: legs.map(l => ({ type: 'Feature', properties: { c: l.color, d: l.dark || l.color, walk: l.walk ? 1 : 0, on: l.on ? 1 : 0, k: l.k ?? -1 }, geometry: { type: 'LineString', coordinates: l.pts } })) });
  const paint = () => { const s = m.getSource('legs'); if (s) s.setData(data()); };
  m.on('style.load', () => { ready = true; paint(); });
  m.on('error', e => { if (!ready && e && e.error && /WebGL/i.test(e.error.message || '')) onFail(e.error); });
  m.on('click', e => onTap([e.lngLat.lng, e.lngLat.lat], hit(e.point)));
  if (matchMedia('(hover: hover)').matches) m.on('mousemove', e => { m.getCanvas().style.cursor = hit(e.point) == null ? '' : 'pointer'; });
  /* The step under a finger: the nearest wide enough try wins, so a thin line is still easy to hit. */
  function hit({ x, y }) {
    if (!ready) return null;
    for (const r of [4, 10, 18]) { const f = m.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ['walk', 'ride'] }).find(f => f.properties.k >= 0); if (f) return f.properties.k; }
    return null;
  }
  const pins = new Map();
  const api = {
    raw: m,
    legs(list) { legs = list.filter(l => l.pts.length > 1); if (ready) paint(); },
    /* pins: [{ id, ll, cls, html, label, on, z }] */
    pins(list) {
      const keep = new Set(list.map(p => p.id));
      for (const [id, x] of pins) if (!keep.has(id)) { x.mk.remove(); pins.delete(id); }
      for (const p of list) {
        let x = pins.get(p.id);
        if (!x) {
          const b = document.createElement(p.on ? 'button' : 'div');
          b.addEventListener('click', e => { e.stopPropagation(); const cur = pins.get(p.id); if (cur && cur.on) cur.on(); });
          x = { b, mk: new gl.Marker({ element: b, anchor: 'center' }).setLngLat(p.ll).addTo(m) };
          pins.set(p.id, x);
        }
        x.on = p.on;
        if (x.html !== p.html) { x.b.innerHTML = p.html; x.html = p.html; }
        const cls = `maplibregl-marker maplibregl-marker-anchor-center pin ${p.cls || ''}`;
        if (x.cls !== cls) { x.b.className = cls; x.cls = cls; }
        if (p.label) x.b.setAttribute('aria-label', p.label);
        x.b.style.zIndex = p.z || 1;
        if (String(x.ll) !== String(p.ll)) { x.mk.setLngLat(p.ll); x.ll = p.ll; }
      }
    },
    fit(pts, pad, { max = 15.6, jump = false } = {}) {
      if (!pts.length) return;
      const b = new gl.LngLatBounds(pts[0], pts[0]); for (const p of pts) b.extend(p);
      const key = JSON.stringify([b.toArray().flat().map(x => +x.toFixed(4)), pad]);
      if (key === last) return;
      last = key;
      const h = el.clientHeight, W = el.clientWidth, p = { ...pad };
      // a small screen: let the pins sit closer together, then closer to the top bar, and only then nearer the sheet
      if (p.top + p.bottom > h - 48) p.top = Math.max(pad.top - 26, h - 48 - p.bottom);
      if (p.top + p.bottom > h - 48) p.bottom = Math.max(20, h - 48 - p.top);
      if (p.left + p.right > W - 90) p.left = p.right = 30;
      try { m.fitBounds(b, { padding: p, maxZoom: max, duration: jump || calm() ? 0 : 650, essential: false }); } catch { /* a map with no size yet */ }
    },
    forget() { last = null; },
    zoom(d) { m.easeTo({ zoom: m.getZoom() + d, duration: calm() ? 0 : 220 }); },
    theme(dark) { ready = false; m.setStyle(style(dark ? 'dark' : 'light'), { diff: false }); },
    resize() { m.resize(); },
    /* Keeps the streets of an area on the phone, so the map also opens without signal. Vector tiles: a city is about 30. */
    async keep([x0, y0, x1, y1]) {
      try {
        const tj = await (await fetch(TILES + '/planet')).json(), url = tj.tiles[0], list = [];
        const X = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z), Y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
        for (let z = 9; z <= 14; z++) for (let x = X(x0, z); x <= X(x1, z); x++) for (let y = Y(y1, z); y <= Y(y0, z); y++) list.push(url.replace('{z}', z).replace('{x}', x).replace('{y}', y));
        if (list.length > 160) return 0;
        for (const f of ['Noto Sans Regular', 'Noto Sans Bold']) for (const r of ['0-255', '256-511']) list.push(`${TILES}/fonts/${encodeURIComponent(f)}/${r}.pbf`);
        for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(u => fetch(u).then(r => r.arrayBuffer()).catch(() => {})));
        return list.length;
      } catch { return 0; }
    },
  };
  return api;
}
