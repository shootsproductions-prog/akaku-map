// The reading card on the right: one feature, one layer's sources, or a tool's answer.
import { icon } from './icons.js';
import { esc, GROUP_BY_ID, legendHTML } from './layers.js';
import { fmtDist, compass, ISLANDS } from './geo.js';

const ISL = k => ISLANDS[k]?.name || '';
const human = s => String(s || '').replace(/[_-]+/g, ' ').replace(/^\w/, c => c.toUpperCase());
const MEMA = 'https://www.mauicounty.gov/983/MEMA-Alerts';

// cross-links between layers, for "See also" (only layers that exist are shown)
const SEE_ALSO = {
  'ready-evac-zones': ['ready-shelters', 'ready-ways-out', 'ready-tsunami'],
  'ready-tsunami': ['ready-tsunami-extreme', 'ready-shelters', 'ready-sirens', 'ready-ways-out'],
  'ready-tsunami-extreme': ['ready-tsunami', 'ready-shelters'],
  'ready-shelters': ['ready-ways-out', 'ready-evac-zones', 'ready-tsunami'],
  'ready-ways-out': ['ready-emergency-access', 'ready-shelters', 'ready-evac-zones'],
  'ready-fire2023': ['ready-wildfire-risk', 'lahaina-fire-2023', 'lahaina-rebuild', 'parks-historic'],
  'lahaina-fire-2023': ['lahaina-rebuild', 'lahaina-interim-housing', 'ready-fire2023'],
  'ready-wildfire-risk': ['ready-fire2023', 'ready-fire-stations'],
  'housing-vr-share': ['housing-complexes', 'land-resort', 'land-zoning'],
  'housing-complexes': ['housing-vr-share', 'land-resort'],
  'energy-plants': ['energy-schematic', 'energy-pipeline', 'energy-mix'],
  'energy-pipeline': ['energy-plants', 'energy-schematic'],
  'energy-schematic': ['energy-plants', 'energy-mix'],
  'energy-history': ['energy-plants'],
  'move-bus-stops': ['move-bus-routes'],
  'move-bus-routes': ['move-bus-stops'],
  'land-zoning': ['land-state-districts', 'housing-vr-share'],
  'parks-historic': ['parks-historic-districts'],
  'parks-historic-districts': ['parks-historic'],
};

export class Card {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('card');
    this.body = document.getElementById('card-body');
    this.mode = null;
    document.getElementById('card-close').onclick = () => this.close();
    document.getElementById('card-link').onclick = () => this.app.copyLink();
    // citation marks jump to their source inside the card, without touching the page's link
    this.body.addEventListener('click', e => {
      const a = e.target.closest('a.cite');
      if (!a) return;
      e.preventDefault();
      const t = this.body.querySelector('#src-' + CSS.escape(a.dataset.src || ''));
      if (t) { t.scrollIntoView({ block: 'center', behavior: this.app.reduced ? 'auto' : 'smooth' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 1200); }
    });
  }

  open({ eyebrow, icon: ic = 'info', color = '', title, sub = '', mode = 'feature' }) {
    this.mode = mode;
    this.el.hidden = false;
    document.body.classList.add('card-open');
    this.el.style.setProperty('--c', color || 'var(--muted)');
    document.getElementById('card-eyebrow').innerHTML = `${icon(ic)}<span>${esc(eyebrow)}</span>`;
    document.getElementById('card-title').textContent = title;
    document.getElementById('card-sub').textContent = sub;
    document.getElementById('ask-form').hidden = mode !== 'ask';
    this.body.scrollTop = 0;
    this.app.layoutBottom();
  }

  close() {
    this.el.hidden = true;
    document.body.classList.remove('card-open');
    const was = this.mode;
    this.mode = null;
    this.app.onCardClose(was);
    this.app.layoutBottom();
  }

  loading(title, eyebrow = 'Reading the map', ic = 'target') {
    this.open({ eyebrow, icon: ic, title, mode: 'report' });
    this.body.innerHTML = '<div class="skel" style="width:70%"></div><div class="skel"></div><div class="skel" style="width:85%"></div>';
  }

