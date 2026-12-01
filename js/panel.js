// The layer rail: groups in the brief's order, each with a master switch; layer rows with icon, name,
// count in view, switch and info; a layer finder; "what's on" chips and presets.
import { icon } from './icons.js';
import { GROUPS, esc, legendHTML } from './layers.js';

export const PRESETS = [
  { id: 'evac', title: 'Evacuation routes', icon: 'road', layers: ['ready-ways-out', 'ready-emergency-access', 'ready-tsunami', 'ready-shelters', 'ready-sirens'] },
  { id: 'hazards', title: 'Hazards', icon: 'wave', layers: ['ready-tsunami', 'ready-flood', 'ready-wildfire-risk', 'ready-lava', 'ready-slr'] },
  { id: 'vr', title: 'Vacation rentals', icon: 'condo', layers: ['housing-vr-share', 'housing-complexes', 'land-resort'] },
  { id: 'power', title: 'Power', icon: 'bolt', layers: ['energy-plants', 'energy-pipeline', 'energy-schematic'] },
  { id: 'water', title: 'Water', icon: 'water', group: 'water' },
  { id: 'lahaina', title: 'Lahaina rebuild', icon: 'crane', group: 'develop', layers: ['ready-fire2023'], fly: { center: [-156.677, 20.877], zoom: 14.2 } },
  { id: 'traffic', title: 'Traffic now', icon: 'heat', group: 'traffic', now: true },
  { id: 'parks', title: 'Parks & trails', icon: 'park', layers: ['parks-national', 'parks-state', 'parks-county', 'parks-trails'] },
  { id: 'bus', title: 'Bus & bikes', icon: 'bus', layers: ['move-bus-routes', 'move-bus-stops', 'move-bike'] },
  { id: 'lifelines', title: 'Lifelines', icon: 'link', layers: ['lifelines'] },
  { id: 'iceage', title: 'Ice-age Maui Nui', icon: 'history', layers: ['ocean-iceage-coast', 'ocean-depth', 'ocean-seafloor-names'], fit: [-157.45, 20.35, -155.9, 21.3], card: 'ocean-iceage-coast' },
  { id: 'whales', title: 'Whale season', icon: 'whale', layers: ['ocean-whales', 'ocean-sanctuary', 'ocean-whale-sightings', 'ocean-depth'] },
  { id: 'fuel', title: 'Fuel prices', icon: 'fuel', layers: ['energy-fuel-prices', 'energy-plants'], card: 'energy-fuel-prices' },
  { id: 'reefs', title: 'Reefs & protected waters', icon: 'reef', layers: ['ocean-reefs', 'ocean-protected', 'ocean-depth'] },
  { id: 'forests', title: 'Native forests', icon: 'tree', layers: ['eco-native-cover', 'eco-watershed-partnerships', 'parks-forest-reserves'] },
];

