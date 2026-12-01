// The base map, built only from our own files: sea, coast, land cover, hillshade from the terrain pack,
// roads by class and place names (glyphs from fonts/). Every colour comes from the page's CSS tokens, so
// Night and Day are the same style with different paint. Each layer keeps a paint function of the palette;
// applyTheme() re-runs them all.

export function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  const P = {};
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of rules) {
      if (!r.style) continue;
      for (let i = 0; i < r.style.length; i++) {
        const n = r.style[i];
        if (n.startsWith('--')) P[n] = '';
      }
    }
  }
  for (const n in P) P[n] = cs.getPropertyValue(n).trim();
  return P;
}

export const tok = (P, name, fb = '#888') => (P[name] && P[name] !== '' ? P[name] : fb);

const FONT = {
  reg: ['Plex Regular'], med: ['Plex Medium'], semi: ['Plex SemiBold'], ital: ['Plex Italic'],
  disp: ['Shoulders ExtraBold'], dispB: ['Shoulders Bold'],
};
export { FONT };

/** Base layers: [{id, type, source, ..., paintFn(P), layoutFn?(P)}] in draw order, with slot anchors. */
export function baseLayers(opts) {
  const L = [];
  const add = l => L.push(l);
  add({ id: 'bg', type: 'background', paintFn: P => ({ 'background-color': tok(P, '--m-ocean') }) });
  add({ id: 'slot-sea', type: 'background', layout: { visibility: 'none' }, paintFn: () => ({}) });
  if (opts.coast) {
    add({ id: 'reef-halo', type: 'line', source: 'coast', paintFn: P => ({
      'line-color': tok(P, '--m-reef'), 'line-opacity': 0.55,
      'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 7, 10, 10, 34, 14, 120],
      'line-blur': ['interpolate', ['exponential', 1.6], ['zoom'], 7, 10, 10, 34, 14, 120] }) });
    add({ id: 'reef-near', type: 'line', source: 'coast', paintFn: P => ({
      'line-color': tok(P, '--m-reef'), 'line-opacity': 0.8,
      'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 7, 2, 10, 7, 14, 30],
      'line-blur': ['interpolate', ['exponential', 1.6], ['zoom'], 7, 2, 10, 6, 14, 26] }) });
    add({ id: 'land', type: 'fill', source: 'coast', paintFn: P => ({ 'fill-color': tok(P, '--m-land'), 'fill-antialias': true }) });
  }
  if (opts.landcover) {
    add({ id: 'landcover', type: 'fill', source: 'landcover', paintFn: P => ({
      'fill-color': ['match', ['get', 'class'],
        'forest', tok(P, '--m-forest'), 'grass', tok(P, '--m-grass'), 'developed', tok(P, '--m-dev'),
        'bare', tok(P, '--m-bare'), 'farm', tok(P, '--m-farm'), 'water', tok(P, '--m-fresh'), tok(P, '--m-land')],
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.85, 14, 1], 'fill-antialias': false }) });
  }
  if (opts.terrain) {
    add({ id: 'hillshade', type: 'hillshade', source: 'hillshade', paintFn: P => ({
      'hillshade-shadow-color': tok(P, '--m-hill-shadow'), 'hillshade-highlight-color': tok(P, '--m-hill-light'),
      'hillshade-accent-color': tok(P, '--m-hill-accent'),
      'hillshade-exaggeration': opts.dark(P) ? 0.42 : 0.5, 'hillshade-illumination-direction': 315 }) });
  }
  if (opts.coast) {
    add({ id: 'shore', type: 'line', source: 'coast', paintFn: P => ({ 'line-color': tok(P, '--m-land-edge'),
      'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.6, 12, 1.2, 16, 2], 'line-opacity': 0.9 }) });
  }
  add({ id: 'slot-polygons', type: 'background', layout: { visibility: 'none' }, paintFn: () => ({}) });
  if (opts.roads) {
    const w = (a, b, c) => ['interpolate', ['exponential', 1.5], ['zoom'], 8, a, 12, b, 16, c];
    add({ id: 'road-path', type: 'line', source: 'roads', minzoom: 13, filter: ['==', ['get', 'class'], 'path'],
      paintFn: P => ({ 'line-color': tok(P, '--m-road-path'), 'line-width': w(0.4, 0.6, 1.4), 'line-dasharray': [1.5, 1.5], 'line-opacity': 0.8 }) });
    add({ id: 'road-track', type: 'line', source: 'roads', minzoom: 11, filter: ['==', ['get', 'class'], 'track'],
      paintFn: P => ({ 'line-color': tok(P, '--m-road-trk'), 'line-width': w(0.4, 0.7, 1.6), 'line-dasharray': [3, 2], 'line-opacity': 0.75 }) });
    add({ id: 'road-local', type: 'line', source: 'roads', minzoom: 10.5, filter: ['==', ['get', 'class'], 'local'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paintFn: P => ({ 'line-color': tok(P, '--m-road-loc'), 'line-width': w(0.3, 0.8, 4), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 10.5, 0, 12, 0.9] }) });
    add({ id: 'road-casing', type: 'line', source: 'roads', minzoom: 11, filter: ['in', ['get', 'class'], ['literal', ['highway', 'arterial', 'collector']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paintFn: P => ({ 'line-color': tok(P, '--m-casing'), 'line-width': w(1, 3, 11), 'line-opacity': 0.75 }) });
    add({ id: 'road-collector', type: 'line', source: 'roads', minzoom: 9, filter: ['==', ['get', 'class'], 'collector'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paintFn: P => ({ 'line-color': tok(P, '--m-road-col'), 'line-width': w(0.4, 1.4, 6) }) });
    add({ id: 'road-arterial', type: 'line', source: 'roads', filter: ['==', ['get', 'class'], 'arterial'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paintFn: P => ({ 'line-color': tok(P, '--m-road-art'), 'line-width': w(0.6, 1.8, 8) }) });
    add({ id: 'road-highway', type: 'line', source: 'roads', filter: ['==', ['get', 'class'], 'highway'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paintFn: P => ({ 'line-color': tok(P, '--m-road-hi'), 'line-width': w(0.8, 2.4, 10), 'line-opacity': 0.92 }) });
  }
  add({ id: 'slot-lines', type: 'background', layout: { visibility: 'none' }, paintFn: () => ({}) });
  add({ id: 'slot-3d', type: 'background', layout: { visibility: 'none' }, paintFn: () => ({}) });
  if (opts.roads) {
    add({ id: 'road-label', type: 'symbol', source: 'roads', minzoom: 12.5,
      filter: ['all', ['has', 'name'], ['in', ['get', 'class'], ['literal', ['highway', 'arterial', 'collector', 'local']]]],
      layoutFn: () => ({ 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': FONT.med,
        'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10.5, 17, 13], 'text-letter-spacing': 0.02,
        'symbol-spacing': 320, 'text-max-angle': 30 }),
      paintFn: P => ({ 'text-color': tok(P, '--m-label-2'), 'text-halo-color': tok(P, '--m-halo'), 'text-halo-width': 1.4 }) });
  }
  add({ id: 'slot-points', type: 'background', layout: { visibility: 'none' }, paintFn: () => ({}) });
  if (opts.labels) {
    const natural = ['summit', 'valley', 'cape', 'ridge', 'crater', 'falls', 'cliff', 'plain', 'slope', 'lava', 'rock', 'woods', 'islet'];
    add({ id: 'label-water', type: 'symbol', source: 'labels', minzoom: 9.5,
      filter: ['in', ['get', 'kind'], ['literal', ['bay', 'bar', 'channel', 'strait', 'harbor']]],
      layoutFn: () => ({ 'text-field': ['get', 'name'], 'text-font': FONT.ital, 'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11, 15, 14],
        'text-letter-spacing': 0.08, 'text-max-width': 8 }),
      paintFn: P => ({ 'text-color': tok(P, '--m-water-label'), 'text-halo-color': tok(P, '--m-ocean'), 'text-halo-width': 1 }) });
    add({ id: 'label-natural', type: 'symbol', source: 'labels',
      filter: ['all', ['in', ['get', 'kind'], ['literal', natural]],
        ['>=', ['zoom'], ['match', ['get', 'rank'], 1, 7, 2, 8.5, 3, 10, 4, 11.5, 13]]],
      layoutFn: () => ({ 'text-field': ['get', 'name'], 'text-font': FONT.ital,
        'text-size': ['interpolate', ['linear'], ['zoom'], 9, ['match', ['get', 'rank'], 2, 12, 3, 11, 10], 15, ['match', ['get', 'rank'], 2, 15, 3, 13, 12]],
        'text-letter-spacing': 0.04, 'text-max-width': 7, 'text-padding': 4 }),
      paintFn: P => ({ 'text-color': tok(P, '--m-peak'), 'text-halo-color': tok(P, '--m-halo'), 'text-halo-width': 1.2 }) });
    add({ id: 'label-beach', type: 'symbol', source: 'labels', minzoom: 13, filter: ['==', ['get', 'kind'], 'beach'],
      layoutFn: () => ({ 'text-field': ['get', 'name'], 'text-font': FONT.ital, 'text-size': 11.5, 'text-max-width': 7 }),
      paintFn: P => ({ 'text-color': tok(P, '--m-water-label'), 'text-halo-color': tok(P, '--m-halo'), 'text-halo-width': 1.2 }) });
    add({ id: 'label-town', type: 'symbol', source: 'labels',
      filter: ['all', ['in', ['get', 'kind'], ['literal', ['town', 'place', 'area']]],
        ['>=', ['zoom'], ['match', ['get', 'rank'], 1, 6, 2, 8, 3, 9.6, 4, 11.2, 12.6]]],
      layoutFn: () => ({ 'text-field': ['get', 'name'], 'text-font': ['match', ['get', 'rank'], [1, 2], ['literal', FONT.semi], ['literal', FONT.med]],
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, ['match', ['get', 'rank'], 2, 13, 3, 11.5, 10.5], 14, ['match', ['get', 'rank'], 2, 19, 3, 16, 4, 14, 12.5]],
        'text-letter-spacing': 0.02, 'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'], 'text-padding': 3 }),
      paintFn: P => ({ 'text-color': tok(P, '--m-label'), 'text-halo-color': tok(P, '--m-halo'), 'text-halo-width': 1.6, 'text-halo-blur': 0.4 }) });
    add({ id: 'label-islet', type: 'symbol', source: 'labels', minzoom: 9, filter: ['all', ['==', ['get', 'kind'], 'island'], ['==', ['get', 'name'], 'Molokini']],
      layoutFn: () => ({ 'text-field': ['get', 'name'], 'text-font': FONT.ital, 'text-size': 11.5, 'text-letter-spacing': 0.06 }),
      paintFn: P => ({ 'text-color': tok(P, '--m-peak'), 'text-halo-color': tok(P, '--m-halo'), 'text-halo-width': 1.2 }) });
    add({ id: 'label-island', type: 'symbol', source: 'labels', maxzoom: 11.5, filter: ['all', ['==', ['get', 'kind'], 'island'], ['!=', ['get', 'name'], 'Molokini']],
      layoutFn: () => ({ 'text-field': ['get', 'name'], 'text-font': FONT.disp, 'text-transform': 'uppercase',
        'text-size': ['interpolate', ['linear'], ['zoom'], 7, 18, 10, 30], 'text-letter-spacing': 0.32, 'text-allow-overlap': false,
        'text-padding': 12 }),
      paintFn: P => ({ 'text-color': tok(P, '--m-island'), 'text-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.9, 11.5, 0],
        'text-halo-color': tok(P, '--m-ocean'), 'text-halo-width': 1.2 }) });
  }
  add({ id: 'slot-top', type: 'background', layout: { visibility: 'none' }, paintFn: () => ({}) });
  return L;
}

export function toStyleLayer(l, P) {
  const o = { id: l.id, type: l.type };
  if (l.source) o.source = l.source;
  if (l.filter) o.filter = l.filter;
  if (l.minzoom !== undefined) o.minzoom = l.minzoom;
  if (l.maxzoom !== undefined) o.maxzoom = l.maxzoom;
  o.layout = { ...(l.layout || {}), ...(l.layoutFn ? l.layoutFn(P) : {}) };
  o.paint = l.paintFn ? l.paintFn(P) : {};
  return o;
}

/** Push palette-dependent paint into existing layers. Skips properties that did not change. */
export function repaint(map, defs, P) {
  for (const l of defs) {
    if (!map.getLayer(l.id) || !l.paintFn) continue;
    const paint = l.paintFn(P);
    for (const k in paint) {
      try { map.setPaintProperty(l.id, k, paint[k]); } catch (e) { /* property not valid for this type */ }
    }
  }
}

export function skyFor(P) {
  return {
    'sky-color': tok(P, '--m-sky'), 'horizon-color': tok(P, '--m-horizon'), 'fog-color': tok(P, '--m-fog'),
    'sky-horizon-blend': 0.55, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.35,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 13, 0.4],
  };
}
