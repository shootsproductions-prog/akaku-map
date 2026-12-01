// Fuel prices (energy group): the card for a price point, the price-series chart, the explainer cards and
// "Add a price" for staff.
// Three kinds stay visibly apart everywhere: PUBLISHED averages (AAA, EIA, DBEDT: solid lines and solid markers),
// REPORTED prices (printed in news reports: hollow markers, dashed rings in the chart) and OBSERVED prices (one posted
// sign photographed by Akakū staff on one day: accent markers with a camera, dots in the chart). Observed and
// reported prices are never averaged and never joined to a published line.
// Add a price: only for people who can edit the artifact (the `db` and `assets` capabilities, with `user.canEdit()`).
// The photo is redrawn on a canvas before upload, so no EXIF, GPS or camera data leaves the browser. Rows name the
// business on the sign and say "Akakū staff": never the staff member. Viewers who cannot write see no form, and the
// Map works the same with no capabilities at all.
import { icon } from './icons.js';
import { esc } from './layers.js';
import { ISLANDS } from './geo.js';

const LAYER = 'energy-fuel-prices';
const COLL = 'fuel_observations';
const TOWNS = [
  ['Kaunakakai', 'molokai', [-157.02, 21.09]], ['Maunaloa', 'molokai', [-157.22, 21.14]], ['Lānaʻi City', 'lanai', [-156.92, 20.83]],
  ['Kahului', 'maui', [-156.47, 20.89]], ['Wailuku', 'maui', [-156.50, 20.89]], ['Kīhei', 'maui', [-156.45, 20.76]], ['Lahaina', 'maui', [-156.68, 20.88]],
  ['Kāʻanapali', 'maui', [-156.69, 20.92]], ['Pāʻia', 'maui', [-156.37, 20.91]], ['Makawao', 'maui', [-156.31, 20.86]], ['Pukalani', 'maui', [-156.34, 20.84]],
  ['Kula', 'maui', [-156.33, 20.79]], ['Hāna', 'maui', [-155.99, 20.76]], ['Wailea', 'maui', [-156.44, 20.69]], ['Māʻalaea', 'maui', [-156.51, 20.80]],
];
const GRADES = [['regular', 'Regular'], ['midgrade', 'Mid-grade'], ['premium', 'Premium'], ['diesel', 'Diesel']];
const KIND_WORD = { published: 'Published average', reported: 'Reported in the news', observed: 'Observed by Akakū staff' };
const slug = s => String(s).normalize('NFD').replace(/[̀-ͯʻ']/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const safeImg = u => typeof u === 'string' && (/^https:\/\//.test(u) || /^\/_blob\/[A-Za-z0-9_-]+$/.test(u)) ? u : null;
const money = v => (typeof v === 'number' && isFinite(v) ? '$' + v.toFixed(v * 1000 % 10 ? 3 : 2) : '–');

export class Fuel {
  constructor(app) {
    this.app = app;
    this.series = null; this.context = null; this.base = null;
    this.dbRows = []; this.merged = null;
    this.db = null; this.assets = null; this.canWrite = false;
    this.grade = 'regular'; this.range = 'all';
  }

  get meta() { return this.app.layers.get(LAYER)?.meta || null; }

  async init() {
    if (!this.meta) return;
    // The series (572 KB) and the base points load only when needed: the fuel layer or a fuel card opens, or the
    // time bar shows its monthly price (wantSeries). They used to load 1.5 s after every start.
    this.initCaps();
  }

  /** The time bar asks for the monthly price: load the series once, then redraw the strip. */
  wantSeries() {
    if (this._sp || !this.meta) return;
    this.loadSeries().then(() => this.app.traffic?.renderCtx());
  }

  async loadSeries() {
    if (this._sp) return this._sp;
    const dir = this.app.manifest.layersDir, c = this.meta?.companions || {};
    const get = async f => { try { const r = await fetch(dir + f); return r.ok ? await r.json() : null; } catch { return null; } };
    this._sp = Promise.all([get(c.series || 'energy-fuel-series.json'), get(c.context || 'energy-fuel-context.json'), get(this.meta.file)])
      .then(([s, x, b]) => { this.series = s; this.context = x; this.base = b; this.merge(); });
    return this._sp;
  }

  /** Kahului–Wailuku AAA monthly average (regular) for a month, latest year that has it. */
  monthPrice(m) {
    const rows = this.series?.areas?.['kahului-wailuku']?.rows;
    if (!rows) return null;
    let best = null;
    for (const r of rows) if (r.period === 'month' && r.grade === 'regular' && typeof r.price === 'number' && +r.date.slice(5, 7) === m + 1) if (!best || r.date > best.date) best = r;
    return best ? { price: best.price, year: best.date.slice(0, 4), title: 'AAA monthly average for Wailuku (DBEDT): a published average, not a forecast' } : null;
  }

  // ---- capabilities: db + assets for staff ----------------------------------------------------------------
  async initCaps() {
    const c = window.claude;
    if (!c || typeof c.use !== 'function') return;
    // each capability on its own: one that is refused must not take the others with it (staff observations in
    // the db show for every viewer even where assets or user are unavailable)
    const [db, assets, user] = (await Promise.allSettled(['db', 'assets', 'user'].map(k => Promise.resolve().then(() => c.use(k)))))
      .map(r => r.status === 'fulfilled' ? r.value || null : null);
    this.db = db; this.assets = assets;
    if (db) {
      const timer = setTimeout(() => { /* no rows yet: the file data stands */ }, 10000);
      try {
        this.unsub = db.collection(COLL).onSnapshot(snap => {
          clearTimeout(timer);
          this.dbRows = (snap.docs || []).map(d => ({ docId: d.id, ...(d.data() || {}) })).filter(validRow);
          if (this.dbRows.length || this._sp) this.loadSeries().then(() => { this.merge(); this.push(); });
        }, () => clearTimeout(timer));
      } catch { clearTimeout(timer); }
    }
    let can = false;
    try { can = !!(user && await user.canEdit()); } catch { can = false; }
    this.canWrite = !!(db && assets && can);
    if (this.app.card.mode === 'feature' && this.app.card.current?.layer === LAYER) this.app.card.feature(LAYER, this.app.card.current.id);
  }

  /** Base points + staff observations from the store: one observed point per town (its latest sign). */
  merge() {
    if (!this.base) return;
    const feats = this.base.features.map(f => ({ ...f, properties: { ...f.properties } }));
    const latest = new Map();
    for (const r of this.dbRows) { const k = slug(r.town); if (!latest.has(k) || r.date > latest.get(k).date) latest.set(k, r); }
    for (const [k, r] of latest) {
      const fid = `fuel-${k}-observed`;
      const i = feats.findIndex(f => f.properties.id === fid);
      if (i >= 0 && String(feats[i].properties.asOf || '') > r.date) continue;
      const f = obsFeature(r, fid, k);
      if (i >= 0) feats[i] = f; else feats.push(f);
    }
    this.merged = { type: 'FeatureCollection', features: feats };
    // series: observed rows join their town's area as dots, never a line
    if (this.series) {
      for (const a of Object.values(this.series.areas)) a.rows = a.rows.filter(x => !x._db);
      for (const r of this.dbRows) {
        const k = slug(r.town);
        const area = this.series.areas[k] || (this.series.areas[k] = { name: r.town, island: r.island, role: 'map', rows: [] });
        for (const [g] of GRADES) if (typeof r.prices?.[g] === 'number') area.rows.push({ date: r.date, period: 'day', grade: g, price: r.prices[g], src: 'staff', kind: 'observed', station: r.business, _db: true, photoUrl: safeImg(r.photoUrl) });
      }
    }
  }

  push() {
    const src = this.app.map.getSource('L:' + LAYER);
    if (src && this.merged) src.setData(this.merged);
    if (this.merged) this.app.ask('setLayerData', { id: LAYER, geojson: this.merged, meta: { geometry: 'point' } }).then(() => this.app.workerLoaded.add(LAYER)).catch(() => {});
  }

  // ---- the feature card -----------------------------------------------------------------------------------
  async cardHTML(p) {
    await this.loadSeries();
    const app = this.app, m = this.meta;
    const kind = p.kind || 'published';
    const out = [];
    out.push(`<div class="fuel-kind k-${esc(kind)}">${icon(kind === 'observed' ? 'camera' : 'fuel')}<span><b>${esc(KIND_WORD[kind] || kind)}</b><small>${esc(m.kinds?.[kind] || '')}</small></span></div>`);
    const tiles = [['Regular', p.priceRegular], ['Diesel', p.priceDiesel ?? (p.priceDieselAtLeast ? null : undefined)]];
    out.push(`<div class="fuel-tiles">${tiles.map(([k, v]) => `<div><small>${k}</small><b class="num">${v === undefined ? '–' : v === null ? (k === 'Diesel' && p.priceDieselAtLeast ? 'over $' + p.priceDieselAtLeast.toFixed(0) : '–') : money(v)}</b></div>`).join('')}<div><small>Date</small><b class="num">${esc(p.asOf || '')}</b></div></div>`);
    const photo = p.photoUrl ? safeImg(p.photoUrl) : p.photo ? (this.app.manifest.observed ? new URL('photos/' + String(p.photo).replace(/^photos\//, ''), this.app.manifest.observed).href : null) : null;
    if (photo) out.push(`<figure class="sp-photo"><img src="${esc(photo)}" alt="The posted price sign"><figcaption>The posted sign, photographed by Akakū staff${p.asOf ? ' on ' + esc(p.asOf) : ''}. Location and camera data were removed.</figcaption></figure>`);
    out.push(`<div class="sec" id="fuel-chart"><h4>${icon('gauge')}Prices over time</h4><div class="seg" role="group" aria-label="Grade"><button type="button" data-g="regular" aria-pressed="${this.grade === 'regular'}">Regular</button><button type="button" data-g="diesel" aria-pressed="${this.grade === 'diesel'}">Diesel</button></div>
      <div class="seg" role="group" aria-label="Years" style="margin-left:6px"><button type="button" data-r="all" aria-pressed="${this.range === 'all'}">Since 2006</button><button type="button" data-r="3" aria-pressed="${this.range === '3'}">Last 3 years</button></div>
      <div id="fuel-svg"></div></div>`);
    const gap = this.gapHTML(p);
    if (gap) out.push(gap);
    out.push(this.addHTML());
    out.push(this.explainersHTML(['why-more', 'lanai-price', 'taxes', 'electricity', 'read']));
    return out.join('');
  }

  wireCard(root, p) {
    const draw = () => { const box = root.querySelector('#fuel-svg'); if (box) box.innerHTML = this.chartSVG(p.series || 'kahului-wailuku'); };
    root.querySelectorAll('#fuel-chart [data-g]').forEach(b => b.onclick = () => { this.grade = b.dataset.g; root.querySelectorAll('#fuel-chart [data-g]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); draw(); });
    root.querySelectorAll('#fuel-chart [data-r]').forEach(b => b.onclick = () => { this.range = b.dataset.r; root.querySelectorAll('#fuel-chart [data-r]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); draw(); });
    draw();
    this.wireAdd(root);
  }

  chartSVG(areaId) {
    const S = this.series;
    if (!S) return '<p class="note">The price series could not be read.</p>';
    const g = this.grade, area = S.areas[areaId], isMap = area?.role === 'map';
    const W = 360, H = 170, L = 34, R = 8, T = 10, B = 22;
    const lines = [['kahului-wailuku', 'Kahului–Wailuku', 'var(--l-energy-fuel)'], ['honolulu', 'Honolulu', 'var(--info)'], ['us', 'U.S.', 'var(--muted)']];
    const series = lines.map(([id, name, col]) => ({ id, name, col, rows: (S.areas[id]?.rows || []).filter(r => r.period === 'month' && r.grade === g && r.src === 'S3' && typeof r.price === 'number') }));
    const dots = [];
    for (const [id, a] of Object.entries(S.areas)) {
      if (a.role !== 'map') continue;
      for (const r of a.rows) if ((r.kind === 'observed' || r.kind === 'reported') && typeof r.price === 'number' && (r.grade === g || (g === 'regular' && /unleaded|regular/.test(r.grade)))) dots.push({ ...r, area: a.name, mine: id === areaId });
    }
    const t = d => { const [y, m = 1, dd = 15] = d.split('-').map(Number); return y + (m - 1) / 12 + (dd - 1) / 365; };
    const end = 2027;
    const start = this.range === '3' ? end - 3.1 : 2006;
    const pts = [...series.flatMap(s => s.rows), ...dots].filter(r => t(r.date) >= start);
    if (!pts.length) return '<p class="note">No prices for this grade.</p>';
    const vmax = Math.ceil(Math.max(...pts.map(r => r.price)) + 0.2), vmin = Math.max(0, Math.floor(Math.min(...pts.map(r => r.price)) - 0.2));
    const X = v => L + (t(v) - start) / (end - start) * (W - L - R), Y = v => T + (vmax - v) / (vmax - vmin) * (H - T - B);
    const ticks = []; for (let v = vmin; v <= vmax; v += vmax - vmin > 4 ? 2 : 1) ticks.push(v);
    const yrs = []; for (let y = Math.ceil(start); y <= 2026; y += this.range === '3' ? 1 : 4) yrs.push(y);
    let svg = `<svg class="fchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly published averages since ${Math.ceil(start)}, with reported and observed prices as separate marks">`;
    svg += ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end" class="ax">$${v}</text>`).join('');
    svg += yrs.map(y => `<text x="${X(y + '-01-01')}" y="${H - 6}" text-anchor="middle" class="ax">${y}</text>`).join('');
    for (const s of series) {
      const rs = s.rows.filter(r => t(r.date) >= start).sort((a, b) => a.date < b.date ? -1 : 1);
      if (rs.length < 2) continue;
      svg += `<polyline points="${rs.map(r => `${X(r.date).toFixed(1)},${Y(r.price).toFixed(1)}`).join(' ')}" fill="none" stroke="${s.col}" stroke-width="${s.id === 'kahului-wailuku' ? 2 : 1.3}" stroke-linejoin="round" opacity="${s.id === 'us' ? 0.7 : 1}"/>`;
    }
    for (const d of dots.filter(d => t(d.date) >= start)) {
      const x = X(d.date), y = Y(d.price), tip = `${d.area}, ${d.date}: ${money(d.price)} (${d.kind}${d.station ? ', ' + d.station : ''})`;
      svg += d.kind === 'observed'
        ? `<circle cx="${x}" cy="${y}" r="${d.mine ? 5 : 3.5}" fill="var(--accent)" stroke="var(--panel-solid)" stroke-width="1.5"><title>${esc(tip)}</title></circle>`
        : `<rect x="${x - 3.5}" y="${y - 3.5}" width="7" height="7" transform="rotate(45 ${x} ${y})" fill="var(--panel-solid)" stroke="var(--l-energy-fuel)" stroke-width="1.6" stroke-dasharray="2 1.4" opacity="${d.mine ? 1 : 0.7}"><title>${esc(tip)}</title></rect>`;
    }
    svg += '</svg>';
    const legend = `<div class="legend" style="grid-column:auto">${series.map(s => `<span><i style="--c:${s.col}"></i>${s.name} average (AAA monthly)</span>`).join('')}<span><i class="dot obs"></i>Observed by Akakū staff</span><span><i class="dot rep"></i>Reported in the news</span></div>`;
    return svg + legend + `<p class="note" style="margin-top:6px">Lines are published monthly averages (AAA via DBEDT). Marks are single prices: never part of an average.${isMap && areaId !== 'kahului-wailuku' ? ' No published average exists for this town.' : ''}</p>`;
  }

  gapHTML(p) {
    const G = this.series?.gap;
    const key = p.island === 'molokai' ? 'molokai' : p.island === 'lanai' ? 'lanai' : null;
    if (!G || !key || !G[key]?.length) return '';
    const rows = G[key].filter(x => x.grade === this.grade || x.grade === 'regular' || !x.grade).slice(0, 6).map(x => {
      const cs = (x.comparisons || []).map(c => {
        const nm = c.name || c.area || "";
        if (c.comparable && typeof c.difference === 'number') return `<span class="pill ${c.difference > 0 ? 'up' : 'down'}">${esc(nm)} <b class="num">${c.difference > 0 ? '+' : '−'}$${Math.abs(c.difference).toFixed(3)}</b></span>`;
        return `<span class="pill muted" title="${esc(c.why || '')}">${esc(nm)} <b>not comparable</b></span>`;
      }).join('');
      return `<div class="gaprow"><div><b class="num">${esc(x.date)}</b> ${esc(x.grade || '')} · ${money(x.base?.price)} <small>${esc(x.base?.kind || '')}</small></div><div class="stat-line">${cs}</div></div>`;
    }).join('');
    return `<div class="sec"><h4>${icon('compare')}The price gap</h4>${rows}<p class="note" style="margin-top:6px">${esc(G.rule || '')}</p></div>`;
  }

  explainersHTML(ids = null) {
    const cards = (this.context?.cards || []).filter(c => !ids || ids.includes(c.id));
    if (!cards.length) return '';
    return `<div class="sec"><h4>${icon('info')}Why prices differ</h4>${cards.map(c => `<details class="xcard"><summary>${esc(c.title)}</summary><p>${esc(c.body)}</p>${(c.facts || []).length ? `<dl class="kv">${c.facts.map(f => `<dt>${esc(f.label)}</dt><dd>${esc(f.value)}${f.asOf ? ` <small>(${esc(f.asOf)})</small>` : ''}</dd>`).join('')}</dl>` : ''}</details>`).join('')}</div>`;
  }

  /** Extra blocks for the layer's "about" card. */
  async layerHTML() {
    await this.loadSeries();
    return `${this.addHTML()}${this.explainersHTML()}`;
  }

  // ---- Add a price (staff) ----------------------------------------------------------------------------------
  addHTML() {
    if (!this.canWrite) return '';
    return `<div class="sec addprice"><h4>${icon('plus')}Add a price</h4><p class="note">For Akakū staff: a posted price you saw and photographed today. It shows as "observed by Akakū staff" with its date, never as an average. This form does not save your name. The photo is redrawn in your browser first, so its location and camera data are removed.</p>
      <button type="button" class="btn primary" id="ap-open">${icon('camera')}Add a posted price</button>
      <form id="ap-form" class="apform" hidden>
        <label>Date<input type="date" name="date" required value="${hstToday()}" max="${hstToday()}"></label>
        <label>Town<select name="town" required>${TOWNS.map(([t, i]) => `<option value="${esc(t)}">${esc(t)} (${esc(ISLANDS[i].name)})</option>`).join('')}</select></label>
        <label class="wide">Business on the sign<input name="business" maxlength="80" required placeholder="As written on the sign"></label>
        ${GRADES.map(([g, t]) => `<label>${t}, $/gal<input name="${g}" inputmode="decimal" pattern="[0-9]+([.][0-9]{1,3})?" placeholder="0.000"></label>`).join('')}
        <label class="wide">Photo of the sign<input type="file" name="photo" accept="image/*" required></label>
        <div class="wide btnrow"><button type="submit" class="btn primary" id="ap-save">Save the price</button><button type="button" class="btn" id="ap-cancel">Cancel</button><span id="ap-msg" class="note" hidden></span></div>
      </form></div>`;
  }

  wireAdd(root) {
    const open = root.querySelector('#ap-open'), form = root.querySelector('#ap-form');
    if (!open || !form) return;
    open.onclick = () => { form.hidden = false; open.hidden = true; form.date.value = hstToday(); };
    root.querySelector('#ap-cancel').onclick = () => { form.hidden = true; open.hidden = false; };
    form.onsubmit = async e => {
      e.preventDefault();
      const msg = root.querySelector('#ap-msg'), save = root.querySelector('#ap-save');
      const say = t => { msg.hidden = false; msg.textContent = t; };
      const prices = {};
      for (const [g] of GRADES) { const v = parseFloat(form[g].value); if (isFinite(v) && v > 0.5 && v < 25) prices[g] = Math.round(v * 1000) / 1000; }
      if (!Object.keys(prices).length) { say('Enter at least one price.'); return; }
      const file = form.photo.files?.[0];
      if (!file) { say('Add the photo of the sign.'); return; }
      const town = TOWNS.find(t => t[0] === form.town.value);
      save.disabled = true; say('Removing photo metadata…');
      try {
        const blob = await scrub(file);
        say('Uploading the photo…');
        const up = await this.assets.upload(blob, { type: blob.type });
        say('Saving…');
        const row = { date: form.date.value, island: town[1], town: town[0], business: form.business.value.trim().slice(0, 80), pos: town[2],
          prices, unit: 'USD per gallon, as posted', photoId: up.id, photoUrl: up.url, by: 'Akakū staff',
          source: 'Posted price sign, photographed by Akakū staff', createdAt: new Date().toISOString() };
        await this.db.collection(COLL).add(row);
        say('Saved. It shows on the map as observed by Akakū staff.');
        form.reset(); form.hidden = true; open.hidden = false;
      } catch (err) {
        const code = err?.code || '';
        say(code === 'too_large' ? 'That photo is too large. Try a smaller one.' : code === 'rate_limited' || code === 'resource_exhausted' ? 'Too many saves in a short time. Try again in a minute.'
          : code === 'invalid_argument' || code === 'not_granted' ? 'This view cannot save prices.' : 'The price could not be saved. Try again.');
      } finally { save.disabled = false; }
    };
  }
}

function validRow(r) {
  return r && typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && typeof r.town === 'string' && r.prices && typeof r.prices === 'object'
    && Array.isArray(r.pos) && r.pos.length === 2 && r.pos.every(n => typeof n === 'number' && isFinite(n)) && r.pos[0] > -158 && r.pos[0] < -155.5 && r.pos[1] > 20.3 && r.pos[1] < 21.4;
}

function obsFeature(r, fid, k) {
  const pr = r.prices || {};
  const details = {};
  for (const [g, t] of GRADES) if (typeof pr[g] === 'number') details[t] = money(pr[g]);
  details.Station = String(r.business || '');
  details.Date = r.date;
  details['What it is'] = 'observed by Akakū staff: one posted sign; not an average';
  const isl = ['maui', 'molokai', 'lanai'].includes(r.island) ? r.island : 'maui';
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [Math.round(r.pos[0] * 100) / 100, Math.round(r.pos[1] * 100) / 100] },
    properties: { id: fid, name: `${r.town} (observed)`, island: isl, kind: 'observed', series: k, asOf: r.date,
      summary: `Posted at ${r.business || 'a station'} on ${r.date}: ${Object.entries(pr).map(([g, v]) => `${g} ${money(v)}`).join(', ')} a gallon. Observed by Akakū staff.`,
      details, priceRegular: typeof pr.regular === 'number' ? pr.regular : null, priceDiesel: typeof pr.diesel === 'number' ? pr.diesel : null,
      photoUrl: safeImg(r.photoUrl), observedBy: 'Akakū staff', src: ['staff'], sm: 4095, sp: 0 } };
}

function hstToday() {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Honolulu', year: 'numeric', month: '2-digit', day: '2-digit' });
  return f.format(new Date());
}

/** Redraw a photo on a canvas (max 1600 px) and export it: only pixels survive, never EXIF, GPS or camera data. */
async function scrub(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const out = await new Promise(res => c.toBlob(res, 'image/webp', 0.86));
  if (out && out.type === 'image/webp') return out;
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.88));
}
