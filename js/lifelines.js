// Lifelines mode: how island life hangs on chains of links (ships → harbor → fuel → power → water pumps → homes,
// farms, hospitals; containers → stores → the barge; cables → payments, alerts, news). Data: lifelines.json (nodes and
// curved flow lines) and lifelines-graph.json (the cascade, strengtheners, documented events, guided chains),
// built from public, dated sources (docs/lifelines-app.md).
// Click a node: everything downstream lights up hop by hop, each place with its buffer as published ("not published"
// when no public figure exists). Click a strengthener: the links it eases light up.
// Wording is a resilience picture: "what depends on this" and "where strength is being added". It is not an alert
// service and Akakū is not an agency.
import { icon, markerImage } from './icons.js';
import { esc, isDay, rgba } from './layers.js';
import { tok, FONT } from './style.js';
import { sourcesHTML } from './card.js';

const SRC = 'L:lifelines';
const VIEW = [-158.15, 20.55, -155.95, 21.55];
const MEMA = 'https://www.mauicounty.gov/983/MEMA-Alerts';
const HOP_MS = 450;
const ROLE = { primary: 'main supply', shared: 'one of several supplies', supplement: 'adds to the supply' };
const SG_KIND = {
  'solar-storage': 'Solar and storage', storage: 'Solar and storage', 'distributed-solar': 'Solar and storage', microgrid: 'Solar and storage', 'household-backup': 'Solar and storage',
  'water-source': 'Water', 'water-storage': 'Water', 'alternate-route': 'Roads and routes', 'second-route': 'Roads and routes', 'supply-source': 'Food and supply',
  'local-food': 'Food and supply', 'comms-cable': 'Cables and news', 'comms-broadcast': 'Cables and news', 'medical-air': 'Air medical', planning: 'Planning',
};
// Nodes that share a point (the builder writes stack/stackSize) are drawn side by side, not on top of each other:
// stack 1 moves right, stack 2 left, by STACK_ICON icon units (scaled by the pin's icon-size). Data coordinates are
// not changed, so the privacy precision (0.01°) is untouched. The halo stays on the point.
const STACK_ICON = 24;   // pins are 22 units wide, so a pair never overlaps
const pinSize = dcount => 0.55 + 0.45 * Math.min(1, Math.sqrt(Math.max(0, +dcount || 0)) / 7);   // matches lifelines::pin icon-size
const xy = (prop, y) => ['interpolate', ['linear'], ['to-number', ['get', prop], 0], -1000, ['literal', [-1000, y]], 1000, ['literal', [1000, y]]];
const DASH = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];

