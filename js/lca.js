// Land Commission Awards (Dec 2, 2026; added by map/public-edition.py, not part of the artifact source).
// The awards are read LIVE from the Office of Hawaiian Affairs' own public service, only for the area on screen and
// only when zoomed in. Nothing is copied into the map's files: Kīpuka's terms limit reuse, so the map shows OHA's
// service the way OHA serves it, with OHA's credit and its "not a legal survey" notice on every card.
export const LCA_ID = 'land-lca';
const SVC = 'https://services5.arcgis.com/7nEbFq9LrZLy9uXi/arcgis/rest/services/LCA_State/FeatureServer/0/query';
const MIN_Z = 14;     // the same as meta.minZoom: below this the panel says "Zoom in to see it"
const MAX = 2000;     // the service's page size; more than this in view = ask to zoom in
const FIELDS = ['FID', 'helu', 'apana', 'claimant', 'award', 'award_year', 'rpg_doc', 'grant_num', 'nr_doc', 'nr2_doc', 'nt_doc', 'nt2_doc',
  'fr_doc', 'ft_doc', 'ft2_doc', 'ma_doc', 'notes', 'ahupuaa', 'moku', 'island'];
const EMPTY = { type: 'FeatureCollection', features: [] };
const KIPUKA = 'https://kipukadatabase.com/kipuka/';

const val = v => (v === null || v === undefined) ? '' : String(v).trim();
const okina = s => s.replace(/[‘’`']/g, 'ʻ');
// island from where the award is (OHA's island field is blank for many awards)
function islandAt(lon, lat) {
  if (lat > 20.98 && lon < -156.69) return 'molokai';
  if (lat < 20.96 && lon < -156.78) return 'lanai';
  if (lat < 20.62 && lon < -156.5) return 'kahoolawe';
  return 'maui';
}
function firstPoint(g) {
  let c = g && g.coordinates;
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
  return Array.isArray(c) ? c : null;
}

function toFeature(f) {
  const a = f.properties || {};
  const helu = val(a.helu), apana = val(a.apana), who = okina(val(a.claimant)), type = val(a.award) || 'Land Commission Award';
  const yr = val(a.award_year) && val(a.award_year) !== '0' ? val(a.award_year) : '';
  const p0 = firstPoint(f.geometry);
  const d = {};
  const put = (k, v) => { v = val(v); if (v && v !== '0') d[k] = v; };
  put('Award number (Helu)', helu.replace(/:[^:]*$/, ''));
  put('ʻĀpana (piece)', apana);
  put('Awardee', who);
  put('Award type', type);
  put('Year (as OHA lists it)', yr);
  put('Ahupuaʻa', okina(val(a.ahupuaa)));
  put('Moku', okina(val(a.moku)));
  put('Native Register', [val(a.nr_doc), val(a.nr2_doc)].filter(Boolean).join(', '));
  put('Native Testimony', [val(a.nt_doc), val(a.nt2_doc)].filter(Boolean).join(', '));
  put('Foreign Register', a.fr_doc);
  put('Foreign Testimony', [val(a.ft_doc), val(a.ft2_doc)].filter(Boolean).join(', '));
  put('Māhele Award book', a.ma_doc);
  put('Royal Patent or Grant document', val(a.rpg_doc) || val(a.grant_num));
  put('Notes (OHA)', a.notes);
  d['Original records'] = KIPUKA;
  return {
    type: 'Feature', geometry: f.geometry,
    properties: {
      id: 'lca-' + (a.FID ?? f.id),
      name: helu ? `LCA ${helu.replace(/:[^:]*$/, '')}${apana ? ', ʻāpana ' + apana : ''}` : type,
      kind: type,
      island: p0 ? islandAt(p0[0], p0[1]) : '',
      summary: who ? `Awarded to ${who}.` : '',
      details: d,
    },
  };
}

export class Lca {
  constructor(app) { this.app = app; this.key = ''; this.seq = 0; this.timer = null; this.told = ''; }

  on() { return !!this.app.layers.get(LCA_ID)?.on; }

  /** Called on every map move and when the layer is switched on; debounced. */
  refresh() {
    if (!this.on()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load().catch(e => console.warn('lca', e.message)), 250);
  }

  push(gj) {
    const app = this.app, src = app.map.getSource('L:' + LCA_ID);
    if (src) src.setData(gj);
    app.ask('setLayerData', { id: LCA_ID, geojson: gj, meta: { geometry: 'polygon' } }).then(() => app.workerLoaded.add(LCA_ID)).catch(() => {});
  }

  async load() {
    const app = this.app, map = app.map;
    if (!this.on()) return;
    if (map.getZoom() < MIN_Z) { if (this.key) { this.key = ''; this.push(EMPTY); } return; }
    const b = map.getBounds();
    const pad = 0.15 * (b.getEast() - b.getWest());
    const r = x => Math.round(x * 500) / 500; // snap to ~200 m so small pans reuse the last answer
    const box = [r(b.getWest() - pad), r(b.getSouth() - pad), r(b.getEast() + pad), r(b.getNorth() + pad)];
    const key = box.join(',');
    if (key === this.key) return;
    const seq = ++this.seq;
    const q = new URLSearchParams({
      where: "award LIKE 'Land Commission Award%'",
      geometry: key, geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
      outFields: FIELDS.join(','), outSR: '4326', geometryPrecision: '6', resultRecordCount: String(MAX), f: 'geojson',
    });
    let gj;
    try {
      const res = await fetch(SVC + '?' + q.toString());
      if (!res.ok) throw new Error('HTTP ' + res.status);
      gj = await res.json();
      if (gj.error) throw new Error(gj.error.message || 'service error');
    } catch (e) {
      if (seq === this.seq && this.told !== 'err') { this.told = 'err'; app.toast('The Land Commission Awards could not be read from OHA’s Kīpuka service just now. Try again in a moment.'); }
      return;
    }
    if (seq !== this.seq) return; // a newer move won
    this.key = key;
    const feats = (gj.features || []).filter(f => f && f.geometry).map(toFeature);
    this.push({ type: 'FeatureCollection', features: feats });
    const more = gj.exceededTransferLimit || gj.properties?.exceededTransferLimit || feats.length >= MAX;
    if (more && this.told !== 'more') { this.told = 'more'; app.toast('Many awards here: zoom in to see them all.'); }
    else if (!more) this.told = '';
  }
}
