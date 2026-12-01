// "Ask the map": a question box that asks Claude on the viewer's own account (the artifact `sample`
// capability), with page tools so the answer is built from the map's own layers and cites them.
// Nothing is sent on load: only when the viewer presses Ask. Without the capability the button stays hidden.
import { esc } from './layers.js';

const RULES = `You answer questions for the Maui Nui Map, a public map by Akakū (Maui community media) of Maui, Molokaʻi, Lānaʻi and Kahoʻolawe.
Rules:
- Answer only from the map's data, which you read with the tools. Name the layer each fact comes from and its as-of date. If a layer is modeled or estimated, say so.
- If the map has no data for the question, say that plainly and suggest which layer would be closest. Do not guess numbers.
- Neutral, plain wording. No private persons' names. Never name an owner of a home.
- The map is for learning evacuation routes, zones and shelters ahead of time. It is not an alert service and shows no live conditions. For anything about a current emergency, say: follow official instructions and sign up for official alerts at the County of Maui MEMA alerts page (https://www.mauicounty.gov/983/MEMA-Alerts).
- Spell Hawaiian names with the ʻokina (ʻ, U+02BB) and kahakō: Molokaʻi, Lānaʻi, Kahoʻolawe, Kīhei, Pāʻia, Hāna, Mākena, Nāpili, Kāʻanapali, Haʻikū.
- Species: never give or guess the location of a rare plant, a nest, a seabird burrow, a monk seal haul-out or pupping site, or a turtle nesting beach. Speak of ranges, habitat and protected areas only.
- Lifelines: describe what depends on what and where strength is being added. Never describe weaknesses, security details or how anything could be disrupted. Counts are a worst case on the mapped links.
- Fuel prices: say which kind each price is (a published average, a price reported in the news, or a single sign observed by Akakū staff) with its date. Never average them together.
- Depths and the sea floor are approximate, not for navigation.
- You may move the map with show_on_map so the viewer can see what you describe.
- Keep answers short: a few sentences or a short list. Plain text, no tables.`;

const COPY = {
  rate_limited: 'Too many questions in a short time. Try again in a little while.',
  session_expired: 'Your Claude session ended. Sign in again, then ask.',
  refused: 'Claude could not answer that question. Try asking it another way.',
  empty_completion: 'No answer came back. Try a shorter or simpler question.',
  prompt_too_large: 'That was too much to send at once. Try a narrower question.',
  upstream_error: 'The answer was interrupted. Ask again.',
};

