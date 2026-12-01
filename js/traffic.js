// The shared time bar and the traffic heat. The bar's month drives every seasonal layer (whales, the sanctuary,
// anything whose features carry a season), the context strip (visitors, hotels, fuel, power, water) and, when the
// traffic layer is on, the hour, weekday and holiday of the traffic model.
// Traffic heat: roads glow by how busy they are at a chosen hour, weekday, month, holiday or busy season.
// Model (traffic-profiles.json, built from FHWA TMAS 2025 counts at 18 HDOT counters; see docs/app.md):
//   vehicles in hour h = aadt × monthly[m] × dow[d] × share[weekday|weekend][h]
//   on a State holiday: the weekend shares and the holiday factor replace dow;
//   inside a busy season ("period"): the period factor replaces monthly.
// Each road's `prof` is a counter id (stations[prof]) or an area group (groups[prof]). Holiday and period factors
// come from the counter when it has its own, else from its group. Everything here is modeled except at the
// counters themselves, and the page says so.
// (traffic-profiles.json's `formula` text has an extra "× 24": that gives a daily-rate equivalent, not the
// vehicles in the hour. The page uses the hourly count.)
import { tok } from './style.js';
import { esc } from './layers.js';
import { icon } from './icons.js';
import { islandAt, ISLANDS } from './geo.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const YEAR = '2026';

export class Traffic {
  constructor(app) {
    this.app = app;
    this.meta = null;
    this.profiles = null;
    this.context = null;
    const now = new Date();
    this.t = { hour: 16, dow: 2, month: now.getMonth(), holiday: '', period: '' };
    this.playing = null;
    this.el = document.getElementById('timebar');
    // the context strip follows the view (it used to be computed once, from the map centre, when the bar drew)
    app.map.on('moveend', () => {
      clearTimeout(this._mv);
      this._mv = setTimeout(() => { if (this.built && !this.el.hidden) this.renderCtx(); }, 250);
    });
  }

  /** The island the strip talks about: 'county' when more than one inhabited island is well in view (the Maui Nui
   *  overview), else the island under the middle of the unobstructed part of the map (rail and card left out). */
  viewIsland() {
    const map = this.app.map, pad = this.app.pad(), cv = map.getCanvas();
    // the part of the map not under the rail, the card or the bar
    const W = cv.clientWidth, H = cv.clientHeight;
    const a = map.unproject([pad.left, pad.top]), z = map.unproject([W - pad.right, H - pad.bottom]);
    const v = [Math.min(a.lng, z.lng), Math.min(a.lat, z.lat), Math.max(a.lng, z.lng), Math.max(a.lat, z.lat)];
    const share = k => {
      const ib = ISLANDS[k].bounds;
      const ix = Math.max(0, Math.min(v[2], ib[2]) - Math.max(v[0], ib[0])), iy = Math.max(0, Math.min(v[3], ib[3]) - Math.max(v[1], ib[1]));
      return ix * iy / ((ib[2] - ib[0]) * (ib[3] - ib[1]));
    };
    const vis = ['maui', 'molokai', 'lanai'].filter(k => share(k) > 0.6);
    if (vis.length > 1) return 'county';
    const ll = map.unproject([(pad.left + W - pad.right) / 2, (pad.top + H - pad.bottom) / 2]);
    const at = islandAt([ll.lng, ll.lat]);
    return at === 'kahoolawe' ? 'maui' : at || vis[0] || 'county';
  }

  async attach(meta) {
    this.meta = meta;
    await this.ensureData(meta);
    this.buildBar();
  }
  ensureData(meta = null) {
    if (!this._data) {
      const dir = this.app.manifest.layersDir, ex = this.app.manifest.extras || {};
      const get = async f => { try { const r = await fetch(dir + f); return r.ok ? await r.json() : null; } catch { return null; } };
      this._data = Promise.all([get(meta?.profiles || ex['traffic-profiles'] || 'traffic-profiles.json'), get(meta?.context || ex['traffic-context'] || 'traffic-context.json')])
        .then(([p, c]) => { this.profiles = p; this.context = c; });
    }
    return this._data;
  }
  trafficOn() { return !!(this.meta && this.app.layers.get(this.meta.id)?.on); }
  seasonalOn() { return [...this.app.layers.values()].some(L => L.on && ((L.meta.seasonMask && L.meta.seasonMask !== 4095) || L.meta.seasonPartial)); }
  /** Show the bar when traffic or a seasonal layer is on; traffic-only controls hide without traffic. */
  async refreshBar() {
    const tr = this.trafficOn(), se = this.seasonalOn();
    const vis = tr || se;
    if (vis && !this.built) { await this.ensureData(); this.buildBar(); }
    this.el.hidden = !vis;
    this.el.classList.toggle('no-traffic', !tr);
    if (!tr) this.stop();
    if (vis) this.renderBar();
    this.app.layoutBottom?.();
  }

