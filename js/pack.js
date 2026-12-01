// Terrain pack reader (docs/terrain-pack.md): concatenated Terrarium PNGs plus an index
// {"files":[{name,bytes,encoding?}], "tiles": {"z/x/y": [fileNo, offset, length], "ocean": [...]}}.
// A tile missing from the index is all sea and answers with tiles.ocean.
// Used by the main thread (MapLibre custom protocol pack://) and by the data core (elevation lookups).
//
// The published Map ships its packs as base64 JSON shards ({"b64": "..."}, encoding "base64-json"), because the
// host serves only a few file types: each shard is fetched and decoded once, then sliced in memory. Plain .pack
// files (the build tree) are still read with HTTP Range requests, or whole when a server ignores Range.

/** Decode base64 to bytes, using the native decoder where the browser has one. */
export function b64bytes(s) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(s);
  const T = b64bytes.T || (b64bytes.T = (() => { const t = new Uint8Array(128); const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; for (let i = 0; i < 64; i++) t[a.charCodeAt(i)] = i; return t; })());
  let n = s.length;
  while (n && s.charCodeAt(n - 1) === 61) n--;
  const out = new Uint8Array((n * 3) >> 2);
  let o = 0, i = 0;
  for (; i + 4 <= n; i += 4) {
    const v = (T[s.charCodeAt(i)] << 18) | (T[s.charCodeAt(i + 1)] << 12) | (T[s.charCodeAt(i + 2)] << 6) | T[s.charCodeAt(i + 3)];
    out[o++] = v >> 16; out[o++] = (v >> 8) & 255; out[o++] = v & 255;
  }
  const r = n - i;
  if (r >= 2) {
    const v = (T[s.charCodeAt(i)] << 18) | (T[s.charCodeAt(i + 1)] << 12) | (r === 3 ? T[s.charCodeAt(i + 2)] << 6 : 0);
    out[o++] = v >> 16;
    if (r === 3) out[o++] = (v >> 8) & 255;
  }
  return out;
}

/** Fetch a {b64} JSON shard and return its bytes as an ArrayBuffer. */
export async function fetchB64(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
  const j = await r.json();
  const u = b64bytes(j.b64 || '');
  return u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? u.buffer : u.slice().buffer;
}

export class TerrainPack {
  constructor(baseUrl, indexName = 'terrain.index.json') {
    this.base = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
    this.indexName = indexName;
    this.index = null;
    this.whole = new Map();   // fileNo -> Promise<ArrayBuffer> (shards, or a server that ignored Range)
    this.rangeOk = new Map(); // fileNo -> bool
    this.cache = new Map();   // key -> Promise<ArrayBuffer>
    this.decoded = new Map(); // key -> Promise<Float32Array|null> (elevation, 256x256)
  }

  async load() {
    if (this.index) return this.index;
    if (!this._loading) this._loading = (async () => {
      const r = await fetch(this.base + this.indexName);
      if (!r.ok) throw new Error('no terrain index');
      this.index = await r.json();
      return this.index;
    })();
    return this._loading;
  }

  /** Fetch every shard now (used before 3D so the first frames do not wait tile by tile). */
  async prefetch(progress) {
    await this.load();
    let done = 0;
    await Promise.all(this.index.files.map(async (f, i) => {
      if (this._isShard(i)) { await this._whole(i); done++; progress?.(done, this.index.files.length); }
    }));
  }

  get minzoom() { return this.index?.minzoom ?? 8; }
  get maxzoom() { return this.index?.maxzoom ?? 12; }
  get bounds() { return this.index?.bounds ?? [-157.35, 20.45, -155.95, 21.25]; }

  _name(fileNo) { const f = this.index.files[fileNo]; return typeof f === 'string' ? f : f.name; }
  _isShard(fileNo) { const f = this.index.files[fileNo]; return (f && f.encoding === 'base64-json') || /\.json$/.test(this._name(fileNo)); }
  _whole(fileNo) {
    if (!this.whole.has(fileNo)) {
      const url = this.base + this._name(fileNo);
      const p = this._isShard(fileNo) ? fetchB64(url) : fetch(url).then(r => r.arrayBuffer());
      p.catch(() => this.whole.delete(fileNo));
      this.whole.set(fileNo, p);
    }
    return this.whole.get(fileNo);
  }