  // ---------------------------------------------------------------------------------------------------
  async feature(layerId, fid) {
    const app = this.app;
    const L = app.layers.get(layerId);
    if (!L) return;
    const meta = L.meta;
    if (layerId === 'lifelines') {
      const id = String(fid);
      await app.lifelines.loadGraph();
      if (app.lifelines.graph?.nodes?.[id]) return app.lifelines.cascade(id);
      return app.lifelines.edgeCard(id);
    }
    const f = await app.getFeature(layerId, fid);
    if (!f) { app.toast('That feature is not in the current data.'); return; }
    const p = f.properties || {};
    const color = app.colorOf(meta);
    app.select(layerId, f);
    this.current = { layer: layerId, id: p.id, at: f.at };
    app.saveHash();
    const subBits = [human(p.kind), ISL(p.island), p.asOf ? 'as of ' + p.asOf : ''].filter(Boolean);
    this.open({ eyebrow: meta.title, icon: meta.icon, color, title: p.name || meta.title, sub: subBits.join(' · '), mode: 'feature' });

    const parts = [];
    if (p.summary) parts.push(`<p class="lead">${esc(p.summary)}</p>`);
    if (meta.geometry === 'heat' && app.traffic.meta) {
      const v = app.traffic.volumeOf(p);
      parts.push(`<div class="note mod"><b>Modeled</b> for ${esc(app.traffic.describe())}: about <span class="num">${Math.round(v).toLocaleString('en-US')}</span> vehicles an hour${p.aadt ? `, from an average of <span class="num">${Number(p.aadt).toLocaleString('en-US')}</span> a day` : ''}.</div>`);
    }
    if (typeof p.vr_share === 'number') {
      parts.push(`<div class="sec"><h4>Visitor-class share</h4><div style="height:10px;border-radius:5px;background:var(--panel-2);overflow:hidden"><div style="height:100%;width:${Math.round(p.vr_share * 100)}%;background:${color}"></div></div><p class="note" style="margin-top:6px">${Math.round(p.vr_share * 100)}% of homes here are in vacation-rental, time-share or hotel tax classes${p.suppressed ? ' (counts too small to show: suppressed)' : ''}.</p></div>`);
    }
    if (meta.modeled || p.modeled) parts.push(`<div class="note mod"><b>Modeled.</b> ${esc(meta.method || 'This layer is estimated, not measured.')}</div>`);
    if (meta.group === 'ready') parts.push(readyNote(meta));
    if (meta.note) parts.push(`<div class="note">${esc(meta.note)}.</div>`);
    if (layerId === 'energy-fuel-prices') parts.push(await app.fuel.cardHTML(p));
    if (layerId === 'ocean-iceage-coast') parts.push(iceAgeHTML(meta, p));
    if (typeof p.minDepthM === 'number') parts.push(`<div class="stat-line"><span class="pill">${p.minDepthM.toLocaleString('en-US')}–${p.maxDepthM.toLocaleString('en-US')} m <small>(${(p.minDepthFt || 0).toLocaleString('en-US')}–${(p.maxDepthFt || 0).toLocaleString('en-US')} ft)</small></span>${p.areaKm2 ? `<span class="pill">${Math.round(p.areaKm2).toLocaleString('en-US')} km²</span>` : ''}</div>`);
    if (meta.season?.months?.length || p.season?.months?.length) parts.push(seasonHTML(p.season || meta.season, app.traffic?.t?.month));
    if (/^ocean-water-(quality|classes)$/.test(layerId)) parts.push(`<div class="note">Not swim advice. Official beach advisories come from the State Department of Health: <a href="https://eha-cma.hawaii.gov/Beach/" target="_blank" rel="noopener">DOH Clean Water Branch beach page</a>.</div>`);
    if (meta.credit) parts.push(`<p class="note">${esc(meta.credit)}</p>`);
    const charts = chartsHTML(p, color);
    if (charts) parts.push(charts);
    if (p.details && Object.keys(p.details).length) {
      parts.push(`<div class="sec"><h4>${icon('stack')}Details</h4><dl class="kv">${Object.entries(p.details).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${linkify(v)}</dd>`).join('')}</dl></div>`);
    }
    if (Array.isArray(p.links) && p.links.length) {
      parts.push(`<div class="sec"><h4>${icon('link')}On Akakū</h4><div class="srcs">${p.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener"><b>${esc(l.title)}</b><small>${esc(host(l.url))}</small></a>`).join('')}</div></div>`);
    }
    parts.push(sourcesHTML(meta, p.src));
    parts.push(`<div id="card-rel"></div>`);
    parts.push(`<div class="btnrow">
      <button type="button" class="btn primary" id="cf-here">${icon('target')}What's here</button>
      <button type="button" class="btn" id="cf-zoom">${icon('locate')}Zoom to</button>
      <button type="button" class="btn" id="cf-link">${icon('link')}Copy link</button>
      <button type="button" class="btn" id="cf-layer">${icon('info')}About this layer</button></div>`);
    this.body.innerHTML = parts.join('');
    if (layerId === 'energy-fuel-prices') app.fuel.wireCard(this.body, p);
    this.body.querySelector('#cf-here').onclick = () => f.at && app.report(f.at);
    this.body.querySelector('#cf-zoom').onclick = () => app.zoomToFeature(f);
    this.body.querySelector('#cf-link').onclick = () => app.copyLink();
    this.body.querySelector('#cf-layer').onclick = () => this.layer(layerId);
    this.related(layerId, f);
  }