  // ---- model -------------------------------------------------------------------------------------------
  P() { return this.profiles || {}; }
  profileKeys() {
    const p = this.P();
    return [...new Set([...Object.keys(p.groups || {}), ...Object.keys(p.stations || {}), ...Object.keys(p.hourly || {})])];
  }
  prof(k) {
    const p = this.P();
    return p.stations?.[k] || p.groups?.[k] || p.groups?.all || null;
  }
  groupOf(k) { const p = this.P(); return p.stations?.[k]?.group || (p.groups?.[k] ? k : 'all'); }
  shares(k, weekend) {
    const pr = this.prof(k), p = this.P();
    let arr = weekend ? (pr?.weekend || p.hourly?.[k]?.weekend) : (pr?.weekday || p.hourly?.[k]?.weekday);
    if (!arr || arr.length !== 24) arr = weekend ? FALLBACK.weekend : FALLBACK.weekday;
    return arr;
  }
  monthF(k, m) {
    const pr = this.prof(k), p = this.P();
    const arr = pr?.monthly || p.monthly?.[k] || p.monthly?.all;
    return Array.isArray(arr) && arr.length === 12 ? arr[m] : 1;
  }
  dowF(k, d) {
    const pr = this.prof(k);
    const arr = pr?.dow || this.P().groups?.[this.groupOf(k)]?.dow;
    return Array.isArray(arr) && arr.length === 7 ? arr[d] : 1;
  }
  holiday() { return (this.P().holidays || []).find(h => h.name === this.t.holiday) || null; }
  period() { return (this.P().periods || []).find(h => h.name === this.t.period) || null; }
  eventF(k, ev, kind) {
    const own = this.P().stations?.[k]?.[kind]?.[ev.name];
    if (typeof own === 'number') return own;
    return ev.factorByGroup?.[this.groupOf(k)] ?? ev.factor ?? 1;
  }
  /** vehicles in the chosen hour per vehicle of AADT, for profile k */
  k(k) {
    const h = this.holiday(), per = this.period();
    const weekend = h ? true : this.t.dow >= 5;
    const share = this.shares(k, weekend)[this.t.hour];
    const day = h ? this.eventF(k, h, 'holidays') : this.dowF(k, this.t.dow);
    const season = per ? this.eventF(k, per, 'periods') : this.monthF(k, this.t.month);
    return share * day * season;
  }
  profOf(props) { return props.prof ?? props.profile ?? 'all'; }
  volumeOf(props) { return (Number(props.aadt) || 0) * this.k(this.profOf(props)); }
  volExpr() {
    const keys = this.profileKeys();
    const def = this.k('all');
    const aadt = ['to-number', ['get', 'aadt'], 0];
    if (!keys.length) return ['*', aadt, def];
    const m = ['match', ['to-string', ['coalesce', ['get', 'prof'], ['get', 'profile'], 'all']]];
    for (const p of keys) m.push(p, this.k(p));
    m.push(def);
    return ['*', aadt, m];
  }

