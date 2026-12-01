// Species cards (data/layers/species.json, from the ecology research file): a browser of 75 cards and one card per
// species, with a licensed photo and its credit, status and its source, habitat, season, figures, threats and the
// layers that show its range. Opening a card turns those layers on.
// Sensitive species never get a point anywhere: their cards say so, and their layers show ranges, critical habitat
// or protected areas only, as the agencies publish them.
import { icon } from './icons.js';
import { esc } from './layers.js';
import { ISLANDS } from './geo.js';

const GROUP_ICON = {
  'marine-mammal': 'whale', turtle: 'turtle', 'forest-bird': 'bird', waterbird: 'bird', seabird: 'bird', bird: 'bird', migrant: 'bird',
  plant: 'flower', insect: 'bug', snail: 'snail', coral: 'reef', 'reef-fish': 'fish', fish: 'fish', stream: 'fish', invertebrate: 'crab',
  crustacean: 'crab', mammal: 'bat', 'invasive-mammal': 'deer', 'invasive-insect': 'bug', 'invasive-plant': 'leaf', 'invasive-amphibian': 'frog',
  'invasive-pathogen': 'microbe', 'invasive-algae': 'leaf',
};
const GROUP_WORD = {
  'marine-mammal': 'Marine mammal', turtle: 'Sea turtle', 'forest-bird': 'Forest bird', waterbird: 'Waterbird', seabird: 'Seabird', bird: 'Bird',
  migrant: 'Migrant bird', plant: 'Plant', insect: 'Insect', snail: 'Snail', coral: 'Coral', 'reef-fish': 'Reef fish', fish: 'Fish', stream: 'Stream animal',
  invertebrate: 'Invertebrate', crustacean: 'Crustacean', mammal: 'Mammal', 'invasive-mammal': 'Invasive mammal', 'invasive-insect': 'Invasive insect',
  'invasive-plant': 'Invasive plant', 'invasive-amphibian': 'Invasive amphibian', 'invasive-pathogen': 'Invasive pathogen', 'invasive-algae': 'Invasive alga',
};
const STATUS = {
  endangered: ['Endangered', '--s-endangered'], threatened: ['Threatened', '--s-threatened'], extinct: ['Extinct', '--s-extinct'],
  endemic: ['Endemic (only in Hawaiʻi)', '--s-endemic'], native: ['Native', '--s-native'], introduced: ['Introduced', '--s-introduced'], invasive: ['Invasive', '--s-invasive'],
};
const FILTERS = [
  ['all', 'All'], ['birds', 'Birds', c => /bird|migrant/.test(c.group) && !/invasive/.test(c.group)], ['plants', 'Plants', c => c.group === 'plant'],
  ['ocean', 'Ocean', c => /marine|turtle|coral|reef-fish|^fish|crustacean/.test(c.group)], ['small', 'Insects, snails & streams', c => /^(insect|snail|stream|invertebrate)$/.test(c.group)],
  ['listed', 'Endangered & threatened', c => c.status === 'endangered' || c.status === 'threatened'], ['invasive', 'Invasive', c => c.status === 'invasive'],
];
const MON = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯʻ‘’']/g, '').toLowerCase();

export class Species {
  constructor(app) {
    this.app = app;
    this.data = null;
    this.byId = new Map();
    this.current = null;
    this.pins = new Set();
    this.filter = 'all';
    this.q = '';
    this.ready = this.load();
  }

  async load() {
    const f = this.app.manifest.extras?.species;
    if (!f) return;
    try {
      const r = await fetch(this.app.manifest.layersDir + f);
      this.data = r.ok ? await r.json() : null;
    } catch { this.data = null; }
    for (const c of this.data?.cards || []) { c._f = fold([c.hawaiian, c.english, c.scientific].join(' ')); this.byId.set(c.id, c); }
    this.app.panel?.render();
  }

  get count() { return this.data?.cards?.length || 0; }
  search(q) { const n = fold(q).trim(); return n.length < 2 ? [] : (this.data?.cards || []).filter(c => c._f.includes(n)); }
  pinned() { return [...this.pins].map(id => this.byId.get(id)).filter(Boolean); }
  iconOf(c) { return GROUP_ICON[c.group] || 'species'; }
  statusOf(c) { return STATUS[c.status] || [c.status, '--muted']; }
  imgUrl(c) { return c.image?.file ? this.app.manifest.layersDir + c.image.file : null; }

