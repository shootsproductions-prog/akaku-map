// Maui Nui Map: start-up and the pieces that tie the map, the layer rail, the card and the tools together.
// Architecture and the data contract: docs/app.md.
import { icon } from './icons.js';
import { TerrainPack, b64bytes } from './pack.js';
import { readPalette, baseLayers, toStyleLayer, repaint, skyFor, tok, FONT } from './style.js';
import { loadManifest, layerDefs, ensureImages, layerColor, esc, isDay, hatchImage, categories, catKey, CAT, RAMP, seasonFilter } from './layers.js';
import { Lifelines } from './lifelines.js';
import { Species } from './species.js';
import { Fuel } from './fuel.js';
import { Lca } from './lca.js';
import { Panel } from './panel.js';
import { Card } from './card.js';
import { Tools } from './tools.js';
import { Traffic } from './traffic.js';
import { ThreeD } from './three-d.js';
import { Ask } from './ask.js';
import { ISLANDS, islandAt, bboxOf, anchorOf, fmtDist } from './geo.js';

const ml = window.maplibregl;
const $ = s => document.querySelector(s);
const HERE = new URL('.', location.href).href;
const abs = p => new URL(p, HERE).href;

class App {
  constructor() {
    this.layers = new Map();
    this.defsById = new Map();     // map-layer id -> def (for repaint)
    this.baseDefs = [];
    this.reqs = new Map();
    this.reqId = 0;
    this.workerLoaded = new Set();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const coarse = matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches;
    const short = Math.min(screen.width || innerWidth, screen.height || innerHeight);
    // Phones get the light version. Tablets and computers get everything .
    this.phone = innerWidth < 640 || (coarse && short < 600);
    document.body.classList.toggle('phone', this.phone);
    this.weakGPU = this.detectWeakGPU();
  }