  // ---- map layers ---------------------------------------------------------------------------------------
  defs() {
    const id = this.meta.id, src = 'L:' + id;
    const V = () => this.volExpr();
    const LV = () => ['ln', ['max', 1, V()]];
    // log colour ramp: ~5, 30, 120, 400, 1000, 2600 vehicles an hour
    const col = P => ['interpolate', ['linear'], LV(), 1.6, tok(P, '--m-heat-0'), 3.4, tok(P, '--m-heat-1'), 4.8, tok(P, '--m-heat-2'),
      6.0, tok(P, '--m-heat-3'), 6.9, tok(P, '--m-heat-4'), 7.85, tok(P, '--m-heat-5')];
    const wv = s => ['interpolate', ['linear'], LV(), 1.6, 0.2 * s, 4.8, 1 * s, 6.9, 2.6 * s, 8, 4 * s];
    const w = k => ['interpolate', ['exponential', 1.5], ['zoom'], 8, ['*', k * 0.45, wv(1)], 12, ['*', k, wv(1.3)], 16, ['*', k * 2.6, wv(1.3)]];
    // street-level estimates ("typical for this street, not a count") stay faint until you zoom in
    const est = ['==', ['get', 'conf'], 'class-estimate'];
    const op = (a, b) => ['interpolate', ['linear'], ['zoom'], 9, ['case', est, a * 0.25, a], 14, ['case', est, b * 0.7, b]];
    const lay = { 'line-cap': 'round', 'line-join': 'round' };
    const day = () => this.app.isDay();
    return [
      { id: id + '::wash', type: 'line', source: src, slot: 'lines', layout: lay,
        paintFn: P => ({ 'line-color': col(P), 'line-width': w(5), 'line-blur': w(4), 'line-opacity': op(day() ? 0.12 : 0.2, day() ? 0.16 : 0.24) }) },
      { id: id + '::glow', type: 'line', source: src, slot: 'lines', layout: lay,
        paintFn: P => ({ 'line-color': col(P), 'line-width': w(2), 'line-blur': w(1.3), 'line-opacity': op(day() ? 0.45 : 0.55, day() ? 0.55 : 0.65) }) },
      { id: id + '::line', type: 'line', source: src, slot: 'lines', layout: lay, interactive: true,
        paintFn: P => ({ 'line-color': col(P), 'line-width': w(0.55), 'line-opacity': op(0.9, 1) }) },
    ];
  }

  update() {
    this.app.applySeason?.();
    if (!this.meta) { this.renderBar(); this.app.saveHash?.(); return; }
    const map = this.app.map, P = this.app.P;
    for (const d of this.defs()) {
      if (!map.getLayer(d.id)) continue;
      const p = d.paintFn(P);
      for (const k of ['line-color', 'line-width', 'line-blur']) if (p[k]) map.setPaintProperty(d.id, k, p[k]);
    }
    this.renderBar();
    this.app.saveHash?.();
  }

  show() { this.refreshBar(); }

  // ---- time bar -----------------------------------------------------------------------------------------
  buildBar() {
    this.built = true;
    const p = this.P();
    const sel = document.getElementById('tb-holiday');
    const hol = (p.holidays || []).map(h => `<option value="h:${esc(h.name)}">${esc(h.name)}</option>`).join('');
    const per = (p.periods || []).map(h => `<option value="p:${esc(h.name)}">${esc(h.name.replace(/ \(.*\)$/, ''))}</option>`).join('');
    sel.innerHTML = '<option value="">No holiday or season</option>' + (hol ? `<optgroup label="Holidays (the day itself)">${hol}</optgroup>` : '') + (per ? `<optgroup label="Busy seasons">${per}</optgroup>` : '');
    sel.onchange = () => {
      const v = sel.value;
      this.t.holiday = v.startsWith('h:') ? v.slice(2) : '';
      this.t.period = v.startsWith('p:') ? v.slice(2) : '';
      const h = this.holiday(), pr = this.period();
      const date = h ? (h.dates?.[YEAR] || Object.values(h.dates || {})[0]) : pr ? (pr.ranges?.[YEAR] || Object.values(pr.ranges || {})[0])?.[0] : null;
      if (date) {
        const dt = new Date(date + 'T12:00:00');
        this.t.month = dt.getMonth();
        if (h) this.t.dow = (dt.getDay() + 6) % 7;
      }
      this.update();
    };
    const months = document.getElementById('tb-months');
    months.innerHTML = MONTHS.map((m, i) => `<button type="button" data-m="${i}" aria-pressed="false" aria-label="${m}"><i></i>${m[0]}</button>`).join('');
    months.onclick = e => { const b = e.target.closest('button[data-m]'); if (b) { this.t.month = +b.dataset.m; this.t.period = ''; this.t.holiday = ''; sel.value = ''; this.update(); } };
    const seg = document.getElementById('tb-days');
    seg.innerHTML = DAYS.map((d, i) => `<button type="button" data-d="${i}" aria-pressed="false">${d}</button>`).join('');
    seg.onclick = e => { const b = e.target.closest('[data-d]'); if (b) { this.t.dow = +b.dataset.d; this.t.holiday = ''; if (sel.value.startsWith('h:')) sel.value = ''; this.update(); } };
    const range = document.getElementById('tb-range');
    range.oninput = () => { this.t.hour = +range.value; this.update(); };
    document.getElementById('tb-play').onclick = () => (this.playing ? this.stop() : this.play());
    document.getElementById('tb-mod').hidden = !(this.meta?.modeled ?? true);
    document.getElementById('tb-mod').title = p.measuredVsModeled || 'Hourly and seasonal volumes are modeled from counts';
    this.renderBar();
  }

