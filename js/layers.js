// Layers: the manifest, how each kind of layer is drawn, and turning layers on and off.
// Code is written to the layer contract (docs/BRIEF.md): meta {id, group, title, geometry, file, icon, color,
// minZoom, modeled, ...} and features with {id, name, island, kind, summary, details, src, asOf, rel}.
// A layer this file has no special style for still draws well from its geometry, icon and colour token.
import { markerImage, hasIcon } from './icons.js';
import { tok, FONT } from './style.js';

export const GROUPS = [
  { id: 'places', title: 'Places', icon: 'pin' },
  { id: 'parks', title: 'Parks & history', icon: 'park' },
  { id: 'land', title: 'Land use & zoning', icon: 'zone' },
  { id: 'housing', title: 'Housing & vacation rentals', icon: 'house' },
  { id: 'develop', title: 'Development & Lahaina rebuild', icon: 'crane' },
  { id: 'traffic', title: 'Traffic', icon: 'heat' },
  { id: 'move', title: 'Getting around', icon: 'bus' },
  { id: 'ready', title: 'Be ready: evacuation & hazards', icon: 'shelter' },
  { id: 'lifelines', title: 'Lifelines', icon: 'link' },
  { id: 'energy', title: 'Energy & grid', icon: 'bolt' },
  { id: 'water', title: 'Water: Wai', icon: 'water' },
  { id: 'ocean', title: 'Ocean', icon: 'wave' },
  { id: 'eco', title: 'Ecosystems', icon: 'leaf' },
  { id: 'plantation', title: 'Plantation legacy', icon: 'mill' },
  { id: 'tracker', title: 'In the Tracker', icon: 'tracker' },
];
export const GROUP_BY_ID = Object.fromEntries(GROUPS.map(g => [g.id, g]));

/** Try each root in turn for layers/index.json. Returns {root, base, layers, sample, extras}. */
export async function loadManifest(roots) {
  for (const root of roots) {
    try {
      const r = await fetch(root + 'layers/index.json', { cache: 'no-cache' });
      if (!r.ok) continue;
      const m = await r.json();
      const layers = (m.layers || []).filter(x => x && x.id && x.group);
      return { root, layersDir: root + 'layers/', base: root + (m.base?.dir || 'base/'), layers, sample: !!m.sample,
               extras: m.extras || {}, built: m.built || null, baseFiles: m.base?.files || null,
               glyphs: m.glyphs || null, glyphFiles: m.glyphFiles || null, observed: m.observed ? root + m.observed : null };
    } catch (e) { /* next */ }
  }
  return null;
}

// ---- palettes ------------------------------------------------------------------------------------------
const isDay = P => (P['--bg'] || '').toLowerCase().startsWith('#e') || (P['--bg'] || '').toLowerCase().startsWith('#f');
const two = (night, day) => P => (isDay(P) ? day : night);

