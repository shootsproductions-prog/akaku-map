// Data core: parses layer files and answers the Map's questions about them (counts in view, what is at a point,
// nearest, search, feature lookups, elevation, 3D tree meshes). It runs in a Web Worker (worker.js) when the page
// can start one, and on the main thread otherwise (main.js falls back when new Worker() throws or fails to start).
// MapLibre parses the same files again for drawing (its own worker); the browser cache serves the second read.
import { bboxOf, bboxHit, contains, distanceTo, anchorOf, haversine, bearing, islandAt, ISLANDS } from './geo.js';
import { TerrainPack, fetchB64 } from './pack.js';

const layers = new Map();   // id -> {meta, feats, bb: Float64Array, byId: Map, geom}
const loading = new Map();  // id -> Promise
let pack = null;
const trees = { index: null, base: null, islands: new Map() };

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯʻ‘’'ʻ]/g, '').toLowerCase();

function fidOf(layerId, f, i) {
  const raw = f.properties?.id ?? f.id ?? String(i);
  return String(raw);
}

async function loadLayer({ id, url, meta }) {
  if (layers.has(id)) return summary(id);
  if (loading.has(id)) { await loading.get(id); return summary(id); }
  const p = (async () => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
    const gj = await r.json();
    const feats = (gj.features || []).filter(f => f && f.geometry);
    const bb = new Float64Array(feats.length * 4);
    const byId = new Map();
    feats.forEach((f, i) => {
      f.properties = f.properties || {};
      const b = bboxOf(f.geometry) || [0, 0, 0, 0];
      bb.set(b, i * 4);
      const fid = fidOf(id, f, i);
      f.properties.id = fid;
      byId.set(fid, i);
      // also index the part after "layer:" so rel links of either form resolve
      const k = fid.indexOf(':');
      if (k > 0 && !byId.has(fid.slice(k + 1))) byId.set(fid.slice(k + 1), i);
      f._n = fold(f.properties.name);
    });
    layers.set(id, { meta: meta || {}, feats, bb, byId, geom: meta?.geometry, metadata: gj.metadata || null });
  })();
  loading.set(id, p);
  try { await p; } finally { loading.delete(id); }
  return summary(id);
}

function summary(id) {
  const L = layers.get(id);
  const counts = { maui: 0, molokai: 0, lanai: 0, kahoolawe: 0 };
  for (const f of L.feats) if (f.properties.island in counts) counts[f.properties.island]++;
  return { id, n: L.feats.length, counts };
}

function slim(id, f, extra = {}) {
  const p = f.properties;
  return { layer: id, id: p.id, name: p.name || '', kind: p.kind || '', island: p.island || '', summary: p.summary || '',
           asOf: p.asOf || '', ...extra };
}

function inView({ bbox, ids }) {
  const out = {};
  for (const id of ids) {
    const L = layers.get(id);
    if (!L) continue;
    let n = 0;
    const bb = L.bb;
    for (let i = 0; i < L.feats.length; i++) {
      const j = i * 4;
      if (!(bb[j + 2] < bbox[0] || bb[j] > bbox[2] || bb[j + 3] < bbox[1] || bb[j + 1] > bbox[3])) n++;
    }
    out[id] = n;
  }
  return out;
}

/** Everything at a point: polygons that contain it, lines and points within tol metres. */
function at({ p, tol = 40, ids = null, limitPerLayer = 3 }) {
  const out = [];
  const dLat = tol / 111320, dLon = tol / (111320 * Math.cos(p[1] * Math.PI / 180));
  const v = [p[0] - dLon, p[1] - dLat, p[0] + dLon, p[1] + dLat];
  for (const [id, L] of layers) {
    if (id.startsWith('_')) continue;
    if (ids && !ids.includes(id)) continue;
    const hits = [];
    for (let i = 0; i < L.feats.length; i++) {
      const j = i * 4;
      const b = [L.bb[j], L.bb[j + 1], L.bb[j + 2], L.bb[j + 3]];
      if (!bboxHit(b, v)) continue;
      const f = L.feats[i], t = f.geometry.type;
      if (t === 'Polygon' || t === 'MultiPolygon') {
        if (contains(f.geometry, p)) hits.push(slim(id, f, { d: 0, details: f.properties.details || null, props: pick(f.properties) }));
      } else {
        const d = distanceTo(f.geometry, p);
        if (d <= tol) hits.push(slim(id, f, { d, details: f.properties.details || null, props: pick(f.properties) }));
      }
    }
    hits.sort((a, b) => a.d - b.d);
    out.push(...hits.slice(0, limitPerLayer).map(h => ({ ...h, more: Math.max(0, hits.length - limitPerLayer) })));
  }
  return out;
}