  play() {
    const btn = document.getElementById('tb-play');
    btn.innerHTML = icon('pause'); btn.setAttribute('aria-label', 'Pause');
    const step = () => { this.t.hour = (this.t.hour + 1) % 24; this.update(); };
    this.playing = setInterval(step, this.app.reduced ? 1600 : 700);
  }
  stop() {
    if (this.playing) clearInterval(this.playing);
    this.playing = null;
    const btn = document.getElementById('tb-play');
    if (btn) { btn.innerHTML = icon('play'); btn.setAttribute('aria-label', 'Play the day'); }
  }

  setNow() {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Honolulu', hour: 'numeric', hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' });
    const parts = Object.fromEntries(f.formatToParts(new Date()).map(p => [p.type, p.value]));
    const iso = `${parts.year}-${parts.month}-${parts.day}`;
    this.t.hour = (+parts.hour) % 24;
    this.t.dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
    if (this.t.dow < 0) this.t.dow = 0;
    this.t.month = (+parts.month) - 1;
    const h = (this.P().holidays || []).find(h => Object.values(h.dates || {}).includes(iso));
    const per = (this.P().periods || []).find(pr => Object.values(pr.ranges || {}).some(([a, b]) => iso >= a && iso <= b));
    this.t.holiday = h ? h.name : '';
    this.t.period = !h && per ? per.name : '';
    const sel = document.getElementById('tb-holiday');
    sel.value = h ? 'h:' + h.name : per ? 'p:' + per.name : '';
    this.update();
  }

  hourLabel(h) { return h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`; }

  renderBar() {
    if (!this.built) return;
    const P = this.app.P;
    document.getElementById('tb-range').value = this.t.hour;
    const [n, ap] = this.hourLabel(this.t.hour).split(' ');
    document.getElementById('tb-hour').innerHTML = `${n}<small>${ap}</small>`;
    const h = this.holiday(), per = this.period();
    document.querySelectorAll('#tb-days [data-d]').forEach(b => b.setAttribute('aria-pressed', String(!h && +b.dataset.d === this.t.dow)));
    const k = 'all';
    const mf = MONTHS.map((_, i) => this.monthF(k, i));
    const mx = Math.max(...mf), mn = Math.min(...mf);
    document.querySelectorAll('#tb-months button').forEach((b, i) => {
      b.setAttribute('aria-pressed', String(i === this.t.month));
      b.querySelector('i').style.height = (mx === mn ? 60 : 25 + 75 * (mf[i] - mn) / (mx - mn)) + '%';
      b.title = `${MONTHS[i]}: ${(mf[i] * 100).toFixed(0)}% of an average month at all counters`;
    });
    const hs = this.shares(k, h ? true : this.t.dow >= 5), hm = Math.max(...hs);
    const pts = hs.map((v, i) => `${(i / 23 * 240).toFixed(1)},${(17 - v / hm * 15).toFixed(1)}`).join(' ');
    document.getElementById('tb-curve').innerHTML =
      `<polyline points="${pts}" fill="none" stroke="${tok(P, '--accent')}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>` +
      `<line x1="${this.t.hour / 23 * 240}" x2="${this.t.hour / 23 * 240}" y1="0" y2="18" stroke="${tok(P, '--fg')}" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    document.getElementById('tb-legend').innerHTML =
      `<span class="heatkey" style="background:linear-gradient(90deg,${['0', '1', '2', '3', '4', '5'].map(n => tok(P, '--m-heat-' + n)).join(',')})"></span>vehicles an hour <span class="num">5 · 100 · 1,000+</span>`;
    this.renderCtx();
    this.renderSeasons();
  }

  /** The context strip: what else the month brings (visitors on the island in view, fuel, power), measured series. */
  renderCtx() {
    const h = this.holiday(), per = this.period();
    const ctx = document.getElementById('tb-ctx');
    const parts = [];
    const isl = this.viewIsland();
    const series = id => (this.context?.series || []).find(x => x.id === id);
    if (isl === 'county') {
      // the overview: all three inhabited islands, added up for the same month and year
      const ss = ['maui', 'molokai', 'lanai'].map(k => series('visitors-on-island-' + k)).filter(Boolean);
      const vs = ss.map(x => monthValue(x, this.t.month));
      if (ss.length === 3 && vs.every(v => v && v.year === vs[0].year)) {
        const tot = vs.reduce((a, v) => a + v.value, 0);
        parts.push(`<span title="${esc('Maui, Molokaʻi and Lānaʻi added up. ' + (ss[0].note || ''))}">Visitors in Maui County: <b>${fmtV(tot, ss[0])}</b> <small>${MONTHS[this.t.month]} ${vs[0].year}</small></span>`);
      }
    }
    const want = [...(isl === 'county' ? [] : [`visitors-on-island-${isl}`]), 'hotel-occupancy-pva31', 'gasoline-maui-county', 'electricity-sold-maui'];
    for (const id of want) {
      const s = series(id);
      if (!s) continue;
      const v = monthValue(s, this.t.month);
      if (!v) continue;
      parts.push(`<span title="${esc((s.note || '') + (s.measured === false ? ' (modeled)' : ''))}">${esc(shortTitle(s))} <b>${fmtV(v.value, s)}</b> <small>${MONTHS[this.t.month]} ${v.year}</small></span>`);
    }
    const water = (this.context?.gaps || []).find(g => /water/i.test(g));
    if (water) parts.push(`<span title="${esc(water)}">Water by month: <b>not published</b></span>`);
    const finds = this.P().findings || [];
    if (h && finds[0]) parts.push(`<span class="finding">${esc(finds[0])}</span>`);
    else if (per && finds[2]) parts.push(`<span class="finding">${esc(finds[2])}</span>`);
    const fuel = this.app.fuel?.monthPrice(this.t.month);
    if (!fuel) this.app.fuel?.wantSeries();
    if (fuel) parts.push(`<span title="${esc(fuel.title)}">Gasoline, Kahului–Wailuku average <b>$${fuel.price.toFixed(2)}</b> <small>${MONTHS[this.t.month]} ${fuel.year}</small></span>`);
    const wh = this.whaleNote();
    if (wh) parts.push(`<span>Koholā (humpbacks) <b>${esc(wh)}</b></span>`);
    if (this.trafficOn()) parts.push(`<span class="badge mod" title="${esc(this.P().method || '')}">Counts ${esc(this.P().asOf || '')} · modeled by hour</span>`);
    ctx.innerHTML = parts.join('');
  }

  whaleNote() {
    const m = this.t.month + 1;
    const s = this.app.layers.get('ocean-whales')?.meta?.season;
    const mo = s?.months || [11, 12, 1, 2, 3, 4, 5], pk = s?.peak || [1, 2, 3];
    if (!['ocean-whales', 'ocean-whale-sightings', 'ocean-sanctuary'].some(id => this.app.layers.get(id)?.on)) return '';
    return pk.includes(m) ? 'peak season' : mo.includes(m) ? 'in season' : 'out of season (Nov–May)';
  }

  /** One row per season among the layers that are on: twelve cells, in season, peak, the chosen month ringed. */
  renderSeasons() {
    const box = document.getElementById('tb-seasons');
    if (!box) return;
    const seen = new Map();
    const addS = (s, name) => {
      if (!s?.months || s.months.length >= 12) return;
      const k = s.months.join(',') + '|' + (s.peak || []).join(',');
      if (!seen.has(k)) seen.set(k, { s, names: [] });
      if (!seen.get(k).names.includes(name)) seen.get(k).names.push(name);
    };
    for (const L of this.app.layers.values()) if (L.on) addS(L.meta.season, L.meta.title);
    for (const c of this.app.species?.pinned() || []) addS(c.season, c.hawaiian || c.english);
    const rows = [...seen.values()].map(({ s, names }) => {
      const cells = MONTHS.map((mn, i) => {
        const on = s.months.includes(i + 1), pk = (s.peak || []).includes(i + 1);
        return `<i class="${pk ? 'pk' : on ? 'in' : ''}${i === this.t.month ? ' now' : ''}" title="${mn}${pk ? ': peak' : on ? ': in season' : ''}"></i>`;
      }).join('');
      const shown = names.slice(0, 3);
      const more = names.length - shown.length;
      return `<div class="srow"><span class="sn" title="${esc(names.join(' · '))}">${shown.map(n => `<span class="schip">${esc(n)}</span>`).join('')}${more > 0 ? `<span class="schip more" title="${esc(names.slice(3).join(' · '))}">+${more}</span>` : ''}</span><span class="scells"><span class="cells">${cells}</span><span class="sl">${esc(seasonWords(s))}</span></span></div>`;
    });
    box.innerHTML = rows.join('');
    box.hidden = !rows.length;
  }

  describe() {
    const h = this.holiday(), per = this.period();
    return `${this.hourLabel(this.t.hour)}, ${h ? h.name : DAYS[this.t.dow]}, ${per ? per.name.replace(/ \(.*\)$/, '') : MONTHS[this.t.month]}`;
  }
}

function seasonWords(s) {
  const span = a => a.length ? `${MONTHS[a[0] - 1]}–${MONTHS[a[a.length - 1] - 1]}` : '';
  return `${span(s.months)}${s.peak?.length ? `, peak ${span(s.peak)}` : ''}`;
}

function monthValue(s, m) {
  if (!Array.isArray(s.values) || !s.start) return null;
  const [y0, m0] = s.start.split('-').map(Number);
  let best = null;
  s.values.forEach((v, i) => {
    if (v === null || v === undefined) return;
    const mm = (m0 - 1 + i) % 12, yy = y0 + Math.floor((m0 - 1 + i) / 12);
    if (mm === m) best = { value: v, year: yy };
  });
  return best;
}
function shortTitle(s) {
  const t = s.title || s.label || s.id;
  return t.replace(/^Visitors on any given day, /, 'Visitors on ').replace(/ \(liquid fuel tax base\)/, '').replace(/, all hotels/, ' hotels').replace(/Hotel occupancy, /, 'Hotel occupancy, ').replace(/ \(all customers\)/, '') + ':';
}
function fmtV(v, s) {
  const u = s.unit || '';
  if (/percent/.test(u)) return `${Number(v).toFixed(0)}%`;
  if (/dollars/.test(u)) return `$${Number(v).toFixed(2)}`;
  const unit = /gallons/.test(u) ? ' gal' : /kWh/.test(u) ? ' kWh' : '';
  if (v >= 1e6) return (v / 1e6).toFixed(1) + ' million' + unit;
  return Math.round(v).toLocaleString('en-US') + unit;
}

// Used only when traffic-profiles.json has no curve: a generic two-peak weekday and a late weekend.
const FALLBACK = {
  weekday: [0.008, 0.005, 0.004, 0.005, 0.012, 0.03, 0.058, 0.074, 0.066, 0.057, 0.055, 0.057, 0.058, 0.059, 0.062, 0.068, 0.072, 0.068, 0.054, 0.041, 0.032, 0.025, 0.018, 0.012],
  weekend: [0.014, 0.009, 0.006, 0.005, 0.006, 0.012, 0.022, 0.035, 0.05, 0.062, 0.068, 0.071, 0.072, 0.071, 0.069, 0.067, 0.064, 0.06, 0.053, 0.045, 0.037, 0.03, 0.022, 0.015],
};