export class Lifelines {
  constructor(app) {
    this.app = app;
    this.graph = null;
    this.on = false;
    this.focus = null;
    this.mode = null;          // 'cascade' | 'strength' | 'chain' | 'event'
    this.carriesOn = null;     // Set of carry ids shown
    this.timers = [];
    this.lit = new Set();
    const m = app.layers.get('lifelines')?.meta;
    this.meta = m;
    if (!m) return;
    this.carries = (m.carries || []).map(c => c.id);
    this.bits = m.carryBits || this.carries;
    this.carriesOn = new Set(this.carries);
    const map = app.map;
    map.addSource('ll-dim', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-170, 10], [-140, 10], [-140, 30], [-170, 30], [-170, 10]]] } } });
    map.addSource('ll-chips', { type: 'geojson', data: this.chipsFC([]) });
  }

  active() { return !!this.mode; }
  carryColor(c, P = this.app.P) {
    const d = (this.meta?.carries || []).find(x => x.id === c);
    return tok(P, '--l-lifelines-' + c, d ? (isDay(P) ? d.day : d.night) : tok(P, '--l-lifelines', '#ffb547'));
  }
  carryLabel(c) { return (this.meta?.carries || []).find(x => x.id === c)?.label || c; }

  async loadGraph() {
    if (this.graph) return this.graph;
    if (!this._g) {
      const f = this.app.manifest.extras?.['lifelines-graph'] || 'lifelines-graph.json';
      this._g = fetch(this.app.manifest.layersDir + f).then(r => r.ok ? r.json() : null).catch(() => null).then(g => { this.graph = g; return g; });
    }
    return this._g;
  }

  // ---- style -----------------------------------------------------------------------------------------------
  carryFilter() {
    if (this.carriesOn.size === this.carries.length) return true;
    const t = [...this.carriesOn].map(c => this.bits.indexOf(c)).filter(i => i >= 0)
      .map(i => ['>', ['%', ['floor', ['/', ['to-number', ['get', 'cf'], 0], 2 ** i]], 2], 0]);
    return t.length ? ['any', ...t] : false;
  }

  defs() {
    const app = this.app;
    const edge = ['==', ['get', 'feature'], 'edge'], node = ['==', ['get', 'feature'], 'node'];
    const flow = ['all', edge, ['==', ['get', 'kind'], 'flow']], back = ['all', edge, ['!=', ['get', 'kind'], 'flow']];
    const cf = this.carryFilter();
    const withC = f => (cf === true ? f : ['all', f, cf]);
    const lit = ['boolean', ['feature-state', 'lit'], false], dim = ['boolean', ['feature-state', 'dim'], false], str = ['boolean', ['feature-state', 'strength'], false];
    const strained = ['==', ['feature-state', 'state'], 'strained'];
    const col = P => { const ex = ['match', ['get', 'carry']]; for (const c of this.carries) ex.push(c, this.carryColor(c, P)); ex.push(tok(P, '--l-lifelines', '#ffb547')); return ex; };
    const W = k => ['interpolate', ['exponential', 1.4], ['zoom'], 7, 1.1 * k, 10, 2.2 * k, 14, 4.5 * k];
    const dc = ['sqrt', ['to-number', ['get', 'downstreamCount'], 0]];
    const diagram = ['==', ['get', 'posPrecision'], 'diagram'];
    const stk = ['coalesce', ['get', 'stack'], 0], pair = ['==', ['coalesce', ['get', 'stackSize'], 0], 2];
    return [
      { id: 'lifelines::dim', type: 'fill', source: 'll-dim', slot: 'top', paintFn: P => ({ 'fill-color': tok(P, '--m-ocean'), 'fill-opacity': this.mode ? 0.6 : this.on ? 0.5 : 0 }) },
      { id: 'lifelines::glow', type: 'line', source: SRC, slot: 'top', filter: withC(edge), layout: { 'line-cap': 'round', 'line-join': 'round' },
        paintFn: P => ({ 'line-color': col(P), 'line-blur': W(3), 'line-width': W(4.5), 'line-opacity': ['case', lit, 0.7, str, 0.0, dim, 0.03, isDay(P) ? 0.18 : 0.32] }) },
      { id: 'lifelines::strength', type: 'line', source: SRC, slot: 'top', filter: edge, layout: { 'line-cap': 'round', 'line-join': 'round' },
        paintFn: P => ({ 'line-color': tok(P, '--l-strength', '#7ff5e0'), 'line-blur': W(2), 'line-width': W(4), 'line-opacity': ['case', str, 0.85, 0] }) },
      { id: 'lifelines::line', type: 'line', source: SRC, slot: 'top', filter: withC(flow), interactive: true, layout: { 'line-cap': 'round', 'line-join': 'round' },
        paintFn: P => ({ 'line-color': ['case', str, tok(P, '--l-strength', '#7ff5e0'), col(P)],
          'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], 7, ['case', lit, 1.5, 0.85], 10, ['case', lit, 2.9, 1.65], 14, ['case', lit, 5.8, 3.4]],
          'line-opacity': ['case', ['all', lit, ['to-boolean', ['get', 'eased']]], 0.45, lit, 1, str, 1, dim, 0.08, ['boolean', ['feature-state', 'hover'], false], 1, 0.72] }) },
      { id: 'lifelines::eased', type: 'line', source: SRC, slot: 'top', filter: ['all', withC(flow), ['to-boolean', ['get', 'eased']]], layout: { 'line-join': 'round' },
        paintFn: P => ({ 'line-color': tok(P, '--fg'), 'line-width': W(0.9), 'line-dasharray': [1.2, 1.6], 'line-opacity': ['case', lit, 0.95, 0] }) },
      { id: 'lifelines::back', type: 'line', source: SRC, slot: 'top', filter: withC(back), interactive: true, layout: { 'line-join': 'round' },
        paintFn: P => ({ 'line-color': col(P), 'line-width': W(0.6), 'line-dasharray': [2, 2], 'line-opacity': ['case', lit, 0.9, dim, 0.05, 0.5] }) },
      { id: 'lifelines::flow', type: 'line', source: SRC, slot: 'top', filter: withC(flow), layout: { 'line-join': 'round' },
        paintFn: P => ({ 'line-color': isDay(P) ? '#ffffff' : '#fff6e0', 'line-width': W(0.55), 'line-dasharray': DASH[0], 'line-opacity': ['case', lit, 0.9, dim, 0, isDay(P) ? 0.7 : 0.55] }) },
      { id: 'lifelines::halo', type: 'circle', source: SRC, slot: 'top', filter: node,
        paintFn: P => ({ 'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, ['+', 7, ['*', 2.2, dc]], 12, ['+', 12, ['*', 3.5, dc]]],
          'circle-color': ['case', strained, tok(P, '--muted'), tok(P, '--l-lifelines', '#ffb547')], 'circle-blur': 0.9,
          'circle-opacity': ['case', lit, 0.5, dim, 0.02, ['case', diagram, 0.06, isDay(P) ? 0.16 : 0.24]] }) },
      { id: 'lifelines::pin', type: 'symbol', source: SRC, slot: 'top', filter: node, interactive: true,
        layoutFn: () => ({ 'icon-image': ['concat', 'll:', ['get', 'icon'], ['case', diagram, ':d', '']],
          // icons always draw and keep base names out from under them; node names avoid each other and the base names
          'icon-size': ['interpolate', ['linear'], dc, 0, 0.55, 7, 1.0], 'icon-allow-overlap': true, 'icon-ignore-placement': false,
          // shared points: icons side by side; the two names go left and right of the pair so both can be read
          'icon-offset': ['case', ['==', stk, 1], ['literal', [STACK_ICON, 0]], ['==', stk, 2], ['literal', [-STACK_ICON, 0]], ['literal', [0, 0]]],
          'text-anchor': ['case', ['==', stk, 1], 'top-left', ['==', stk, 2], 'top-right', ['all', pair, ['==', stk, 0]], 'top-right', 'top'],
          'text-offset': ['case', ['==', stk, 1], ['literal', [0.9, 1.4]], ['==', stk, 2], ['literal', [-0.9, 1.4]], ['all', pair, ['==', stk, 0]], ['literal', [0.3, 1.4]], ['literal', [0, 1.4]]],
          'text-field': ['get', 'name'], 'text-font': FONT.med, 'text-size': 11, 'text-optional': true, 'text-max-width': 9,
          'text-padding': 3,
          'symbol-sort-key': ['-', 0, ['to-number', ['get', 'downstreamCount'], 0]] }),
        paintFn: P => ({ 'icon-opacity': ['case', lit, 1, strained, 0.7, dim, 0.14, 0.95],
          'text-color': tok(P, '--m-label'), 'text-halo-color': tok(P, '--m-halo'), 'text-halo-width': 2.4, 'text-halo-blur': 0,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 8.4, ['case', lit, 1, 0], 9.2, ['case', lit, 1, dim, 0, 0.9]] }) },
      { id: 'lifelines::rings', type: 'symbol', source: 'll-chips', slot: 'top', filter: ['in', ['get', 'k'], ['literal', ['sel', 'strained', 'strength']]],
        layoutFn: () => ({ 'icon-image': ['match', ['get', 'k'], 'sel', 'll-ring', 'strength', 'll-ring-s', 'll-ring-d'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
          'icon-size': ['to-number', ['get', 'r'], 1], 'icon-offset': xy('io', 0) }), paintFn: () => ({}) },
      { id: 'lifelines::chips', type: 'symbol', source: 'll-chips', slot: 'top', filter: ['==', ['get', 'k'], 'chip'],
        layoutFn: () => ({ 'text-field': ['get', 't'], 'text-font': FONT.semi, 'text-size': 11, 'icon-image': ['concat', 'll-pill', ['get', 's']], 'icon-text-fit': 'both',
          'icon-text-fit-padding': [3, 7, 3, 7], 'text-offset': xy('to', -2.3), 'icon-offset': [0, 0], 'text-anchor': 'bottom', 'icon-anchor': 'bottom',
          'text-allow-overlap': false, 'icon-allow-overlap': false, 'text-padding': 1, 'text-max-width': 14, 'symbol-sort-key': ['get', 'hop'] }),
        paintFn: P => ({ 'text-color': tok(P, '--fg'), 'icon-opacity': 0.96 }) },
      { id: 'lifelines::label', type: 'symbol', source: 'll-chips', slot: 'top', filter: ['==', ['get', 'k'], 'label'],
        layoutFn: () => ({ 'text-field': ['get', 't'], 'text-font': FONT.disp, 'text-size': 17, 'text-letter-spacing': 0.3, 'text-transform': 'uppercase', 'text-allow-overlap': true }),
        paintFn: P => ({ 'text-color': tok(P, '--m-island'), 'text-opacity': this.on ? 0.5 : 0, 'text-halo-color': tok(P, '--m-ocean'), 'text-halo-width': 1 }) },
    ];
  }

  images() {
    const app = this.app, map = app.map, P = app.P;
    const amber = tok(P, '--l-lifelines', '#ffb547'), ring = tok(P, '--m-halo'), glyph = isDay(P) ? '#ffffff' : '#0a0f16';
    const put = (n, img, opt = { pixelRatio: 2 }) => { if (map.hasImage(n)) map.updateImage(n, img); else map.addImage(n, img, opt); };
    const keys = new Set(['dot', ...Object.values(this.graph?.nodes || {}).map(n => n.icon).filter(Boolean)]);
    for (const k of keys) {
      put(`ll:${k}`, markerImage(k, amber, ring, glyph, 22));
      put(`ll:${k}:d`, markerImage(k, amber, ring, glyph, 22, 'hollow'));
    }
    const ringImg = (color, dashed, px = 64) => {
      const c = document.createElement('canvas'); c.width = c.height = px; const x = c.getContext('2d');
      x.beginPath(); x.arc(px / 2, px / 2, px / 2 - 4, 0, Math.PI * 2); x.lineWidth = 3.2; x.strokeStyle = color;
      if (dashed) x.setLineDash([6, 5]);
      x.stroke(); return x.getImageData(0, 0, px, px);
    };
    put('ll-ring', ringImg(tok(P, '--fg'), false));
    put('ll-ring-d', ringImg(tok(P, '--muted'), true));
    put('ll-ring-s', ringImg(tok(P, '--l-strength', '#7ff5e0'), false));
    const pill = (border, dashed) => {
      const w = 40, h = 28, c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      x.beginPath(); x.roundRect(1.5, 1.5, w - 3, h - 3, 12); x.fillStyle = tok(P, '--panel-solid'); x.fill();
      x.lineWidth = 2; x.strokeStyle = border; if (dashed) x.setLineDash([4, 3]); x.stroke();
      return x.getImageData(0, 0, w, h);
    };
    const opt = { pixelRatio: 2, stretchX: [[14, 26]], stretchY: [[12, 16]], content: [8, 5, 32, 23] };
    put('ll-pill', pill(amber, false), opt);
    put('ll-pills', pill(tok(P, '--muted'), true), opt);
  }

  /** While Lifelines is on, the base map's small names step back: towns dim, the rest hide, so the node names can be
   *  read (they used to collide with "Kōʻele", "Kahana" and the road names). */
  baseLabels(on) {
    const map = this.app.map;
    for (const id of ['label-natural', 'label-beach', 'label-islet', 'label-water', 'road-label']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
    if (map.getLayer('label-town')) map.setPaintProperty('label-town', 'text-opacity', on ? 0.4 : 1);
  }

  chipsFC(list) {
    const oahu = { type: 'Feature', properties: { k: 'label', t: 'Oʻahu' }, geometry: { type: 'Point', coordinates: [-157.98, 21.42] } };
    return { type: 'FeatureCollection', features: [oahu, ...list] };
  }
  setChips(list) { this.app.map.getSource('ll-chips')?.setData(this.chipsFC(list.map(f => this.stackShift(f)))); }

  /** Pixel shift of a node's pin when it shares its point with another node (same order as the builder's stack). */
  stackPx(nid) {
    const g = this.graph;
    if (!g?.nodes) return 0;
    if (!this._stack) {
      const by = {}; this._stack = {};
      for (const [id, n] of Object.entries(g.nodes)) if (n?.pos) (by[n.pos.join(',')] ||= []).push(id);
      for (const ids of Object.values(by)) if (ids.length > 1) ids.forEach((id, i) => { this._stack[id] = i; });
    }
    const s = this._stack[nid];
    const dir = s === 1 ? 1 : s === 2 ? -1 : 0;
    return dir ? dir * STACK_ICON * pinSize(g.nodes[nid]?.downstreamCount) : 0;
  }
  /** Rings and chips follow a shifted pin: io in ring icon units (scaled by r), to in ems (text-size 11). */
  stackShift(f) {
    const px = f?.properties?.id ? this.stackPx(f.properties.id) : 0;
    if (!px) return f;
    return { ...f, properties: { ...f.properties, io: px / (+f.properties.r || 1), to: px / 11 } };
  }

  // ---- mode --------------------------------------------------------------------------------------------------
  async setOn(on) {
    this.on = on;
    const app = this.app;
    if (on) {
      await this.loadGraph();
      if (!this.on) return;
      this.images();
      this.repaintDim();
      this.baseLabels(true);
      // open the card first, so the islands are framed beside it, not under it
      if (!this.mode && app.card.mode !== 'lifelines-node') this.panel();
      if (!app._viewFromHash) app.map.fitBounds([[VIEW[0], VIEW[1]], [VIEW[2], VIEW[3]]], { padding: { ...app.pad(), right: app.phone ? 30 : 430 }, duration: app.motion(1400) });
      app._viewFromHash = false;
      this.startFlow();
    } else {
      this.clear(true);
      this.stopFlow();
      this.repaintDim();
      this.baseLabels(false);
      if (app.card.mode && app.card.mode.startsWith('lifelines')) app.card.close();
    }
  }

  repaintDim() {
    const map = this.app.map;
    if (map.getLayer('lifelines::dim')) map.setPaintProperty('lifelines::dim', 'fill-opacity', this.on ? (this.mode ? 0.6 : 0.5) : 0);
    if (map.getLayer('lifelines::label')) map.setPaintProperty('lifelines::label', 'text-opacity', this.on ? 0.5 : 0);
  }

  startFlow() {
    this.stopFlow();
    if (this.app.reduced || this.app.phone) return;
    let i = 0;
    this._flow = setInterval(() => {
      if (!this.on || !this.app.map.getLayer('lifelines::flow')) return;
      i = (i + 1) % DASH.length;
      this.app.map.setPaintProperty('lifelines::flow', 'line-dasharray', DASH[i]);
    }, 90);
  }
  stopFlow() { clearInterval(this._flow); this._flow = null; }

  /** Map click while the layer is on. Returns true when handled. */
  handleClick(f) {
    if (!this.on) return false;
    if (f && f.layer.id.startsWith('lifelines::')) {
      const p = f.properties || {};
      if (p.feature === 'node') this.cascade(p.id);
      else if (p.feature === 'edge') this.edgeCard(p.id);
      return true;
    }
    if (!f && this.mode) { this.clear(); this.panel(); return true; }
    return false;
  }

  state(id, s) { try { this.app.map.setFeatureState({ source: SRC, id }, s); } catch { /* source not ready */ } }
  clearStates() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    try { this.app.map.removeFeatureState({ source: SRC }); } catch { /* */ }
    this.setChips([]);
  }
  dimAll() {
    const g = this.graph;
    for (const id of Object.keys(g.nodes)) this.state(id, { dim: true });
    for (const e of g.edges) this.state(e.id, { dim: true });
  }

  clear(silent = false) {
    this.clearStates();
    this.mode = null; this.focus = null;
    this.repaintDim();
    if (!silent) this.app.saveHash();
  }

  bufferChip(n) {
    const b = n.buffer || {};
    const s = String(b.status || 'not published');
    if (/not published/.test(s)) return 'not published';
    if (/size/.test(s)) return 'size only';
    if (/observed/.test(s)) return 'observed';
    if (/official/.test(s)) return 'published';
    return s;
  }

  // ---- cascade ---------------------------------------------------------------------------------------------
  async cascade(id, { fly = false } = {}) {
    const g = await this.loadGraph(), app = this.app;
    const n = g?.nodes?.[id];
    if (!n) return;
    this.clearStates();
    this.mode = 'cascade'; this.focus = id;
    this.repaintDim();
    this.dimAll();
    this.state(id, { lit: true, dim: false });
    const down = (g.downstream[id] || []).filter(d => !d.lost?.length || d.lost.some(c => this.carriesOn.has(c) || c === 'income'));
    const dEdges = g.downstreamEdges[id] || [];
    const maxHop = Math.max(0, ...down.map(d => d.hop), ...dEdges.map(e => e[1]));
    const chips = [{ k: 'sel', id, r: 1.15 }];
    const pos = nid => g.nodes[nid]?.pos;
    const chipOf = d => ({ k: 'chip', t: (d.state === 'strained' ? 'strained · ' : '') + this.bufferChip(g.nodes[d.id]) + (app.reduced ? ` · hop ${d.hop}` : ''), s: d.state === 'strained' ? 's' : '', hop: d.hop, id: d.id });
    const step = h => {
      for (const [eid, hop] of dEdges) if (hop === h) this.state(eid, { lit: true, dim: false });
      for (const d of down) if (d.hop === h) {
        this.state(d.id, { lit: true, dim: false, state: d.state });
        chips.push(chipOf(d));
        if (d.state === 'strained') chips.push({ k: 'strained', id: d.id, r: 0.9 });
      }
      this.setChips(chips.map(c => ({ type: 'Feature', properties: c, geometry: { type: 'Point', coordinates: pos(c.id) } })).filter(f => f.geometry.coordinates));
    };
    if (app.reduced || app.phone) for (let h = 1; h <= maxHop; h++) step(h);
    else for (let h = 1; h <= maxHop; h++) this.timers.push(setTimeout(() => this.mode === 'cascade' && this.focus === id && step(h), h * HOP_MS));
    step(0);
    const pts = [n.pos, ...down.map(d => g.nodes[d.id]?.pos)].filter(Boolean);
    if (pts.length > 1) { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); app.map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: { ...app.pad(), right: app.phone ? 30 : 430, top: 110, bottom: 60 }, maxZoom: 10.5, duration: app.motion(1100) }); }
    else if (fly && n.pos) app.map.easeTo({ center: n.pos, duration: app.motion(900) });
    this.nodeCard(id, down);
    app.saveHash();
  }

  async openNode(id) {
    if (!this.app.layers.get('lifelines')?.on) { this.app._viewFromHash = true; await this.app.setLayer('lifelines', true); }
    await this.loadGraph();
    this.cascade(id);
  }

  nodeCard(id, down) {
    const app = this.app, g = this.graph, n = g.nodes[id];
    const feat = this.feature(id);
    app.card.open({ eyebrow: 'Lifelines', icon: n.icon || 'link', color: 'var(--l-lifelines)', title: n.name, sub: [n.posPrecision === 'diagram' ? 'Diagram point, not a location' : n.posPrecision === 'area-0.01' ? 'Placed at area level (about 1 km)' : 'At its site', n.asOf ? 'as of ' + n.asOf : ''].filter(Boolean).join(' · '), mode: 'lifelines-node' });
    const lost = down.filter(d => d.state === 'lost').length, strained = down.filter(d => d.state === 'strained').length;
    const hops = new Map();
    for (const d of down) { if (!hops.has(d.hop)) hops.set(d.hop, []); hops.get(d.hop).push(d); }
    const P = [];
    P.push(this.noticeHTML());
    P.push(`<div class="ll-head"><b>If ${esc(n.name)} stops:</b> ${lost} place${lost === 1 ? '' : 's'} and services lose something${strained ? `, ${strained} more ${strained === 1 ? 'is' : 'are'} strained` : ''}. <span>Worst case on the mapped links; alternates and backup power are not counted.</span></div>`);
    if (n.summary) P.push(`<p class="lead">${esc(n.summary)}</p>`);
    P.push(`<div class="sec"><h4>${icon('clock')}Buffer</h4><p>${esc(n.buffer?.text || 'Not published.')}</p>${n.buffer?.asOf ? `<p class="note" style="margin-top:4px">As of ${esc(n.buffer.asOf)}${(n.buffer.src || []).length ? ' · ' + esc(n.buffer.src.join(', ')) : ''}</p>` : ''}</div>`);
    if (n.stressTests?.length) P.push(`<div class="sec"><h4>${icon('history')}It happened</h4><div class="chips wrap">${n.stressTests.map(t => { const e = g.stressTests.find(x => x.id === t); return e ? `<button type="button" class="chip" data-ev="${esc(t)}">${esc(e.event)} · ${esc(e.when)}</button>` : ''; }).join('')}</div></div>`);
    if (hops.size) {
      P.push(`<div class="sec"><h4>${icon('layers')}What depends on it, hop by hop</h4>${[...hops.entries()].sort((a, b) => a[0] - b[0]).map(([h, ds]) => `<div class="hop"><span class="hn">${h}</span><div class="list">${ds.map(d => {
        const m = g.nodes[d.id];
        const chips = (d.lost || []).map(c => `<span class="cchip" style="--c:${c === 'income' ? 'var(--muted)' : this.carryColor(c)}">${esc(c === 'income' ? 'income' : this.carryLabel(c))}</span>`).join('');
        const ev = (m.stressTests || []).slice(0, 2).map(t => { const e = g.stressTests.find(x => x.id === t); return e ? `<span class="evchip" data-ev="${esc(t)}">It happened: ${esc(e.when)}</span>` : ''; }).filter(Boolean).join(' · ');
        return `<button type="button" data-node="${esc(d.id)}" class="${d.state}"><span class="sw">${icon(m.icon || 'dot')}</span><span><span class="t">${esc(m.name)}${d.state === 'strained' ? ' <em>strained</em>' : ''}</span><span class="s">${chips}</span><span class="s">${esc(this.bufferChip(m))}${ev ? ' · ' + ev : ''}</span></span><span class="d"></span></button>`;
      }).join('')}</div></div>`).join('')}</div>`);
    } else P.push(`<p class="note">Nothing on the mapped links depends on this alone.</p>`);
    if (feat?.properties?.details) P.push(`<div class="sec"><h4>${icon('stack')}Facts</h4><dl class="kv">${Object.entries(feat.properties.details).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</dd>`).join('')}</dl></div>`);
    const rel = (n.rel || []).map(r => String(r)).filter(r => app.layers.has(r.split(':')[0]));
    if (rel.length) P.push(`<div class="sec"><h4>${icon('link')}On the map</h4><div class="chips wrap">${rel.map(r => { const lid = r.split(':')[0], m = app.layers.get(lid).meta; return `<button type="button" class="chip" data-rel="${esc(r)}" style="--c:${app.colorOf(m)}">${icon(m.icon)}${esc(r.includes(':') ? m.title + ': ' + r.split(':')[1].replace(/-/g, ' ') : m.title)}</button>`; }).join('')}</div></div>`);
    if ((n.wai || []).length || (n.malama || []).length) P.push(`<p class="note">Also in ${[(n.wai || []).length ? 'Wai, the water map' : '', (n.malama || []).length ? 'Mālama' : ''].filter(Boolean).join(' and ')}.</p>`);
    P.push(sourcesHTML({ sources: g.sources || [], asOf: g.asOf }, n.src));
    P.push(`<div class="btnrow"><button type="button" class="btn primary" id="ll-clear">${icon('close')}Clear</button><button type="button" class="btn" id="ll-panel">${icon('link')}All lifelines</button><button type="button" class="btn" id="ll-link">${icon('link')}Copy link</button></div>`);
    app.card.body.innerHTML = P.join('');
    this.wireCommon(app.card.body);
  }

  feature(id) {
    const fs = this.app.map.querySourceFeatures(SRC, { filter: ['==', ['get', 'id'], id] });
    return fs[0] || null;
  }

  edgeCard(eid) {
    const app = this.app, g = this.graph, e = g?.edges.find(x => x.id === eid);
    if (!e) return;
    const from = g.nodes[e.from], to = g.nodes[e.to];
    app.card.open({ eyebrow: 'Lifelines · flow line, not a route', icon: 'link', color: this.carryColor(e.carries?.[0]), title: `${from?.name || e.from} → ${to?.name || e.to}`, sub: e.label || '', mode: 'lifelines-edge' });
    const P = [this.noticeHTML()];
    P.push(`<div class="stat-line">${(e.carries || []).map(c => `<span class="cchip" style="--c:${this.carryColor(c)}">${esc(this.carryLabel(c))}</span>`).join('')}</div>`);
    const kv = [['How', e.how], ['Role', e.kind === 'demand' ? 'demand back to the supplier (not cascaded)' : e.kind === 'income' ? 'jobs and wages' : ROLE[e.role] || e.role],
      ['Alternate', e.alt || ''], ['Backup', e.alt ? '' : e.altNote || ''], ['As of', e.asOf]].filter(([, v]) => v);
    P.push(`<dl class="kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`);
    if (e.eased) P.push(`<div class="note mod"><b>Eased by an alternate.</b> ${esc(e.alt || '')}${(e.altVia || []).length ? ` Via ${esc(e.altVia.map(v => g.nodes[v]?.name || v).join(', '))}.` : ''}</div>`);
    if ((e.easedBy || []).length) P.push(`<div class="sec"><h4>${icon('star')}Where strength is being added</h4><div class="list">${e.easedBy.map(s => { const sg = g.strengtheners.find(x => x.id === s); return sg ? `<button type="button" data-sg="${esc(s)}"><span class="sw" style="--c:var(--l-strength)">${icon('star')}</span><span><span class="t">${esc(sg.name)}</span><span class="s">${esc(sg.status || '')}</span></span><span class="d"></span></button>` : ''; }).join('')}</div></div>`);
    if ((e.stressTests || []).length) P.push(`<div class="sec"><h4>${icon('history')}It happened</h4><div class="chips wrap">${e.stressTests.map(t => { const ev = g.stressTests.find(x => x.id === t); return ev ? `<button type="button" class="chip" data-ev="${esc(t)}">${esc(ev.event)}</button>` : ''; }).join('')}</div></div>`);
    P.push(sourcesHTML({ sources: g.sources || [] }, e.src));
    P.push(`<div class="btnrow"><button type="button" class="btn" data-node="${esc(e.from)}">If ${esc(from?.name || '')} stops</button><button type="button" class="btn" id="ll-panel">${icon('link')}All lifelines</button></div>`);
    app.card.body.innerHTML = P.join('');
    this.wireCommon(app.card.body);
  }

  // ---- strengtheners, events, chains ----------------------------------------------------------------------
  strength(sid) {
    const app = this.app, g = this.graph, sg = g.strengtheners.find(x => x.id === sid);
    if (!sg) return;
    this.clearStates();
    this.mode = 'strength'; this.focus = null;
    this.repaintDim(); this.dimAll();
    for (const eid of sg.eases || []) this.state(eid, { strength: true, dim: false });
    for (const nid of [...(sg.easesNodes || []), ...(sg.nodes || [])]) this.state(nid, { lit: true, dim: false });
    this.setChips((sg.easesNodes || []).map(nid => ({ type: 'Feature', properties: { k: 'strength', id: nid, r: 1 }, geometry: { type: 'Point', coordinates: g.nodes[nid]?.pos } })).filter(f => f.geometry.coordinates));
    app.card.open({ eyebrow: 'Lifelines · where strength is being added', icon: 'star', color: 'var(--l-strength)', title: sg.name, sub: [SG_KIND[sg.kind] || sg.kind, sg.asOf ? 'as of ' + sg.asOf : ''].filter(Boolean).join(' · '), mode: 'lifelines-sg' });
    const P = [this.noticeHTML()];
    P.push(`<div class="stat-line"><span class="pill status" style="--c:var(--l-strength)"><i></i>${esc(sg.status || 'status not stated')}</span></div>`);
    if (sg.what) P.push(`<p class="lead">${esc(sg.what)}</p>`);
    P.push(`<p class="note">It eases ${(sg.eases || []).length} link${(sg.eases || []).length === 1 ? '' : 's'}, lit on the map. A strengthener takes pressure off a link; it does not remove it from the worst case.</p>`);
    if (sg.limits) P.push(`<div class="sec"><h4>Limits</h4><p>${esc(sg.limits)}</p></div>`);
    const rel = (sg.rel || []).filter(r => app.layers.has(String(r).split(':')[0]) || [...app.layers.values()].some(L => false));
    if (rel.length) P.push(`<div class="chips wrap">${rel.map(r => `<button type="button" class="chip" data-rel="${esc(r)}">${esc(app.layers.get(String(r).split(':')[0]).meta.title)}</button>`).join('')}</div>`);
    P.push(sourcesHTML({ sources: g.sources || [] }, sg.src));
    P.push(`<div class="btnrow"><button type="button" class="btn primary" id="ll-clear">${icon('close')}Clear</button><button type="button" class="btn" id="ll-panel">${icon('link')}All lifelines</button></div>`);
    app.card.body.innerHTML = P.join('');
    this.wireCommon(app.card.body);
  }

  event(tid) {
    const app = this.app, g = this.graph, ev = g.stressTests.find(x => x.id === tid);
    if (!ev) return;
    this.clearStates();
    this.mode = 'event'; this.focus = null;
    this.repaintDim(); this.dimAll();
    for (const nid of ev.nodesHit || []) this.state(nid, { lit: true, dim: false });
    for (const eid of ev.edgesHit || []) this.state(eid, { lit: true, dim: false });
    app.card.open({ eyebrow: 'Lifelines · it happened', icon: 'history', color: 'var(--l-lifelines)', title: ev.event, sub: ev.when + ' · history, not a live status', mode: 'lifelines-ev' });
    const P = [this.noticeHTML()];
    for (const [k, t] of [['whatRan', 'What ran short'], ['whatHeld', 'What held'], ['recovery', 'Recovery']]) if (ev[k]) P.push(`<div class="sec"><h4>${t}</h4><p>${esc(ev[k])}</p></div>`);
    P.push(`<div class="sec"><h4>${icon('layers')}Lit on the map</h4><p class="note">${(ev.nodesHit || []).map(n => esc(g.nodes[n]?.name || n)).join(', ')}</p></div>`);
    P.push(sourcesHTML({ sources: g.sources || [] }, ev.src));
    P.push(`<div class="btnrow"><button type="button" class="btn primary" id="ll-clear">${icon('close')}Clear</button><button type="button" class="btn" id="ll-panel">${icon('link')}All lifelines</button></div>`);
    app.card.body.innerHTML = P.join('');
    this.wireCommon(app.card.body);
  }

  async chain(cid) {
    const app = this.app, g = await this.loadGraph(), ch = g.chains.find(c => c.id === cid);
    if (!ch) return;
    this.clearStates();
    this.mode = 'chain'; this.focus = null;
    this.repaintDim(); this.dimAll();
    const seq = [...ch.nodes, ...(ch.side || [])];
    const edgesFor = nid => ch.edges.filter(eid => { const e = g.edges.find(x => x.id === eid); return e && e.to === nid; });
    let i = -1;
    const isl = cid.includes('molokai') ? 'molokai' : cid.includes('lanai') ? 'lanai' : 'maui';
    const cp = seq.map(n => g.nodes[n]?.pos).filter(Boolean);
    if (cp.length > 1) { const xs = cp.map(p => p[0]), ys = cp.map(p => p[1]); app.map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: { ...app.pad(), top: 110, bottom: 60 }, maxZoom: 10, duration: app.motion(1100) }); }
    const events = g.stressTests.filter(t => (t.nodesHit || []).some(n => seq.includes(n)) && (t.islands || []).includes(isl)).slice(0, 4);
    const sgs = g.strengtheners.filter(s => (s.easesNodes || []).some(n => seq.includes(n)) || (s.eases || []).some(e => ch.edges.includes(e))).slice(0, 6);
    const render = () => {
      const nid = seq[i], n = g.nodes[nid];
      app.card.open({ eyebrow: 'Lifelines · guided chain', icon: 'link', color: 'var(--l-lifelines)', title: ch.title, sub: i < 0 ? `${seq.length} steps` : `Step ${i + 1} of ${seq.length}${i >= ch.nodes.length ? ' · the fuel side' : ''}`, mode: 'lifelines-chain' });
      const P = [this.noticeHTML()];
      P.push(`<ol class="chainlist">${seq.map((s, k) => `<li class="${k === i ? 'on' : k < i ? 'done' : ''}${k === ch.nodes.length ? ' side' : ''}"><button type="button" data-step="${k}">${icon(g.nodes[s]?.icon || 'dot')}${esc(g.nodes[s]?.name || s)}</button></li>`).join('')}</ol>`);
      if (n) {
        P.push(`<div class="sec"><h4>${esc(n.name)}</h4><p>${esc(n.summary || '')}</p><p class="note" style="margin-top:6px">Buffer: ${esc(n.buffer?.text || 'not published')}</p></div>`);
        const inc = edgesFor(nid).map(eid => g.edges.find(x => x.id === eid)).filter(Boolean);
        for (const e of inc) if (e.alt || e.altNote) P.push(`<div class="note ${e.eased ? 'mod' : ''}"><b>${e.eased ? 'Alternate' : 'Backup'}:</b> ${esc(e.alt || e.altNote)}</div>`);
      }
      if (i === seq.length - 1 || i < 0) {
        if (events.length) P.push(`<div class="sec"><h4>${icon('history')}It happened</h4><div class="chips wrap">${events.map(e => `<button type="button" class="chip" data-ev="${esc(e.id)}">${esc(e.event)} · ${esc(e.when)}</button>`).join('')}</div></div>`);
        if (sgs.length) P.push(`<div class="sec"><h4>${icon('star')}Where strength is being added</h4><div class="list">${sgs.map(s => `<button type="button" data-sg="${esc(s.id)}"><span class="sw" style="--c:var(--l-strength)">${icon('star')}</span><span><span class="t">${esc(s.name)}</span><span class="s">${esc(s.status || '')}</span></span><span class="d"></span></button>`).join('')}</div></div>`);
      }
      P.push(`<div class="btnrow"><button type="button" class="btn" id="ch-prev" ${i <= 0 ? 'disabled' : ''}>Back</button><button type="button" class="btn primary" id="ch-next">${i < seq.length - 1 ? (i < 0 ? 'Start' : 'Next') : 'Done'}</button><button type="button" class="btn" id="ll-panel">${icon('link')}All lifelines</button></div>`);
      app.card.body.innerHTML = P.join('');
      this.wireCommon(app.card.body);
      app.card.body.querySelector('#ch-next').onclick = () => { if (i < seq.length - 1) go(i + 1); else { this.clear(); this.panel(); } };
      app.card.body.querySelector('#ch-prev').onclick = () => go(i - 1);
      app.card.body.querySelectorAll('[data-step]').forEach(b => b.onclick = () => go(+b.dataset.step));
    };
    const go = k => {
      i = Math.max(-1, Math.min(seq.length - 1, k));
      this.dimAll();
      for (let j = 0; j <= i; j++) {
        this.state(seq[j], { lit: true, dim: false });
        for (const eid of edgesFor(seq[j])) this.state(eid, { lit: true, dim: false });
      }
      const n = g.nodes[seq[i]];
      this.setChips(n?.pos ? [{ type: 'Feature', properties: { k: 'sel', id: seq[i], r: 1.15 }, geometry: { type: 'Point', coordinates: n.pos } }] : []);
      render();
    };
    go(0);
    clearInterval(this._chainT);
  }

  // ---- the panel -------------------------------------------------------------------------------------------
  noticeHTML() {
    const url = this.meta?.officialAlerts?.url || MEMA;
    return `<div class="note alert">This is not an alert service and Akakū is not an agency. It shows public, dated facts about how supplies connect, when there is no emergency. <b>Official alerts:</b> <a href="${esc(url)}" target="_blank" rel="noopener">sign up at the County of Maui MEMA alerts page</a>.</div>`;
  }

  async panel() {
    const app = this.app, g = await this.loadGraph();
    if (!g) return;
    app.card.open({ eyebrow: 'Lifelines', icon: 'link', color: 'var(--l-lifelines)', title: 'What depends on what', sub: `${Object.keys(g.nodes).length} places and services · ${g.edges.length} links · as of ${g.asOf || ''}`, mode: 'lifelines' });
    const P = [this.noticeHTML()];
    P.push(`<p class="lead">Click any point to see what depends on it, hop by hop, with the stock on hand where a public source gives a figure. Click a strengthener to see which links it eases.</p>`);
    P.push(`<div class="sec"><h4>${icon('layers')}What flows</h4><div class="carries">${this.carries.map(c => `<button type="button" class="cchip tog2" data-carry="${esc(c)}" aria-pressed="${this.carriesOn.has(c)}" style="--c:${this.carryColor(c)}">${esc(this.carryLabel(c))}</button>`).join('')}</div>
      <div class="legend" style="grid-column:auto;margin-top:6px"><span><i class="dash"></i>Demand back to the supplier, and jobs and wages (dashed)</span><span><i class="ringk"></i>Hollow rings are diagram points, not locations</span><span>Flow lines, not routes</span></div></div>`);
    P.push(`<div class="sec"><h4>${icon('arrow')}Guided chains</h4><div class="btnrow">${g.chains.map(c => `<button type="button" class="btn" data-chain="${esc(c.id)}">${esc(c.id === 'chain-molokai' ? 'How goods reach Molokaʻi' : c.id === 'chain-lanai' ? 'How goods reach Lānaʻi' : 'Maui: fuel → power → water')}</button>`).join('')}</div></div>`);
    const kinds = new Map();
    for (const s of g.strengtheners) { const k = SG_KIND[s.kind] || 'Other'; if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(s); }
    P.push(`<div class="sec"><h4>${icon('star')}Where strength is being added</h4>${[...kinds.entries()].map(([k, list]) => `<details class="xcard"><summary>${esc(k)} <small>${list.length}</small></summary><div class="list">${list.map(s => `<button type="button" data-sg="${esc(s.id)}"><span class="sw" style="--c:var(--l-strength)">${icon('star')}</span><span><span class="t">${esc(s.name)}</span><span class="s">${esc(s.status || '')}</span></span><span class="d"></span></button>`).join('')}</div></details>`).join('')}</div>`);
    P.push(`<div class="sec"><h4>${icon('history')}It happened</h4><div class="list">${g.stressTests.map(t => `<button type="button" data-ev="${esc(t.id)}"><span class="sw">${icon('history')}</span><span><span class="t">${esc(t.event)}</span><span class="s">${esc(t.when)}</span></span><span class="d"></span></button>`).join('')}</div></div>`);
    if (g.howToRead?.cascade) P.push(`<details class="xcard"><summary>How the cascade is counted</summary><p>${esc(g.howToRead.cascade)}</p></details>`);
    app.card.body.innerHTML = P.join('');
    this.wireCommon(app.card.body);
  }

  wireCommon(root) {
    const app = this.app;
    root.querySelectorAll('[data-node]').forEach(b => b.onclick = () => this.cascade(b.dataset.node, { fly: true }));
    root.querySelectorAll('[data-sg]').forEach(b => b.onclick = () => this.strength(b.dataset.sg));
    root.querySelectorAll('[data-ev]').forEach(b => b.onclick = e => { e.stopPropagation(); this.event(b.dataset.ev); });
    root.querySelectorAll('[data-chain]').forEach(b => b.onclick = () => this.chain(b.dataset.chain));
    root.querySelectorAll('[data-carry]').forEach(b => b.onclick = () => {
      const c = b.dataset.carry;
      if (this.carriesOn.has(c)) this.carriesOn.delete(c); else this.carriesOn.add(c);
      if (!this.carriesOn.size) this.carriesOn = new Set(this.carries);
      root.querySelectorAll('[data-carry]').forEach(x => x.setAttribute('aria-pressed', String(this.carriesOn.has(x.dataset.carry))));
      app.refreshLayer('lifelines');
      if (this.mode === 'cascade' && this.focus) this.cascade(this.focus);
    });
    root.querySelectorAll('[data-rel]').forEach(b => b.onclick = async () => {
      const r = b.dataset.rel, lid = r.split(':')[0];
      if (!app.layers.get(lid).on) await app.setLayer(lid, true);
      if (r.includes(':')) { const f = await app.getFeature(lid, r) || await app.getFeature(lid, r.split(':')[1]); if (f) { app.zoomToFeature(f, true); app.card.feature(lid, f.properties.id); } }
    });
    const home = () => { this.clear(); this.panel(); app.map.fitBounds([[VIEW[0], VIEW[1]], [VIEW[2], VIEW[3]]], { padding: app.pad(), duration: app.motion(1100) }); };
    root.querySelector('#ll-clear')?.addEventListener('click', home);
    root.querySelector('#ll-panel')?.addEventListener('click', home);
    root.querySelector('#ll-link')?.addEventListener('click', () => app.copyLink());
  }

  /** For Ask: what depends on a node. */
  async downstreamOf(q) {
    const g = await this.loadGraph();
    if (!g) return { error: 'no lifelines data' };
    const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯʻ]/g, '').toLowerCase();
    const id = g.nodes[q] ? q : Object.keys(g.nodes).find(k => fold(g.nodes[k].name).includes(fold(q)));
    if (!id) return { error: 'no node matches ' + q, nodes: Object.entries(g.nodes).map(([k, n]) => `${k}: ${n.name}`).slice(0, 60) };
    const n = g.nodes[id];
    return { id, name: n.name, buffer: n.buffer?.text, downstreamCount: n.downstreamCount, strainedCount: n.strainedCount, asOf: n.asOf,
      note: 'Worst case on the mapped links; alternates and backup power are not counted. Not an alert service.',
      downstream: (g.downstream[id] || []).map(d => ({ name: g.nodes[d.id]?.name, hop: d.hop, state: d.state, loses: d.lost, buffer: g.nodes[d.id]?.buffer?.status })) };
  }
}