  async related(layerId, f) {
    const app = this.app;
    const p = f.properties;
    const box = this.body.querySelector('#card-rel');
    if (!box) return;
    const rel = Array.isArray(p.rel) ? p.rel : [];
    const relFeats = [], relLayers = [], relSpecies = [];
    for (const r of rel) {
      const s = String(r);
      if (s.startsWith('species:')) { relSpecies.push(s.slice(8)); continue; }
      if (s.startsWith('layer:') && app.layers.has(s.slice(6))) { relLayers.push(s.slice(6)); continue; }
      if (app.layers.has(s)) { relLayers.push(s); continue; }
      const k = s.indexOf(':');
      const lid = k > 0 ? s.slice(0, k) : null;
      if (lid && app.layers.has(lid)) relFeats.push([lid, s]);
    }
    const rows = [];
    for (const [lid, fidFull] of relFeats.slice(0, 8)) {
      const g = await app.getFeature(lid, fidFull) || await app.getFeature(lid, fidFull.slice(lid.length + 1));
      if (g) rows.push(listRow(app, lid, g.properties.id, g.properties.name || app.layers.get(lid).meta.title, app.layers.get(lid).meta.title, ''));
    }
    let near = [];
    if (f.at && app.layers.get(layerId).meta.geometry === 'point') {
      const n = await app.ask('nearest', { p: f.at, ids: [layerId], k: 4 });
      near = (n[layerId] || []).filter(x => x.id !== p.id).slice(0, 3);
    }
    const also = [...new Set([...(SEE_ALSO[layerId] || []), ...relLayers, ...(app.layers.get(layerId).meta.seeAlso || [])])].filter(id => app.layers.has(id) && id !== layerId);
    let html = '';
    if (rows.length) html += `<div class="sec"><h4>${icon('link')}Connected</h4><div class="list">${rows.join('')}</div></div>`;
    await app.species.ready;
    const sp = relSpecies.map(id => app.species.byId.get(id)).filter(Boolean);
    if (sp.length) html += `<div class="sec"><h4>${icon('species')}Species here</h4><div class="chips wrap">${sp.map(c => `<button type="button" class="chip" data-spc="${esc(c.id)}">${icon(app.species.iconOf(c))}${esc(c.hawaiian || c.english)}</button>`).join('')}</div></div>`;
    if (near.length) html += `<div class="sec"><h4>${icon('pin')}Nearby in this layer</h4><div class="list">${near.map(x => listRow(app, layerId, x.id, x.name, x.summary, fmtDist(x.d) + ' ' + (x.brg !== null ? compass(x.brg) : ''))).join('')}</div></div>`;
    if (also.length) html += `<div class="sec"><h4>${icon('layers')}See also</h4><div class="chips" style="flex-wrap:wrap">${also.map(id => { const m = app.layers.get(id).meta; return `<button type="button" class="chip" data-layer="${esc(id)}" aria-pressed="${app.layers.get(id).on}" style="--c:${app.colorOf(m)}">${icon(m.icon)}${esc(m.title)}</button>`; }).join('')}</div></div>`;
    box.innerHTML = html;
    wireList(app, box);
    box.querySelectorAll('[data-spc]').forEach(b => b.onclick = () => app.species.open(b.dataset.spc, { show: true }));
  }