  // ---- the browser --------------------------------------------------------------------------------------
  async browse() {
    await this.ready;
    const app = this.app;
    app.card.open({ eyebrow: 'Ecosystems', icon: 'species', color: 'var(--g-eco)', title: 'Species of Maui Nui', sub: `${this.count} cards · photos are public domain or Creative Commons`, mode: 'species-list' });
    this.renderList();
  }

  renderList() {
    const app = this.app, body = app.card.body;
    const f = FILTERS.find(x => x[0] === this.filter);
    const n = fold(this.q);
    const list = (this.data?.cards || []).filter(c => (!f?.[2] || f[2](c)) && (!n || c._f.includes(n)));
    body.innerHTML = `
      <p class="note">Tap a card to read it and see where it lives on the map. Rare plants, nests, burrows, haul-outs and nesting beaches are never placed: those species show by range, critical habitat or protected area only.</p>
      <div class="lsearch"><span>${icon('search')}</span><label for="sp-q" class="sr">Find a species</label><input id="sp-q" type="search" placeholder="Find a species: nēnē, koholā, coral…" value="${esc(this.q)}" autocomplete="off"></div>
      <div class="chips wrap" role="group" aria-label="Filter species">${FILTERS.map(([id, t]) => `<button type="button" class="chip" data-f="${id}" aria-pressed="${this.filter === id}">${esc(t)}</button>`).join('')}</div>
      <div class="sp-grid">${list.map(c => this.tileHTML(c)).join('') || '<p class="note">No species match.</p>'}</div>
      ${this.data?.sources ? '<p class="note">Status comes from the U.S. Fish and Wildlife Service (ECOS) and NOAA, with State listings; each card names its sources and dates.</p>' : ''}`;
    const q = body.querySelector('#sp-q');
    q.oninput = () => { this.q = q.value; clearTimeout(this._t); this._t = setTimeout(() => { this.renderList(); const q2 = body.querySelector('#sp-q'); q2.focus(); q2.setSelectionRange(q2.value.length, q2.value.length); }, 160); };
    body.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { this.filter = b.dataset.f; this.renderList(); });
    body.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => this.open(b.dataset.sp, { show: true }));
  }

  tileHTML(c) {
    const [sw, tk] = this.statusOf(c), img = this.imgUrl(c);
    return `<button type="button" class="sp-tile" data-sp="${esc(c.id)}" style="--c:var(${tk})">
      <span class="sp-img">${img ? `<img src="${esc(img)}" alt="" loading="lazy" decoding="async">` : icon(this.iconOf(c), 'ic big')}</span>
      <span class="sp-t"><b>${esc(c.hawaiian || c.english)}</b><small>${esc(c.hawaiian ? c.english : c.scientific)}</small><em>${esc(sw.replace(/ \(.*\)/, ''))}${c.sensitive ? ' · range only' : ''}</em></span></button>`;
  }

  // ---- one card -----------------------------------------------------------------------------------------
  async open(id, { show = false } = {}) {
    await this.ready;
    const app = this.app, c = this.byId.get(id);
    if (!c) { app.toast('That species card is not in this copy of the map.'); return; }
    this.current = id;
    const [sw, tk] = this.statusOf(c);
    app.card.open({ eyebrow: GROUP_WORD[c.group] || 'Species', icon: this.iconOf(c), color: `var(${tk})`, title: c.hawaiian || c.english,
      sub: [c.hawaiian ? c.english : '', c.scientific].filter(Boolean).join(' · '), mode: 'species' });
    const P = [];
    // sources are numbered in the order of the card's Sources list; figures cite them as [1], [2]
    this._num = new Map(this.srcList(c).map((i, k) => [i, k + 1]));
    const img = this.imgUrl(c);
    if (img) {
      const im = c.image, lic = im.licenseUrl && /^https:\/\//.test(im.licenseUrl) ? `<a href="${esc(im.licenseUrl)}" target="_blank" rel="noopener">${esc(im.license)}</a>` : esc(im.license || '');
      P.push(`<figure class="sp-photo"><img src="${esc(img)}" alt="${esc((c.hawaiian ? c.hawaiian + ', ' : '') + c.english)}" width="${im.width || ''}" height="${im.height || ''}">
        <figcaption>Photo: ${esc(im.credit || 'unknown')} · ${lic}${im.page && /^https:\/\//.test(im.page) ? ` · <a href="${esc(im.page)}" target="_blank" rel="noopener">source</a>` : ''}${im.note ? `<br>${esc(im.note)}` : ''}</figcaption></figure>`);
    } else P.push(`<div class="sp-noimg">${icon(this.iconOf(c), 'ic big')}<span>No openly licensed photo was found for this card.</span></div>`);
    P.push(`<div class="stat-line"><span class="pill status" style="--c:var(${tk})"><i></i>${esc(sw)}</span>${(c.islands || []).map(k => `<span class="pill">${esc(ISLANDS[k]?.name || k)}</span>`).join('')}</div>`);
    if (c.sensitive) P.push(`<div class="note alert"><b>Locations are not shown.</b> ${esc(c.sensitiveNote || 'This species is shown only by its range, critical habitat or protected areas, as the agencies publish them.')}</div>`);
    if (c.habitat) P.push(`<p class="lead">${esc(c.habitat)}</p>`);
    const sd = c.statusDetail || {};
    const st = [['Federal', sd.federal], ['State', sd.state], ['IUCN', sd.iucn]].filter(([, v]) => v && (v.status || typeof v === 'string'));
    if (st.length) P.push(`<div class="sec"><h4>${icon('info')}Status</h4><dl class="kv">${st.map(([k, v]) => `<dt>${k}</dt><dd>${esc(typeof v === 'string' ? v : v.status)}${v.year ? ` (${esc(v.year)})` : ''}${v.src ? this.cite(v.src) : ''}${v.note ? `<br><small>${esc(v.note)}</small>` : ''}</dd>`).join('')}</dl></div>`);
    if (c.season?.months?.length) {
      const now = app.traffic?.t?.month ?? new Date().getMonth();
      P.push(`<div class="sec"><h4>${icon('clock')}Season</h4><div class="cells big">${MON.map((m, i) => `<i class="${(c.season.peak || []).includes(i + 1) ? 'pk' : c.season.months.includes(i + 1) ? 'in' : ''}${i === now ? ' now' : ''}"><b>${m}</b></i>`).join('')}</div>${c.season.note ? `<p class="note" style="margin-top:6px">${esc(c.season.note)}${c.season.src ? this.cite(c.season.src) : ''}</p>` : ''}</div>`);
    }
    if (c.figures?.length) P.push(`<div class="sec"><h4>${icon('gauge')}Figures</h4><dl class="kv">${c.figures.map(f => `<dt>${esc(f.label)}</dt><dd>${esc(f.value)}${f.asOf ? ` <small>(${esc(f.asOf)})</small>` : ''}${f.src ? this.cite(f.src) : ''}</dd>`).join('')}</dl></div>`);
    if (c.trend) P.push(`<div class="sec"><h4>Trend</h4><p>${esc(typeof c.trend === 'string' ? c.trend : c.trend.text || '')}${this.cite(c.trendSrc)}</p></div>`);
    if (c.threats?.length) P.push(`<div class="sec"><h4>Threats</h4><ul class="plain">${c.threats.map(t => `<li>${esc(t)}</li>`).join('')}</ul>${c.threatsSrc ? `<p class="note" style="margin-top:4px">Sources${this.cite(c.threatsSrc)}</p>` : ''}</div>`);
    if (c.rules) P.push(`<div class="sec"><h4>Rules</h4><p>${esc(c.rules)}${this.cite(c.rulesSrc)}</p></div>`);
    if (c.action) P.push(`<div class="sec"><h4>What people do</h4><p>${esc(typeof c.action === 'string' ? c.action : c.action.text || '')}${this.cite(c.actionSrc)}</p></div>`);
    if (c.note) P.push(`<p class="note">${esc(c.note)}</p>`);
    const ls = (c.layers || []).filter(l => app.layers.has(l));
    if (ls.length) P.push(`<div class="sec"><h4>${icon('layers')}Where it lives on the map</h4><div class="chips wrap">${ls.map(l => { const m = app.layers.get(l).meta; return `<button type="button" class="chip" data-layer="${esc(l)}" aria-pressed="${app.layers.get(l).on}" style="--c:${app.colorOf(m)}">${icon(m.icon)}${esc(m.title)}</button>`; }).join('')}</div>
      <div class="btnrow" style="margin-top:8px"><button type="button" class="btn primary" id="sp-show">${icon('eye')}Show its range</button><button type="button" class="btn" id="sp-hide">Turn these off</button></div></div>`);
    else P.push(`<p class="note">No map layer shows this species' range yet.</p>`);
    P.push(this.sourcesHTML(c));
    P.push(`<div class="btnrow"><button type="button" class="btn" id="sp-all">${icon('species')}All species</button><button type="button" class="btn" id="sp-link">${icon('link')}Copy link</button></div>`);
    app.card.body.innerHTML = P.join('');
    const b = app.card.body;
    b.querySelectorAll('[data-layer]').forEach(x => x.onclick = async () => { const l = x.dataset.layer; await app.setLayer(l, !app.layers.get(l).on); x.setAttribute('aria-pressed', String(app.layers.get(l).on)); });
    b.querySelector('#sp-show')?.addEventListener('click', () => this.show(c));
    b.querySelector('#sp-hide')?.addEventListener('click', async () => { this.pins.delete(c.id); await app.setMany(ls, { on: false }); this.open(c.id); });
    b.querySelector('#sp-all').onclick = () => this.browse();
    b.querySelector('#sp-link').onclick = () => app.copyLink();
    app.saveHash();
    if (show && ls.length) this.show(c, true);
  }

  async show(c, soft = false) {
    const app = this.app, ls = (c.layers || []).filter(l => app.layers.has(l));
    this.pins.add(c.id);
    await app.setMany(ls, { on: true });
    for (const l of ls) app.panel.open.add(app.layers.get(l).meta.group);
    app.panel.render();
    app.traffic?.refreshBar();
    const isl = (c.islands || []).filter(k => ISLANDS[k]);
    const bb = isl.length === 1 ? ISLANDS[isl[0]].bounds : ISLANDS.mauinui.bounds;
    if (!soft || isl.length) app.map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: app.pad(), duration: app.motion(1400) });
    this.app.card.body.querySelectorAll('[data-layer]').forEach(x => x.setAttribute('aria-pressed', String(app.layers.get(x.dataset.layer).on)));
    if (!soft) app.toast(`${c.hawaiian || c.english}: ${ls.length} layer${ls.length === 1 ? '' : 's'} on`);
  }

  cite(ids) {
    const S = this.data?.sources || {};
    const list = (Array.isArray(ids) ? ids : ids ? [ids] : []).filter(i => S[i]);
    if (!list.length) return '';
    return ' ' + list.map(i => `<a class="cite" href="#src-${esc(i)}" data-src="${esc(i)}" title="${esc(S[i].title || i)}">[${this._num?.get(i) || esc(S[i].publisher || '?')}]</a>`).join('');
  }

  srcList(c) {
    const S = this.data?.sources || {};
    const ids = new Set();
    const walk = v => { if (!v) return; if (Array.isArray(v)) v.forEach(walk); else if (typeof v === 'object') { if (v.src) walk(v.src); } else ids.add(v); };
    // the order the card shows them in, so the numbers run 1, 2, 3 down the card
    walk(c.statusDetail?.federal); walk(c.statusDetail?.state); walk(c.statusDetail?.iucn); walk(c.season); walk(c.figures); walk(c.trendSrc); walk(c.threatsSrc); walk(c.rulesSrc); walk(c.actionSrc); walk(c.src);
    return [...ids].filter(i => S[i]);
  }

  sourcesHTML(c) {
    const S = this.data?.sources || {};
    const list = this.srcList(c);
    if (!list.length) return '';
    return `<div class="sec"><h4>${icon('library')}Sources</h4><div class="srcs">${list.map(i => {
      const s = S[i], meta = [s.publisher, s.date, s.license].filter(Boolean).map(esc).join(' · ');
      return s.url && /^https:\/\//.test(s.url) ? `<a id="src-${esc(i)}" href="${esc(s.url)}" target="_blank" rel="noopener"><b>[${this._num?.get(i) || ''}] ${esc(s.title)}</b><small>${meta}</small></a>` : `<span id="src-${esc(i)}"><b>[${this._num?.get(i) || ''}] ${esc(s.title)}</b><small>${meta}</small></span>`;
    }).join('')}<small style="color:var(--faint)">Cards as of ${esc(c.asOf || this.data?.asOf || '')}</small></div></div>`;
  }
}