const CAT = {
  'land-zoning': { key: 'kind', label: 'Zoning category', items: [
    ['residential', 'Residential', two('#e8c46a', '#b88a14')], ['apartment', 'Apartment', two('#ff9f5a', '#c25f12')],
    ['commercial', 'Commercial', two('#ff7fb8', '#b8357a')], ['resort', 'Resort & hotel', two('#ff6b6b', '#c23434')],
    ['industrial', 'Industrial', two('#a3afc2', '#55606f')], ['agriculture', 'Agriculture', two('#9bd46a', '#4f8a1e')],
    ['rural', 'Rural', two('#d1d98a', '#8a8f2a')], ['park', 'Park', two('#4fd18c', '#1f8a4c')],
    ['public', 'Public & quasi-public', two('#6fb8ff', '#1f63b8')], ['interim', 'Interim', two('#b9a6d9', '#6f5aa0')],
    ['project-district', 'Project district', two('#d79bff', '#8a3fc4')], ['historic', 'Historic district', two('#e7b77a', '#9a6626')],
    ['airport', 'Airport', two('#c9d3df', '#55636f')]], other: two('#8d97a3', '#8d97a3') },
  'land-state-districts': { key: 'kind', label: 'State land use district', items: [
    ['urban', 'Urban', two('#ff9f6b', '#c2571c')], ['agricultural', 'Agricultural', two('#b8d66a', '#5f8a1e')],
    ['rural', 'Rural', two('#e2cf7a', '#9a7f14')], ['conservation', 'Conservation', two('#4fc98a', '#1f8a4c')]], other: two('#8d97a3', '#8d97a3') },
  'ready-flood': { key: 'kind', label: 'FEMA flood zone', items: [
    ['floodway', 'Floodway', two('#2f6bff', '#123fb8')], ['flood_1pct', '1% annual chance (100-year)', two('#5b95ff', '#2a55c4')],
    ['coastal_1pct', 'Coastal 1% with waves', two('#3ec1e0', '#0a7f9e')], ['flood_0_2pct', '0.2% annual chance (500-year)', two('#9fc0ff', '#6a8fd9')]],
    other: two('#7fa6d9', '#7fa6d9') },
  'ready-wildfire-risk': { key: 'kind', label: 'Community wildfire risk', items: [
    ['fire_risk_high', 'High', two('#ff4d3a', '#c2261a')], ['fire_risk_medium', 'Medium', two('#ff9f40', '#c26a0a')],
    ['fire_risk_low', 'Low', two('#ffd86b', '#a88a14')]], other: two('#999', '#999') },
  'ready-lava': { key: 'zone', label: 'Volcanic hazard zone (1 is highest)', num: true, items: [
    [1, 'Zone 1', two('#ff5a2a', '#c2380a')], [2, 'Zone 2', two('#ff8a3d', '#c25a12')],
    [3, 'Zone 3', two('#ffb661', '#b8761a')], [4, 'Zone 4', two('#ffd99a', '#a8843a')]], other: two('#ccc', '#999') },
  'energy-plants': { key: 'kind', label: 'Kind', items: [
    ['oil', 'Oil / diesel', two('#ff8a5c', '#c24a1c')], ['wind', 'Wind', two('#9fe8ff', '#1f7fa8')],
    ['solar', 'Solar', two('#ffe14d', '#9a7a00')], ['solar-storage', 'Solar + battery', two('#ffcf3a', '#8a6400')],
    ['solar-commercial', 'Solar (business)', two('#fff08a', '#a89000')]], other: two('#ffe14d', '#9a7a00') },
  'energy-pipeline': { key: 'kind', label: 'Kind', items: [
    ['solar-storage', 'Solar + battery', two('#ffcf3a', '#8a6400')], ['storage', 'Battery', two('#7ef0b0', '#138a52')],
    ['wind', 'Wind', two('#9fe8ff', '#1f7fa8')], ['biofuel', 'Biofuel', two('#c5e07a', '#5f8a1e')]], other: two('#ffc04d', '#a86a00') },
  'water-cesspools': { key: 'kind', label: 'Cesspool priority (State)', items: [
    ['cesspool-high', 'High priority', two('#ff6b4a', '#c2301c')], ['cesspool-medium', 'Medium', two('#ffad4a', '#b8620a')],
    ['cesspool-low', 'Low', two('#ffe08a', '#9a7a00')]], other: two('#999', '#999') },
  'water-streams': { key: 'kind', label: 'Stream', items: [
    ['stream-perennial', 'Flows all year', two('#4fb0ff', '#0a5fb8')], ['stream-non-perennial', 'Flows part of the year', two('#2f6a9a', '#7fa8cc')]], other: two('#4fb0ff', '#0a5fb8') },
  'tracker-issues': { key: 'status', label: 'Issue', items: [
    ['active', 'Active', two('#a7b4ff', '#3a49c4')], ['quiet', 'Quiet (no new facts lately)', two('#6f7aa8', '#8a93c4')], ['resolved', 'Resolved', two('#7ef0b0', '#138a52')]], other: two('#a7b4ff', '#3a49c4') },
  'ocean-reefs': { key: 'cls', label: 'Sea floor cover (NOAA, as of 2007)', items: [
    ['coral', 'Coral', two('#ff8fa3', '#c2405a')], ['pavement', 'Pavement', two('#d9c38a', '#8a7430')],
    ['hardbottom', 'Rock & rubble', two('#9fb4c8', '#4f6478')], ['sand', 'Sand', two('#f2e2b0', '#a8945a')]], other: two('#9fb4c8', '#4f6478') },
  'ocean-cables': { key: 'kind', label: 'Cable', items: [
    ['interisland', 'Interisland, in service', two('#5fe0ff', '#0a7fa8')], ['interisland-planned', 'Interisland, planned', two('#9fefff', '#3a9fc4')],
    ['pacific', 'Trans-Pacific, in service', two('#b49cff', '#5a3fb8')], ['pacific-planned', 'Trans-Pacific, planned', two('#d6c8ff', '#8a74d6')],
    // a muted sand, outside the energy yellows (--l-energy-plants / --l-energy-schematic): a yellow line at sea
    // read as a real undersea power cable, and none exists
    ['power-proposal', 'Power cable, proposal only', two('#d9cf9a', '#7a7350')]], other: two('#5fe0ff', '#0a7fa8') },
  'ocean-ferries': { key: 'status', label: 'Ferry', items: [
    ['current', 'Running now', two('#7aa8ff', '#3557c4')], ['planned', 'Planned', two('#5fe0c8', '#0a7f6e')], ['historic', 'No longer runs', two('#8d97a3', '#7d8792')]], other: two('#7aa8ff', '#3557c4') },
  'ocean-water-classes': { key: 'cls', label: 'State water class', items: [
    ['AA', 'Class AA (kept as natural as possible)', two('#5fe0ff', '#0a7fa8')], ['A', 'Class A (recreation and wildlife)', two('#a3d9ff', '#3f7fb8')]], other: two('#a3d9ff', '#3f7fb8') },
  'ocean-protected': { key: 'kind', label: 'Protected water', items: [
    ['mlcd', 'Marine Life Conservation District', two('#4fe0a0', '#138a52')], ['fma', 'Fisheries Management Area', two('#5fc7e0', '#0a7f9e')],
    ['cbsfa', 'Community-based fishing area', two('#ffd166', '#a88200')], ['reserve', 'Reserve', two('#e0ad72', '#9a6420')],
    ['nar', 'Natural Area Reserve (marine)', two('#48c9a0', '#138a68')], ['lay-net-prohibited', 'Lay nets prohibited', two('#ff9f6b', '#c25a1c')],
    ['brfa-historic', 'Former bottomfish area (open now)', two('#8d97a3', '#7d8792')]], other: two('#4fe0a0', '#138a52') },
  'ocean-water-quality': { key: 'kind', label: 'Sampling', items: [
    ['wq-hui', 'Hui O Ka Wai Ola (community)', two('#66e0d5', '#0d7f78')], ['wq-doh', 'State beach monitoring', two('#a3b8ff', '#3653b8')],
    ['wastewater-disposal', 'Wastewater disposal (area)', two('#b09cff', '#6b4fc4')]], other: two('#66e0d5', '#0d7f78') },
  'ocean-sites': { key: 'kind', label: 'Site', items: [
    ['dive-snorkel', 'Dive & snorkel (day-use moorings)', two('#5fe0ff', '#0a7fa8')], ['bodysurf', 'Bodysurfing (1987 list)', two('#ffd166', '#a88200')]], other: two('#5fe0ff', '#0a7fa8') },
  'ocean-loko-ia': { key: 'status', label: 'Fishpond', items: [
    ['active-restored', 'Restored and in use', two('#4fe0a0', '#138a52')], ['restoration', 'Being restored', two('#ffd166', '#a88200')],
    ['protected', 'Protected', two('#c7a6ff', '#6b4fc4')], ['named', 'Named on USGS maps (condition not checked)', two('#8fd3ff', '#1f6fa8')]], other: two('#8fd3ff', '#1f6fa8') },
  'eco-native-cover': { key: 'kind', label: 'Native cover (CAH 2017)', items: [
    ['native-forest', 'Native forest', two('#3fd17a', '#1d7a40')], ['native-shrub', 'Native shrubland, grassland, bogs & cliffs', two('#a8d672', '#5a8a1e')],
    ['mixed', 'Mixed native and non-native', two('#6fb89a', '#3f7a62')]], other: two('#3fd17a', '#1d7a40') },
  'eco-nonnative-grass': { key: 'kind', label: 'Non-native grass & shrub', items: [
    ['dry', 'Dry', two('#e8b45a', '#a8701a')], ['mesic', 'Mesic', two('#d9d06a', '#8a8420')], ['wet', 'Wet', two('#9fc26a', '#5f7f2a')]], other: two('#e8b45a', '#a8701a') },
  'eco-wetlands': { key: 'kind', label: 'Wetland (NWI)', items: [
    ['forested', 'Forested or shrub, incl. upland bogs', two('#3fbf9a', '#1a7a60')], ['marsh', 'Marsh', two('#7fd3b0', '#2a8a66')],
    ['estuarine', 'Coastal (estuarine)', two('#5fc7e0', '#0a7f9e')], ['lake', 'Lake or reservoir', two('#4f9dff', '#1f55b8')], ['pond', 'Pond', two('#6fc2ff', '#1f6fa8')]], other: two('#3fbf9a', '#1a7a60') },
  'eco-critical-habitat': { key: 'kind', label: 'Critical habitat', items: [
    ['plants-ecosystem', 'Plants and ecosystems (2016 rule)', two('#8fe36b', '#3f8a1a')], ['insects', 'Insects (moth, picture-wing flies)', two('#ffb15c', '#b8620a')],
    ['snails', 'Snails', two('#e6c08a', '#8a6430')]], other: two('#8fe36b', '#3f8a1a') },
  'energy-fuel-prices': { key: 'kind', label: 'Kind of price', items: [
    ['published', 'Published average (solid)', P => tok(P, '--l-energy-fuel')], ['reported', 'Reported in the news (outlined)', P => tok(P, '--l-energy-fuel')],
    ['observed', 'Observed by Akakū staff (camera)', P => tok(P, '--accent')]], other: P => tok(P, '--l-energy-fuel') },
  'move-ev': { key: 'kind', label: 'Charger', items: [
    ['dc_fast', 'DC fast', two('#4ff0d8', '#0a8a7a')], ['level2', 'Level 2', two('#8fd3ff', '#1f6fa8')]], other: two('#4ff0d8', '#0a8a7a') },
};