// numeric/short scalar properties a card or the report may use (vr_share, aadt, risk, zone...)
function pick(p) {
  const o = {};
  for (const k in p) {
    if (k === 'details' || k === 'summary' || k === 'name' || k === 'id') continue;
    const v = p[k];
    if (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length < 80)) o[k] = v;
  }
  return o;
}

function nearest({ p, ids, k = 1, sameIsland = true, kinds = null, maxM = 60000 }) {
  const isl = islandAt(p);
  const out = {};
  for (const id of ids) {
    const L = layers.get(id);
    if (!L) continue;
    const c = [];
    for (const f of L.feats) {
      if (kinds && !kinds.includes(f.properties.kind)) continue;
      if (sameIsland && isl && f.properties.island && f.properties.island !== isl) continue;
      const d = distanceTo(f.geometry, p);
      if (d <= maxM) c.push([d, f]);
    }
    c.sort((a, b) => a[0] - b[0]);
    out[id] = c.slice(0, k).map(([d, f]) => {
      const a = anchorOf(f.geometry);
      return slim(id, f, { d, brg: a ? bearing(p, a) : null, at: a, props: pick(f.properties) });
    });
  }
  return out;
}

function search({ q, limit = 30 }) {
  const n = fold(q).trim();
  if (n.length < 2) return [];
  const words = n.split(/\s+/);
  const res = [];
  for (const [id, L] of layers) {
    for (const f of L.feats) {
      const s = f._n;
      if (!s) continue;
      if (!words.every(w => s.includes(w))) continue;
      const score = (s === n ? 0 : s.startsWith(n) ? 1 : 2) + (id === '_labels' ? -0.5 + (f.properties.rank || 5) * 0.1 : 0.5);
      res.push([score, s.length, id, f]);
    }
  }
  res.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return res.slice(0, limit).map(([, , id, f]) => slim(id, f, { at: anchorOf(f.geometry), bbox: bboxOf(f.geometry) }));
}

// ---- the search index (data/layers/search-index.json): names, kinds and anchors of every searchable feature, so a
// search never has to load the layers themselves (it used to load 101 files, 21 MB, on the first focus)
let SIDX = null;
async function loadIndex({ url }) {
  if (SIDX) return SIDX.rows.length;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`search index: HTTP ${r.status}`);
  const j = await r.json();
  SIDX = { layers: j.layers || [], kinds: j.kinds || [], rows: j.rows || [] };
  SIDX.n = SIDX.rows.map(x => fold(x[2]));
  return SIDX.rows.length;
}

function searchIndex({ q, limit = 30 }) {
  const n = fold(q).trim();
  if (n.length < 2) return [];
  const words = n.split(/\s+/);
  const res = [];
  if (SIDX) {
    SIDX.rows.forEach((r, i) => {
      const s = SIDX.n[i];
      if (!s || !words.every(w => s.includes(w))) return;
      res.push([(s === n ? 0 : s.startsWith(n) ? 1 : 2) + 0.5, s.length, null, r]);
    });
  }
  const lab = layers.get('_labels');
  if (lab) for (const f of lab.feats) {
    const s = f._n;
    if (!s || !words.every(w => s.includes(w))) continue;
    res.push([(s === n ? 0 : s.startsWith(n) ? 1 : 2) - 0.5 + (f.properties.rank || 5) * 0.1, s.length, '_labels', f]);
  }
  res.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return res.slice(0, limit).map(([, , id, x]) => id ? slim(id, x, { at: anchorOf(x.geometry), bbox: bboxOf(x.geometry) })
    : { layer: SIDX.layers[x[0]], id: x[1], name: x[2], kind: SIDX.kinds[x[3]] || '', island: x[4] || '', summary: '', asOf: '', at: [x[5], x[6]], bbox: x[7] || null });
}

