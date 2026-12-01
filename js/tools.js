// The intelligent tools: "What's here" (everything at one spot across all layers), Measure (distance with
// the ground profile) and Compare (two places side by side).
import { icon } from './icons.js';
import { esc } from './layers.js';
import { fmtDist, compass, haversine, lineLength, ISLANDS, islandAt } from './geo.js';
import { listRow, wireList, readyNote, human, trim } from './card.js';

const ZONES = [
  { id: 'ready-tsunami', label: 'Tsunami evacuation zone', yes: 'Inside', no: 'Outside' },
  // The extreme layer holds only the extra band beyond the regular zone; in an extreme warning both are left,
  // so a spot inside the regular zone counts as inside here too.
  { id: 'ready-tsunami-extreme', label: 'Extreme tsunami zone', yes: 'Inside', no: 'Outside', alsoIn: ['ready-tsunami'] },
  { id: 'ready-evac-zones', label: 'County evacuation zone', val: h => h.props?.zone || h.name, no: 'No zone mapped' },
  { id: 'ready-flood', label: 'FEMA flood zone', val: h => h.name || human(h.kind), no: 'Not in a mapped flood zone' },
  { id: 'ready-wildfire-risk', label: 'Community wildfire risk', val: h => h.props?.risk || human(h.kind), no: 'No community rating here' },
  { id: 'ready-lava', label: 'Volcanic hazard zone', val: h => h.props?.zone ? 'Zone ' + h.props.zone : h.name, no: 'Not in a mapped zone' },
  { id: 'ready-slr', label: 'Sea level rise (3.2 ft)', yes: 'Exposed', no: 'Not exposed' },
  { id: 'ready-fire2023', label: 'August 2023 fires', yes: 'Inside the burn area', no: 'Outside' },
];

/** the hit for a zone row: its own layer first, then any layer that also counts as inside (alsoIn) */
const hitOf = (R, z) => R.byLayer[z.id]?.[0] || (z.alsoIn || []).map(id => R.byLayer[id]?.[0]).find(Boolean);

const NEAREST = [
  ['ready-shelters', 'Shelter site'], ['ready-fire-stations', 'Fire station'], ['ready-hospitals', 'Hospital'],
  ['ready-police', 'Police station'], ['ready-sirens', 'Warning siren'], ['move-bus-stops', 'Bus stop'], ['move-ev', 'EV charger'],
  ['places-schools', 'School'], ['places-libraries', 'Library'], ['places-beaches', 'Beach'], ['parks-county', 'County park'],
];

const LAND = ['land-zoning', 'land-state-districts', 'land-dhhl', 'land-conservation', 'housing-vr-share', 'parks-national', 'parks-state',
  'parks-forest-reserves', 'parks-nar', 'parks-wildlife', 'parks-kahoolawe', 'parks-historic-districts', 'parks-county'];
const SKIP_IN_OTHER = new Set([...ZONES.map(z => z.id), ...LAND, 'land-industrial', 'land-commercial', 'land-resort', 'land-agriculture']);

export class Tools {
  constructor(app) {
    this.app = app;
    this.mode = null;       // 'here' | 'measure' | 'compare' | null
    this.measure = { pts: [], unit: 'mi' };
    this.cmp = { a: null, b: null };
  }

  setMode(m) {
    const app = this.app;
    if (this.mode === m) m = null;
    this.mode = m;
    for (const [k, id] of [['here', 't-here'], ['measure', 't-measure'], ['compare', 't-compare']]) document.getElementById(id).setAttribute('aria-pressed', String(k === m));
    document.body.classList.toggle('picking', !!m);
    app.pickHint(m === 'here' ? 'Click any spot to see everything there' : m === 'measure' ? 'Click to add points. Esc to finish' :
      m === 'compare' ? (this.cmp.a && !this.cmp.b ? 'Click the second place (B)' : 'Click the first place (A)') : null);
    if (m === 'measure') { this.measure.pts = []; this.drawMeasure(); this.renderMeasure(); }
    if (m === 'compare') { this.cmp = { a: null, b: null }; this.drawPins(); }
    if (!m) app.pickHint(null);
  }