const RAMP = {
  'housing-vr-share': { key: 'vr_share', label: 'Share of homes in vacation-rental, time-share or hotel tax classes',
    stops: [[0, two('#2a1a2a', '#f6e3ea')], [0.05, two('#5a2448', '#f0bcd0')], [0.2, two('#a3305f', '#e07aa0')],
            [0.5, two('#ff5f8f', '#c22f63')], [0.8, two('#ffc2d6', '#6e0f33')]], fmt: v => Math.round(v * 100) + '%' },
  'ocean-depth': { key: 'minDepthM', label: 'Depth, approximate, not for navigation',
    stops: [[0, two('#13405a', '#e8f6f5')], [20, two('#10364c', '#dcf0f1')], [50, two('#0e2d40', '#d3e9ee')], [100, two('#0c2535', '#cde3ec')],
            [200, two('#0a1f2c', '#c8dde8')], [500, two('#081925', '#c6d9e5')], [1000, two('#07141e', '#c7d8e3')], [2000, two('#060f18', '#c9d9e3')]],
    fmt: v => v.toLocaleString('en-US') + ' m', step: true },
  'housing-complexes': { key: 'vr_share', label: 'Share of units in visitor classes',
    stops: [[0, two('#6fb8ff', '#1f63b8')], [0.5, two('#ff8fb1', '#c22f63')], [1, two('#ffe0ea', '#6e0f33')]], fmt: v => Math.round(v * 100) + '%' },
};

const SIZE_BY = { 'energy-plants': 'capacityMW', 'energy-pipeline': 'capacityMW', 'housing-complexes': 'units' };

const KIND_ICON = {
  energy: { oil: 'oil', wind: 'wind', solar: 'sun', 'solar-storage': 'sun', 'solar-commercial': 'sun', storage: 'battery', battery: 'battery', biofuel: 'leaf', hydro: 'water' },
  move: { dc_fast: 'plug' },
  housing: { hotel: 'hotel', timeshare: 'condo', 'condo-hotel': 'hotel', hostel: 'house' },
  ocean: { 'whale-watch-harbor': 'boat', 'whale-season': 'whale', 'dive-snorkel': 'dive', bodysurf: 'wave', 'wq-hui': 'water', 'wq-doh': 'water', 'wastewater-disposal': 'water', bank: 'wave', islet: 'island', channel: 'wave' },
  eco: { lfa: 'bug', miconia: 'leaf', coqui: 'frog', crb: 'bug' },
};

export function layerColor(meta, P) {
  const c = meta.color && P[meta.color];
  if (c) return c;
  return tok(P, '--g-' + meta.group, '#9aa');
}

function catExpr(spec, P, fallback) {
  const ex = ['match', spec.num ? ['to-number', ['get', spec.key]] : ['to-string', ['get', spec.key]]];
  for (const [v, , c] of spec.items) ex.push(v, c(P));
  ex.push(spec.other ? spec.other(P) : fallback);
  return ex;
}
function rampExpr(spec, P) {
  const ex = ['interpolate', ['linear'], ['to-number', ['get', spec.key], 0]];
  for (const [v, c] of spec.stops) ex.push(v, c(P));
  return ex;
}

// ---- meta-driven styling (hints other agents put in the metas) ----------------------------------------
// meta.style = {property, stops, type:'sequential', nullMeans}  -> ramp on that property, nulls hatched
// meta.style = {color: field, size: field, values: {v: label}}   -> categories on that field, size by field
// meta.palette = {kind: {light, dark}}                             -> categories on `kind` (or `category`)
// features with color / colorDark                                  -> their own colours (bus routes, Wai lines)
// meta.statusLabels / kinds / topicLabels                          -> legend words for categories
// otherwise a layer whose features have 2-10 kinds gets distinct hues per kind (found after loading).
const AUTO = {
  night: ['#ffb15c', '#6fd3ff', '#ff7fb0', '#9be27a', '#c7a6ff', '#ffe066', '#5fe0c8', '#ff8a6b', '#a3b8ff', '#e6c08a', '#7ef0b0', '#f2a0ff'],
  day: ['#b8620a', '#126fa8', '#b82f6a', '#3f7f16', '#6b4fc4', '#8a7400', '#0a7f6e', '#b8401c', '#3653b8', '#8a6430', '#138a52', '#9a2fa8'],
};

function hexToRgb(h) {
  h = String(h).trim();
  if (h.startsWith('#')) {
    if (h.length === 4) h = '#' + [...h.slice(1)].map(c => c + c).join('');
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }
  const m = /rgba?\(([^)]+)\)/.exec(h);
  return m ? m[1].split(',').slice(0, 3).map(v => parseFloat(v)) : [128, 128, 128];
}
export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

export function catKey(meta) {
  if (CAT[meta.id]) return CAT[meta.id].key;
  if (meta.style?.color) return meta.style.color;
  if (meta.palette && !meta.palette.blueDeep) return 'kind';
  if (meta.statusLabels && !['water-connections'].includes(meta.id)) return 'status';
  return 'kind';
}
function labelFor(meta, key, v) {
  const L = (key === 'status' ? meta.statusLabels : null) || meta.style?.values || meta.kinds || meta.topicLabels || {};
  return L[v] || String(v).replace(/[_-]+/g, ' ').replace(/^\w/, c => c.toUpperCase());
}
function ownColours(meta) { return meta.id === 'move-bus-routes' || meta.id === 'water-lines'; }