function feature({ layer, id }) {
  const L = layers.get(layer);
  if (!L) return null;
  const i = L.byId.get(String(id));
  if (i === undefined) return null;
  const f = L.feats[i];
  return { type: 'Feature', id: f.properties.id, properties: f.properties, geometry: f.geometry, bbox: bboxOf(f.geometry), at: anchorOf(f.geometry) };
}

function query({ layer, bbox = null, name = null, kind = null, limit = 25, where = null }) {
  const L = layers.get(layer);
  if (!L) return { error: 'layer not loaded' };
  const n = name ? fold(name) : null;
  const out = [];
  let total = 0;
  for (let i = 0; i < L.feats.length; i++) {
    const f = L.feats[i];
    if (bbox) {
      const j = i * 4;
      if (!bboxHit([L.bb[j], L.bb[j + 1], L.bb[j + 2], L.bb[j + 3]], bbox)) continue;
    }
    if (n && !(f._n || '').includes(n)) continue;
    if (kind && f.properties.kind !== kind) continue;
    if (where && !Object.entries(where).every(([k, v]) => String(f.properties[k]) === String(v))) continue;
    total++;
    if (out.length < limit) out.push(slim(layer, f, { at: anchorOf(f.geometry), details: f.properties.details || null, props: pick(f.properties) }));
  }
  return { total, features: out };
}

// ---- elevation -----------------------------------------------------------------------------------------
async function elevation({ base, index, points }) {
  if (!pack) { pack = new TerrainPack(base, index || 'terrain.index.json'); await pack.load(); }
  const out = [];
  for (const p of points) out.push(await pack.elevation(p[0], p[1]));
  return out;
}

// ---- 3D trees ------------------------------------------------------------------------------------------
// trees-<island>.bin: Float32 little-endian triplets lon, lat, type (0 forest, 1 dry, 2 palm, 3 orchard), shuffled,
// so any prefix of the points inside the view is an even sample: the density cap is just "the first N".
async function treeIsland(isl) {
  if (trees.islands.has(isl)) return trees.islands.get(isl);
  const p = (async () => {
    const meta = trees.index?.islands?.[isl];
    if (!meta) return null;
    const url = trees.base + meta.file;
    if (/\.json$/.test(meta.file)) return new Float32Array(await fetchB64(url));
    const r = await fetch(url);
    if (!r.ok) return null;
    return new Float32Array(await r.arrayBuffer());
  })();
  trees.islands.set(isl, p);
  return p;
}

function hash(i) { let x = (i * 2654435761) >>> 0; x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13; return (x >>> 0) / 4294967295; }

function ring(lon, lat, r, sides, rot, kx, ky, star = 0) {
  const pts = [];
  const n = star ? sides * 2 : sides;
  for (let k = 0; k <= n; k++) {
    const a = rot + (k % n) / n * Math.PI * 2;
    const rr = star && k % 2 ? r * star : r;
    pts.push([lon + Math.cos(a) * rr / kx, lat + Math.sin(a) * rr / ky]);
  }
  return [pts];
}