  /** a map click while a tool is active; returns true if handled */
  click(lngLat) {
    const p = [lngLat.lng, lngLat.lat];
    if (this.mode === 'here') { this.app.report(p); return true; }
    if (this.mode === 'measure') { this.measure.pts.push(p); this.drawMeasure(); this.renderMeasure(); return true; }
    if (this.mode === 'compare') {
      if (!this.cmp.a || this.cmp.b) { this.cmp = { a: p, b: null }; this.drawPins(); this.app.pickHint('Click the second place (B)'); this.app.card.loading('Compare two places', 'Compare', 'compare'); this.app.card.body.innerHTML = '<p class="note">Place A is set. Click the second place.</p>'; }
      else { this.cmp.b = p; this.drawPins(); this.app.pickHint(null); this.renderCompare(); }
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------------------------------
  async gather(p) {
    const app = this.app;
    const have = id => app.layers.has(id);
    const polyIds = [...app.layers.values()].filter(L => L.meta.geometry === 'polygon').map(L => L.meta.id);
    const nearIds = NEAREST.map(n => n[0]).filter(have);
    const lineIds = [...app.layers.values()].filter(L => ['line', 'schematic', 'heat'].includes(L.meta.geometry)).map(L => L.meta.id);
    const ptIds = [...app.layers.values()].filter(L => L.meta.geometry === 'point').map(L => L.meta.id);
    polyIds.push(...ZONES.filter(z => z.alsoIn && have(z.id)).flatMap(z => z.alsoIn));
    await app.ensureWorkerLayers([...polyIds, ...nearIds, ...lineIds, ...ptIds], n => app.status(`Reading ${n} layers…`));
    app.status('');
    const z = app.map.getZoom();
    const mpp = 40075016 * Math.cos(p[1] * Math.PI / 180) / (512 * 2 ** z);
    const [hits, near, elev, town, plants, region, heat] = await Promise.all([
      app.ask('at', { p, tol: Math.max(15, mpp * 10), limitPerLayer: 3 }),
      app.ask('nearest', { p, ids: nearIds, k: 1 }),
      app.elevation([p]).then(a => a[0]).catch(() => null),
      app.ask('nearest', { p, ids: ['_labels'], k: 1, kinds: ['town', 'place', 'area'], maxM: 20000 }).then(r => r._labels?.[0] || null).catch(() => null),
      have('energy-plants') ? app.ask('nearest', { p, ids: ['energy-plants'], k: 3 }).then(r => r['energy-plants'] || []) : [],
      have('energy-schematic') ? app.ask('nearest', { p, ids: ['energy-schematic'], k: 1, kinds: ['region'], maxM: 40000 }).then(r => r['energy-schematic']?.[0] || null) : null,
      app.traffic.meta ? app.ask('nearest', { p, ids: [app.traffic.meta.id], k: 2, maxM: 500, sameIsland: false }).then(r => r[app.traffic.meta.id] || []) : [],
    ]);
    let feeds = [];
    if (region) {
      const q = await app.ask('query', { layer: 'energy-schematic', where: { to: region.name }, limit: 6 });
      feeds = q.features || [];
    }
    const byLayer = {};
    for (const h of hits) (byLayer[h.layer] = byLayer[h.layer] || []).push(h);
    const isl = islandAt(p);
    const place = town ? (town.d < 2500 ? `In ${town.name}` : `Near ${town.name}`) : (isl ? ISLANDS[isl].name : 'Open ocean');
    return { p, place, town, island: isl, elev, byLayer, near, plants, region, feeds, heat };
  }

  async report(p) {
    const app = this.app;
    app.setReportPin(p);
    app.card.loading('What’s here');
    const R = await this.gather(p);
    this.last = R;
    app.saveHash({ here: p });
    const has = id => app.layers.has(id);
    const elevTxt = R.elev !== null && R.elev !== undefined ? `${Math.round(R.elev * 3.28084).toLocaleString('en-US')} ft (${Math.round(R.elev)} m) above sea level` : '';
    app.card.open({ eyebrow: 'What’s here', icon: 'target', color: 'var(--accent)', title: R.place,
      sub: [R.island ? ISLANDS[R.island].name : '', `${p[1].toFixed(4)}°, ${p[0].toFixed(4)}°`, elevTxt].filter(Boolean).join(' · '), mode: 'report' });
    const parts = [];

    // Be ready
    const zones = ZONES.filter(z => has(z.id));
    if (zones.length) {
      const tiles = zones.map(z => {
        const h = hitOf(R, z);
        const m = app.layers.get(z.id).meta;
        const v = h ? (z.val ? z.val(h) : z.yes) : z.no;
        const attrs = h ? `data-layer-f="${esc(h.layer || z.id)}" data-fid="${esc(h.id)}"` : `data-layer="${esc(z.id)}"`;
        return `<button type="button" class="zone ${h ? 'in' : ''}" style="--c:${app.colorOf(m)}" ${attrs} title="${esc(m.title)}${m.asOf ? ', as of ' + m.asOf : ''}"><b>${esc(v)}</b><span>${esc(z.label)}</span></button>`;
      }).join('');
      parts.push(`<div class="sec"><h4>${icon('shelter')}Be ready</h4><div class="zone-grid">${tiles}</div></div>`);
      parts.push(readyNote(app.layers.get(zones[0].id).meta));
    }
    // nearest
    const nrows = [];
    for (const [id, label] of NEAREST) {
      const n = R.near[id]?.[0];
      if (!n) continue;
      nrows.push(listRow(app, id, n.id, n.name || label, label, `${fmtDist(n.d)} ${n.brg !== null ? compass(n.brg) : ''}`));
    }
    if (nrows.length) parts.push(`<div class="sec"><h4>${icon('pin')}Nearest</h4><div class="list">${nrows.join('')}</div><p class="note" style="margin-top:6px">Straight-line distances. Shelters open only when the County announces them.</p></div>`);

    // land & housing
    const lrows = [];
    for (const id of LAND) for (const h of R.byLayer[id] || []) {
      const m = app.layers.get(id).meta;
      let sub = h.summary;
      if (id === 'housing-vr-share' && typeof h.props?.vr_share === 'number') sub = `${Math.round(h.props.vr_share * 100)}% of homes in visitor tax classes. ` + (h.summary || '');
      lrows.push(listRow(app, id, h.id, h.name, `${m.title}: ${sub || ''}`, ''));
    }
    if (lrows.length) parts.push(`<div class="sec"><h4>${icon('zone')}Land & housing</h4><div class="list">${lrows.join('')}</div></div>`);

    // power
    if (R.plants.length || R.feeds.length) {
      const prow = [];
      for (const f of R.feeds) prow.push(listRow(app, 'energy-schematic', f.id, f.name, f.summary, f.props?.kV ? f.props.kV + ' kV' : ''));
      for (const n of R.plants) prow.push(listRow(app, 'energy-plants', n.id, n.name, `${n.props?.capacityMW ? n.props.capacityMW + ' MW · ' : ''}${human(n.kind)}`, fmtDist(n.d)));
      parts.push(`<div class="sec"><h4>${icon('bolt')}Power${R.region ? ` for ${esc(R.region.name)}` : ''}</h4><div class="list">${prow.join('')}</div><p class="note" style="margin-top:6px">The grid drawing is a schematic of which plant feeds which area, not the utility's line routes.</p></div>`);
    }
    // traffic
    if (R.heat.length) {
      const t = app.traffic;
      const rows = R.heat.map(h => listRow(app, t.meta.id, h.id, h.name || 'Road', `${h.props?.aadt ? Number(h.props.aadt).toLocaleString('en-US') + ' vehicles a day on average' : ''}`, `~${Math.round(t.volumeOf(h.props || {})).toLocaleString('en-US')}/h`));
      parts.push(`<div class="sec"><h4>${icon('heat')}Traffic nearby</h4><div class="list">${rows.join('')}</div><p class="note mod" style="margin-top:6px"><b>Modeled</b> hourly volume for ${esc(t.describe())}. Change the time on the traffic bar.</p></div>`);
    }
    // everything else
    const other = Object.entries(R.byLayer).filter(([id]) => !SKIP_IN_OTHER.has(id) && !(app.traffic.meta && id === app.traffic.meta.id));
    if (other.length) {
      const rows = other.flatMap(([id, hs]) => hs.map(h => listRow(app, id, h.id, h.name || app.layers.get(id).meta.title, `${app.layers.get(id).meta.title}${h.d ? ' · ' + fmtDist(h.d) : ''}${h.summary ? ': ' + h.summary : ''}`, '')));
      parts.push(`<div class="sec"><h4>${icon('layers')}Also here</h4><div class="list">${rows.join('')}</div></div>`);
    }
    parts.push(`${(() => { const z = ZONES.find(z => app.layers.has(z.id)); return z ? readyNote(app.layers.get(z.id).meta) : ''; })()}<div class="btnrow"><button type="button" class="btn" id="r-cmp">${icon('compare')}Compare with another place</button><button type="button" class="btn" id="r-link">${icon('link')}Copy link</button></div>`);
    app.card.body.innerHTML = parts.join('');
    wireList(app, app.card.body);
    app.card.body.querySelector('#r-cmp').onclick = () => { this.setMode('compare'); this.cmp = { a: p, b: null }; this.drawPins(); app.pickHint('Click the second place (B)'); };
    app.card.body.querySelector('#r-link').onclick = () => app.copyLink();
  }

  /** plain data for Ask */
  async data(p) {
    const R = await this.gather(p);
    const app = this.app;
    const zones = ZONES.filter(z => app.layers.has(z.id)).map(z => {
      const h = hitOf(R, z);
      return { zone: z.label, value: h ? (z.val ? z.val(h) : z.yes) : z.no, layer: z.id, asOf: app.layers.get(z.id).meta.asOf };
    });
    const nearest = Object.fromEntries(NEAREST.filter(([id]) => R.near[id]?.[0]).map(([id, l]) => [l, { name: R.near[id][0].name, distance: fmtDist(R.near[id][0].d), layer: id }]));
    const land = LAND.flatMap(id => (R.byLayer[id] || []).map(h => ({ layer: id, name: h.name, summary: trim(h.summary, 200) })));
    return { place: R.place, island: R.island, lng: +p[0].toFixed(5), lat: +p[1].toFixed(5), elevation_m: R.elev === null ? null : Math.round(R.elev), zones, nearest, land,
      power: { region: R.region?.name || null, feeds: R.feeds.map(f => f.name), plants_nearby: R.plants.map(n => `${n.name} (${n.props?.capacityMW ?? '?'} MW)`) },
      traffic: R.heat.map(h => ({ road: h.name, aadt: h.props?.aadt, modeled_vph_now: Math.round(app.traffic.volumeOf(h.props || {})) })) };
  }

  // ---------------------------------------------------------------------------------------------------
  drawMeasure() {
    const pts = this.measure.pts;
    const fc = { type: 'FeatureCollection', features: [] };
    if (pts.length > 1) fc.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } });
    pts.forEach((c, i) => fc.features.push({ type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: c } }));
    this.app.map.getSource('measure')?.setData(fc);
  }

  async renderMeasure() {
    const app = this.app, pts = this.measure.pts, u = this.measure.unit;
    if (app.card.mode !== 'measure') app.card.open({ eyebrow: 'Measure', icon: 'measure', color: 'var(--accent)', title: 'Measure', sub: 'Click the map to add points', mode: 'measure' });
    const total = lineLength(pts);
    const segs = pts.slice(1).map((c, i) => haversine(pts[i], c));
    document.getElementById('card-title').textContent = pts.length > 1 ? fmtDist(total, u) : 'Measure';
    document.getElementById('card-sub').textContent = pts.length > 1 ? `${pts.length} points · straight lines between them` : 'Click the map to add points';
    app.card.body.innerHTML = `
      <div class="btnrow"><div class="seg" role="group" aria-label="Units"><button type="button" data-u="mi" aria-pressed="${u === 'mi'}">Miles</button><button type="button" data-u="km" aria-pressed="${u === 'km'}">Kilometres</button></div>
      <button type="button" class="btn" id="m-undo" ${pts.length ? '' : 'disabled'}>Undo point</button><button type="button" class="btn" id="m-clear" ${pts.length ? '' : 'disabled'}>Clear</button></div>
      <div class="sec" id="m-prof">${pts.length > 1 ? '<h4>Ground profile</h4><div class="skel"></div>' : '<p class="note">Add two or more points to see the distance and the ground profile along the way.</p>'}</div>
      ${segs.length > 1 ? `<div class="sec"><h4>Legs</h4><dl class="kv">${segs.map((d, i) => `<dt>${i + 1} → ${i + 2}</dt><dd class="num">${fmtDist(d, u)}</dd>`).join('')}</dl></div>` : ''}`;
    app.card.body.querySelectorAll('[data-u]').forEach(b => b.onclick = () => { this.measure.unit = b.dataset.u; this.renderMeasure(); });
    const undo = app.card.body.querySelector('#m-undo'), clr = app.card.body.querySelector('#m-clear');
    undo.onclick = () => { pts.pop(); this.drawMeasure(); this.renderMeasure(); };
    clr.onclick = () => { pts.length = 0; this.drawMeasure(); this.renderMeasure(); };
    if (pts.length > 1 && app.hasTerrain) {
      const N = 90, samples = [], dist = [];
      for (let k = 0; k < N; k++) {
        const t = k / (N - 1) * total;
        let acc = 0, i = 0;
        while (i < segs.length - 1 && acc + segs[i] < t) { acc += segs[i]; i++; }
        const f = segs[i] ? (t - acc) / segs[i] : 0;
        samples.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]);
        dist.push(t);
      }
      const el = (await app.elevation(samples)).map(v => v ?? 0);
      const box = app.card.body.querySelector('#m-prof');
      if (!box || this.measure.pts !== pts) return;
      let climb = 0, drop = 0;
      for (let i = 1; i < el.length; i++) { const d = el[i] - el[i - 1]; if (d > 0) climb += d; else drop -= d; }
      const mx = Math.max(...el, 1), mn = Math.min(...el, 0);
      const W = 360, H = 90;
      const xy = el.map((v, i) => `${(i / (N - 1) * W).toFixed(1)},${(H - 4 - (v - mn) / (mx - mn || 1) * (H - 14)).toFixed(1)}`);
      const ft = m => u === 'mi' ? `${Math.round(m * 3.28084).toLocaleString('en-US')} ft` : `${Math.round(m).toLocaleString('en-US')} m`;
      box.innerHTML = `<h4>Ground profile</h4><svg class="profile" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Elevation from ${ft(el[0])} to ${ft(el[el.length - 1])}, highest ${ft(mx)}">
        <line x1="0" x2="${W}" y1="${H - 4}" y2="${H - 4}" stroke="var(--line-2)" stroke-width="1" vector-effect="non-scaling-stroke"/>
        <polygon points="0,${H - 4} ${xy.join(' ')} ${W},${H - 4}" fill="var(--accent-soft)"/>
        <polyline points="${xy.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
        <div class="stat-line" style="margin-top:6px"><span class="pill">Highest <b class="num">${ft(mx)}</b></span><span class="pill">Lowest <b class="num">${ft(Math.max(0, mn))}</b></span><span class="pill">Climb <b class="num">${ft(climb)}</b></span><span class="pill">Descent <b class="num">${ft(drop)}</b></span></div>
        <p class="note" style="margin-top:6px">From the USGS 3DEP elevation model in the terrain pack (about 19 m cells at the closest zoom).</p>`;
    }
  }

  drawPins() {
    const fc = { type: 'FeatureCollection', features: [] };
    if (this.cmp.a) fc.features.push({ type: 'Feature', properties: { l: 'A' }, geometry: { type: 'Point', coordinates: this.cmp.a } });
    if (this.cmp.b) fc.features.push({ type: 'Feature', properties: { l: 'B' }, geometry: { type: 'Point', coordinates: this.cmp.b } });
    if (this.cmp.a && this.cmp.b) fc.features.push({ type: 'Feature', properties: { l: '' }, geometry: { type: 'LineString', coordinates: [this.cmp.a, this.cmp.b] } });
    this.app.map.getSource('compare')?.setData(fc);
  }

  async renderCompare() {
    const app = this.app;
    app.card.loading('Compare two places', 'Compare', 'compare');
    const [A, B] = await Promise.all([this.gather(this.cmp.a), this.gather(this.cmp.b)]);
    const d = haversine(this.cmp.a, this.cmp.b);
    app.card.open({ eyebrow: 'Compare', icon: 'compare', color: 'var(--accent)', title: `${A.place.replace(/^(In|Near) /, '')} vs ${B.place.replace(/^(In|Near) /, '')}`,
      sub: `${fmtDist(d)} apart in a straight line`, mode: 'compare' });
    const rows = [];
    const ft = m => (m === null || m === undefined) ? '–' : `${Math.round(m * 3.28084).toLocaleString('en-US')} ft`;
    rows.push(['Where', A.place, B.place]);
    rows.push(['Elevation', ft(A.elev), ft(B.elev)]);
    for (const z of ZONES.filter(z => app.layers.has(z.id))) {
      const v = R => { const h = hitOf(R, z); return h ? (z.val ? z.val(h) : z.yes) : z.no; };
      rows.push([z.label, v(A), v(B)]);
    }
    const first = (R, id) => R.byLayer[id]?.[0];
    for (const [id, label] of [['land-zoning', 'Zoning'], ['land-state-districts', 'State district']]) if (app.layers.has(id)) rows.push([label, first(A, id)?.name || '–', first(B, id)?.name || '–']);
    if (app.layers.has('housing-vr-share')) {
      const v = R => { const h = first(R, 'housing-vr-share'); return h && typeof h.props?.vr_share === 'number' ? Math.round(h.props.vr_share * 100) + '% visitor classes' : '–'; };
      rows.push(['Vacation rentals', v(A), v(B)]);
    }
    for (const [id, label] of NEAREST.slice(0, 7)) if (app.layers.has(id)) {
      const v = R => { const n = R.near[id]?.[0]; return n ? `${n.name} · ${fmtDist(n.d)}` : '–'; };
      rows.push([`Nearest ${label.toLowerCase()}`, v(A), v(B)]);
    }
    if (app.traffic.meta) {
      const v = R => R.heat[0] ? `${R.heat[0].name || 'Road'}: ~${Math.round(app.traffic.volumeOf(R.heat[0].props || {})).toLocaleString('en-US')}/h (modeled)` : '–';
      rows.push(['Traffic nearby', v(A), v(B)]);
    }
    app.card.body.innerHTML = `<div style="overflow-x:auto"><table class="cmp"><thead><tr><th></th><th class="a">A</th><th class="b">B</th></tr></thead><tbody>${rows.map(([k, a, b]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</tbody></table></div>
      <div class="btnrow"><button type="button" class="btn" id="c-a">${icon('target')}What's here at A</button><button type="button" class="btn" id="c-b">${icon('target')}What's here at B</button><button type="button" class="btn" id="c-new">${icon('compare')}New comparison</button></div>`;
    app.card.body.querySelector('#c-a').onclick = () => app.report(this.cmp.a);
    app.card.body.querySelector('#c-b').onclick = () => app.report(this.cmp.b);
    app.card.body.querySelector('#c-new').onclick = () => { this.mode = null; this.setMode('compare'); };
    app.fitPoints([this.cmp.a, this.cmp.b]);
  }
}
