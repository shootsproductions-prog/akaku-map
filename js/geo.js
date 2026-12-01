// Small geometry helpers shared by the page and the data worker. WGS84 lon/lat in degrees.

const R = 6371008.8;
const rad = d => d * Math.PI / 180;

export function haversine(a, b) {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearing(a, b) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

const DIRS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export function compass(deg) { return DIRS[Math.round(deg / 45) % 8]; }

export function bboxOf(geom) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = c => {
    if (typeof c[0] === 'number') {
      if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0];
      if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1];
    } else for (const k of c) walk(k);
  };
  if (!geom) return null;
  if (geom.type === 'GeometryCollection') geom.geometries.forEach(g => { const b = bboxOf(g); if (b) { walk([b[0], b[1]]); walk([b[2], b[3]]); } });
  else walk(geom.coordinates);
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

export function bboxHit(b, v) { return !(b[2] < v[0] || b[0] > v[2] || b[3] < v[1] || b[1] > v[3]); }

function ringContains(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function polyContains(rings, x, y) {
  if (!ringContains(rings[0], x, y)) return false;
  for (let k = 1; k < rings.length; k++) if (ringContains(rings[k], x, y)) return false;
  return true;
}

export function contains(geom, p) {
  if (!geom) return false;
  if (geom.type === 'Polygon') return polyContains(geom.coordinates, p[0], p[1]);
  if (geom.type === 'MultiPolygon') return geom.coordinates.some(c => polyContains(c, p[0], p[1]));
  if (geom.type === 'GeometryCollection') return geom.geometries.some(g => contains(g, p));
  return false;
}

// Distance in metres from p to a segment a-b, using a local equirectangular projection (fine at island scale).
function segDist(p, a, b, kx, ky) {
  const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 ? -(ax * dx + ay * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx, y = ay + t * dy;
  return Math.sqrt(x * x + y * y);
}

/** Distance in metres from p to any geometry (0 inside a polygon). */
export function distanceTo(geom, p) {
  if (!geom) return Infinity;
  const ky = 111320, kx = 111320 * Math.cos(rad(p[1]));
  const line = cs => { let m = Infinity; for (let i = 1; i < cs.length; i++) m = Math.min(m, segDist(p, cs[i - 1], cs[i], kx, ky)); if (cs.length === 1) m = haversine(p, cs[0]); return m; };
  switch (geom.type) {
    case 'Point': return haversine(p, geom.coordinates);
    case 'MultiPoint': return Math.min(...geom.coordinates.map(c => haversine(p, c)));
    case 'LineString': return line(geom.coordinates);
    case 'MultiLineString': return Math.min(...geom.coordinates.map(line));
    case 'Polygon': return contains(geom, p) ? 0 : Math.min(...geom.coordinates.map(line));
    case 'MultiPolygon': return contains(geom, p) ? 0 : Math.min(...geom.coordinates.flat().map(line));
    case 'GeometryCollection': return Math.min(...geom.geometries.map(g => distanceTo(g, p)));
  }
  return Infinity;
}

/** A representative point: the point itself, a line's middle vertex, a polygon's bbox centre if inside, else its first vertex. */
export function anchorOf(geom) {
  if (!geom) return null;
  switch (geom.type) {
    case 'Point': return geom.coordinates;
    case 'MultiPoint': return geom.coordinates[0];
    case 'LineString': return geom.coordinates[Math.floor(geom.coordinates.length / 2)];
    case 'MultiLineString': { const l = geom.coordinates.reduce((a, b) => b.length > a.length ? b : a); return l[Math.floor(l.length / 2)]; }
    case 'Polygon': case 'MultiPolygon': {
      const b = bboxOf(geom), c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      if (contains(geom, c)) return c;
      const ring = geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates[0][0];
      // try the midpoints between the first vertex and the opposite one
      const a = ring[0], o = ring[Math.floor(ring.length / 2)], m = [(a[0] + o[0]) / 2, (a[1] + o[1]) / 2];
      return contains(geom, m) ? m : a;
    }
    case 'GeometryCollection': return anchorOf(geom.geometries[0]);
  }
  return null;
}

export function lineLength(coords) {
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += haversine(coords[i - 1], coords[i]);
  return m;
}

/** Area in m² of a closed ring (spherical excess approximation, good enough for island scale). */
export function ringArea(ring) {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p1 = ring[i], p2 = ring[(i + 1) % n];
    a += rad(p2[0] - p1[0]) * (2 + Math.sin(rad(p1[1])) + Math.sin(rad(p2[1])));
  }
  return Math.abs(a * R * R / 2);
}

export function fmtDist(m, unit = 'mi') {
  if (unit === 'km') return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
  const mi = m / 1609.344;
  return mi < 0.1 ? `${Math.round(m * 3.28084)} ft` : `${mi.toFixed(mi < 10 ? 1 : 0)} mi`;
}

export const ISLANDS = {
  maui: { name: 'Maui', bounds: [-156.70, 20.57, -155.97, 21.04] },
  molokai: { name: 'Molokaʻi', bounds: [-157.33, 21.04, -156.70, 21.23] },
  lanai: { name: 'Lānaʻi', bounds: [-157.08, 20.72, -156.79, 20.94] },
  kahoolawe: { name: 'Kahoʻolawe', bounds: [-156.70, 20.49, -156.53, 20.61] },
  mauinui: { name: 'Maui Nui', bounds: [-157.34, 20.48, -155.96, 21.24] },
};

export function islandAt(p) {
  for (const k of ['kahoolawe', 'lanai', 'molokai', 'maui']) {
    const b = ISLANDS[k].bounds;
    if (p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]) return k;
  }
  return null;
}