// Claude often answers in Markdown even when asked for plain text. The log shows a small safe subset: the text is
// escaped first, then **bold**, *italics*, "- " and "1. " lists, paragraphs, and links to public https pages.
const LINK_OK = /^https:\/\/([a-z0-9-]+\.)*(akaku\.org|mauicounty\.gov|hawaii\.gov|noaa\.gov|weather\.gov|fema\.gov|usgs\.gov|youtube\.com)(\/|$)/i;
function inline(t) {
  return t
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, (m, txt, url) => LINK_OK.test(url.replace(/&amp;/g, '&')) ? `<a href="${url}" target="_blank" rel="noopener">${txt}</a>` : `${txt}`)
    .replace(/(^|[\s(])(https:\/\/[^\s<)]+[^\s<).,;:])/g, (m, pre, url) => LINK_OK.test(url.replace(/&amp;/g, '&')) ? `${pre}<a href="${url}" target="_blank" rel="noopener">${url}</a>` : m)
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+)__/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/`([^`\n]+)`/g, '$1');
}
export function mdLite(src) {
  const lines = esc(String(src || '')).replace(/\r/g, '').split('\n');
  const out = [];
  let list = null, para = [];
  const flushP = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; } };
  for (const raw of lines) {
    const line = raw.trim();
    const ul = /^[-*•]\s+(.*)$/.exec(line), ol = /^\d+[.)]\s+(.*)$/.exec(line);
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushP();
      const tag = ul ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { flushL(); list = { tag, items: [] }; }
      list.items.push((ul || ol)[1]);
    } else if (!line) { flushP(); flushL(); }
    else if (h) { flushP(); flushL(); out.push(`<p><b>${inline(h[1])}</b></p>`); }
    else { flushL(); para.push(line); }
  }
  flushP(); flushL();
  return out.join('');
}

export class Ask {
  constructor(app) {
    this.app = app;
    this.sample = null;
    this.turns = [];
    this.ctl = null;
    this.tools = false;
  }

  async init() {
    const c = window.claude;
    if (!c || typeof c.use !== 'function') return false;
    try { this.sample = await c.use('sample'); } catch { this.sample = null; }
    if (!this.sample) return false;
    try { const lim = await this.sample.limits(); this.tools = !!lim?.tools; } catch { this.tools = false; }
    return true;
  }

  toolDefs() {
    const app = this.app;
    return [
      { name: 'list_layers', description: 'List every map layer: id, title, group, geometry, feature count, whether it is on, modeled or not, as-of date. Call first to see what data exists.',
        execute: () => app.layerList().map(m => ({ id: m.id, title: m.title, group: m.group, geometry: m.geometry, count: m.total, on: m.on, modeled: !!m.modeled, asOf: m.asOf })) },
      { name: 'layer_info', description: 'Full description of one layer: what it shows, method, limits, privacy notes and sources with dates. Use to cite sources.',
        inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
        execute: ({ id }) => app.layerInfo(String(id)) },
      { name: 'query_features', description: 'Find features in a layer, optionally by name text, kind, or only those in the current view. Returns names, summaries, short details and positions (max 25).',
        inputSchema: { type: 'object', properties: { layer: { type: 'string' }, name: { type: 'string' }, kind: { type: 'string' }, in_view: { type: 'boolean' } }, required: ['layer'] },
        execute: async ({ layer, name, kind, in_view }) => app.queryFeatures(String(layer), { name: name ? String(name) : null, kind: kind ? String(kind) : null, inView: !!in_view }) },
      { name: 'whats_here', description: 'Everything the map knows at one place: zones it is in (tsunami, flood, fire risk, zoning, land use, vacation-rental share) and the nearest shelter, fire station, hospital, bus stop, EV charger, power source. Give a place name or lng/lat.',
        inputSchema: { type: 'object', properties: { place: { type: 'string' }, lng: { type: 'number' }, lat: { type: 'number' } } },
        execute: async ({ place, lng, lat }) => app.reportData(place ? String(place) : null, lng, lat) },
      { name: 'find_place', description: 'Look up a place or feature name; returns matches with layer, kind and coordinates.',
        inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
        execute: async ({ name }) => (await app.search(String(name))).slice(0, 8).map(r => ({ name: r.name, layer: r.layer === '_labels' ? 'place name' : r.layer, kind: r.kind, island: r.island, at: r.at })) },
      { name: 'species_cards', description: 'Search the species cards (Hawaiian, English or scientific name, or a group like "forest bird"). Returns status with source, habitat, season, figures and the layer ids that show its range. Sensitive species have no locations.',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        execute: async ({ query }) => { await app.species.ready; const q = String(query || ''); const hits = app.species.search(q).length ? app.species.search(q) : (app.species.data?.cards || []).filter(c => String(c.group).includes(q.toLowerCase())); return hits.slice(0, 6).map(c => ({ id: c.id, hawaiian: c.hawaiian, english: c.english, scientific: c.scientific, status: c.status, federal: c.statusDetail?.federal?.status, habitat: c.habitat, season: c.season?.note, figures: c.figures, sensitive: c.sensitive, layers: c.layers, asOf: c.asOf })); } },
      { name: 'lifelines_downstream', description: 'What depends on one place or service in the Lifelines picture (e.g. "Kahului Harbor", "Māʻalaea power plant"): hop by hop, what each loses, and its published buffer. Worst case on the mapped links.',
        inputSchema: { type: 'object', properties: { node: { type: 'string' } }, required: ['node'] },
        execute: async ({ node }) => app.lifelines.downstreamOf(String(node || '')) },
      { name: 'fuel_prices', description: 'Fuel prices on the map: the Kahului–Wailuku published average, Molokaʻi and Lānaʻi reported and observed prices, each with its kind and date, and the price-gap figures.',
        execute: async () => { await app.fuel.loadSeries(); const fc = app.fuel.merged || app.fuel.base; return { points: (fc?.features || []).map(f => ({ name: f.properties.name, kind: f.properties.kind, date: f.properties.asOf, regular: f.properties.priceRegular, diesel: f.properties.priceDiesel, summary: f.properties.summary })), gapRule: app.fuel.series?.gap?.rule }; } },
      { name: 'show_on_map', description: 'Move the map and turn layers on so the viewer sees what you describe. Optional: layers (ids to turn on), lng, lat, zoom (8 island, 12 town, 15 street).',
        inputSchema: { type: 'object', properties: { layers: { type: 'array', items: { type: 'string' } }, lng: { type: 'number' }, lat: { type: 'number' }, zoom: { type: 'number' } } },
        execute: async ({ layers, lng, lat, zoom }) => app.showOnMap({ layers, lng, lat, zoom }) },
    ];
  }

  context() {
    const v = this.app.viewSummary();
    return `Current view: ${v.where}; zoom ${v.zoom}; layers on: ${v.on.join(', ') || 'none'}.` + (v.traffic ? ` Traffic time shown: ${v.traffic}.` : '');
  }

  open() {
    const app = this.app;
    app.card.open({ eyebrow: 'Ask the map', icon: 'ask', title: 'Ask the map',
      sub: 'Answers come from the map’s layers and name their sources. Asking uses your own Claude account.', mode: 'ask' });
    this.render();
    const form = document.getElementById('ask-form');
    form.hidden = false;
    document.getElementById('ask-q').focus();
  }

  render(streaming = null) {
    const body = document.getElementById('card-body');
    const log = this.turns.map(t => `<div class="msg ${t.role === 'user' ? 'u' : 'a'}">${t.role === 'user' ? esc(t.content) : mdLite(t.content)}${t.tools ? `<span class="tools">${esc(t.tools)}</span>` : ''}</div>`).join('');
    const sugg = this.turns.length ? '' : `<div class="sec"><h4>Try</h4><div class="ask-sugg">${[
      'Which shelters are closest to Kīhei?', 'Where does Lānaʻi’s power come from?', 'Is Pāʻia in a tsunami evacuation zone?',
      'Which areas have the highest share of vacation rentals?', 'When is Honoapiʻilani Highway busiest?',
      'What depends on Kahului Harbor?', 'Why does gas cost more on Molokaʻi?', 'When is whale season?', 'Was Maui Nui once one island?']
      .map(q => `<button type="button" class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div></div>
      <p class="note">The map is for learning routes, zones and places ahead of time. It is not an alert service. Official alerts: <a href="https://www.mauicounty.gov/983/MEMA-Alerts" target="_blank" rel="noopener">MEMA alerts sign-up</a>.</p>`;
    body.innerHTML = `${sugg}<div class="ask-log">${log}${streaming !== null ? `<div class="msg a">${mdLite(streaming || 'Thinking…')}</div>` : ''}</div>`;
    body.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { document.getElementById('ask-q').value = b.dataset.q; this.send(); });
    body.scrollTop = body.scrollHeight;
  }

  async send() {
    const ta = document.getElementById('ask-q');
    const q = ta.value.trim();
    if (!q || this.ctl) return;
    if (!this.sample) {   // no `sample` capability in this view: say so plainly (it used to fail as "interrupted")
      ta.value = '';
      this.turns.push({ role: 'user', content: q });
      this.turns.push({ role: 'assistant', content: 'Asking Claude is not available here, so this box is turned off. Everything else on the map works as before.' });
      document.getElementById('t-ask').hidden = true;
      this.render();
      return;
    }
    ta.value = '';
    this.turns.push({ role: 'user', content: q });
    const used = [];
    this.render('');
    const stop = document.getElementById('ask-stop'), send = document.getElementById('ask-send');
    stop.hidden = false; send.disabled = true;
    this.ctl = new AbortController();
    stop.onclick = () => this.ctl?.abort();
    const tools = this.tools ? this.toolDefs().map(t => ({ ...t, execute: async (input, ctx) => {
      used.push(t.name);
      this.render(`Reading the map: ${used.join(', ')}…`);
      return t.execute(input || {}, ctx);
    } })) : undefined;
    const ctxText = this.tools ? this.context() : this.context() + '\n\nLayers:\n' + this.app.layerList().map(m => `${m.id}: ${m.title} (${m.geometry}, ${m.total} features, as of ${m.asOf}${m.modeled ? ', modeled' : ''})`).join('\n');
    const turns = [{ role: 'user', content: RULES + '\n\n' + ctxText }, ...this.turns.slice(-8)];
    // the turn list must start and end on a user turn
    const input = turns.reduce((a, t) => { if (a.length && a[a.length - 1].role === t.role) a[a.length - 1] = { role: t.role, content: a[a.length - 1].content + '\n\n' + t.content }; else a.push({ ...t }); return a; }, []);
    try {
      const opts = { signal: this.ctl.signal, onText: ({ text }) => this.render(text) };
      if (tools) opts.tools = tools; else opts.cache = false;
      const { text, truncated } = await this.sample(input, opts);
      this.turns.push({ role: 'assistant', content: text + (truncated ? '\n\n(Cut short: ask for less at a time.)' : ''), tools: used.length ? 'Read: ' + [...new Set(used)].join(', ') : '' });
    } catch (e) {
      const code = e?.code || 'upstream_error';
      if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'].includes(code)) {
        this.turns.push({ role: 'assistant', content: 'Asking Claude is not available here, so this box is turned off. Everything else on the map works as before.' });
        document.getElementById('t-ask').hidden = true;
      } else if (code === 'tools_unavailable') {
        this.tools = false;
        this.turns.push({ role: 'assistant', content: 'This view cannot let Claude read the map directly. Ask again and the answer will use a summary of the layers instead.' });
      } else if (code !== 'cancelled') {
        this.turns.push({ role: 'assistant', content: (e?.text ? e.text + '\n\n' : '') + (COPY[code] || COPY.upstream_error) });
      } else if (e?.text) {
        this.turns.push({ role: 'assistant', content: e.text + ' (stopped)' });
      }
    } finally {
      this.ctl = null;
      stop.hidden = true; send.disabled = false;
      this.render();
    }
  }
}