  detectWeakGPU() {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
      this.gpu = r;
      return /swiftshader|llvmpipe|software|basic render|mali-4|adreno \(tm\) [34]/i.test(r) || (navigator.hardwareConcurrency || 8) < 4;
    } catch { return true; }
  }

  motion(ms) { return this.reduced ? 0 : ms; }
  isDay() { return isDay(this.P); }

  // ---- worker --------------------------------------------------------------------------------------------
  // The data core runs in a Web Worker (a same-origin module file, never a blob: URL). If the host refuses the
  // worker, or it does not start, the same code runs on the main thread and pending calls are replayed.
  startWorker() {
    try {
      this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = e => {
        const { id, result, error } = e.data;
        if (id === 0) { this.workerReady = true; clearTimeout(this._wTimer); return; }
        const r = this.reqs.get(id);
        if (!r) return;
        this.reqs.delete(id);
        error ? r.reject(new Error(error)) : r.resolve(result);
      };
      this.worker.onerror = e => { e.preventDefault?.(); this.toMainThread('the worker failed to load'); };
      this._wTimer = setTimeout(() => { if (!this.workerReady) this.toMainThread('the worker did not start in time'); }, 12000);
    } catch (e) { this.toMainThread(e.message); }
  }
  toMainThread(why) {
    if (this.corePromise) return this.corePromise;
    this.coreWhy = why;
    try { this.worker?.terminate(); } catch { /* */ }
    this.worker = null;
    this.corePromise = import('./data-core.js').then(m => {
      this.core = m.handlers;
      for (const [id, r] of [...this.reqs]) { this.reqs.delete(id); this.runCore(r.op, r.args).then(r.resolve, r.reject); }
      return m.handlers;
    });
    return this.corePromise;
  }
  async runCore(op, args) {
    const core = this.core || await this.corePromise;
    const h = core[op];
    if (!h) throw new Error('unknown op ' + op);
    return h(structuredClone(args || {}));
  }
  ask(op, args) {
    if (!this.worker) return this.corePromise ? this.runCore(op, args) : Promise.reject(new Error('no data core'));
    return new Promise((resolve, reject) => {
      const id = ++this.reqId;
      this.reqs.set(id, { resolve, reject, op, args });
      try { this.worker.postMessage({ id, op, args }); } catch (e) { this.reqs.delete(id); reject(e); }
    });
  }
  async ensureWorkerLayers(ids, progress) {
    const todo = [...new Set(ids)].filter(id => !this.workerLoaded.has(id) && this.layers.has(id) && this.layers.get(id).meta.file
      && this.layers.get(id).meta.geometry !== 'data' && !(this.phone && this.layers.get(id).blocked));
    let left = todo.length;
    if (left && progress) progress(left);
    const run = async id => {
      const m = this.layers.get(id).meta;
      try { await this.ask('loadLayer', { id, url: abs(this.manifest.layersDir + m.file), meta: { geometry: m.geometry } }); this.workerLoaded.add(id); }
      catch (e) { console.warn('layer', id, e.message); }
      left--; if (progress && left > 0) progress(left);
    };
    const q = [...todo];
    await Promise.all(Array.from({ length: Math.min(4, q.length) }, async () => { while (q.length) await run(q.shift()); }));
  }
  async elevation(points) {
    if (!this.hasTerrain) return points.map(() => null);
    return this.ask('elevation', { base: abs(this.manifest.base), index: this.manifest.baseFiles?.terrain || 'terrain.index.json', points });
  }

  // ---- boot ----------------------------------------------------------------------------------------------
  async boot() {
    if (!ml || typeof ml.Map !== 'function') throw Object.assign(new Error('the map library did not load'), { plain: 'The map library (MapLibre, from cdnjs.cloudflare.com) did not load. Check the connection and reload.' });
    for (const el of document.querySelectorAll('[data-icon]')) el.outerHTML = icon(el.dataset.icon);
    this.initTheme();
    this.P = readPalette();
    this.startWorker();
    this.manifest = await loadManifest([abs('data/'), abs('fixtures/')]);
    if (!this.manifest) { $('#boot span').textContent = 'The map data could not be found next to this page (data/layers/index.json).'; return; }
    for (const m of this.manifest.layers) {
      if (this.manifest.sample) m.sample = true;
      this.layers.set(m.id, { meta: m, on: false, added: false, blocked: this.phone && (m.geometry === 'heat' || (m.bytes || 0) > 500000) });
    }
    const base = this.manifest.base;
    const BF = this.manifest.baseFiles || {};
    this.baseFile = k => BF[k] || { coast: 'coast.geojson', 'coast-lo': 'coast-lo.geojson', landcover: 'landcover.geojson', roads: 'roads.geojson', labels: 'labels.geojson', terrain: 'terrain.index.json', bathy: 'terrain-bathy.index.json', buildings: 'buildings.index.json', trees: 'trees.index.json' }[k];
    const probe = async f => { if (BF && Object.values(BF).includes(f)) return true; try { const r = await fetch(abs(base + f), { method: 'HEAD' }); return r.ok; } catch { return false; } };
    const [coast, landcover, roads, labels] = await Promise.all(['coast', 'landcover', 'roads', 'labels'].map(k => probe(this.baseFile(k))));
    this.pack = new TerrainPack(abs(base), this.baseFile('terrain'));
    this.hasTerrain = !this.phone && await this.pack.load().then(() => true).catch(() => false);
    this.bathyPack = BF.bathy ? new TerrainPack(abs(base), BF.bathy) : null;
    ml.addProtocol('pack', async params => {
      const m = /pack:\/\/(terrain|bathy)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
      const pk = m[1] === 'bathy' ? this.bathyPack : this.pack;
      const data = await pk.tile(+m[2], +m[3], +m[4]);
      return { data };
    });
    // glyphs ship as base64 JSON, one file per font stack and range (fonts/<slug>-<range>.json); older builds put a
    // whole stack in one file (fonts/<slug>.json {ranges}). MapLibre asks glyph://<stack>/<range>.
    const G = this.manifest.glyphs || null, perRange = !!this.manifest.glyphFiles, gcache = new Map();
    ml.addProtocol('glyph', async params => {
      const m = /glyph:\/\/([^/]+)\/(\d+-\d+)/.exec(params.url);
      const stack = decodeURIComponent(m[1]).split(',')[0].trim();
      const slug = String(G?.[stack] || stack.toLowerCase().replace(/\s+/g, '-')).replace(/\.json$/, '');
      const file = perRange ? `${slug}-${m[2]}.json` : slug + '.json';
      if (!gcache.has(file)) gcache.set(file, fetch(abs('fonts/' + file)).then(r => r.ok ? r.json() : null).catch(() => null));
      const j = await gcache.get(file);
      const b = perRange ? j?.b64 : j?.ranges?.[m[2]];
      return { data: b ? b64bytes(b).buffer : new ArrayBuffer(0) };
    });
    const opts = { coast, landcover: landcover && !this.phone, roads, labels, terrain: this.hasTerrain, dark: P => !isDay(P) };
    this.baseDefs = baseLayers(opts);
    const sources = {};
    if (coast) sources.coast = { type: 'geojson', data: abs(base + this.baseFile(this.phone ? 'coast-lo' : 'coast')), maxzoom: 14, tolerance: 0.3 };
    if (opts.landcover) sources.landcover = { type: 'geojson', data: abs(base + this.baseFile('landcover')), maxzoom: 13, tolerance: 0.5 };
    if (roads) sources.roads = { type: 'geojson', data: abs(base + this.baseFile('roads')), maxzoom: 15 };
    if (labels) sources.labels = { type: 'geojson', data: abs(base + this.baseFile('labels')), maxzoom: 14 };
    if (this.hasTerrain) {
      const t = { type: 'raster-dem', tiles: ['pack://terrain/{z}/{x}/{y}'], tileSize: 256, encoding: 'terrarium', minzoom: this.pack.minzoom, maxzoom: this.pack.maxzoom, bounds: this.pack.bounds };
      sources.terrain = { ...t };
      sources.hillshade = { ...t };
    }
    const empty = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
    for (const s of ['sel', 'pin', 'measure', 'compare', 'b3d', 't3d']) sources[s] = { ...empty, ...(s === 't3d' || s === 'b3d' ? { maxzoom: 16 } : {}) };

    let view = null;
    try { view = this.readHash(); } catch (e) { console.warn('link not read', e.message); }
    this.P = readPalette();
    // MapLibre's CSP build: its worker is a same-origin file, never a blob: URL
    if (typeof ml.setWorkerUrl === 'function') ml.setWorkerUrl(abs('js/vendor/maplibre-gl-csp-worker.js'));
    const mn = ISLANDS.mauinui.bounds;
    const camera = view?.map
      ? { center: [view.map.lon, view.map.lat], zoom: view.map.z, bearing: view.map.b || 0, pitch: view.map.p || 0 }
      : { bounds: [[mn[0], mn[1]], [mn[2], mn[3]]], fitBoundsOptions: { padding: this.pad() } };
    this.map = new ml.Map({
      container: 'map',
      style: { version: 8, glyphs: 'glyph://{fontstack}/{range}', sources, layers: this.baseDefs.map(l => toStyleLayer(l, this.P)) },
      ...camera,
      // the bounds must stay wider than the view at the lowest zoom, or MapLibre's constraint skews the camera
      minZoom: this.phone ? 6 : 7, maxZoom: 18.5, maxPitch: 78,
      maxBounds: [[-160.2, 18.6], [-153.2, 23.2]],
      attributionControl: false, dragRotate: !this.phone, pitchWithRotate: !this.phone, touchPitch: !this.phone,
      fadeDuration: this.reduced ? 0 : 200, maxTileCacheZoomLevels: 6,
    });
    this.map.keyboard.enable();
    this.map.on('error', e => { if (!e?.sourceId) console.warn('map', e?.error?.message || e); });
    await new Promise(r => this.map.once('load', r));
    this.addOverlayLayers();
    this.panel = new Panel(this);
    this.card = new Card(this);
    this.tools = new Tools(this);
    this.traffic = new Traffic(this);
    this.three = new ThreeD(this);
    this.askUI = new Ask(this);
    this.lifelines = new Lifelines(this);
    this.species = new Species(this);
    this.fuel = new Fuel(this);
    this.lca = new Lca(this);
    this.wireUI();
    this.panel.renderPresets();
    this.panel.render();
    if (labels) this.ask('loadLayer', { id: '_labels', url: abs(base + this.baseFile('labels')), meta: { geometry: 'point' } }).then(() => this.workerLoaded.add('_labels')).catch(() => {});
    // start state
    const want = view?.layers ?? [...this.layers.values()].filter(L => L.meta.defaultOn).map(L => L.meta.id);
    if (view?.map && want.includes('lifelines')) this._viewFromHash = true;   // a link's own view wins over Lifelines' framing
    // phones skip the layers they cannot take (ocean-depth is on by default on computers) instead of a toast at start
    await this.setMany(want.filter(id => this.layers.has(id) && !this.layers.get(id).blocked), { replace: true, quiet: true });
    if (view?.t && this.traffic.meta) {
      const P = this.traffic.profiles || {}, ev = view.t.ev || '';
      Object.assign(this.traffic.t, { hour: view.t.hour, dow: view.t.dow, month: view.t.month,
        holiday: ev[0] === 'h' ? P.holidays?.[+ev.slice(1)]?.name || '' : '', period: ev[0] === 'p' ? P.periods?.[+ev.slice(1)]?.name || '' : '' });
      const sel = document.getElementById('tb-holiday');
      sel.value = this.traffic.t.holiday ? 'h:' + this.traffic.t.holiday : this.traffic.t.period ? 'p:' + this.traffic.t.period : '';
      this.traffic.update();
    }
    if (view?.mo !== undefined && this.traffic) { this.traffic.t.month = view.mo; }
    this.applySeason();
    if (view?.map?.p > 20 && !this.phone) { $('#t-3d').setAttribute('aria-pressed', 'true'); this.three.set(true); }
    if (view?.ll && this.layers.has('lifelines')) this.lifelines.openNode(view.ll);
    else if (view?.sp) this.species.open(view.sp);
    else if (view?.f) this.openFromHash(view.f);
    else if (view?.here) this.report(view.here);
    this.fuel.init();
    this.renderAttribution();
    if (this.manifest.sample) $('#data-note').innerHTML = '<span class="badge sample">Sample data</span> The real layers are not in this copy yet.';
    if (this.phone) this.phoneBanner();
    this.askUI.init().then(ok => { $('#t-ask').hidden = !ok || this.phone; });
    $('#boot').classList.add('done');
    setTimeout(() => $('#boot').remove(), 700);
    this.onMoveEnd();
  }

  pad() {
    const railOpen = !$('#rail').classList.contains('closed') && !this.phone && innerWidth >= 900;
    const cardOpen = !$('#card').hidden && !this.phone;
    return { top: this.phone ? 70 : 80, left: railOpen ? ($('#rail').offsetWidth || 348) + 32 : 30, right: cardOpen ? 420 : 30, bottom: !$('#timebar').hidden ? 190 : 40 };
  }

  addOverlayLayers() {
    const map = this.map;
    map.addImage('hatch', hatchImage(this.P), { pixelRatio: 2 });
    const add = (l, before = 'slot-top') => { map.addLayer(toStyleLayer(l, this.P)); this.defsById.set(l.id, l); this.baseDefs.push(l); };
    add({ id: 'sel-fill', type: 'fill', source: 'sel', filter: ['==', ['geometry-type'], 'Polygon'], paintFn: P => ({ 'fill-color': tok(P, '--accent'), 'fill-opacity': 0.12 }) });
    add({ id: 'sel-glow', type: 'line', source: 'sel', filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-join': 'round', 'line-cap': 'round' }, paintFn: P => ({ 'line-color': tok(P, '--accent'), 'line-width': 10, 'line-blur': 8, 'line-opacity': 0.55 }) });
    add({ id: 'sel-line', type: 'line', source: 'sel', filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-join': 'round', 'line-cap': 'round' }, paintFn: P => ({ 'line-color': tok(P, '--accent'), 'line-width': 2.6 }) });
    add({ id: 'sel-pt', type: 'circle', source: 'sel', filter: ['==', ['geometry-type'], 'Point'], paintFn: P => ({ 'circle-radius': 17, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': tok(P, '--accent'), 'circle-stroke-width': 2.5 }) });
    add({ id: 'pin-halo', type: 'circle', source: 'pin', paintFn: P => ({ 'circle-radius': 22, 'circle-color': tok(P, '--accent'), 'circle-opacity': 0.16, 'circle-stroke-color': tok(P, '--accent'), 'circle-stroke-width': 1, 'circle-stroke-opacity': 0.6 }) });
    add({ id: 'pin-dot', type: 'circle', source: 'pin', paintFn: P => ({ 'circle-radius': 6, 'circle-color': tok(P, '--accent'), 'circle-stroke-color': tok(P, '--m-halo'), 'circle-stroke-width': 2.5 }) });
    add({ id: 'measure-line', type: 'line', source: 'measure', filter: ['==', ['geometry-type'], 'LineString'], paintFn: P => ({ 'line-color': tok(P, '--accent'), 'line-width': 2.5, 'line-dasharray': [2, 1] }) });
    add({ id: 'measure-pt', type: 'circle', source: 'measure', filter: ['==', ['geometry-type'], 'Point'], paintFn: P => ({ 'circle-radius': 5, 'circle-color': tok(P, '--m-halo'), 'circle-stroke-color': tok(P, '--accent'), 'circle-stroke-width': 2.5 }) });
    add({ id: 'cmp-line', type: 'line', source: 'compare', filter: ['==', ['geometry-type'], 'LineString'], paintFn: P => ({ 'line-color': tok(P, '--fg'), 'line-width': 1.5, 'line-dasharray': [2, 2], 'line-opacity': 0.7 }) });
    add({ id: 'cmp-pt', type: 'circle', source: 'compare', filter: ['==', ['geometry-type'], 'Point'], paintFn: P => ({ 'circle-radius': 13, 'circle-color': ['match', ['get', 'l'], 'A', tok(P, '--accent'), tok(P, '--info')], 'circle-stroke-color': tok(P, '--m-halo'), 'circle-stroke-width': 2.5 }) });
    add({ id: 'cmp-lbl', type: 'symbol', source: 'compare', filter: ['==', ['geometry-type'], 'Point'], layoutFn: () => ({ 'text-field': ['get', 'l'], 'text-font': FONT.disp, 'text-size': 16, 'text-allow-overlap': true }), paintFn: P => ({ 'text-color': tok(P, '--m-halo') }) });
  }

  /** add style defs that are not in the map yet (used for data layers and 3D), each before its slot anchor */
  ensureDefs(defs) {
    for (const d of defs) {
      if (this.map.getLayer(d.id)) continue;
      const before = d.slot ? 'slot-' + d.slot : 'slot-top';
      this.map.addLayer(toStyleLayer(d, this.P), this.map.getLayer(before) ? before : undefined);
      this.defsById.set(d.id, d);
    }
  }

  sky() { return skyFor(this.P); }

  // ---- theme ---------------------------------------------------------------------------------------------
  // The Map follows the host's theme (data-theme on <html>) until the viewer picks Day or Night with the button;
  // only that pick is remembered. (It used to store the first host-derived theme as if it were a pick.)
  hostTheme() { return document.documentElement.getAttribute('data-theme') === 'light' ? 'day' : 'night'; }
  initTheme() {
    let t = null;
    try { t = localStorage.getItem('mnm.theme.pick'); localStorage.removeItem('mnm.theme'); } catch { /* ignore */ }
    this.themePicked = t === 'day' || t === 'night';
    this.setTheme(this.themePicked ? t : this.hostTheme(), false);
    try {
      new MutationObserver(() => {
        if (this.themePicked) return;
        const h = this.hostTheme();
        if (h !== document.documentElement.getAttribute('data-map-theme')) this.setTheme(h, !!this.map);
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    } catch { /* no observer: the theme stays as opened */ }
  }
  pickTheme(t) {
    this.themePicked = true;
    try { localStorage.setItem('mnm.theme.pick', t); } catch { /* ignore */ }
    this.setTheme(t);
  }
  setTheme(t, apply = true) {
    document.documentElement.setAttribute('data-map-theme', t);
    $('#t-theme-l').textContent = t === 'day' ? 'Day' : 'Night';
    $('#t-theme').innerHTML = icon(t === 'day' ? 'sunrise' : 'moon') + `<span class="lbl" id="t-theme-l">${t === 'day' ? 'Day' : 'Night'}</span>`;
    $('#t-theme').setAttribute('aria-label', `Theme: ${t === 'day' ? 'Day' : 'Night'}. Switch to ${t === 'day' ? 'Night' : 'Day'}`);
    if (!apply || !this.map) return;
    this.P = readPalette();
    repaint(this.map, this.baseDefs, this.P);
    repaint(this.map, [...this.defsById.values()], this.P);
    for (const L of this.layers.values()) if (L.added) ensureImages(this.map, L.meta, this.P, true);
    this.map.updateImage('hatch', hatchImage(this.P));
    if (this.lifelines?.graph) this.lifelines.images();
    if (this.lifelines?.on) this.lifelines.baseLabels(true);
    if (this.three?.on) this.map.setSky(this.sky());
    this.panel.render();
    this.traffic.renderBar();
  }

  // ---- layers --------------------------------------------------------------------------------------------
  colorOf(meta) { return layerColor(meta, this.P); }

  async addLayer(L) {
    const m = L.meta, map = this.map;
    if (L.added) return;
    const isTraffic = m.geometry === 'heat' && m.group === 'traffic';
    if (isTraffic) await this.traffic.attach(m);
    const src = 'L:' + m.id;
    if (!map.getSource(src)) {
      const data = m.id === 'energy-fuel-prices' && this.fuel?.merged ? this.fuel.merged : abs(this.manifest.layersDir + m.file);
      map.addSource(src, { type: 'geojson', data, promoteId: 'id', maxzoom: 15,
        tolerance: m.geometry === 'polygon' ? 0.45 : 0.375 });
    }
    ensureImages(map, m, this.P);
    // the Lifelines pins name their icons ll:<icon>: register them before the layer exists (a link that opens with
    // Lifelines on used to log 15-18 "image could not be loaded" warnings)
    if (m.id === 'lifelines') { try { await this.lifelines.loadGraph(); this.lifelines.images(); } catch (e) { console.warn('lifelines graph', e.message); } }
    const defs = isTraffic ? this.traffic.defs() : m.id === 'lifelines' ? this.lifelines.defs() : layerDefs(m, this.P);
    for (const d of defs) d.baseFilter = d.filter;
    this.ensureDefs(defs);
    L.defs = defs;
    L.added = true;
    map.on('error', e => { if (e.sourceId === src) { L.error = true; this.panel.render(); } });
  }

  async setLayer(id, on, { quiet = false } = {}) {
    const L = this.layers.get(id);
    if (!L) return;
    if (L.meta.geometry === 'data') { this.card.layer(id); return; }
    if (L.blocked && on) { this.toast('That layer is for computers and tablets: it is too heavy for a phone.'); return; }
    L.on = on;
    if (on) {
      L.loading = !L.added;
      if (!quiet) this.panel.render();
      await this.addLayer(L);
      L.loading = false;
      this.ensureWorkerLayers([id]).then(() => { this.onMoveEnd(); this.afterLoad(id); });
    }
    for (const d of L.defs || []) if (this.map.getLayer(d.id)) this.map.setLayoutProperty(d.id, 'visibility', on && !(id === 'ocean-depth' && this.three?.on && this.three.seaOk) ? 'visible' : 'none');
    if (id === 'lifelines') this.lifelines.setOn(on);
    if (on && id === 'energy-fuel-prices') this.fuel.loadSeries().then(() => this.fuel.push());
    // ocean-protected repeats the marine areas of parks-marine: show one at a time
    const twin = { 'ocean-protected': 'parks-marine', 'parks-marine': 'ocean-protected' }[id];
    if (on && twin && this.layers.get(twin)?.on) { await this.setLayer(twin, false, { quiet: true }); this.toast(`${this.layers.get(twin).meta.title} turned off: ${L.meta.title} shows the same marine areas`); }
    if (on) this.applySeason([id]);
    if (on && !quiet && id === 'ocean-iceage-coast') this.card.layer(id);
    this.traffic.refreshBar();
    this.renderAttribution();
    if (!quiet) { this.panel.render(); this.saveHash(); }
  }

  /** Seasonal layers: features with a season mask show only in their months; a whole-layer season is noted. */
  applySeason(only = null) {
    const m = this.traffic?.t?.month ?? new Date().getMonth();
    const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    for (const L of this.layers.values()) {
      if (only && !only.includes(L.meta.id)) continue;
      const meta = L.meta;
      if (meta.seasonMask) {
        const inS = (meta.seasonMask >> m) & 1, peak = (meta.seasonPeak >> m) & 1;
        meta._seasonNote = peak ? `Peak season in ${MON[m]}` : inS ? `In season in ${MON[m]}` : `Out of season in ${MON[m]} (shown for reference)`;
      }
      // points and the sighting glow follow the season; areas and lines stay drawn (their card and row say the season)
      if (!meta.seasonFeatures || !L.added || !['point', 'heat'].includes(meta.geometry)) continue;
      for (const d of L.defs || []) {
        if (!this.map.getLayer(d.id)) continue;
        const sf = seasonFilter(m);
        this.map.setFilter(d.id, d.baseFilter ? ['all', d.baseFilter, sf] : sf);
      }
    }
    this.panel?.render();
  }

  /** The attribution line: the base map's credits plus any a layer that is on requires. */
  renderAttribution() {
    const extra = [...new Set([...this.layers.values()].filter(L => L.on && L.meta.credit).map(L => L.meta.credit))];
    $('#attrib').innerHTML = `<button type="button" class="linkish" id="attrib-btn" title="Where the base map and layers come from">© OpenStreetMap contributors · Microsoft Building Footprints (ODbL) · USGS 3DEP · USGS CAH land cover · HMRG/SOEST & GEBCO bathymetry${extra.map(t => ' · ' + esc(t)).join('')} · Sources</button>`;
    $('#attrib-btn').onclick = () => this.baseSources();
  }

  /** Find a layer's categories in its data when the meta does not fix them, then restyle it. */
  async afterLoad(id) {
    const L = this.layers.get(id), m = L.meta;
    if (m._catsTried || m.geometry === 'heat') return;
    m._catsTried = true;
    if (CAT[id] || RAMP[id] || m.style?.property || m.id === 'move-bus-routes' || m.id === 'water-lines' || (m.palette && catKey(m) === 'kind')) return;
    // only layers whose meta asks for categories (a colour field, status labels or kind labels) get one hue per value
    if (!(m.style?.color || m.statusLabels || m.kinds || m.topicLabels)) return;
    const vals = await this.ask('distinct', { layer: id, key: catKey(m), max: 12 }).catch(() => null);
    if (!vals || vals.length < 2) return;
    m._cats = vals;
    this.refreshLayer(id);
  }

  /** Re-run a layer's style (after its categories or year changed). */
  refreshLayer(id) {
    const L = this.layers.get(id);
    if (!L?.added || L.meta.geometry === 'heat') return;
    ensureImages(this.map, L.meta, this.P);
    const defs = L.meta.id === 'lifelines' ? this.lifelines.defs() : layerDefs(L.meta, this.P);
    for (const d of defs) {
      d.baseFilter = d.filter;
      if (!this.map.getLayer(d.id)) continue;
      this.defsById.set(d.id, d);
      if (d.filter) this.map.setFilter(d.id, d.filter);
      const lay = { ...(d.layout || {}), ...(d.layoutFn ? d.layoutFn(this.P) : {}) };
      for (const k in lay) try { this.map.setLayoutProperty(d.id, k, lay[k]); } catch { /* */ }
      const p = d.paintFn ? d.paintFn(this.P) : {};
      for (const k in p) try { this.map.setPaintProperty(d.id, k, p[k]); } catch { /* */ }
      this.map.setLayoutProperty(d.id, 'visibility', L.on ? 'visible' : 'none');
    }
    L.defs = defs;
    this.applySeason([id]);
    this.panel.render();
  }

  setYear(id, y) {
    const L = this.layers.get(id);
    L.meta._year = Number(y);
    this.refreshLayer(id);
  }

  async setMany(ids, { replace = false, on = true, quiet = false } = {}) {
    const want = new Set(ids);
    const jobs = [];
    for (const L of this.layers.values()) {
      if (want.has(L.meta.id)) { if (L.on !== on) jobs.push(this.setLayer(L.meta.id, on, { quiet: true })); }
      else if (replace && L.on) jobs.push(this.setLayer(L.meta.id, false, { quiet: true }));
    }
    this.panel.render();
    await Promise.all(jobs);
    this.panel.render();
    if (!quiet) this.saveHash();
  }

  async applyPreset(p, ids) {
    await this.setMany(ids, { replace: true });
    for (const id of ids) { const g = this.layers.get(id).meta.group; this.panel.open.add(g); }
    this.panel.render();
    if (p.now && this.traffic.meta) this.traffic.setNow();
    if (p.fly) this.map.flyTo({ ...p.fly, duration: this.motion(1600), padding: this.pad() });
    if (p.fit) this.map.fitBounds([[p.fit[0], p.fit[1]], [p.fit[2], p.fit[3]]], { padding: this.pad(), duration: this.motion(1600) });
    if (p.card) this.card.layer(p.card);
    this.toast(`${p.title}: ${ids.length} layer${ids.length === 1 ? '' : 's'} on`);
  }

  interactiveIds() {
    const out = [];
    for (const L of this.layers.values()) if (L.on) for (const d of L.defs || []) if (d.interactive && this.map.getLayer(d.id)) out.push(d.id);
    return out;
  }

  async getFeature(layerId, fid) {
    await this.ensureWorkerLayers([layerId]);
    return this.ask('feature', { layer: layerId, id: String(fid) });
  }

  select(layerId, f) { this.map.getSource('sel').setData(f ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: f.geometry }] } : { type: 'FeatureCollection', features: [] }); }
  setReportPin(p) { this.map.getSource('pin').setData({ type: 'FeatureCollection', features: p ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }] : [] }); }

  zoomToFeature(f, soft = false) {
    const b = f.bbox || bboxOf(f.geometry);
    const pad = this.pad();
    if (b && (b[2] - b[0] > 0.0008 || b[3] - b[1] > 0.0008)) this.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad, maxZoom: 16, duration: this.motion(1200) });
    else if (f.at) this.map.flyTo({ center: f.at, zoom: Math.max(this.map.getZoom(), soft ? 14 : 15.5), padding: pad, duration: this.motion(1200) });
  }
  zoomToLayer(id) {
    const m = this.layers.get(id).meta;
    const isl = Object.entries(m.counts || {}).filter(([, v]) => v).map(([k]) => k);
    const b = isl.length === 1 ? ISLANDS[isl[0]].bounds : ISLANDS.mauinui.bounds;
    this.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: this.pad(), duration: this.motion(1200) });
    if (!this.layers.get(id).on) this.setLayer(id, true);
  }
  fitPoints(pts) {
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    this.map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: this.pad(), maxZoom: 14, duration: this.motion(1000) });
  }

  report(p) { this.tools.report(p); }

  onCardClose(mode) {
    this.select(null);
    this.card.current = null;
    if (mode === 'report') this.setReportPin(null);
    if (mode === 'measure' && this.tools.mode === 'measure') this.tools.setMode(null);
    if (mode === 'compare') { this.tools.cmp = { a: null, b: null }; this.tools.drawPins(); if (this.tools.mode === 'compare') this.tools.setMode(null); }
    if (mode && mode.startsWith('lifelines') && this.lifelines?.active()) this.lifelines.clear(true);
    if (mode === 'species') this.species.current = null;
    this.saveHash();
  }

  async onMoveEnd() {
    const map = this.map;
    this.lca?.refresh();
    const b = map.getBounds();
    const ids = [...this.layers.values()].filter(L => L.on && this.workerLoaded.has(L.meta.id)).map(L => L.meta.id);
    if (ids.length) {
      const c = await this.ask('inView', { bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], ids });
      for (const [id, n] of Object.entries(c)) this.layers.get(id).inView = n;
      this.panel.counts();
    }
    this.three?.onMove();
    this.saveHash();
    this.updateScale();
  }

  updateScale() {
    const map = this.map, y = map.getContainer().clientHeight - 30;
    const a = map.unproject([0, y]), c = map.unproject([100, y]);
    const m = a.distanceTo(c);
    const mi = m / 1609.344;
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20];
    const pick = steps.find(s => s >= mi * 0.6) || 20;
    const px = Math.round(100 * pick / mi);
    $('#scale').style.width = Math.min(160, px) + 'px';
    $('#scale-l').textContent = pick < 1 ? `${Math.round(pick * 5280)} ft` : `${pick} mi`;
  }

  // ---- data layers (no geometry): charts --------------------------------------------------------------
  async fillDataLayer(meta, body) {
    const box = body.querySelector('#data-viz');
    if (!box) return;
    let d = null;
    try { const r = await fetch(abs(this.manifest.layersDir + meta.file)); d = await r.json(); } catch { /* */ }
    if (!d) { box.innerHTML = '<p class="note">The chart data could not be read.</p>'; return; }
    const yrs = d.countyRps?.years;
    if (Array.isArray(yrs) && yrs.length) {
      const W = 340, H = 140, bw = W / yrs.length;
      const mx = Math.max(100, ...yrs.map(y => y.rpsPct || 0));
      const bars = yrs.map((y, i) => {
        const h = (y.rpsPct || 0) / mx * (H - 30);
        const col = y.basis === 'generation' ? 'var(--accent)' : 'var(--info)';
        return `<rect x="${i * bw + 4}" y="${H - 18 - h}" width="${bw - 8}" height="${h}" rx="3" fill="${col}"/><text x="${i * bw + bw / 2}" y="${H - 22 - h}" text-anchor="middle" font-size="10" fill="var(--fg)" font-family="var(--font-data)">${y.rpsPct}%</text><text x="${i * bw + bw / 2}" y="${H - 4}" text-anchor="middle" font-size="10" fill="var(--muted)" font-family="var(--font-data)">${String(y.year).slice(2)}</text>`;
      }).join('');
      box.innerHTML = `<h4>${icon('bolt')}${esc(d.countyRps.label || 'Renewable share')}</h4>
        <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Renewable share by year">${bars}</svg>
        <div class="legend" style="grid-column:auto"><span><i style="--c:var(--info)"></i>Share of sales (to 2021)</span><span><i style="--c:var(--accent)"></i>Share of generation (2022 on)</span></div>
        ${d.countyRps.basisNote ? `<p class="note">${esc(d.countyRps.basisNote)}</p>` : ''}
        ${d.grids?.note ? `<p class="note">${esc(d.grids.note)}</p>` : ''}`;
      return;
    }
    const rows = Object.entries(d).filter(([, v]) => typeof v === 'string' || typeof v === 'number').slice(0, 12);
    box.innerHTML = `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  }

  // ---- search --------------------------------------------------------------------------------------------
  /** Names from the search index (one small file); a layer's own file loads only when a result is picked. */
  primeSearch() {
    const ex = this.manifest.extras?.['search-index'];
    if (!ex) return null;
    if (!this._idx) this._idx = this.ask('loadIndex', { url: abs(this.manifest.layersDir + ex) }).catch(e => { this._idx = null; throw e; });
    return this._idx;
  }
  async search(q) {
    const idx = this.primeSearch();
    if (idx) {
      try { await idx; return await this.ask('searchIndex', { q, limit: 24 }); }
      catch (e) { console.warn('search index', e.message); }
    }
    // no index (sample data): search the layers that are on, plus the place names
    const ids = [...this.layers.values()].filter(L => L.on && (L.meta.bytes || 0) < 4e6 && L.meta.geometry !== 'data').map(L => L.meta.id);
    await this.ensureWorkerLayers(ids);
    return this.ask('search', { q, limit: 24 });
  }

  wireSearch() {
    const input = $('#q'), box = $('#results');
    let timer = null, items = [], sel = -1, primed = false;
    const close = () => { box.hidden = true; input.setAttribute('aria-expanded', 'false'); sel = -1; };
    const go = async it => {
      close();
      input.blur();
      if (it.kind === '_layer') { await this.setLayer(it.id, true); this.card.layer(it.id); return; }
      if (it.kind === '_species') { this.species.open(it.id); return; }
      if (it.layer === '_labels') {
        const z = { island: 10, town: 13.2, summit: 13, bay: 12.5 }[it.kind] || 13.5;
        this.map.flyTo({ center: it.at, zoom: z, padding: this.pad(), duration: this.motion(1500) });
        return;
      }
      if (!this.layers.get(it.layer).on) await this.setLayer(it.layer, true);
      this.zoomToFeature(it, true);
      this.card.feature(it.layer, it.id);
    };
    const render = () => {
      if (!items.length) { box.innerHTML = `<div class="empty">Nothing found for “${esc(input.value)}”. Try a town, a park, a road or a zone ID.</div>`; return; }
      box.innerHTML = items.map((it, i) => {
        const m = it.kind === '_layer' ? this.layers.get(it.id).meta : it.kind === '_species' ? null : this.layers.get(it.layer)?.meta;
        const ic = it.kind === '_layer' ? 'layers' : it.kind === '_species' ? 'species' : m ? m.icon : 'pin';
        const sub = it.kind === '_layer' ? 'Layer · ' + (m.short || '') : it.kind === '_species' ? 'Species card · ' + it.sub : m ? m.title : 'Place name' + (it.kind ? ' · ' + it.kind : '');
        return `<button type="button" role="option" id="res-${i}" class="${i === sel ? 'on' : ''}" aria-selected="${i === sel}" data-i="${i}" style="color:${m ? this.colorOf(m) : 'var(--muted)'}">${icon(ic)}<span style="color:var(--fg)"><span class="t">${esc(it.name)}</span><span class="s">${esc(sub)}</span></span><span class="k">${esc(ISLANDS[it.island]?.name || '')}</span></button>`;
      }).join('');
      box.querySelectorAll('[data-i]').forEach(b => b.onclick = () => go(items[+b.dataset.i]));
    };
    input.addEventListener('focus', () => { if (!primed) { primed = true; this.primeSearch()?.catch(() => {}); } });
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { close(); return; }
      timer = setTimeout(async () => {
        box.hidden = false; input.setAttribute('aria-expanded', 'true');
        if (!items.length) box.innerHTML = '<div class="empty">Searching…</div>';
        const ql = q.toLowerCase();
        const layerHits = [...this.layers.values()].filter(L => L.meta.title.toLowerCase().includes(ql)).slice(0, 3).map(L => ({ kind: '_layer', id: L.meta.id, name: L.meta.title }));
        const res = await this.search(q);
        if (input.value.trim() !== q) return;
        const sp = (this.species?.search(q) || []).slice(0, 4).map(c => ({ kind: '_species', id: c.id, name: c.hawaiian ? `${c.hawaiian} · ${c.english}` : c.english, sub: c.scientific }));
        items = [...layerHits, ...sp, ...res];
        sel = items.length ? 0 : -1;
        render();
      }, 140);
    });
    input.addEventListener('keydown', e => {
      if (box.hidden) return;
      if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); render(); e.preventDefault(); }
      else if (e.key === 'Enter' && items[sel]) { go(items[sel]); e.preventDefault(); }
      else if (e.key === 'Escape') close();
      if (sel >= 0) input.setAttribute('aria-activedescendant', 'res-' + sel);
    });
    document.addEventListener('click', e => { if (!e.target.closest('.search')) close(); });
  }

  // ---- UI wiring -----------------------------------------------------------------------------------------
  wireUI() {
    const map = this.map;
    this.wireSearch();
    document.querySelectorAll('[data-island]').forEach(b => b.onclick = () => {
      const bb = ISLANDS[b.dataset.island].bounds;
      map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: this.pad(), duration: this.motion(1800), pitch: this.three.on ? 55 : 0, bearing: this.three.on ? map.getBearing() : 0, curve: 1.3 });
    });
    $('#t-3d').onclick = () => {
      if (this.phone) return;
      const on = $('#t-3d').getAttribute('aria-pressed') !== 'true';
      $('#t-3d').setAttribute('aria-pressed', String(on));
      this.three.set(on);
    };
    $('#t-theme').onclick = () => this.pickTheme(document.documentElement.getAttribute('data-map-theme') === 'day' ? 'night' : 'day');
    $('#t-here').onclick = () => this.tools.setMode('here');
    $('#t-measure').onclick = () => this.tools.setMode('measure');
    $('#t-compare').onclick = () => this.tools.setMode('compare');
    $('#t-ask').onclick = () => this.askUI.open();
    $('#ask-form').onsubmit = e => { e.preventDefault(); this.askUI.send(); };
    $('#ask-q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.askUI.send(); } });
    const rail = $('#rail'), rt = $('#railtoggle');
    const setRail = open => { rail.classList.toggle('closed', !open); rt.setAttribute('aria-expanded', String(open)); rt.style.display = open && !this.phone ? 'none' : ''; this.layoutBottom(); };
    if (innerWidth < 900 || this.phone) setRail(false);
    rt.onclick = () => setRail(rail.classList.contains('closed'));
    $('#rail-close').onclick = () => setRail(false);
    this.setRail = setRail;
    if (!this.phone && innerWidth >= 900) rt.style.display = 'none';

    // hover
    const tip = document.createElement('div');
    tip.className = 'tip'; tip.hidden = true; tip.setAttribute('role', 'tooltip');
    document.body.append(tip);
    let hovered = null, raf = 0;
    const setHover = h => {
      if (hovered) map.setFeatureState(hovered, { hover: false });
      hovered = h;
      if (h) map.setFeatureState(h, { hover: true });
    };
    map.on('mousemove', e => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        $('#coords').textContent = `${e.lngLat.lat.toFixed(4)}°, ${e.lngLat.lng.toFixed(4)}°`;
        if (this.tools.mode) { tip.hidden = true; return; }
        const ids = this.interactiveIds();
        const f = ids.length ? this.pickFeature(e.point, ids) : null;
        map.getCanvas().style.cursor = f ? 'pointer' : '';
        if (!f) { tip.hidden = true; setHover(null); return; }
        const lid = f.layer.id.split('::')[0];
        const m = this.layers.get(lid)?.meta;
        if (f.id !== undefined) setHover({ source: f.source, id: f.id }); else setHover(null);
        let extra = '';
        if (m?.geometry === 'heat') extra = ` · ~${Math.round(this.traffic.volumeOf(f.properties)).toLocaleString('en-US')}/h`;
        if (typeof f.properties.vr_share === 'number') extra = ` · ${Math.round(f.properties.vr_share * 100)}% visitor classes`;
        tip.innerHTML = `<b>${esc(f.properties.name || m?.title || '')}</b><span>${esc(m?.title || '')}${extra}</span>`;
        tip.style.setProperty('--c', m ? this.colorOf(m) : 'var(--accent)');
        tip.style.transform = `translate(${e.point.x + 14}px, ${e.point.y + 14}px)`;
        tip.hidden = false;
      });
    });
    map.getCanvas().addEventListener('mouseleave', () => { tip.hidden = true; setHover(null); });
    map.on('click', e => {
      if (this.tools.click(e.lngLat)) return;
      const ids = this.interactiveIds();
      const f = ids.length ? this.pickFeature(e.point, ids) : null;
      if (this.lifelines.handleClick(f)) return;
      if (!f) return;
      const lid = f.layer.id.split('::')[0];
      if (f.layer.id.endsWith('::pinc')) {   // a collapsed stack: zoom in until it fans out
        let st = f.properties.stack;
        try { if (typeof st === 'string') st = JSON.parse(st); } catch { st = null; }
        const n = +(f.properties.sn ?? (Array.isArray(st) ? st[1] : 1));
        if (n > 1 && n <= 16) {
          this.map.easeTo({ center: f.geometry.coordinates, zoom: Math.max(this.map.getZoom() + 0.01, 12.3), duration: this.motion(900) });
          return;
        }
      }
      this.card.feature(lid, f.properties.id ?? f.id);
    });
    map.on('contextmenu', e => { e.preventDefault?.(); this.report([e.lngLat.lng, e.lngLat.lat]); });
    map.on('moveend', () => this.onMoveEnd());
    map.on('zoomend', () => this.panel.counts());
    map.on('mouseout', () => { $('#coords').textContent = ''; });

    document.addEventListener('keydown', e => {
      const typing = /input|textarea|select/i.test(document.activeElement?.tagName || '');
      if (e.key === '/' && !typing) { e.preventDefault(); $('#q').focus(); }
      else if (e.key === 'Escape') {
        if (this.tools.mode) this.tools.setMode(null);
        else if (this.lifelines.active()) this.lifelines.clear();
        else if (!$('#card').hidden && !typing) this.card.close();
      }
    });
    this.renderAttribution();
    addEventListener('resize', () => this.layoutBottom());
    addEventListener('hashchange', () => { if (this._writingHash) return; const v = this.readHash(); if (v?.f) this.openFromHash(v.f); });
    this.layoutBottom();
  }

  pickFeature(point, ids) {
    const box = [[point.x - 5, point.y - 5], [point.x + 5, point.y + 5]];
    const fs = this.map.queryRenderedFeatures(box, { layers: ids });
    if (!fs.length) return null;
    const rank = t => ({ symbol: 0, circle: 1, line: 2, fill: 3 }[t] ?? 4);
    fs.sort((a, b) => rank(a.layer.type) - rank(b.layer.type));
    return fs[0];
  }

  baseSources() {
    this.card.open({ eyebrow: 'The base map', icon: 'map', title: 'Where the base map comes from', sub: 'Everything ships with the page: no outside map tiles', mode: 'layer' });
    const src = [
      ['Coastline', 'Hawaiʻi Statewide GIS Program, from USGS 1:24,000 Digital Line Graphs (public domain)', 'https://geoportal.hawaii.gov/'],
      ['Land cover', 'Carbon Assessment of Hawaiʻi Land Cover (USGS, Jacobi et al. 2017), via the State GIS Program', 'https://geodata.hawaii.gov/arcgis/rest/services/LandUseLandCover/MapServer/16'],
      ['Terrain and hillshade', 'USGS 3D Elevation Program (3DEP), 1/3 arc-second DEM (public domain)', 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer'],
      ['Sea floor (3D) and depth bands', 'Main Hawaiian Islands Multibeam Bathymetry Synthesis, 50 m (Hawaiʻi Mapping Research Group, SOEST, University of Hawaiʻi), and GEBCO 2020 for deep water. Approximate, not for navigation.', 'https://pae-paha.pacioos.hawaii.edu/erddap/griddap/hmrg_bathy_50m_mhi.html'],
      ['Roads', '© OpenStreetMap contributors (ODbL 1.0), Geofabrik Hawaiʻi extract', 'https://www.openstreetmap.org/copyright'],
      ['Buildings (3D)', '© OpenStreetMap contributors and Microsoft Global ML Building Footprints (ODbL 1.0); heights are generic where none is mapped', 'https://www.openstreetmap.org/copyright'],
      ['Trees (3D)', 'Modeled positions from the State land cover and the 2020 agricultural land use baseline; generic shapes', 'https://geoportal.hawaii.gov/'],
      ['Place names', 'USGS Geographic Names Information System via the State GIS Program; spellings with ʻokina and kahakō', 'https://geodata.hawaii.gov/arcgis/rest/services/HistoricCultural/MapServer/2'],
      ['Species photos', 'Public domain and Creative Commons images from Wikimedia Commons; each card names its author and license', 'https://commons.wikimedia.org/'],
      ['Type', 'IBM Plex Sans and Mono, Big Shoulders Display (SIL Open Font License)', 'https://fonts.google.com/'],
      ['Map engine', 'MapLibre GL JS 4.7.1 (BSD 3-Clause)', 'https://maplibre.org/'],
    ];
    const credits = [...new Set([...this.layers.values()].filter(L => L.meta.credit).map(L => L.meta.credit))];
    for (const c of credits) src.push(['Layer credit', c, 'https://www.submarinecablemap.com/']);
    this.card.body.innerHTML = `<p class="lead">The sea, coast, land cover, hillshade, roads and names are drawn from these public sources. The 3D buildings and trees are an approximation of what is there today, with generic designs.</p>
      <div class="srcs">${src.map(([t, d, u]) => `<a href="${u}" target="_blank" rel="noopener"><b>${esc(t)}</b><small>${esc(d)}</small></a>`).join('')}</div>
      <p class="note">GPU: ${esc(this.gpu || 'unknown')}${this.weakGPU ? ' (3D is kept light on this device)' : ''}.</p>`;
  }

  layoutBottom() {
    const tb = $('#timebar'), st = $('#status');
    const railOpen = !$('#rail').classList.contains('closed') && innerWidth >= 900 && !this.phone;
    const cardOpen = !$('#card').hidden && !this.phone;
    if (innerWidth >= 900 && !this.phone) {
      tb.style.left = (railOpen ? ($('#rail').offsetWidth || 348) + 24 : 12) + 'px';
      tb.style.right = (cardOpen ? (innerWidth < 1100 ? 384 : 416) : 12) + 'px';
      st.style.right = (cardOpen ? (innerWidth < 1100 ? 384 : 416) : 12) + 'px';
      st.style.bottom = tb.hidden ? '12px' : (tb.offsetHeight + 20) + 'px';
    } else { tb.style.left = ''; tb.style.right = ''; }
  }

  // ---- small UI helpers ------------------------------------------------------------------------------
  toast(msg) {
    clearTimeout(this._toast);
    let t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = msg; t.hidden = false;
    this._toast = setTimeout(() => { t.hidden = true; }, 2600);
  }
  status(msg) {
    let s = $('#loadmsg');
    if (!s) { s = document.createElement('div'); s.id = 'loadmsg'; s.className = 'toast'; s.style.top = 'auto'; s.style.bottom = '80px'; document.body.append(s); }
    s.textContent = msg; s.hidden = !msg;
  }
  pickHint(msg) {
    let h = $('.pickhint');
    if (!msg) { if (h) h.remove(); return; }
    if (!h) { h = document.createElement('div'); h.className = 'pickhint'; document.body.append(h); }
    h.innerHTML = `${esc(msg)}<button type="button">Done</button>`;
    h.querySelector('button').onclick = () => this.tools.setMode(null);
    if (!$('#timebar').hidden) h.style.bottom = ($('#timebar').offsetHeight + 24) + 'px'; else h.style.bottom = '';
  }
  phoneBanner() {
    const b = document.createElement('div');
    b.className = 'banner'; b.setAttribute('role', 'note');
    b.innerHTML = `<span>The Map works best on a computer or tablet. This phone version is 2D, with the heaviest layers (traffic, zoning, reefs, land cover) and 3D left out.</span><button type="button" class="iconbtn" aria-label="Close this note">${icon('close')}</button>`;
    b.querySelector('button').onclick = () => b.remove();
    document.body.append(b);
  }

  // ---- links ---------------------------------------------------------------------------------------------
  // Long form (for akaku.org/map and the Tracker): #map=z/lat/lon/bearing/pitch&layers=a,b&f=layer:feature&here=lng,lat&t=h,day,month,holiday
  // Inside a claude.ai artifact only a plain #name survives, so the page writes the same text as one token of
  // letters, digits and hyphens: #v-<escaped>. Both forms are read on load.
  hashText(extra = {}) {
    const c = this.map.getCenter();
    const parts = [`map=${this.map.getZoom().toFixed(2)}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}/${Math.round(this.map.getBearing())}/${Math.round(this.map.getPitch())}`];
    const on = [...this.layers.values()].filter(L => L.on).map(L => L.meta.id);
    parts.push('layers=' + on.join(','));
    const cur = this.card?.current;
    if (cur && this.card.mode === 'feature') {
      const fid = String(cur.id);
      parts.push('f=' + (fid.startsWith(cur.layer + ':') ? fid : cur.layer + ':' + fid));
    }
    if (this.card?.mode === 'species' && this.species?.current) parts.push('sp=' + this.species.current);
    if (this.lifelines?.focus) parts.push('ll=' + this.lifelines.focus);
    if (!this.timebarTraffic() && this.traffic && !this.traffic.el.hidden) parts.push('mo=' + this.traffic.t.month);
    const here = extra.here || (this.card?.mode === 'report' && this.tools.last?.p);
    if (here) parts.push(`here=${here[0].toFixed(5)},${here[1].toFixed(5)}`);
    if (this.traffic?.meta && this.layers.get(this.traffic.meta.id)?.on) {
      const t = this.traffic.t, P = this.traffic.profiles || {};
      const hi = (P.holidays || []).findIndex(h => h.name === t.holiday), pi = (P.periods || []).findIndex(h => h.name === t.period);
      parts.push(`t=${t.hour},${t.dow},${t.month},${hi >= 0 ? 'h' + hi : pi >= 0 ? 'p' + pi : ''}`);
    }
    return parts.join('&');
  }
  saveHash(extra) {
    if (!this.map) return;
    clearTimeout(this._hash);
    this._hash = setTimeout(() => {
      const tok = 'v-' + encodeToken(this.hashText(extra));
      this._writingHash = true;
      try { history.replaceState(null, '', '#' + tok); } catch { location.hash = tok; }
      setTimeout(() => { this._writingHash = false; }, 50);
    }, 300);
  }
  readHash() {
    // a stray % in a hand-made link (…&note=50%off) must not stop the map: fall back to the raw text
    let h = location.hash.replace(/^#/, '');
    try { h = decodeURIComponent(h); } catch { /* keep the raw hash */ }
    if (!h) return null;
    if (h.startsWith('v-')) { try { h = decodeToken(h.slice(2)); } catch { return null; } }
    if (!h.includes('=')) return null;
    const q = Object.fromEntries(h.split('&').map(kv => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; }));
    const out = {};
    if (q.map) {
      const [z, lat, lon, b, p] = q.map.split('/').map(Number);
      if (isFinite(z) && isFinite(lat) && isFinite(lon)) out.map = { z, lat, lon, b: b || 0, p: p || 0 };
    }
    if (q.layers !== undefined) out.layers = q.layers.split(',').filter(Boolean);
    if (q.f) out.f = q.f;
    if (q.here) { const [x, y] = q.here.split(',').map(Number); if (isFinite(x) && isFinite(y)) out.here = [x, y]; }
    if (q.t) { const [hour, dow, month, ev] = q.t.split(','); out.t = { hour: +hour || 0, dow: +dow || 0, month: +month || 0, ev: ev || '' }; }
    if (q.sp) out.sp = q.sp;
    if (q.ll) out.ll = q.ll;
    if (q.mo !== undefined && isFinite(+q.mo)) out.mo = Math.max(0, Math.min(11, +q.mo));
    if (q.theme === 'day' || q.theme === 'night') this.setTheme(q.theme, !!this.map);
    return out;
  }
  async openFromHash(f) {
    const i = f.indexOf(':');
    if (i < 0) return;
    const lid = f.slice(0, i), fid = f.slice(i + 1);
    if (!this.layers.has(lid)) return;
    if (!this.layers.get(lid).on) await this.setLayer(lid, true);
    const g = await this.getFeature(lid, f) || await this.getFeature(lid, fid);
    if (g) this.card.feature(lid, g.properties.id);
  }
  async copyLink() {
    this.saveHash();
    await new Promise(r => setTimeout(r, 320));
    const url = location.href;
    try { await navigator.clipboard.writeText(url); this.toast('Link copied'); }
    catch {
      const t = document.createElement('input');
      t.value = url; t.className = 'toast'; t.style.width = 'min(560px, 90vw)'; t.readOnly = true;
      document.body.append(t); t.select();
      setTimeout(() => t.remove(), 6000);
    }
  }

  timebarTraffic() { return !!(this.traffic?.meta && this.layers.get(this.traffic.meta.id)?.on); }

  // ---- for Ask --------------------------------------------------------------------------------------------
  layerList() {
    return [...this.layers.values()].map(L => ({ ...L.meta, total: Object.values(L.meta.counts || {}).reduce((a, b) => a + (b || 0), 0), on: L.on }));
  }
  layerInfo(id) {
    const m = this.layers.get(id)?.meta;
    if (!m) throw new Error('No layer with id ' + id);
    const { title, group, description, method, limits, privacy, asOf, modeled, counts, sources, geometry } = m;
    return { id, title, group, geometry, description, method, limits, privacy, asOf, modeled: !!modeled, counts, sources: (sources || []).map(s => ({ title: s.title, url: s.url, date: s.date })) };
  }
  async queryFeatures(layer, { name, kind, inView }) {
    if (!this.layers.has(layer)) throw new Error('No layer with id ' + layer);
    await this.ensureWorkerLayers([layer]);
    const b = this.map.getBounds();
    const r = await this.ask('query', { layer, name, kind, bbox: inView ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null, limit: 25 });
    return { layer, asOf: this.layers.get(layer).meta.asOf, total: r.total, features: (r.features || []).map(f => ({ name: f.name, kind: f.kind, island: f.island, summary: f.summary, at: f.at, details: f.details })) };
  }
  async reportData(place, lng, lat) {
    let p = (typeof lng === 'number' && typeof lat === 'number') ? [lng, lat] : null;
    if (!p && place) { const r = await this.search(place); if (r[0]?.at) p = r[0].at; }
    if (!p) p = [this.map.getCenter().lng, this.map.getCenter().lat];
    return this.tools.data(p);
  }
  async showOnMap({ layers, lng, lat, zoom }) {
    const on = [];
    for (const id of (Array.isArray(layers) ? layers : [])) if (this.layers.has(String(id))) { await this.setLayer(String(id), true); on.push(id); }
    if (typeof lng === 'number' && typeof lat === 'number') this.map.flyTo({ center: [lng, lat], zoom: typeof zoom === 'number' ? zoom : Math.max(12, this.map.getZoom()), padding: this.pad(), duration: this.motion(1400) });
    return { ok: true, layersOn: on };
  }
  viewSummary() {
    const c = this.map.getCenter();
    const isl = islandAt([c.lng, c.lat]);
    return { where: `${isl ? ISLANDS[isl].name : 'Maui Nui'} around ${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}`, zoom: this.map.getZoom().toFixed(1),
      on: [...this.layers.values()].filter(L => L.on).map(L => L.meta.id), traffic: this.traffic?.meta && this.layers.get(this.traffic.meta.id)?.on ? this.traffic.describe() : null };
  }
}

const ESC = { '-': 'h', '=': 'e', '&': 'a', '/': 's', '.': 'd', ',': 'c', ':': 'k', '_': 'u', ' ': 'w' };
const UNESC = Object.fromEntries(Object.entries(ESC).map(([k, v]) => [v, k]));
function encodeToken(s) {
  let o = '';
  for (const ch of s) {
    if (/[A-Za-z0-9]/.test(ch)) o += ch;
    else if (ESC[ch]) o += '-' + ESC[ch];
    else o += '-x' + ch.codePointAt(0).toString(16).padStart(4, '0');
  }
  return o;
}
function decodeToken(t) {
  let o = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch !== '-') { o += ch; continue; }
    const k = t[++i];
    if (k === 'x') { o += String.fromCodePoint(parseInt(t.slice(i + 1, i + 5), 16)); i += 4; }
    else if (UNESC[k]) o += UNESC[k];
    else throw new Error('bad token');
  }
  return o;
}

const app = new App();
window.__map = app; // for debugging in the console
window.__mapBooting = true;  // tells the page's start-up watchdog (index.html) that the modules loaded
app.boot().then(() => { window.__mapReady = true; }).catch(e => {
  console.error('BOOT', e && e.stack);
  const txt = String((e && e.stack) || (e && e.message) || e);
  // MapLibre 4 needs a web worker for its tiles; nothing on the page can stand in for it if the host refuses workers
  const msg = e?.plain || (/\bWorker\b/.test(txt) ? 'This browser or host blocked web workers, which the map needs to draw. Try another browser, or open the map outside this viewer.'
    : 'The map could not start (' + (e?.message || 'unknown error') + ').');
  window.__mapFail?.(msg);
  const s = document.querySelector('#boot span'); if (s) s.textContent = msg;
});
