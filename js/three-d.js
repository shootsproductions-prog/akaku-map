// 3D: terrain (exaggeration 1.3), sky and fog, extruded buildings by type and generic trees.
// The buildings and trees are an approximation of what is there today: footprints and generic heights for
// buildings, and modeled tree positions from land cover (docs/trees.md). Both are drawn as fill-extrusions so
// they sit on the terrain and hide behind hills like everything else.
// The sea floor: in 3D the terrain comes from the bathymetry pack (land identical to the base pack, the sea floor
// as negative elevations), shaded by its own hillshade, with a semi-transparent sea surface drawn at sea level by a
// small WebGL layer, so the islands stand on their real undersea slopes. 2D keeps the light land-only pack and the
// depth-band polygons. Approximate, not for navigation.
// Budget: trees are a density-capped sample of the view (the tree files are shuffled, so the first N inside the
// view are an even sample). The cap adapts to the frame rate and starts lower on a weak GPU.
import { tok } from './style.js';
import { isDay } from './layers.js';
import { ISLANDS } from './geo.js';

const BTYPES = ['home', 'apartment', 'hotel', 'commercial', 'industrial', 'civic', 'farm', 'other'];
const BTOK = { home: '--m-b-home', apartment: '--m-b-apt', hotel: '--m-b-hotel', commercial: '--m-b-com', industrial: '--m-b-ind', civic: '--m-b-civ', farm: '--m-b-farm', other: '--m-b-other' };

export class ThreeD {
  constructor(app) {
    this.app = app;
    this.on = false;
    this.bIndex = undefined;
    this.bLoaded = new Set();
    this.treeIndexUrl = null;
    this.budget = app.weakGPU ? 2500 : 9000;
    this.maxBudget = app.weakGPU ? 5000 : 16000;
    this.fps = null;   // unknown until the first measurement while the map moves
    this.treeTimer = null;
    this.frames = [];
  }