/** Categories for a layer: fixed (CAT), from the meta's palette or labels, or found in the data (meta._cats). */
export function categories(meta, P) {
  const day = isDay(P);
  if (CAT[meta.id]) return { key: CAT[meta.id].key, num: CAT[meta.id].num, label: CAT[meta.id].label, items: CAT[meta.id].items.map(([v, l, c]) => ({ v, l, c: c(P) })) };
  if (ownColours(meta) || RAMP[meta.id] || meta.style?.property) return null;
  const key = catKey(meta);
  const pal = day ? AUTO.day : AUTO.night;
  if (meta.palette && key === 'kind') {
    return { key, items: Object.entries(meta.palette).map(([v, c]) => ({ v, l: labelFor(meta, key, v), c: day ? c.light : c.dark })) };
  }
  const vals = meta._cats;
  if (!vals || vals.length < 2 || vals.length > 12) return null;
  const known = meta.style?.values ? Object.keys(meta.style.values) : null;
  const order = known ? [...known, ...vals.map(x => x.v).filter(v => !known.includes(v))] : vals.map(x => x.v);
  return { key, items: order.filter(v => vals.some(x => x.v === v)).map((v, i) => ({ v, l: labelFor(meta, key, v), c: pal[i % pal.length] })) };
}

function seqStops(meta, P) {
  const st = meta.style.stops;
  const hi = layerColor(meta, P), lo = mix(hi, tok(P, '--m-land'), 0.82);
  return st.map((v, i) => [v, mix(lo, hi, i / (st.length - 1))]);
}

/** The colour expression a layer uses for its features. */
export function colorExpr(meta, P) {
  const c = layerColor(meta, P);
  if (RAMP[meta.id]) return rampExpr(RAMP[meta.id], P);
  if (meta.style?.property && Array.isArray(meta.style.stops)) {
    const ex = ['interpolate', ['linear'], ['to-number', ['get', meta.style.property], 0]];
    for (const [v, col] of seqStops(meta, P)) ex.push(v, col);
    return ex;
  }
  if (ownColours(meta)) {
    const k = isDay(P) ? 'color' : 'colorDark';
    return ['to-color', ['coalesce', ['get', k], ['get', 'color'], c], c];
  }
  const cats = categories(meta, P);
  if (cats) {
    const ex = ['match', cats.num ? ['to-number', ['get', cats.key], -1] : ['to-string', ['get', cats.key]]];
    for (const it of cats.items) ex.push(it.v, it.c);
    ex.push(c);
    return ex.length > 3 ? ex : c;
  }
  return c;
}

export function legendHTML(meta, P) {
  let html = '';
  if (meta.years && meta.years.length > 1) {
    const yl = meta.yearLabels || {};
    html += `<div class="legend years" role="group" aria-label="Year">${meta.years.map(y => `<button type="button" class="yr" data-year="${y}" aria-pressed="${String(meta._year ?? meta.years[0]) === String(y)}">${esc(yl[y] || y)}</button>`).join('')}</div>`;
  }
  const cats = categories(meta, P);
  if (cats) html += `<div class="legend">${cats.items.map(it => `<span><i style="--c:${it.c}"></i>${esc(it.l)}</span>`).join('')}</div>`;
  const ramp = RAMP[meta.id] ? RAMP[meta.id] : meta.style?.property && Array.isArray(meta.style.stops)
    ? { stops: seqStops(meta, P).map(([v, c]) => [v, () => c]), label: meta.style.label || human(meta.style.property), fmt: v => (v <= 1 ? Math.round(v * 100) + '%' : v) } : null;
  if (ramp && ramp.step) {
    html += `<div class="legend bands">${ramp.stops.map(([v, c], i) => `<span><i style="--c:${c(P)}"></i>${i < ramp.stops.length - 1 ? `${v.toLocaleString('en-US')}–${ramp.stops[i + 1][0].toLocaleString('en-US')}` : `${v.toLocaleString('en-US')}+`} m</span>`).join('')}</div>`;
  } else if (ramp) {
    const last = ramp.stops[ramp.stops.length - 1][0];
    const g = ramp.stops.map(([v, c]) => `${c(P)} ${Math.round(v / last * 100)}%`).join(',');
    html += `<div class="legend"><div class="ramp"><div style="background:linear-gradient(90deg,${g})"></div><span><em>${ramp.fmt(ramp.stops[0][0])}</em><em>${esc(ramp.label)}</em><em>${ramp.fmt(last)}+</em></span></div>${meta.style?.nullMeans || meta.id === 'housing-vr-share' ? `<span><i class="hatch"></i>${esc(meta.style?.nullMeans ? 'Not shown: ' + meta.style.nullMeans : 'Not shown (too few homes)')}</span>` : ''}</div>`;
  }
  // schematic layers say so while they are on (energy-schematic has no note, only schematicNote)
  const lnote = meta.note || meta.schematicNote;
  if (lnote) html += `<div class="legend"><span class="lnote">${esc(lnote)}</span></div>`;
  if (meta._seasonNote) html += `<div class="legend"><span class="lnote season">${esc(meta._seasonNote)}</span></div>`;
  return html;
}
const human = s => String(s || '').replace(/[_-]+/g, ' ').replace(/^\w/, c => c.toUpperCase());

export function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

const dashed = meta => /proposed|planned|shuttle/.test(meta.id) || (meta.id === 'move-ferry') || (meta.geometry === 'line' && meta.modeled);
// per-feature: planned, proposed or historic lines are dashed (ocean cables, ferries)
const LATER = ['planned', 'proposal', 'proposed', 'historic'];
const laterF = ['any', ['in', ['to-string', ['get', 'status']], ['literal', LATER]], ['in', ['to-string', ['get', 'kind']], ['literal', ['interisland-planned', 'pacific-planned', 'power-proposal', 'ferry-planned', 'ferry-historic']]]];
export function rgba(c, a) { const [r, g, b] = hexToRgb(c); return `rgba(${r},${g},${b},${a})`; }
/** month filter for layers whose features carry a season mask (sm, bit m-1); m is 0-11 */
export function seasonFilter(m) { return ['any', ['!', ['has', 'sm']], ['>', ['%', ['floor', ['/', ['to-number', ['get', 'sm'], 4095], 2 ** m]], 2], 0]]; }