  // ---------------------------------------------------------------------------------------------------
  layer(id) {
    const app = this.app;
    const L = app.layers.get(id);
    if (!L) return;
    const m = L.meta, color = app.colorOf(m);
    const g = GROUP_BY_ID[m.group];
    this.open({ eyebrow: g ? g.title : m.group, icon: m.icon, color, title: m.title, sub: [m.short, m.asOf ? 'as of ' + m.asOf : ''].filter(Boolean).join(' · '), mode: 'layer' });
    const counts = m.counts ? Object.entries(m.counts).filter(([, v]) => v).map(([k, v]) => `<span class="pill"><b class="num">${v}</b> ${esc(ISL(k) || k)}</span>`).join('') : '';
    const parts = [];
    if (m.sample) parts.push(`<div class="note alert"><b>Sample data.</b> This layer is a small test sample, not real data.</div>`);
    parts.push(`<p class="lead">${esc(m.description || '')}</p>`);
    if (m.modeled) parts.push(`<div class="note mod"><b>Modeled.</b> Parts of this layer are estimated, not measured. The method says how.</div>`);
    if (m.group === 'ready') parts.push(readyNote(m));
    if (m.id === 'lifelines') parts.push(`<div class="btnrow"><button type="button" class="btn primary" id="cl-ll">${icon('link')}Open Lifelines</button></div>`);
    if (m.id === 'ocean-iceage-coast') parts.push(iceAgeHTML(m, null));
    if (m.note) parts.push(`<div class="note">${esc(m.note)}.</div>`);
    if (m.season?.months?.length) parts.push(seasonHTML(m.season, app.traffic?.t?.month));
    if (m.group === 'eco' || m.group === 'ocean') parts.push(`<div class="btnrow"><button type="button" class="btn" id="cl-sp">${icon('species')}Species cards</button></div>`);
    if (/^ocean-water-(quality|classes)$/.test(m.id)) parts.push(`<div class="note">Not swim advice. Official beach advisories come from the State Department of Health: <a href="https://eha-cma.hawaii.gov/Beach/" target="_blank" rel="noopener">DOH Clean Water Branch beach page</a>.</div>`);
    if (m.credit) parts.push(`<p class="note">${esc(m.credit)}</p>`);
    if (m.id === 'energy-fuel-prices') parts.push('<div id="fuel-extra"></div>');
    const lg = legendHTML(m, app.P);
    if (lg) parts.push(`<div class="sec"><h4>Key</h4>${lg.replace('class="legend"', 'class="legend" style="grid-column:auto"')}</div>`);
    if (counts) parts.push(`<div class="sec"><h4>By island</h4><div class="stat-line">${counts}</div></div>`);
    const kv = [['How it was made', m.method], ['What it does not show', m.limits], ['Privacy', m.privacy], ['Seen from zoom', m.minZoom ? String(m.minZoom) : ''], ['File', m.bytes ? `${(m.bytes / 1e6).toFixed(m.bytes < 1e6 ? 2 : 1)} MB` : '']].filter(([, v]) => v);
    parts.push(`<div class="sec"><h4>${icon('info')}About the data</h4><dl class="kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`);
    parts.push(sourcesHTML(m, null));
    parts.push(`<div class="btnrow"><button type="button" class="btn primary" id="cl-tog">${L.on ? 'Turn off' : 'Turn on'}</button>${m.geometry !== 'data' ? `<button type="button" class="btn" id="cl-zoom">${icon('locate')}Show all</button>` : ''}</div>`);
    if (m.geometry === 'data') parts.splice(2, 0, dataLayerHTML(app, m));
    this.body.innerHTML = parts.join('');
    this.body.querySelector('#cl-tog').onclick = async () => { await app.setLayer(id, !app.layers.get(id).on); this.layer(id); };
    const z = this.body.querySelector('#cl-zoom');
    if (z) z.onclick = () => app.zoomToLayer(id);
    if (m.geometry === 'data') app.fillDataLayer(m, this.body);
    this.body.querySelector('#cl-ll')?.addEventListener('click', async () => { if (!app.layers.get('lifelines').on) await app.setLayer('lifelines', true); else app.lifelines.panel(); });
    this.body.querySelector('#cl-sp')?.addEventListener('click', () => app.species.browse());
    const fx = this.body.querySelector('#fuel-extra');
    if (fx) app.fuel.layerHTML().then(h => { if (this.body.contains(fx)) { fx.innerHTML = h; app.fuel.wireAdd(fx); } });
  }
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function seasonHTML(s, now) {
  if (!s?.months?.length) return '';
  if (s.months.length >= 12) return `<div class="sec"><h4>${icon('clock')}Season</h4><p>All year: not seasonal.${s.peak?.length ? ` A weak computed peak in ${s.peak.map(m => MON[m - 1]).join(', ')}.` : ''}</p>${s.note ? `<p class="note" style="margin-top:6px">${esc(s.note)}</p>` : ''}</div>`;
  const cells = MON.map((m, i) => `<i class="${(s.peak || []).includes(i + 1) ? 'pk' : s.months.includes(i + 1) ? 'in' : ''}${i === now ? ' now' : ''}"><b>${m[0]}</b></i>`).join('');
  return `<div class="sec"><h4>${icon('clock')}Season</h4><div class="cells big">${cells}</div>${s.note ? `<p class="note" style="margin-top:6px">${esc(s.note)}</p>` : ''}<p class="note" style="margin-top:6px">The time bar's month shows what is in season.</p></div>`;
}

/** "Maui Nui was one island": the ice-age explainer, from the layer's meta and the feature's areas. */
export function iceAgeHTML(m, p) {
  const sl = m.seaLevel || {}, sd = m.sillDepthsM || {};
  const names = { auau: 'ʻAuʻau (Maui–Lānaʻi)', kalohi: 'Kalohi (Lānaʻi–Molokaʻi)', alalakeiki: 'ʻAlalākeiki (Maui–Kahoʻolawe)', pailolo: 'Pailolo (Maui–Molokaʻi)', kealaikahiki: 'Kealaikahiki (Lānaʻi–Kahoʻolawe)' };
  const area = p && typeof p.areaKm2 === 'number' ? `<div class="stat-line"><span class="pill">Then <b class="num">${Math.round(p.areaKm2).toLocaleString('en-US')} km²</b></span><span class="pill">Today <b class="num">${Math.round(p.presentKm2 || 0).toLocaleString('en-US')} km²</b></span></div>` : '';
  return `<div class="explainer"><h4>${icon('history')}Maui Nui was one island</h4>
    <p>At the last ice age, ${esc(sl.when || 'about 18,000 to 21,000 years ago')}, so much water was held in ice sheets that the sea stood about ${Math.abs(sl.lgm_m || 120)} m (about ${Math.abs(sl.lgm_ft || 390)} ft) lower. The shallow sea floor between Maui, Molokaʻi and Lānaʻi was dry land, and the three were one island, Maui Nui: about 5,640 km², nearly twice the land they have today. Maui and Molokaʻi were joined through Lānaʻi; the Pailolo Channel stayed sea. Kahoʻolawe stayed its own island.</p>
    ${area}
    <dl class="kv">${Object.entries(sd).map(([k, v]) => `<dt>${esc(names[k] || k)}</dt><dd>about ${Math.round(v / 5) * 5} m at its shallowest${v <= Math.abs(sl.lgm_m || 120) ? ' · dry at 120 m' : ''}</dd>`).join('')}</dl>
    <p class="note mod" style="margin-top:6px"><b>Modeled</b> from today's sea floor; it does not correct for sinking, reef growth or sediment. Approximate, not for navigation. The dashed line is a 150 m comparison, not a dated shore.</p></div>`;
}

export function sourcesHTML(meta, srcIds) {
  const all = meta.sources || [];
  const use = srcIds && srcIds.length ? all.filter(s => srcIds.includes(s.id)) : all;
  const list = (use.length ? use : all);
  if (!list.length) return '';
  return `<div class="sec"><h4>${icon('library')}Sources</h4><div class="srcs">${list.map(s => {
    const meta2 = [s.date, s.license].filter(Boolean).map(esc).join(' · ');
    return s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener"><b>${esc(s.title)}</b><small>${esc(host(s.url))}${meta2 ? ' · ' + meta2 : ''}</small></a>`
                 : `<span><b>${esc(s.title)}</b><small>${meta2}</small></span>`;
  }).join('')}${meta.asOf ? `<small style="color:var(--faint)">Layer as of ${esc(meta.asOf)}</small>` : ''}</div></div>`;
}

export function readyNote(meta) {
  // kept on every Be ready card, every What's here and in Ask's rules
  const url = meta.officialAlerts?.url || MEMA;
  return `<div class="note alert">This map is for learning routes, zones and places ahead of time, when there is no emergency. It is not an alert service and shows no live conditions. In an emergency, follow official instructions. <b>Official alerts:</b> <a href="${esc(url)}" target="_blank" rel="noopener">sign up at the County of Maui MEMA alerts page</a>.</div>`;
}

export function listRow(app, layerId, fid, title, sub, right, extra = '') {
  const m = app.layers.get(layerId)?.meta;
  const c = m ? app.colorOf(m) : 'var(--muted)';
  return `<button type="button" data-layer-f="${esc(layerId)}" data-fid="${esc(fid)}" style="--c:${c}" ${extra}><span class="sw">${icon(m?.icon || 'pin')}</span><span><span class="t">${esc(title)}</span>${sub ? `<span class="s">${esc(trim(sub, 110))}</span>` : ''}</span><span class="d">${esc(right || '')}</span></button>`;
}

export function wireList(app, root) {
  root.querySelectorAll('[data-layer-f]').forEach(b => b.onclick = async () => {
    const lid = b.dataset.layerF;
    if (!app.layers.get(lid).on) await app.setLayer(lid, true);
    const f = await app.getFeature(lid, b.dataset.fid);
    if (f) app.zoomToFeature(f, true);
    app.card.feature(lid, b.dataset.fid);
  });
  root.querySelectorAll('[data-layer]').forEach(b => b.onclick = async () => {
    const id = b.dataset.layer;
    await app.setLayer(id, !app.layers.get(id).on);
    b.setAttribute('aria-pressed', String(app.layers.get(id).on));
  });
}

// small charts for features that carry series (traffic counters: years, 365 days, 24 hours)
function chartsHTML(p, color) {
  const out = [];
  const hist = p.aadtHistory && typeof p.aadtHistory === 'object' ? Object.entries(p.aadtHistory).filter(([, v]) => typeof v === 'number') : [];
  if (hist.length > 2) {
    const mx = Math.max(...hist.map(([, v]) => v)), W = 340, H = 56, bw = W / hist.length;
    const bars = hist.map(([y, v], i) => `<rect x="${i * bw + 2}" y="${H - 14 - (v / mx) * (H - 22)}" width="${bw - 4}" height="${(v / mx) * (H - 22)}" rx="2" fill="${color}" opacity="${i === hist.length - 1 ? 1 : 0.55}"><title>${y}: ${v.toLocaleString('en-US')}</title></rect><text x="${i * bw + bw / 2}" y="${H - 2}" text-anchor="middle" font-size="9" fill="var(--muted)" font-family="var(--font-data)">${String(y).slice(2)}</text>`).join('');
    out.push(`<div class="sec"><h4>Average day by year</h4><svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="Average daily vehicles ${hist[0][0]} to ${hist[hist.length - 1][0]}">${bars}</svg></div>`);
  }
  if (Array.isArray(p.daily2025) && p.daily2025.length > 300) {
    const v = p.daily2025.filter(x => typeof x === 'number'), mx = Math.max(...v), mn = Math.min(...v);
    const W = 365, cells = p.daily2025.map((x, i) => typeof x === 'number' ? `<rect x="${i}" y="0" width="1" height="26" fill="${color}" opacity="${(0.15 + 0.85 * (x - mn) / (mx - mn || 1)).toFixed(2)}"/>` : '').join('');
    out.push(`<div class="sec"><h4>Every day of 2025</h4><svg class="strip" viewBox="0 0 ${W} 26" preserveAspectRatio="none" role="img" aria-label="Daily counts through 2025, from ${mn.toLocaleString('en-US')} to ${mx.toLocaleString('en-US')}">${cells}</svg><div class="ticks" style="padding:0"><span>Jan</span><span>Apr</span><span>Jul</span><span>Oct</span><span>Dec</span></div></div>`);
  }
  if (Array.isArray(p.hourlyWeekday) && p.hourlyWeekday.length === 24) {
    const a = p.hourlyWeekday, b = Array.isArray(p.hourlyWeekend) ? p.hourlyWeekend : null, mx = Math.max(...a, ...(b || [0]));
    const W = 340, H = 60, pl = arr => arr.map((v, i) => `${(i / 23 * W).toFixed(1)},${(H - 12 - v / mx * (H - 18)).toFixed(1)}`).join(' ');
    out.push(`<div class="sec"><h4>Share of the day by hour</h4><svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Hourly pattern, weekdays and weekends"><polyline points="${pl(a)}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>${b ? `<polyline points="${pl(b)}" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : ''}</svg><div class="legend" style="grid-column:auto"><span><i style="--c:${color}"></i>Weekdays</span>${b ? '<span><i style="--c:var(--muted)"></i>Weekends</span>' : ''}</div></div>`);
  }
  return out.join('');
}

function dataLayerHTML(app, m) { return `<div class="sec" id="data-viz"><div class="skel"></div></div>`; }

function linkify(v) {
  if (v && typeof v === 'object') return esc(JSON.stringify(v));
  const s = String(v ?? '');
  if (/^https?:\/\/\S+$/.test(s)) return `<a href="${esc(s)}" target="_blank" rel="noopener">${esc(host(s))}</a>`;
  return esc(s);
}
function host(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }
function trim(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
export { human, trim };