  async _slice(fileNo, offset, length) {
    if (this.whole.has(fileNo) || this._isShard(fileNo)) {
      const buf = await this._whole(fileNo);
      return buf.slice(offset, offset + length);
    }
    const url = this.base + this._name(fileNo);
    if (this.rangeOk.get(fileNo) !== false) {
      const r = await fetch(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
      if (r.status === 206) { this.rangeOk.set(fileNo, true); return await r.arrayBuffer(); }
      if (r.ok) {
        this.rangeOk.set(fileNo, false);
        const p = r.arrayBuffer();
        this.whole.set(fileNo, p);
        const buf = await p;
        return buf.slice(offset, offset + length);
      }
      throw new Error('terrain pack HTTP ' + r.status);
    }
    const buf = await this._whole(fileNo);
    return buf.slice(offset, offset + length);
  }

  /** PNG bytes for z/x/y (the ocean tile when not stored). */
  async tile(z, x, y) {
    if (!this.index) await this.load();
    const key = `${z}/${x}/${y}`;
    if (this.cache.has(key)) return (await this.cache.get(key)).slice(0);
    if (!this.index.tiles[key] && this.fallback) return (await this.fallback).slice(0);
    const t = this.index.tiles[key] || this.index.tiles.ocean;
    const p = this._slice(t[0], t[1], t[2]);
    this.cache.set(key, p);
    if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value);
    return (await p).slice(0);
  }

  has(z, x, y) { return !!this.index.tiles[`${z}/${x}/${y}`]; }

  /** Answer tiles outside the pack with a flat sea floor at `metres` (a deep floor keeps the 3D sea surface from
   *  meeting a flat -2 m sea outside the bathymetry box, which would flicker against it). */
  setFallbackDepth(metres) {
    const v = Math.round(metres + 32768), r = Math.floor(v / 256), g = v - r * 256;
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d'); x.fillStyle = `rgb(${r},${g},0)`; x.fillRect(0, 0, 256, 256);
    this.fallback = new Promise(res => c.toBlob(b => res(b.arrayBuffer()), 'image/png')).then(p => p);
  }

  /** Decode a tile to metres (Float32Array 256*256); needs createImageBitmap + OffscreenCanvas. */
  heights(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (this.decoded.has(key)) return this.decoded.get(key);
    const p = (async () => {
      if (!this.has(z, x, y)) return null;
      const buf = await this.tile(z, x, y);
      const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }));
      const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bmp.width, bmp.height) : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      const px = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      const out = new Float32Array(bmp.width * bmp.height);
      for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = (px[j] * 256 + px[j + 1] + px[j + 2] / 256) - 32768;
      return out;
    })();
    this.decoded.set(key, p);
    if (this.decoded.size > 64) this.decoded.delete(this.decoded.keys().next().value);
    return p;
  }

  /** Elevation in metres at lng/lat (bilinear); null over the flat sea of a land-only pack or outside it.
   *  With `sea: true` (a pack with the sea floor) depths come back as negative numbers. */
  async elevation(lng, lat, { sea = false } = {}) {
    if (!this.index) await this.load();
    for (let z = this.maxzoom; z >= this.minzoom; z--) {
      const n = 2 ** z;
      const fx = (lng + 180) / 360 * n;
      const s = Math.sin(lat * Math.PI / 180);
      const fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
      const x = Math.floor(fx), y = Math.floor(fy);
      if (!this.has(z, x, y)) continue;
      const h = await this.heights(z, x, y);
      if (!h) continue;
      const px = (fx - x) * 256 - 0.5, py = (fy - y) * 256 - 0.5;
      const x0 = Math.max(0, Math.min(255, Math.floor(px))), y0 = Math.max(0, Math.min(255, Math.floor(py)));
      const x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1);
      const tx = Math.max(0, Math.min(1, px - x0)), ty = Math.max(0, Math.min(1, py - y0));
      const v = (h[y0 * 256 + x0] * (1 - tx) + h[y0 * 256 + x1] * tx) * (1 - ty) +
                (h[y1 * 256 + x0] * (1 - tx) + h[y1 * 256 + x1] * tx) * ty;
      if (sea) return v;
      return v <= (this.index.ocean_m ?? -2) + 0.01 ? null : v;
    }
    return null;
  }
}