/** Style defs for one layer: [{id, type, slot, filter?, minzoom?, layoutFn(P), paintFn(P), interactive}] */
export function layerDefs(meta, P, opts = {}) {
  const id = meta.id, src = 'L:' + id, mz = meta.minZoom || 0;
  const C = P2 => colorExpr(meta, P2);
  const hover = (a, b) => ['case', ['boolean', ['feature-state', 'hover'], false], a, b];
  const defs = [];
  const geom = meta.geometry;
  const nFeat = Object.values(meta.counts || {}).reduce((a, b) => a + (b || 0), 0);

  const yearF = meta.years && meta.years.length ? ['==', ['to-number', ['get', 'year'], 0], Number(meta._year ?? meta.years[0])] : null;
  const withYear = f => (yearF ? ['all', f, yearF] : f);
  if (id === 'ocean-depth') {
    defs.push({ id: id + '::fill', type: 'fill', source: src, slot: 'sea', interactive: true,
      paintFn: P2 => ({ 'fill-color': C(P2), 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0.96], 'fill-antialias': true, 'fill-outline-color': C(P2) }) });
    return defs;
  }
  if (id === 'ocean-iceage-coast') {
    const main = ['==', ['get', 'kind'], 'iceage-land'];
    defs.push({ id: id + '::fill', type: 'fill', source: src, slot: 'sea', interactive: true, filter: main,
      paintFn: P2 => ({ 'fill-color': layerColor(meta, P2), 'fill-opacity': hover(isDay(P2) ? 0.42 : 0.3, isDay(P2) ? 0.3 : 0.2) }) });
    defs.push({ id: id + '::glow', type: 'line', source: src, slot: 'sea', filter: main,
      paintFn: P2 => ({ 'line-color': layerColor(meta, P2), 'line-opacity': 0.45, 'line-blur': 6, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 5, 12, 12] }) });
    defs.push({ id: id + '::line', type: 'line', source: src, slot: 'sea', filter: main, layout: { 'line-join': 'round' },
      paintFn: P2 => ({ 'line-color': layerColor(meta, P2), 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.4, 12, 2.6], 'line-opacity': 0.95 }) });
    defs.push({ id: id + '::cmp', type: 'line', source: src, slot: 'sea', filter: ['!', main], interactive: true, layout: { 'line-join': 'round' },
      paintFn: P2 => ({ 'line-color': layerColor(meta, P2), 'line-width': 1, 'line-opacity': 0.55, 'line-dasharray': [2, 2] }) });
    return defs;
  }
  if (geom === 'heat') { // a sighting grid (whales): a soft glow plus invisible hit targets for the card
    defs.push({ id: id + '::heat', type: 'heatmap', source: src, slot: 'polygons',
      paintFn: P2 => {
        const c = layerColor(meta, P2);
        return { 'heatmap-weight': ['interpolate', ['linear'], ['ln', ['+', 1, ['to-number', ['get', 'weight'], 1]]], 0, 0.05, 5, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 7, 0.7, 11, 1.6],
          'heatmap-radius': ['interpolate', ['exponential', 2], ['zoom'], 7, 18, 10, 125, 13, 950],
          'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, rgba(c, 0), 0.15, rgba(c, 0.18), 0.45, rgba(c, 0.45), 0.8, rgba(c, 0.75), 1, rgba(mix(c, '#ffffff', 0.5), 0.9)],
          'heatmap-opacity': isDay(P2) ? 0.85 : 0.8 };
      } });
    defs.push({ id: id + '::hit', type: 'circle', source: src, slot: 'polygons', interactive: true,
      paintFn: () => ({ 'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 7, 4, 10, 30, 13, 240], 'circle-opacity': 0, 'circle-stroke-opacity': 0 }) });
    return defs;
  }
  if (geom === 'polygon') {
    const sub0 = ['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon']];
    const rampProp = RAMP[id]?.key || meta.style?.property || null;
    const hidden = rampProp ? ['any', ['to-boolean', ['get', 'suppressed']], ['!', ['has', rampProp]], ['==', ['get', rampProp], null]] : null;
    const sub = withYear(hidden ? ['all', sub0, ['!', hidden]] : sub0);
    if (hidden) {
      defs.push({ id: id + '::hatch', type: 'fill', source: src, slot: 'polygons', minzoom: mz, filter: withYear(['all', sub0, hidden]), interactive: true,
        paintFn: () => ({ 'fill-pattern': 'hatch', 'fill-opacity': 0.7 }) });
    }
    const fo = id === 'ready-evac-zones' ? [0.04, 0.16] : id === 'ready-tsunami-extreme' ? [0.1, 0.22] :
      (CAT[id] || RAMP[id] || meta.style?.property || meta.palette) ? [0.4, 0.56] : meta._cats ? [0.3, 0.46] : id === 'ready-fire2023' ? [0.2, 0.35] : [0.18, 0.32];
    defs.push({ id: id + '::fill', type: 'fill', source: src, slot: 'polygons', minzoom: mz, filter: sub, interactive: true,
      paintFn: P2 => ({ 'fill-color': C(P2), 'fill-opacity': hover(fo[1], fo[0]), 'fill-antialias': false }) });
    defs.push({ id: id + '::line', type: 'line', source: src, slot: 'polygons', minzoom: mz, filter: withYear(sub0),
      layout: { 'line-join': 'round' },
      paintFn: P2 => ({ 'line-color': C(P2), 'line-opacity': id === 'ready-evac-zones' ? 0.5 : 0.85,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 13, id === 'ready-evac-zones' ? 0.8 : 1.4, 16, 2.4],
        ...(id === 'ready-tsunami-extreme' ? { 'line-dasharray': [2, 1.5] } : {}) }) });
    if (id === 'ready-fire2023' || id === 'ready-tsunami' || id === 'parks-national') {
      defs.push({ id: id + '::glow', type: 'line', source: src, slot: 'polygons', minzoom: mz, filter: sub,
        paintFn: P2 => ({ 'line-color': C(P2), 'line-opacity': 0.5, 'line-blur': 6, 'line-width': 7 }) });
    }
    if (id === 'ready-evac-zones') {
      defs.push({ id: id + '::label', type: 'symbol', source: src, slot: 'points', minzoom: Math.max(12.5, mz), filter: sub,
        layoutFn: () => ({ 'text-field': ['coalesce', ['get', 'zone'], ['get', 'name']], 'text-font': FONT.semi, 'text-size': 11, 'text-letter-spacing': 0.06 }),
        paintFn: P2 => ({ 'text-color': C(P2), 'text-halo-color': tok(P2, '--m-halo'), 'text-halo-width': 1.4 }) });
    }
  } else if (geom === 'line' || geom === 'schematic') {
    const sub = withYear(['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'MultiLineString']]);
    // A schematic (energy-schematic) is drawn as a diagram, not as a heavy real line: dashed, a normal width and a
    // faint glow. Drawn solid, 1.8x wide with an 8 px glow and dense arrows, its West Maui curve read as an
    // undersea cable. The legend and the panel badge also say "schematic".
    const isSchem = geom === 'schematic';
    const strong = id === 'ready-ways-out';
    const widthK = strong ? 1.8 : isSchem ? 1.1 : id === 'parks-trails' ? 0.8 : 1;
    const W = k => ['interpolate', ['exponential', 1.4], ['zoom'], 8, 1.2 * k, 12, 2.6 * k, 16, 5.5 * k];
    const kindW = isSchem ? ['match', ['get', 'kind'], 'backbone', 1.3, 'feed-planned', 0.8, 1] : 1;
    const Wk = k => ['interpolate', ['exponential', 1.4], ['zoom'], 8, ['*', kindW, 1.2 * k], 12, ['*', kindW, 2.6 * k], 16, ['*', kindW, 5.5 * k]];
    const isCables = id === 'ocean-cables';
    const proposalF = ['==', ['get', 'kind'], 'power-proposal'];
    // ocean-cables: planned and proposal lines get no glow (a solid blurred band under the dashes made them read
    // as one continuous, built line)
    defs.push({ id: id + '::glow', type: 'line', source: src, slot: 'lines', minzoom: mz, filter: isCables ? ['all', sub, ['!', laterF]] : sub,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paintFn: P2 => ({ 'line-color': C(P2), 'line-opacity': isSchem ? (isDay(P2) ? 0.12 : 0.22) : isDay(P2) ? 0.18 : 0.35, 'line-blur': strong ? 8 : 4,
        'line-width': isSchem ? Wk(widthK * 4) : W(widthK * 3.5) }) });
    const planned = ['in', ['get', 'kind'], ['literal', ['feed-planned', 'planned', 'proposed']]];
    const perFeatureLater = geom === 'line' && /^ocean-(cables|ferries)$/.test(id);
    if (perFeatureLater) {
      defs.push({ id: id + '::later', type: 'line', source: src, slot: 'lines', minzoom: mz, interactive: true,
        filter: isCables ? ['all', sub, laterF, ['!', proposalF]] : ['all', sub, laterF],
        layout: { 'line-join': 'round' },
        paintFn: P2 => ({ 'line-color': C(P2), 'line-width': W(widthK * 0.85), 'line-opacity': hover(1, 0.8), 'line-dasharray': [2, 1.8] }) });
    }
    if (isCables) {
      // the never-built power cables: thin and dotted, with the words on the line itself
      defs.push({ id: id + '::proposal', type: 'line', source: src, slot: 'lines', minzoom: mz, interactive: true,
        filter: ['all', sub, proposalF], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paintFn: P2 => ({ 'line-color': C(P2), 'line-width': W(widthK * 0.6), 'line-opacity': hover(1, 0.85), 'line-dasharray': [0.6, 2.2] }) });
      defs.push({ id: id + '::proposal-label', type: 'symbol', source: src, slot: 'points', minzoom: Math.max(8, mz),
        filter: ['all', sub, proposalF],
        layoutFn: () => ({ 'symbol-placement': 'line', 'text-field': 'Proposal only, not built (PUC closed 2017)', 'text-font': FONT.semi, 'text-size': 11 }),
        paintFn: P2 => ({ 'text-color': C(P2), 'text-halo-color': tok(P2, '--m-halo'), 'text-halo-width': 1.4 }) });
    }
    defs.push({ id: id + '::line', type: 'line', source: src, slot: 'lines', minzoom: mz, interactive: true,
      filter: isSchem ? ['all', sub, ['!', planned]] : perFeatureLater ? ['all', sub, ['!', laterF]] : sub,
      layout: { 'line-cap': dashed(meta) || isSchem ? 'butt' : 'round', 'line-join': 'round' },
      paintFn: P2 => {
        const p = { 'line-color': C(P2), 'line-width': isSchem ? Wk(widthK) : W(widthK), 'line-opacity': hover(1, 0.92) };
        if (dashed(meta)) p['line-dasharray'] = [2, 1.6];
        if (isSchem) p['line-dasharray'] = [3, 2];
        if (id === 'parks-trails') p['line-dasharray'] = [2.4, 1.2];
        return p;
      } });
    if (isSchem) {
      // planned feeds are dotted, so planned and operating still look different now that both are broken lines
      defs.push({ id: id + '::planned', type: 'line', source: src, slot: 'lines', minzoom: mz, interactive: true,
        filter: ['all', sub, planned], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paintFn: P2 => ({ 'line-color': C(P2), 'line-width': Wk(widthK), 'line-opacity': hover(1, 0.85), 'line-dasharray': [0.3, 1.8] }) });
    }
    if (isSchem) {
      defs.push({ id: id + '::flow', type: 'symbol', source: src, slot: 'lines', minzoom: Math.max(mz, 8.5), filter: sub,
        layoutFn: () => ({ 'symbol-placement': 'line', 'symbol-spacing': 160, 'text-field': '→', 'text-font': FONT.semi,
          'text-size': ['interpolate', ['linear'], ['zoom'], 9, 12, 14, 18], 'text-keep-upright': false, 'text-allow-overlap': true }),
        paintFn: P2 => ({ 'text-color': tok(P2, '--m-halo'), 'text-opacity': 0.9 }) });
      const pt = ['==', ['geometry-type'], 'Point'];
      defs.push({ id: id + '::region', type: 'symbol', source: src, slot: 'points', minzoom: mz, filter: pt, interactive: true,
        layoutFn: () => ({ 'text-field': ['get', 'name'], 'text-font': FONT.dispB, 'text-transform': 'uppercase', 'text-letter-spacing': 0.14,
          'text-size': ['interpolate', ['linear'], ['zoom'], 8, 12, 12, 17], 'text-max-width': 9 }),
        paintFn: P2 => ({ 'text-color': C(P2), 'text-halo-color': tok(P2, '--m-halo'), 'text-halo-width': 2 }) });
    }
    if (id === 'water-rainfall') {
      defs.push({ id: id + '::label', type: 'symbol', source: src, slot: 'points', minzoom: Math.max(10, mz), filter: sub,
        layoutFn: () => ({ 'symbol-placement': 'line', 'text-field': ['concat', ['to-string', ['get', 'inches']], ' in'], 'text-font': FONT.med, 'text-size': 10.5, 'symbol-spacing': 260 }),
        paintFn: P2 => ({ 'text-color': C(P2), 'text-halo-color': tok(P2, '--m-halo'), 'text-halo-width': 1.4 }) });
    }
    if (id === 'ready-ways-out' || id === 'move-bus-routes' || id === 'parks-trails' || id === 'water-lines') {
      defs.push({ id: id + '::label', type: 'symbol', source: src, slot: 'points', minzoom: Math.max(11.5, mz), filter: sub,
        layoutFn: () => ({ 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': FONT.semi, 'text-size': 11, 'symbol-spacing': 400 }),
        paintFn: P2 => ({ 'text-color': C(P2), 'text-halo-color': tok(P2, '--m-halo'), 'text-halo-width': 1.6 }) });
    }
  }

  if (id === 'energy-fuel-prices') {
    const sub = ['==', ['geometry-type'], 'Point'];
    defs.push({ id: id + '::glow', type: 'circle', source: src, slot: 'points', filter: sub,
      paintFn: P2 => ({ 'circle-color': ['match', ['get', 'kind'], 'observed', tok(P2, '--accent'), layerColor(meta, P2)], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 9, 14, 16],
        'circle-blur': 1, 'circle-opacity': ['match', ['get', 'kind'], 'reported', 0.12, isDay(P2) ? 0.3 : 0.45] }) });
    const price = ['case', ['has', 'priceRegular'], ['concat', '$', ['number-format', ['to-number', ['get', 'priceRegular'], 0], { 'min-fraction-digits': 2, 'max-fraction-digits': 3 }]], ''];
    defs.push({ id: id + '::pin', type: 'symbol', source: src, slot: 'points', filter: sub, interactive: true,
      layoutFn: () => ({ 'icon-image': ['match', ['get', 'kind'], 'reported', `fuel:${id}:reported`, 'observed', `fuel:${id}:observed`, `fuel:${id}:published`],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.72, 14, 1], 'icon-allow-overlap': true, 'text-allow-overlap': false,
        'text-field': ['format', price, { 'font-scale': 1.05 }, '\n', {}, ['match', ['get', 'kind'], 'observed', 'observed', 'reported', 'reported', 'average'], { 'font-scale': 0.78 }],
        'text-font': FONT.semi, 'text-size': 12.5, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-optional': true, 'text-line-height': 1.05 }),
      paintFn: P2 => ({ 'text-color': ['match', ['get', 'kind'], 'observed', tok(P2, '--accent'), tok(P2, '--m-label')], 'text-halo-color': tok(P2, '--m-halo'), 'text-halo-width': 1.6,
        'icon-opacity': hover(1, 0.96) }) });
    return defs;
  }
  if (geom === 'point' || (geom === 'line' && id === 'ready-emergency-access') || geom === 'polygon-point') {
    const stacked = STACKED.has(id) || meta.stacked;
    const n = stackPart(1), i0 = stackPart(0);
    const big = ['>', n, STACK_MAX];
    const isPt = ['any', ['==', ['geometry-type'], 'Point'], ['==', ['geometry-type'], 'MultiPoint']];
    const sub = withYear(['all', isPt, ...(stacked ? [['any', ['!', big], ['==', i0, 0]]] : [])]);
    const sizeKey = SIZE_BY[id] || meta.style?.size;
    const glowR = sizeKey
      ? ['interpolate', ['linear'], ['zoom'], 8, ['+', 5, ['*', 1.1, ['sqrt', ['to-number', ['get', sizeKey], 0]]]], 14, ['+', 10, ['*', 2.2, ['sqrt', ['to-number', ['get', sizeKey], 0]]]]]
      : ['interpolate', ['linear'], ['zoom'], 8, 6, 14, 13];
    defs.push({ id: id + '::glow', type: 'circle', source: src, slot: 'points', minzoom: mz, filter: stacked ? withYear(['==', i0, 0]) : sub,
      paintFn: P2 => ({ 'circle-color': stacked ? layerColor(meta, P2) : C(P2), 'circle-radius': stacked ? ['interpolate', ['linear'], ['zoom'], 8, ['+', 6, ['*', 2, ['sqrt', n]]], 14, ['+', 12, ['*', 4, ['sqrt', n]]]] : glowR, 'circle-blur': sizeKey ? 0.6 : 1,
        'circle-opacity': sizeKey ? (isDay(P2) ? 0.16 : 0.26) : (isDay(P2) ? 0.25 : 0.4) }) });
    const many = nFeat > 350;
    if (stacked) {
      // Below STACK_FAN_Z a stack is one marker with "N here": a fixed-pixel ring of up to 16 discs used to cover
      // island and town names and claim places miles from the real point. Collapsed markers give way to the base
      // map's names (no overlap); bigger stacks win a crowded spot.
      defs.push({ id: id + '::pinc', type: 'symbol', source: src, slot: 'points', minzoom: mz, maxzoom: STACK_FAN_Z, filter: withYear(['all', isPt, ['==', i0, 0]]), interactive: true,
        layoutFn: () => ({
          'icon-image': iconExpr(meta, P),
          'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.62, 11, 0.8],
          'icon-allow-overlap': false, 'icon-padding': 2,
          'text-field': ['case', ['>', n, 1], ['concat', ['to-string', n], ' here'], ''],
          'text-font': FONT.med, 'text-size': 11, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-optional': true,
          'symbol-sort-key': ['-', 0, n] }),
        paintFn: P2 => ({ 'text-color': tok(P2, '--m-label'), 'text-halo-color': tok(P2, '--m-halo'), 'text-halo-width': 1.6,
          'icon-opacity': hover(1, 0.96) }) });
    }
    defs.push({ id: id + '::pin', type: 'symbol', source: src, slot: 'points', minzoom: stacked ? Math.max(mz, STACK_FAN_Z) : mz, filter: sub, interactive: true,
      layoutFn: () => ({
        'icon-image': iconExpr(meta, P),
        ...(stacked ? { 'icon-offset': ['interpolate', ['linear'], ['zoom'], STACK_FAN_Z, stackOffset(0.6), 15, stackOffset(1)] } : {}),
        // Places markers are larger at overview zooms (their icons were unreadable at 10-12 px) and give way to the
        // base map's town names instead of piling over them
        'icon-size': ['interpolate', ['linear'], ['zoom'], 8, meta.group === 'places' ? 0.7 : many ? 0.42 : 0.6, 12, many ? 0.66 : 0.84, 16, 1],
        'icon-allow-overlap': stacked || (!many && meta.group !== 'places'), 'icon-padding': 1,
        'text-field': stacked ? ['case', big, ['concat', ['to-string', n], ' here'], '']
          : ['step', ['zoom'], '', Math.max(mz + 2.5, 12.5), ['get', 'name']],
        'text-font': FONT.med, 'text-size': 11.5, 'text-offset': [0, 1.25], 'text-anchor': 'top', 'text-optional': true,
        'text-max-width': 9, 'symbol-sort-key': sizeKey ? ['-', 0, ['to-number', ['get', sizeKey], 0]] : 0 }),
      paintFn: P2 => ({ 'text-color': tok(P2, '--m-label'), 'text-halo-color': tok(P2, '--m-halo'), 'text-halo-width': 1.4,
        'icon-opacity': hover(1, 0.96) }) });
  }
  return defs;
}

const KIND_ICON_LAYERS = new Set(['ocean-whales', 'ocean-sites', 'ocean-water-quality', 'ocean-seafloor-names', 'eco-invasive']);
function kindIcons(meta) {
  if ((meta.group === 'ocean' || meta.group === 'eco') && !KIND_ICON_LAYERS.has(meta.id)) return {};
  return KIND_ICON[meta.group] || {};
}
function iconExpr(meta, P) {
  const baseKey = hasIcon(meta.icon) ? meta.icon : 'dot';
  const base = `pin:${meta.id}:${baseKey}`;
  const m = kindIcons(meta);
  const keys = Object.keys(m);
  if (keys.length) {
    const ex = ['match', ['to-string', ['get', 'kind']]];
    for (const k of keys) ex.push(k, `pin:${meta.id}:k:${k}`);
    ex.push(base);
    return ex;
  }
  const cats = P ? categories(meta, P) : null;
  if (cats && cats.items.length > 1) {
    const ex = ['match', cats.num ? ['to-number', ['get', cats.key], -1] : ['to-string', ['get', cats.key]]];
    cats.items.forEach((it, i) => ex.push(it.v, `${base}:c${i}`));
    ex.push(base);
    return ex;
  }
  return base;
}

// stacked points (many records at one rounded place): fan them out on screen, never in the data
const STACKED = new Set(['water-stations', 'tracker-issues', 'tracker-coverage']);
const STACK_MAX = 16;
/** stack = [index, count]. The build also writes them flat (si, sn): MapLibre hands queryRenderedFeatures the
 *  array as a JSON string, and `at` on a string logged "Expected value to be of type array" on every hover. */
function stackPart(k) {
  const flat = ['get', k ? 'sn' : 'si'];
  return ['to-number', ['coalesce', flat, ['case', ['==', ['typeof', ['get', 'stack']], 'array'], ['at', k, ['get', 'stack']], k ? 1 : 0]], k ? 1 : 0];
}
export const STACK_FAN_Z = 11.5;
/** The landward fan direction of a stack near the coast, 0-7 (0 = north, clockwise in 45° steps), or -1.
 *  Builders write either fanDir8 (0-7, water-stations) or landBearing (degrees clockwise from north, Tracker);
 *  stacks away from the coast have neither and keep the full ring. */
function fanDir() {
  const mod8 = x => ['%', ['+', ['%', x, 8], 8], 8];
  return ['case',
    ['has', 'fanDir8'], mod8(['round', ['to-number', ['get', 'fanDir8'], 0]]),
    ['has', 'landBearing'], mod8(['round', ['/', ['to-number', ['get', 'landBearing'], 0], 45]]),
    -1];
}
// half-ring fan: arcs of up to ±75° around the landward direction, the shared point at their base, filled from the
// inside out (rows 28 icon units apart, about 30 units between neighbours; icons are 22 units across)
const FAN_ARC = 150 * Math.PI / 180, FAN_STEP = 30, FAN_ROW = 28;
function fanRows(n) {
  const caps = [];
  let tot = 0;
  while (tot < n) { const r = FAN_ROW * (caps.length + 1); const c = Math.floor(r * FAN_ARC / FAN_STEP) + 1; caps.push(c); tot += c; }
  const rows = [];
  let left = n, capLeft = tot;
  caps.forEach((c, j) => {
    const m = j === caps.length - 1 ? left : Math.min(c, left, Math.ceil(left * c / capLeft));
    rows.push({ r: FAN_ROW * (j + 1), m });
    left -= m; capLeft -= c;
  });
  return rows.filter(x => x.m > 0);
}
/** offsets for item i of n around the shared point, in icon units; k scales the ring (it grows with zoom).
 *  Near the coast (fanDir() >= 0) the items fan out on the landward side only: in a full ring about half of a
 *  coastal stack (Keʻanae, Olowalu, Lahaina, Mākena...) sat over the ocean. icon-offset is in screen space, so
 *  the fan points exactly landward only when the map faces north (bearing 0) and is not pitched. */
function stackOffset(k = 1) {
  const r1 = v => Math.round(v * k * 10) / 10;
  const base = ['concat', ['to-string', stackPart(0)], '_', ['to-string', stackPart(1)]];
  const d = fanDir();
  const key = ['case', ['>=', d, 0], ['concat', base, '_', ['to-string', d]], base];
  const ex = ['match', key];
  for (let n = 2; n <= STACK_MAX; n++) {
    const r = Math.max(22, n * 34 / (2 * Math.PI));
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + i / n * Math.PI * 2;
      ex.push(`${i}_${n}`, ['literal', [r1(Math.cos(a) * r), r1(Math.sin(a) * r)]]);
    }
    const rows = fanRows(n);
    for (let dir = 0; dir < 8; dir++) {
      const b = dir * Math.PI / 4;
      let i = 0;
      for (const { r: rr, m } of rows) {
        const span = m > 1 ? Math.min(FAN_ARC, FAN_STEP * (m - 1) / rr) : 0;
        for (let j = 0; j < m; j++, i++) {
          const a = b + (m > 1 ? span * (j / (m - 1) - 0.5) : 0);
          ex.push(`${i}_${n}_${dir}`, ['literal', [r1(Math.sin(a) * rr), r1(-Math.cos(a) * rr)]]);
        }
      }
    }
  }
  ex.push(['literal', [0, 0]]);
  return ex;
}

/** Make (or refresh) the marker images a point layer needs. */
export function ensureImages(map, meta, P, refresh = false) {
  if (!(meta.geometry === 'point' || meta.id === 'ready-emergency-access')) return;
  const baseKey = hasIcon(meta.icon) ? meta.icon : 'dot';
  const ring = tok(P, '--m-halo');
  const glyph = isDay(P) ? '#ffffff' : '#0a0f16';
  const put = (name, k, color, style = 'solid', size = 22) => {
    const img = markerImage(k, color, ring, glyph, size, style);
    if (map.hasImage(name)) { if (refresh) map.updateImage(name, img); }
    else map.addImage(name, img, { pixelRatio: 2 });
  };
  if (meta.id === 'energy-fuel-prices') {
    put(`fuel:${meta.id}:published`, 'fuel', layerColor(meta, P), 'solid', 24);
    put(`fuel:${meta.id}:reported`, 'fuel', layerColor(meta, P), 'dashed', 24);
    put(`fuel:${meta.id}:observed`, 'camera', tok(P, '--accent'), 'solid', 24);
    return;
  }
  const ki = kindIcons(meta);
  put(`pin:${meta.id}:${baseKey}`, baseKey, layerColor(meta, P));
  for (const [kind, k] of Object.entries(ki)) {
    let color = layerColor(meta, P);
    if (CAT[meta.id] && CAT[meta.id].key === 'kind') {
      const it = CAT[meta.id].items.find(([v]) => v === kind);
      if (it) color = it[2](P);
    }
    put(`pin:${meta.id}:k:${kind}`, k, color);
  }
  if (!Object.keys(ki).length) {
    const cats = categories(meta, P);
    if (cats) cats.items.forEach((it, i) => put(`pin:${meta.id}:${baseKey}:c${i}`, baseKey, it.c));
  }
}

/** a diagonal hatch for areas whose numbers are suppressed (too few homes to show) */
export function hatchImage(P) {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const x = c.getContext('2d');
  x.strokeStyle = tok(P, '--faint');
  x.lineWidth = 1.5;
  for (const o of [-16, 0, 16]) { x.beginPath(); x.moveTo(o, 16); x.lineTo(o + 16, 0); x.stroke(); }
  return x.getImageData(0, 0, 16, 16);
}

export { CAT, RAMP, isDay };