  defs() {
    return [
      { id: 'b3d', type: 'fill-extrusion', source: 'b3d', slot: '3d', minzoom: 12.5,
        paintFn: P => ({
          'fill-extrusion-color': ['match', ['get', 't'], ...BTYPES.flatMap(t => [t, tok(P, BTOK[t])]), tok(P, '--m-b-other')],
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13.5, ['to-number', ['get', 'h'], 4]],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.92, 'fill-extrusion-vertical-gradient': true }) },
      { id: 't3d', type: 'fill-extrusion', source: 't3d', slot: '3d', minzoom: 13,
        paintFn: P => ({
          'fill-extrusion-color': ['match', ['get', 'c'], 0, tok(P, '--m-t-1'), 1, tok(P, '--m-t-2'), 2, tok(P, '--m-t-5'), 3, tok(P, '--m-t-3'), 4, tok(P, '--m-t-4'), 5, tok(P, '--m-t-6'), tok(P, '--m-t-1')],
          'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'b'],
          'fill-extrusion-opacity': 0.95, 'fill-extrusion-vertical-gradient': true }) },
    ];
  }

  async init() {
    const base = this.app.manifest.base;
    try { const r = await fetch(base + this.app.baseFile('buildings')); this.bIndex = r.ok ? await r.json() : null; } catch { this.bIndex = null; }
    const tf = this.app.baseFile('trees');
    if (this.app.manifest.baseFiles?.trees) this.treeIndexUrl = base + tf;
    else try { const r = await fetch(base + tf, { method: 'HEAD' }); this.treeIndexUrl = r.ok ? base + tf : null; } catch { this.treeIndexUrl = null; }
  }

  /** Sea floor sources, its hillshade and the sea surface (once). Returns true when the bathymetry pack is there. */
  ensureSea() {
    if (!this._seaP) this._seaP = this.loadSea();
    return this._seaP;
  }
  async loadSea() {
    const app = this.app, map = app.map, pk = app.bathyPack;
    if (this.seaOk !== undefined) return this.seaOk;
    if (!pk) return (this.seaOk = false);
    try {
      app.status('Loading the sea floor…');
      await pk.prefetch((d, n) => app.status(`Loading the sea floor… ${d} of ${n}`));
      pk.setFallbackDepth(-4200);
      const t = { type: 'raster-dem', tiles: ['pack://bathy/{z}/{x}/{y}'], tileSize: 256, encoding: 'terrarium',
        minzoom: pk.minzoom, maxzoom: pk.maxzoom, bounds: pk.bounds, attribution: 'Sea floor: HMRG/SOEST, GEBCO' };
      map.addSource('bathy-dem', { ...t });
      map.addSource('bathy-shade', { ...t });
      const before = map.getLayer('shore') ? 'shore' : 'slot-polygons';
      const hs = { id: 'hillshade-sea', type: 'hillshade', source: 'bathy-shade', layout: { visibility: 'none' },
        paintFn: P => ({ 'hillshade-shadow-color': tok(P, '--m-hill-shadow'), 'hillshade-highlight-color': tok(P, '--m-hill-light'),
          'hillshade-accent-color': tok(P, '--m-hill-accent'), 'hillshade-exaggeration': isDay(P) ? 0.34 : 0.3, 'hillshade-illumination-direction': 315 }) };
      map.addLayer({ id: hs.id, type: hs.type, source: hs.source, layout: hs.layout, paint: hs.paintFn(app.P) }, before);
      app.defsById.set(hs.id, hs);
      map.addLayer(seaSurface(app), map.getLayer('slot-points') ? 'slot-points' : undefined);
      map.setLayoutProperty('sea-surface', 'visibility', 'none');
      this.seaOk = true;
    } catch (e) { console.warn('sea floor', e.message); this.seaOk = false; }
    app.status('');
    return this.seaOk;
  }

  applySea() {
    const map = this.app.map;
    map.setTerrain({ source: 'bathy-dem', exaggeration: 1.3 });
    map.setLayoutProperty('hillshade-sea', 'visibility', 'visible');
    map.setLayoutProperty('sea-surface', 'visibility', 'visible');
    if (map.getLayer('hillshade')) map.setLayoutProperty('hillshade', 'visibility', 'none');
    // the shaded sea floor replaces the 2D depth bands
    if (map.getLayer('ocean-depth::fill')) map.setLayoutProperty('ocean-depth::fill', 'visibility', 'none');
  }

  async set(on) {
    const map = this.app.map;
    this.on = on;
    if (on) {
      if (this.bIndex === undefined) await this.init();
      if (!this.on) return;
      // Tilt at once on the land terrain (already loaded for the hillshade); the 25 MB sea-floor pack loads in the
      // background and takes over when it is in (the button used to do nothing visible until all of it arrived).
      if (this.seaOk) this.applySea();
      else {
        if (this.app.hasTerrain) map.setTerrain({ source: 'terrain', exaggeration: 1.3 });
        if (this.seaOk === undefined) this.ensureSea().then(ok => { if (ok && this.on) this.applySea(); });
      }
      map.setSky(this.app.sky());
      this.app.ensureDefs(this.defs());
      for (const d of this.defs()) map.setLayoutProperty(d.id, 'visibility', 'visible');
      const pitch = map.getPitch() < 30 ? 62 : map.getPitch();
      const opts = { pitch, bearing: map.getBearing() || -18, duration: this.app.motion(1400) };
      if (map.getZoom() < 10.5) opts.zoom = Math.max(map.getZoom(), 10.2);
      map.easeTo(opts);
      this.loadVisibleBuildings();
      this.scheduleTrees();
      this.startFps();
    } else {
      map.setTerrain(null);
      for (const id of ['hillshade-sea', 'sea-surface']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
      if (map.getLayer('hillshade')) map.setLayoutProperty('hillshade', 'visibility', 'visible');
      if (map.getLayer('ocean-depth::fill')) map.setLayoutProperty('ocean-depth::fill', 'visibility', this.app.layers.get('ocean-depth')?.on ? 'visible' : 'none');
      for (const d of this.defs()) if (map.getLayer(d.id)) map.setLayoutProperty(d.id, 'visibility', 'none');
      map.easeTo({ pitch: 0, bearing: 0, duration: this.app.motion(900) });
      this.stopFps();
    }
  }

  onMove() {
    if (!this.on) return;
    this.loadVisibleBuildings();
    this.scheduleTrees();
  }

  async loadVisibleBuildings() {
    const map = this.app.map;
    if (!this.bIndex || map.getZoom() < 12) return;
    const b = map.getBounds();
    const v = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    for (const [isl, info] of Object.entries(this.bIndex.files || {})) {
      if (this.bLoaded.has(isl)) continue;
      const ib = ISLANDS[isl]?.bounds;
      if (ib && (ib[2] < v[0] || ib[0] > v[2] || ib[3] < v[1] || ib[1] > v[3])) continue;
      this.bLoaded.add(isl);
      this.app.status(`Loading ${ISLANDS[isl]?.name || isl} buildings…`);
      try {
        const r = await fetch(this.app.manifest.base + info.file);
        const gj = await r.json();
        this.bData = this.bData || { type: 'FeatureCollection', features: [] };
        this.bData.features.push(...gj.features);
        map.getSource('b3d').setData(this.bData);
      } catch (e) { this.bLoaded.delete(isl); }
      this.app.status('');
    }
  }

  scheduleTrees() {
    clearTimeout(this.treeTimer);
    this.treeTimer = setTimeout(() => this.updateTrees(), 220);
  }

  async updateTrees() {
    const map = this.app.map;
    if (!this.on || !this.treeIndexUrl) return;
    const z = map.getZoom();
    if (z < 13) { map.getSource('t3d')?.setData({ type: 'FeatureCollection', features: [] }); return; }
    const b = map.getBounds();
    // with a tilted camera the far edge of the view is far away: keep trees to the nearer part
    const pitch = map.getPitch();
    let v = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    if (pitch > 45) {
      const c = map.getCenter(), sx = (v[2] - v[0]) * 0.36, sy = (v[3] - v[1]) * 0.36;
      v = [c.lng - sx, c.lat - sy, c.lng + sx, c.lat + sy];
    }
    const budget = Math.round(this.budget * (z < 14 ? 0.6 : 1));
    const gj = await this.app.ask('treeMesh', { base: this.app.manifest.base, indexUrl: this.treeIndexUrl, view: v, budget, zoom: z });
    if (!this.on) return;
    map.getSource('t3d')?.setData(gj);
  }

  startFps() {
    this.stopFps();
    let last = performance.now();
    this.moveMs = 0;
    const tick = t => {
      const dt = t - last; last = t;
      if (this.app.map.isMoving()) {
        this.frames.push(dt);
        this.moveMs += dt;
        if (this.frames.length > 90) this.frames.shift();
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    this.fpsCheck = setInterval(() => {
      // judge after 30 moving frames, or after 2.5 s of movement with at least 3 frames: a renderer at under 1 fps
      // never reached 30 frames, so the budget never adapted and the estimate stayed at its starting 60
      if (this.frames.length < 30 && !(this.frames.length >= 3 && this.moveMs >= 2500)) return;
      this.moveMs = 0;
      const avg = this.frames.reduce((a, b) => a + b, 0) / this.frames.length;
      this.fps = 1000 / avg;
      this.frames = [];
      const old = this.budget;
      if (this.fps < 28) this.budget = Math.max(800, Math.round(this.budget * 0.65));
      else if (this.fps > 52) this.budget = Math.min(this.maxBudget, Math.round(this.budget * 1.2));
      if (Math.abs(old - this.budget) > 200) this.scheduleTrees();
    }, 2500);
  }
  stopFps() { cancelAnimationFrame(this.raf); clearInterval(this.fpsCheck); }
}

// ---- the sea surface ----------------------------------------------------------------------------------------
// A flat, semi-transparent plane at sea level (0 m), drawn with MapLibre's 3D depth test so land above the sea
// hides it and the shaded sea floor shows through it. Vertices are kept near the camera centre (float32 safety).
const SEA_BOX = [-158.7, 19.5, -154.9, 22.3];
function seaSurface(app) {
  let prog, buf, aPos, uMvp, uCol, gl0;
  const mercX = lng => (lng + 180) / 360;
  const mercY = lat => { const s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  return {
    id: 'sea-surface', type: 'custom', renderingMode: '3d',
    onAdd(map, gl) {
      gl0 = gl;
      const vs = `attribute vec2 a_pos; uniform mat4 u_mvp; void main() { gl_Position = u_mvp * vec4(a_pos, 0.0, 1.0); }`;
      const fs = `precision mediump float; uniform vec4 u_col; void main() { gl_FragColor = vec4(u_col.rgb * u_col.a, u_col.a); }`;
      const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); return o; };
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(prog);
      aPos = gl.getAttribLocation(prog, 'a_pos'); uMvp = gl.getUniformLocation(prog, 'u_mvp'); uCol = gl.getUniformLocation(prog, 'u_col');
      buf = gl.createBuffer();
    },
    render(gl, matrix, opts) {
      const mvp = opts && opts.modelViewProjectionMatrix;
      if (!mvp || !prog) return;
      const map = app.map, ws = 512 * Math.pow(2, map.getZoom());
      const b = map.getBounds();
      const padX = (b.getEast() - b.getWest()) * 1.5 + 0.05, padY = (b.getNorth() - b.getSouth()) * 1.5 + 0.05;
      const x0 = Math.max(SEA_BOX[0], b.getWest() - padX), x1 = Math.min(SEA_BOX[2], b.getEast() + padX);
      const y0 = Math.max(SEA_BOX[1], b.getSouth() - padY), y1 = Math.min(SEA_BOX[3], b.getNorth() + padY);
      if (x0 >= x1 || y0 >= y1) return;
      const c = map.getCenter(), ox = mercX(c.lng) * ws, oy = mercY(c.lat) * ws;
      const P = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].flatMap(([x, y]) => [mercX(x) * ws - ox, mercY(y) * ws - oy]);
      // mvp × translate(ox, oy, 0), in float64 before it goes to the GPU
      const m = Array.from(mvp);
      for (let i = 0; i < 4; i++) m[12 + i] = mvp[i] * ox + mvp[4 + i] * oy + mvp[12 + i];
      const col = tok(app.P, '--m-sea-surface', '#0b3346');
      const day = isDay(app.P);
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(P), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(uMvp, false, new Float32Array(m));
      const rgb = hex(col);
      gl.uniform4f(uCol, rgb[0], rgb[1], rgb[2], day ? 0.55 : 0.66);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    onRemove() { try { gl0.deleteBuffer(buf); gl0.deleteProgram(prog); } catch { /* */ } },
  };
}
function hex(c) {
  c = String(c).trim();
  if (c.length === 4) c = '#' + [...c.slice(1)].map(x => x + x).join('');
  return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);
}