export class Panel {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('groups');
    this.open = new Set(['ready']);
    try { const s = JSON.parse(localStorage.getItem('mnm.open') || 'null'); if (Array.isArray(s)) this.open = new Set(s); } catch { /* private window */ }
    this.filter = '';
    this.ecoItems = null;
    const ep = app.manifest.extras?.['eco-panel'];
    if (ep) fetch(app.manifest.layersDir + ep).then(r => r.ok ? r.json() : null).then(j => { this.ecoItems = j?.items || null; this.render(); }).catch(() => {});
    document.getElementById('lq').oninput = e => { this.filter = e.target.value.trim().toLowerCase(); this.render(); };
    document.getElementById('all-off').onclick = () => app.setMany([], { replace: true });
  }

  presetLayers(p) {
    const app = this.app;
    const ids = new Set((p.layers || []).filter(id => app.layers.has(id)));
    if (p.group) for (const L of app.layers.values()) if (L.meta.group === p.group && L.meta.geometry !== 'data') ids.add(L.meta.id);
    return [...ids];
  }

  renderPresets() {
    const box = document.getElementById('presets');
    const list = PRESETS.map(p => ({ ...p, ids: this.presetLayers(p) })).filter(p => p.ids.length);
    box.innerHTML = list.map(p => `<button type="button" class="chip" data-p="${p.id}" aria-pressed="false" title="Show ${esc(p.ids.map(id => this.app.layers.get(id).meta.title).join(', '))}">${icon(p.icon)}${esc(p.title)}</button>`).join('');
    box.onclick = e => {
      const b = e.target.closest('[data-p]');
      if (!b) return;
      const p = list.find(x => x.id === b.dataset.p);
      this.app.applyPreset(p, p.ids);
      box.querySelectorAll('[data-p]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    };
  }

  clearPresetMark() { document.querySelectorAll('#presets [data-p]').forEach(x => x.setAttribute('aria-pressed', 'false')); }

  render() {
    const app = this.app;
    const f = this.filter;
    const html = [];
    let shown = 0;
    for (const g of GROUPS) {
      let ls = [...app.layers.values()].filter(L => L.meta.group === g.id);
      if (g.id === 'eco' && this.ecoItems) {
        const ordered = this.ecoItems.map(x => app.layers.get(x.id)).filter(Boolean);
        ls = [...ordered, ...ls.filter(L => !ordered.includes(L))];
      }
      if (!ls.length) continue;
      const match = L => !f || [L.meta.title, L.meta.short, L.meta.description, L.meta.id, g.title].join(' ').toLowerCase().includes(f);
      const vis = ls.filter(match);
      if (!vis.length) continue;
      shown += vis.length;
      const on = ls.filter(L => L.on).length;
      const usable = ls.filter(L => !L.blocked && L.meta.geometry !== 'data');
      const state = on === 0 ? 'false' : on >= usable.length ? 'true' : 'mixed';
      const isOpen = !!f || this.open.has(g.id);
      const gc = `var(--g-${g.id})`;
      html.push(`<section class="group ${isOpen ? 'open' : ''}" data-g="${g.id}" style="--gc:${gc}">
        <div class="ghead">
          <button type="button" class="open" aria-expanded="${isOpen}" aria-controls="gb-${g.id}">
            <span class="gi">${icon(g.icon)}</span>
            <span class="gtn"><span class="gt" title="${esc(g.title)}">${esc(g.title)}</span><span class="gn">${on ? on + ' on · ' : ''}${ls.length}</span></span>
            ${icon('chev', 'ic caret')}
          </button>
          <button type="button" class="tog" role="switch" aria-checked="${state}" aria-label="All ${esc(g.title)} layers" data-gtog="${g.id}" style="--c:${gc}" ${usable.length ? '' : 'disabled'}></button>
        </div>
        <div class="gbody" id="gb-${g.id}">
          ${g.id === 'ready' ? `<p class="gnote">For learning routes, zones and shelters ahead of time. Not an alert service. Official alerts: <a href="https://www.mauicounty.gov/983/MEMA-Alerts" target="_blank" rel="noopener">MEMA alerts sign-up</a>.</p>` : ''}
          ${g.id === 'lifelines' ? `<p class="gnote">What depends on what: ships, harbors, fuel, power, water, food, cables. Not an alert service and Akakū is not an agency. Official alerts: <a href="https://www.mauicounty.gov/983/MEMA-Alerts" target="_blank" rel="noopener">MEMA alerts sign-up</a>. <button type="button" class="linkish" data-open-ll>Open Lifelines</button></p>` : ''}
          ${g.id === 'ocean' ? `<p class="gnote info">Depths and the sea floor are approximate, not for navigation: on the water, use NOAA charts. <button type="button" class="linkish" data-open-sp>Species cards</button></p>` : ''}
          ${g.id === 'eco' ? `<p class="gnote info">Ranges, habitat and protected areas only: no rare plant, nest, burrow, haul-out or nesting beach is placed. <button type="button" class="linkish" data-open-sp>${app.species?.count ? app.species.count + ' species cards' : 'Species cards'}</button></p>` : ''}
          ${vis.map(L => this.rowHTML(L, g.id)).join('')}
        </div></section>`);
    }
    this.el.innerHTML = html.join('') || `<p class="note" style="margin:8px">No layer matches “${esc(f)}”.</p>`;
    document.getElementById('layer-count').textContent = `${[...app.layers.values()].filter(L => L.on).length} on · ${app.layers.size}`;
    this.wire();
    this.renderOn();
  }

  rowHTML(L, gid = null) {
    const m = L.meta, app = this.app;
    const ref = gid && m.group !== gid;
    const c = app.colorOf(m);
    const z = app.map ? app.map.getZoom() : 10;
    const zoomIn = L.on && m.minZoom && z < m.minZoom;
    const total = Object.values(m.counts || {}).reduce((a, b) => a + (b || 0), 0);
    const cnt = L.on && L.inView !== undefined ? L.inView : null;
    const sub = L.blocked ? 'On a computer or tablet' : zoomIn ? 'Zoom in to see it' : L.error ? 'Could not load' : L.loading ? 'Loading…' : (ref ? 'Also in ' + (GROUPS.find(x => x.id === m.group)?.title || m.group) + ' · ' : '') + (m.short || '');
    const badges = [m.modeled ? '<span class="badge mod" title="Modeled or estimated">Modeled</span>' : '',
      m.geometry === 'schematic' ? `<span class="badge mod" title="${esc(m.schematicNote || 'schematic')}">Schematic</span>` : '',m.sample ? '<span class="badge sample" title="Test sample, not real data">Sample</span>' : '', L.blocked ? '<span class="badge desk">Desktop</span>' : ''].join('');
    const isData = m.geometry === 'data';
    return `<div class="row ${L.on ? 'on' : ''}" data-l="${esc(m.id)}" style="--c:${c}">
      <span class="sw" aria-hidden="true">${icon(m.icon)}</span>
      <span class="nm"><b>${esc(m.title)}</b><span>${esc(sub)}</span></span>
      <span>${badges}</span>
      <span class="cnt ${cnt === 0 ? 'zero' : ''}" title="${cnt !== null ? cnt + ' in view' : total + ' in all'}">${isData ? '' : cnt !== null ? cnt.toLocaleString('en-US') : total ? total.toLocaleString('en-US') : ''}</span>
      ${isData ? `<span class="badge desk">Chart</span>`
               : `<button type="button" class="tog" role="switch" aria-checked="${L.on}" aria-label="${esc(m.title)}" data-tog="${esc(m.id)}" ${L.blocked ? 'disabled' : ''}></button>`}
      <button type="button" class="iconbtn info" data-info="${esc(m.id)}" aria-label="About ${esc(m.title)}: sources, method, limits" title="About this layer">${icon('info')}</button>
      ${L.on ? legendHTML(m, app.P) : ''}
    </div>`;
  }

  wire() {
    const app = this.app;
    this.el.querySelectorAll('.ghead > button.open').forEach(b => b.onclick = () => {
      const g = b.closest('.group').dataset.g;
      if (this.open.has(g)) this.open.delete(g); else this.open.add(g);
      try { localStorage.setItem('mnm.open', JSON.stringify([...this.open])); } catch { /* ignore */ }
      this.render();
    });
    this.el.querySelectorAll('[data-gtog]').forEach(b => b.onclick = () => {
      const g = b.dataset.gtog;
      const ls = [...app.layers.values()].filter(L => L.meta.group === g && !L.blocked && L.meta.geometry !== 'data');
      const allOn = ls.every(L => L.on);
      app.setMany(ls.map(L => L.meta.id), { on: !allOn });
    });
    this.el.querySelectorAll('[data-tog]').forEach(b => b.onclick = () => { this.clearPresetMark(); app.setLayer(b.dataset.tog, !app.layers.get(b.dataset.tog).on); });
    this.el.querySelectorAll('.row').forEach(r => {
      const id = r.dataset.l;
      r.querySelector('.sw').onclick = () => { if (!app.layers.get(id).blocked && app.layers.get(id).meta.geometry !== 'data') app.setLayer(id, !app.layers.get(id).on); };
      r.querySelector('.nm').onclick = () => app.card.layer(id);
      r.querySelector('.nm').style.cursor = 'pointer';
      r.querySelector('.nm').title = 'About this layer: sources, method, limits';
    });
    this.el.querySelectorAll('[data-info]').forEach(b => b.onclick = () => app.card.layer(b.dataset.info));
    this.el.querySelectorAll('[data-open-sp]').forEach(b => b.onclick = () => app.species.browse());
    this.el.querySelectorAll('[data-open-ll]').forEach(b => b.onclick = async () => { if (!app.layers.get('lifelines')?.on) await app.setLayer('lifelines', true); else app.lifelines.panel(); });
    this.el.querySelectorAll('.row [data-year]').forEach(b => b.onclick = () => app.setYear(b.closest('.row').dataset.l, b.dataset.year));
  }

  renderOn() {
    const app = this.app;
    const on = [...app.layers.values()].filter(L => L.on);
    document.getElementById('on-label').hidden = !on.length;
    const box = document.getElementById('on-chips');
    box.hidden = !on.length;
    box.innerHTML = on.map(L => `<button type="button" class="chip on" data-off="${esc(L.meta.id)}" style="--c:${app.colorOf(L.meta)}" aria-label="Turn off ${esc(L.meta.title)}"><i></i>${esc(L.meta.title)}<span class="x">${icon('close', 'ic')}</span></button>`).join('');
    box.querySelectorAll('[data-off]').forEach(b => b.onclick = () => { this.clearPresetMark(); app.setLayer(b.dataset.off, false); });
  }

  /** update counts only (no full re-render) */
  counts() {
    const app = this.app;
    this.el.querySelectorAll('.row').forEach(r => {
      const L = app.layers.get(r.dataset.l);
      if (!L || !L.on || L.inView === undefined) return;
      const c = r.querySelector('.cnt');
      c.textContent = L.inView.toLocaleString('en-US');
      c.classList.toggle('zero', L.inView === 0);
      c.title = L.inView + ' in view';
      const sub = r.querySelector('.nm span');
      const z = app.map.getZoom();
      if (L.meta.minZoom && z < L.meta.minZoom) sub.textContent = 'Zoom in to see it';
      else sub.textContent = L.meta.short || '';
    });
  }
}