async function treeMesh({ base, indexUrl, view, budget, zoom }) {
  if (!trees.index) {
    trees.base = base;
    const r = await fetch(indexUrl);
    if (!r.ok) return { type: 'FeatureCollection', features: [], n: 0 };
    trees.index = await r.json();
  }
  const isl = ['maui', 'molokai', 'lanai', 'kahoolawe'];
  const feats = [];
  let n = 0;
  const ky = 111320;
  const big = zoom < 14.5 ? 1.5 : 1; // farther away: fewer, larger trees read better
  for (const k of isl) {
    const m = trees.index.islands?.[k];
    if (!m) continue;
    const ib = ISLANDS[k]?.bounds; // skip islands outside the view
    if (ib && (ib[2] < view[0] || ib[0] > view[2] || ib[3] < view[1] || ib[1] > view[3])) continue;
    const arr = await treeIsland(k);
    if (!arr) continue;
    for (let i = 0; i < arr.length && n < budget; i += 3) {
      const lon = arr[i], lat = arr[i + 1];
      if (lon < view[0] || lon > view[2] || lat < view[1] || lat > view[3]) continue;
      const t = arr[i + 2] | 0, h = hash(i), kx = ky * Math.cos(lat * Math.PI / 180), rot = h * 6.28;
      const s = (0.8 + h * 0.5) * big;
      n++;
      if (t === 2) { // palm: thin trunk, star of fronds on top
        const H = 8 + h * 6;
        feats.push({ type: 'Feature', properties: { c: 4, b: 0, h: H }, geometry: { type: 'Polygon', coordinates: ring(lon, lat, 0.35 * s, 4, rot, kx, ky) } });
        feats.push({ type: 'Feature', properties: { c: 2, b: H - 0.4, h: H + 0.9 }, geometry: { type: 'Polygon', coordinates: ring(lon, lat, 3.2 * s, 6, rot, kx, ky, 0.35) } });
      } else if (t === 0) { // forest: two tiers, the upper one narrower
        const H = (9 + h * 8) * (big > 1 ? 1.2 : 1);
        feats.push({ type: 'Feature', properties: { c: 0, b: 1.5, h: H * 0.62 }, geometry: { type: 'Polygon', coordinates: ring(lon, lat, 4.2 * s, 7, rot, kx, ky) } });
        feats.push({ type: 'Feature', properties: { c: 1, b: H * 0.62, h: H }, geometry: { type: 'Polygon', coordinates: ring(lon, lat, 2.6 * s, 7, rot + 0.4, kx, ky) } });
      } else if (t === 1) { // dryland (kiawe, shrub): low and wide
        const H = 3 + h * 3;
        feats.push({ type: 'Feature', properties: { c: 3, b: 0.8, h: H }, geometry: { type: 'Polygon', coordinates: ring(lon, lat, 3.4 * s, 6, rot, kx, ky) } });
      } else { // orchard / tree crop: small, round, in rows already
        const H = 3.5 + h * 2;
        feats.push({ type: 'Feature', properties: { c: 5, b: 0.6, h: H }, geometry: { type: 'Polygon', coordinates: ring(lon, lat, 2.2 * s, 8, rot, kx, ky) } });
      }
    }
  }
  return { type: 'FeatureCollection', features: feats, n };
}

function distinct({ layer, key, max = 16 }) {
  const L = layers.get(layer);
  if (!L) return null;
  const c = new Map();
  for (const f of L.feats) { const v = f.properties[key]; if (v === undefined || v === null || typeof v === 'object') continue; c.set(v, (c.get(v) || 0) + 1); }
  if (c.size > max) return null;
  return [...c.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => ({ v, n }));
}

/** Replace a layer's features (e.g. fuel observations merged from the page's shared store). */
function setLayerData({ id, geojson, meta }) {
  layers.delete(id);
  const feats = (geojson.features || []).filter(f => f && f.geometry);
  const bb = new Float64Array(feats.length * 4), byId = new Map();
  feats.forEach((f, i) => {
    f.properties = f.properties || {};
    bb.set(bboxOf(f.geometry) || [0, 0, 0, 0], i * 4);
    const fid = fidOf(id, f, i);
    f.properties.id = fid; byId.set(fid, i);
    f._n = fold(f.properties.name);
  });
  layers.set(id, { meta: meta || {}, feats, bb, byId, geom: meta?.geometry, metadata: null });
  return summary(id);
}

export const handlers = { loadLayer, setLayerData, distinct, inView, at, nearest, search, loadIndex, searchIndex, feature, query, elevation, treeMesh,
  loaded: () => [...layers.keys()],
  layerMeta: ({ id }) => layers.get(id)?.metadata || null };
