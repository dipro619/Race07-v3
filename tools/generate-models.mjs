// Generates the bundled 3D models. No dependencies, no network:  node tools/generate-models.mjs
//
//   app/src/main/assets/models/car.glb      player car #07 (metres, +Z forward, +Y up)
//   app/src/main/assets/models/traffic.glb  six realistic traffic vehicles (saloon, taxi, van, bus, truck, rickshaw)
//
// Both files are original geometry released as CC0. The game looks nodes up by name, so any other
// car.glb works as long as the four wheels are named wheel_FL, wheel_FR, wheel_RL and wheel_RR.
import { deflateSync, crc32 as zlibCrc32 } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "../app/src/main/assets/models");

// ------------------------------------------------------------------------------------- vectors ---
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a || 1), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Monotone cubic interpolation through [x, y] keys sorted by x. */
function curve(keys) {
  const k = [...keys].sort((a, b) => a[0] - b[0]);
  const n = k.length;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0]));
  const m = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  m.push(d[n - 2]);
  return (x) => {
    if (x <= k[0][0]) return k[0][1];
    if (x >= k[n - 1][0]) return k[n - 1][1];
    let i = 0;
    while (x > k[i + 1][0]) i++;
    const h = k[i + 1][0] - k[i][0];
    const t = (x - k[i][0]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * k[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * k[i + 1][1] + (t3 - t2) * h * m[i + 1]
    );
  };
}

/** Catmull-Rom through 2D control points, `steps` segments per span. */
function spline(points, steps) {
  const out = [];
  const at = (i) => points[clamp(i, 0, points.length - 1)];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push(
        [0, 1].map(
          (c) =>
            0.5 *
            (2 * p1[c] +
              (p2[c] - p0[c]) * t +
              (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t +
              (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t * t * t),
        ),
      );
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

// ------------------------------------------------------------------------------- mesh builder ---
class Mesh {
  constructor() {
    this.parts = new Map();
  }

  part(material) {
    if (!this.parts.has(material)) this.parts.set(material, { p: [], n: [], t: [], uv: [], i: [] });
    return this.parts.get(material);
  }

  vertex(material, p, n, uv = [0, 0], tangent = null) {
    const m = this.part(material);
    const nn = norm(n);
    let t = tangent ?? (Math.abs(nn[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
    t = sub(t, mul(nn, dot(nn, t)));
    if (Math.hypot(...t) < 1e-5) t = Math.abs(nn[1]) < 0.9 ? cross([0, 1, 0], nn) : cross([1, 0, 0], nn);
    t = norm(t);
    m.p.push(...p);
    m.n.push(...nn);
    m.t.push(...t, 1);
    m.uv.push(...uv);
    return m.p.length / 3 - 1;
  }

  tri(material, a, b, c) {
    this.part(material).i.push(a, b, c);
  }

  /** Flat quad a-b-c-d, counter-clockwise seen from outside. */
  quad(material, a, b, c, d, uvs = [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const n = cross(sub(b, a), sub(d, a));
    const t = sub(b, a);
    const v = [a, b, c, d].map((p, i) => this.vertex(material, p, n, uvs[i], t));
    this.tri(material, v[0], v[1], v[2]);
    this.tri(material, v[0], v[2], v[3]);
  }

  /** Disc facing +X (side > 0) or -X (side < 0) with planar 0..1 UVs for wheel faces. */
  discX(material, [cx, cy, cz], radius, segments, side, rimUv = true) {
    const nx = side > 0 ? 1 : -1;
    const n = [nx, 0, 0];
    const t = [0, 0, nx];
    const center = this.vertex(material, [cx, cy, cz], n, [0.5, 0.5], t);
    const ring = [];
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const u = rimUv ? 0.5 + 0.48 * sa * nx : ca * 0.5 + 0.5;
      const v = rimUv ? 0.5 - 0.48 * ca : sa * 0.5 + 0.5;
      ring.push(this.vertex(material, [cx, cy + ca * radius, cz + sa * radius], n, [u, v], t));
    }
    for (let s = 0; s < segments; s++) {
      if (side > 0) this.tri(material, center, ring[s], ring[s + 1]);
      else this.tri(material, center, ring[s + 1], ring[s]);
    }
  }

  /** Axis-aligned box with optional top taper and shear, used for trim and details. */
  box(material, [cx, cy, cz], [sx, sy, sz], { taperX = 1, taperZ = 1, shearZ = 0, shearX = 0, unitUv = false } = {}) {
    const x = sx / 2;
    const y = sy / 2;
    const z = sz / 2;
    const b = [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]];
    const t = [[-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z]].map((p) => [p[0] * taperX + shearX, p[1], p[2] * taperZ + shearZ]);
    const [b0, b1, b2, b3, t0, t1, t2, t3] = [...b, ...t].map((p) => add(p, [cx, cy, cz]));
    const uv = (w, h) => (unitUv ? [[0, 1], [1, 1], [1, 0], [0, 0]] : [[0, 0], [w, 0], [w, h], [0, h]]);
    this.quad(material, t3, t2, t1, t0, uv(sx, sz));
    this.quad(material, b0, b1, b2, b3, uv(sx, sz));
    this.quad(material, b3, b2, t2, t3, uv(sx, sy));
    this.quad(material, b1, b0, t0, t1, uv(sx, sy));
    this.quad(material, b2, b1, t1, t2, uv(sz, sy));
    this.quad(material, b0, b3, t3, t0, uv(sz, sy));
  }

  /** Smooth surface over a grid of points; `materialOf(i, j)` may return null to skip a quad. */
  grid(points, materialOf, { closedNormals = null, flip = false, uvOf = null, tangentAlongI = false } = {}) {
    const ni = points.length;
    const nj = points[0].length;
    const normals = points.map((row, i) =>
      row.map((_, j) => {
        const di = sub(points[Math.min(ni - 1, i + 1)][j], points[Math.max(0, i - 1)][j]);
        const dj = sub(points[i][Math.min(nj - 1, j + 1)], points[i][Math.max(0, j - 1)]);
        const n = cross(di, dj);
        return norm(flip ? mul(n, -1) : n);
      }),
    );
    if (closedNormals) closedNormals(normals);
    const uvs = uvOf
      ? points.map((row, i) => row.map((p, j) => uvOf(i, j, p)))
      : points.map((row) => {
          let length = 0;
          const lengths = row.map((p, j) => (length += j ? Math.hypot(...sub(p, row[j - 1])) : 0));
          return row.map((p, j) => [lengths[j] - length / 2, p[2]]);
        });
    const index = new Map();
    const vertex = (material, i, j) => {
      const key = `${material}:${i}:${j}`;
      if (!index.has(key)) {
        const tangent = tangentAlongI
          ? sub(points[Math.min(ni - 1, i + 1)][j], points[Math.max(0, i - 1)][j])
          : sub(points[i][Math.min(nj - 1, j + 1)], points[i][Math.max(0, j - 1)]);
        index.set(key, this.vertex(material, points[i][j], normals[i][j], uvs[i][j], tangent));
      }
      return index.get(key);
    };
    for (let i = 0; i < ni - 1; i++) {
      for (let j = 0; j < nj - 1; j++) {
        const material = materialOf(i, j);
        if (!material) continue;
        const [a, b, c, d] = [vertex(material, i, j), vertex(material, i + 1, j), vertex(material, i + 1, j + 1), vertex(material, i, j + 1)];
        if (flip) {
          this.tri(material, a, c, b);
          this.tri(material, a, d, c);
        } else {
          this.tri(material, a, b, c);
          this.tri(material, a, c, d);
        }
      }
    }
  }

  /**
   * Lathe around an axis parallel to X.
   * profile = [radius, x] pairs. Moving from -x to +x (dx > 0) produces outward (+r) normals;
   * moving from +x to -x (dx < 0) produces inward (-r) barrel normals;
   * moving from inner r to outer r (dr > 0) faces -X; outer r to inner r (dr < 0) faces +X.
   */
  latheX(material, profile, segments, centre = [0, 0, 0], { flip = false, uRepeat = 1 } = {}) {
    const rows = [];
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      rows.push(profile.map(([r, x]) => add([x, Math.cos(a) * r, Math.sin(a) * r], centre)));
    }
    let arcLen = 0;
    const arcs = profile.map((pt, j) => (arcLen += j ? Math.hypot(pt[0] - profile[j - 1][0], pt[1] - profile[j - 1][1]) : 0));
    const totalArc = arcLen || 1;
    this.grid(rows, () => material, {
      flip,
      tangentAlongI: true,
      uvOf: (i, j) => [(i / segments) * uRepeat, arcs[j] / totalArc],
      closedNormals: (n) => n[0].forEach((_, j) => (n[0][j] = n[segments][j] = norm(add(n[1][j], n[segments - 1][j])))),
    });
  }

  get triangles() {
    let count = 0;
    for (const p of this.parts.values()) count += p.i.length / 3;
    return count;
  }
}

// --------------------------------------------------------------------------------- PNG + textures ---
const crc = (buf) => {
  if (zlibCrc32) return zlibCrc32(buf) >>> 0;
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
};

function png(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Slanted "07" in white with an anti-aliased alpha mask. */
function raceNumberPng(size) {
  const slant = (pts) => pts.map(([x, y]) => [x + (0.5 - y) * 0.16, y]);
  const zeroOuter = slant([[0.10, 0.10], [0.42, 0.10], [0.48, 0.17], [0.48, 0.83], [0.42, 0.90], [0.10, 0.90], [0.04, 0.83], [0.04, 0.17]]);
  const zeroInner = slant([[0.19, 0.25], [0.33, 0.25], [0.33, 0.75], [0.19, 0.75]]);
  const seven = slant([[0.54, 0.10], [0.97, 0.10], [0.97, 0.26], [0.78, 0.90], [0.61, 0.90], [0.80, 0.26], [0.54, 0.26]]);
  const inside = (poly, x, y) => {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  const px = new Uint8Array(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let cover = 0;
      for (let s = 0; s < 16; s++) {
        const u = (x + ((s % 4) + 0.5) / 4) / size;
        const v = (y + (Math.floor(s / 4) + 0.5) / 4) / size;
        if ((inside(zeroOuter, u, v) && !inside(zeroInner, u, v)) || inside(seven, u, v)) cover++;
      }
      px[(y * size + x) * 4 + 3] = Math.round((cover / 16) * 255);
    }
  }
  return png(size, size, px);
}

/**
 * Procedural radial sport-tire PBR maps (u = around circumference, v = inner bead -> tread -> outer bead).
 * Gives the tires unmistakable grooved tread blocks, wet drainage channels, and sidewall ribs.
 */
function tireMapsPng(size = 256) {
  const base = new Uint8Array(size * size * 4);
  const mr = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const dv = Math.abs(v - 0.5);
    const onTread = dv < 0.27;
    const onShoulder = dv >= 0.22 && dv < 0.33;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      let h = 0.65;
      let groove = 0;

      if (onTread) {
        // Four circumferential rain drainage channels.
        for (const gv of [0.33, 0.44, 0.56, 0.67]) {
          groove = Math.max(groove, smoothstep(0.022, 0.008, Math.abs(v - gv)));
        }
        // Directional V-sipes & shoulder tread blocks (12 blocks per u repeat).
        const sideSign = v < 0.5 ? -1 : 1;
        const slant = (u * 12 + sideSign * (dv - 0.06) * 5.5) % 1;
        const sipe = smoothstep(0.11, 0.03, Math.min(slant, 1 - slant)) * smoothstep(0.03, 0.09, dv);
        groove = Math.max(groove, sipe * 0.78);
        h = 0.85 - groove * 0.65;
      } else {
        // Sidewall: concentric rim-protector ridge + raised radial performance ribs.
        const ribRing = Math.sin((dv - 0.27) * 95) * 0.5 + 0.5;
        const badgeBand = dv > 0.34 && dv < 0.42 ? (Math.sin(u * Math.PI * 2 * 18) > 0.15 ? 0.18 : -0.05) : 0;
        h = 0.52 + ribRing * 0.08 + badgeBand + (onShoulder ? 0.12 : 0);
      }

      height[y * size + x] = h;
      const o = (y * size + x) * 4;
      // Vulcanized charcoal rubber (visible against dark wet asphalt, darker inside wet channels).
      const shade = onTread ? lerp(64, 28, groove) : lerp(52, 68, h);
      base[o] = Math.round(shade * 0.96);
      base[o + 1] = Math.round(shade * 0.99);
      base[o + 2] = Math.round(shade * 1.05);
      base[o + 3] = 255;

      // glTF metallicRoughness: R = occlusion, G = roughness, B = metallic.
      mr[o] = Math.round(lerp(255, 130, groove));
      mr[o + 1] = Math.round((onTread ? lerp(0.46, 0.16, groove) : 0.58) * 255);
      mr[o + 2] = 0;
      mr[o + 3] = 255;
    }
  }

  const normal = new Uint8Array(size * size * 4);
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * 2.4;
      const ny = (at(x, y - 1) - at(x, y + 1)) * 2.4;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const o = (y * size + x) * 4;
      normal[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      normal[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      normal[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normal[o + 3] = 255;
    }
  }

  return {
    base: png(size, size, base),
    mr: png(size, size, mr),
    normal: png(size, size, normal),
  };
}

/**
 * 256x256 procedural PBR atlas (4x4 tiles of 64x64) for untinted traffic details:
 * tires, 10-spoke alloy rims, heavy-duty steel rims, grilles, LED tail/head/amber lamps,
 * reflective license plates, lit transit bus windows, corrugated truck walls, and rickshaw trim.
 */
const TRIM_TILES = [
  "Glass", "Rubber", "AlloyWheel", "SteelWheel",
  "Grille", "Tail", "Head", "Amber",
  "Plate", "Trim", "Chrome", "BusWindow",
  "RouteSign", "Cargo", "Canvas", "YellowCowl",
];

function trafficTrimAtlasPng(size = 256) {
  const cell = size / 4;
  const base = new Uint8Array(size * size * 4);
  const mr = new Uint8Array(size * size * 4);
  const em = new Uint8Array(size * size * 4);

  const put = (tx, ty, lx, ly, rgb, rough, metal = 0, occ = 1, glow = [0, 0, 0]) => {
    const o = ((ty * cell + ly) * size + (tx * cell + lx)) * 4;
    base[o] = rgb[0]; base[o + 1] = rgb[1]; base[o + 2] = rgb[2]; base[o + 3] = 255;
    mr[o] = Math.round(occ * 255);
    mr[o + 1] = Math.round(rough * 255);
    mr[o + 2] = Math.round(metal * 255);
    mr[o + 3] = 255;
    em[o] = glow[0]; em[o + 1] = glow[1]; em[o + 2] = glow[2]; em[o + 3] = 255;
  };

  for (let idx = 0; idx < TRIM_TILES.length; idx++) {
    const name = TRIM_TILES[idx];
    const tx = idx % 4;
    const ty = Math.floor(idx / 4);
    for (let ly = 0; ly < cell; ly++) {
      const v = (ly + 0.5) / cell;
      for (let lx = 0; lx < cell; lx++) {
        const u = (lx + 0.5) / cell;
        const dx = (u - 0.5) * 2;
        const dy = (v - 0.5) * 2;
        const r = Math.hypot(dx, dy);
        const ang = Math.atan2(dy, dx);

        if (name === "Glass") {
          const sky = smoothstep(0.1, 0.9, 1 - v);
          put(tx, ty, lx, ly, [Math.round(12 + sky * 18), Math.round(18 + sky * 26), Math.round(24 + sky * 34)], 0.05, 0.05);
        } else if (name === "Rubber") {
          const g1 = smoothstep(0.05, 0.015, Math.abs(v - 0.34)) + smoothstep(0.05, 0.015, Math.abs(v - 0.5)) + smoothstep(0.05, 0.015, Math.abs(v - 0.66));
          const block = Math.sin(u * Math.PI * 2 * 16) > 0.65 && Math.abs(v - 0.5) < 0.3 ? 0.5 : 0;
          const g = clamp(g1 + block * 0.4, 0, 1);
          const s = Math.round(lerp(60, 28, g));
          put(tx, ty, lx, ly, [s, s + 2, s + 5], lerp(0.54, 0.22, g), 0, lerp(1, 0.6, g));
        } else if (name === "AlloyWheel") {
          // 5-twin-spoke silver alloy rim with brake rotor & dark ventilation pockets behind.
          const spokeA = Math.abs(Math.sin(ang * 5));
          const twin = smoothstep(0.42, 0.24, Math.abs(spokeA - 0.30));
          const outerLip = smoothstep(0.80, 0.86, r) * smoothstep(1.02, 0.96, r);
          const hub = 1 - smoothstep(0.20, 0.26, r);
          const lugs = r > 0.11 && r < 0.19 && Math.cos(ang * 5) > 0.55 ? 1 : 0;
          const metalMask = clamp(Math.max(outerLip, hub, twin * stepRange(r, 0.22, 0.86)), 0, 1);
          const rotor = stepRange(r, 0.26, 0.72) * (1 - metalMask);
          if (r > 0.98) {
            put(tx, ty, lx, ly, [48, 50, 54], 0.55, 0);
          } else if (lugs > 0.5) {
            put(tx, ty, lx, ly, [40, 42, 46], 0.35, 0.8, 0.5);
          } else if (metalMask > 0.35) {
            const c = Math.round(lerp(150, 232, metalMask));
            put(tx, ty, lx, ly, [c, c + 2, c + 6], 0.22, 0.92);
          } else if (rotor > 0.5) {
            put(tx, ty, lx, ly, [68, 68, 72], 0.48, 0.75, 0.55);
          } else {
            put(tx, ty, lx, ly, [18, 20, 24], 0.7, 0.1, 0.3);
          }
        } else if (name === "SteelWheel") {
          // Commercial dually steel wheel with 8 oval ventilation holes & hub bolt ring.
          const dish = 1 - smoothstep(0.88, 0.98, r);
          const holeRing = Math.hypot((r - 0.56) * 2.8, Math.sin(ang * 4) * 0.9);
          const hole = holeRing < 0.38 && r > 0.36 && r < 0.74;
          const bolts = r > 0.22 && r < 0.29 && Math.cos(ang * 8) > 0.4;
          if (!dish || hole) {
            put(tx, ty, lx, ly, [22, 24, 28], 0.7, 0.1, 0.35);
          } else if (bolts) {
            put(tx, ty, lx, ly, [95, 98, 104], 0.35, 0.85, 0.6);
          } else {
            const shade = Math.round(165 - Math.abs(r - 0.5) * 55);
            put(tx, ty, lx, ly, [shade, shade + 2, shade + 5], 0.34, 0.82);
          }
        } else if (name === "Grille") {
          const border = u < 0.07 || u > 0.93 || v < 0.10 || v > 0.90;
          const slat = Math.sin(v * Math.PI * 2 * 6) > 0.25;
          const mesh = Math.sin(u * Math.PI * 2 * 14) > 0.35;
          if (border) put(tx, ty, lx, ly, [185, 190, 198], 0.22, 0.92);
          else if (slat) put(tx, ty, lx, ly, [58, 62, 68], 0.4, 0.6);
          else if (mesh) put(tx, ty, lx, ly, [28, 30, 34], 0.6, 0.3, 0.5);
          else put(tx, ty, lx, ly, [10, 11, 14], 0.8, 0.0, 0.25);
        } else if (name === "Tail") {
          // Deep crimson-ruby LED light-bar ring + inner brake optics (tuned so ACES keeps saturated red).
          const edge = Math.max(Math.abs(dx), Math.abs(dy));
          const bar = smoothstep(0.96, 0.80, edge) * smoothstep(0.38, 0.62, edge);
          const core = smoothstep(0.48, 0.12, r);
          const lit = clamp(bar * 1.0 + core * 0.65, 0, 1);
          put(
            tx, ty, lx, ly,
            [Math.round(lerp(48, 175, lit)), Math.round(lerp(4, 10, lit)), Math.round(lerp(6, 12, lit))],
            0.12, 0, 1,
            [Math.round(235 * (0.22 + 0.78 * lit)), Math.round(8 * lit), Math.round(6 * lit)],
          );
        } else if (name === "Head") {
          const p1 = Math.hypot((u - 0.32) * 2.4, (v - 0.52) * 2.0);
          const p2 = Math.hypot((u - 0.70) * 2.4, (v - 0.52) * 2.0);
          const lens = clamp(smoothstep(0.65, 0.15, Math.min(p1, p2)) + (v > 0.76 ? 0.85 : 0), 0, 1);
          put(
            tx, ty, lx, ly,
            [Math.round(lerp(45, 240, lens)), Math.round(lerp(50, 245, lens)), Math.round(lerp(58, 255, lens))],
            0.1, 0.2, 1,
            [Math.round(245 * lens), Math.round(240 * lens), Math.round(225 * lens)],
          );
        } else if (name === "Amber") {
          const facet = 0.75 + 0.25 * Math.sin(u * 28) * Math.sin(v * 28);
          put(tx, ty, lx, ly, [190, 105, 16], 0.22, 0, 1, [Math.round(255 * facet), Math.round(125 * facet), 12]);
        } else if (name === "Plate") {
          const frame = u < 0.05 || u > 0.95 || v < 0.12 || v > 0.88;
          const euro = !frame && u < 0.18;
          const glyph = !frame && u > 0.24 && u < 0.90 && v > 0.28 && v < 0.72 && Math.sin(u * 46) > -0.1 && Math.cos(v * 22 + u * 9) > -0.25;
          if (frame) put(tx, ty, lx, ly, [24, 26, 30], 0.5, 0.2);
          else if (euro) put(tx, ty, lx, ly, [24, 74, 172], 0.32, 0);
          else if (glyph) put(tx, ty, lx, ly, [22, 24, 28], 0.45, 0);
          else put(tx, ty, lx, ly, [232, 235, 238], 0.30, 0, 1, [28, 28, 26]);
        } else if (name === "Trim") {
          put(tx, ty, lx, ly, [12, 13, 16], 0.56, 0.06);
        } else if (name === "Chrome") {
          put(tx, ty, lx, ly, [222, 226, 232], 0.16, 0.96);
        } else if (name === "BusWindow") {
          const mullion = u < 0.06 || u > 0.94 || v < 0.08 || v > 0.92;
          // Seated passenger head & shoulder silhouette in lower half, warm ceiling light above.
          const head1 = Math.hypot((u - 0.34) * 2.6, (v - 0.56) * 2.6) < 0.24;
          const body1 = Math.abs(u - 0.34) < 0.16 && v > 0.64;
          const head2 = Math.hypot((u - 0.70) * 2.6, (v - 0.58) * 2.6) < 0.22;
          const body2 = Math.abs(u - 0.70) < 0.15 && v > 0.66;
          const pole = Math.abs(u - 0.52) < 0.02;
          if (mullion) {
            put(tx, ty, lx, ly, [18, 20, 24], 0.4, 0.2);
          } else if (head1 || body1 || head2 || body2) {
            put(tx, ty, lx, ly, [24, 22, 24], 0.12, 0, 1, [26, 18, 12]);
          } else if (pole) {
            put(tx, ty, lx, ly, [160, 145, 110], 0.2, 0.5, 1, [90, 70, 40]);
          } else {
            const ceil = smoothstep(0.85, 0.1, v);
            put(tx, ty, lx, ly, [48, 42, 34], 0.08, 0, 1, [Math.round(175 * ceil + 45), Math.round(130 * ceil + 32), Math.round(78 * ceil + 20)]);
          }
        } else if (name === "RouteSign") {
          const border = u < 0.06 || u > 0.94 || v < 0.16 || v > 0.84;
          const dots = !border && v > 0.28 && v < 0.72 && u > 0.12 && u < 0.88 && ((lx % 3 !== 0 && ly % 3 !== 0) && Math.sin(lx * 0.9 + ly * 0.4) > -0.2);
          if (dots) put(tx, ty, lx, ly, [255, 176, 42], 0.2, 0, 1, [255, 150, 24]);
          else put(tx, ty, lx, ly, [14, 15, 18], 0.2, 0);
        } else if (name === "Cargo") {
          const seam = Math.sin(u * Math.PI * 2 * 10);
          const rib = Math.round(212 + seam * 18);
          const trimEdge = v < 0.06 || v > 0.94;
          if (trimEdge) put(tx, ty, lx, ly, [175, 180, 188], 0.3, 0.78);
          else put(tx, ty, lx, ly, [rib, rib + 2, rib + 5], 0.36, 0.28);
        } else if (name === "Canvas") {
          const weave = ((lx + ly) % 2) * 4 + Math.round(Math.sin(v * Math.PI * 6) * 5);
          const c = 26 + weave;
          put(tx, ty, lx, ly, [c, c, c + 2], 0.86, 0);
        } else if (name === "YellowCowl") {
          put(tx, ty, lx, ly, [238, 174, 22], 0.28, 0.18);
        }
      }
    }
  }

  return {
    base: png(size, size, base),
    mr: png(size, size, mr),
    em: png(size, size, em),
  };
}

function stepRange(x, a, b) {
  return smoothstep(a, a + 0.04, x) * (1 - smoothstep(b - 0.04, b, x));
}

// --------------------------------------------------------------------------------- GLB writer ---
class Glb {
  constructor(generator) {
    this.json = {
      asset: { version: "2.0", generator, copyright: "CC0 1.0 Universal" },
      extensionsUsed: ["KHR_materials_clearcoat", "KHR_materials_emissive_strength"],
      scene: 0,
      scenes: [{ nodes: [] }],
      nodes: [],
      meshes: [],
      materials: [],
      textures: [],
      images: [],
      samplers: [
        { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }, // 0: linear mipmap clamp
        { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }, // 1: linear mipmap repeat
      ],
      accessors: [],
      bufferViews: [],
    };
    this.chunks = [];
    this.size = 0;
    this.materialIndex = new Map();
  }

  view(data, target) {
    const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const pad = (4 - (buf.length % 4)) % 4;
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.size, byteLength: buf.length, ...(target ? { target } : {}) });
    this.chunks.push(buf, Buffer.alloc(pad));
    this.size += buf.length + pad;
    return this.json.bufferViews.length - 1;
  }

  accessor(array, type, componentType, target, bounds = false) {
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    const a = { bufferView: this.view(array, target), componentType, count: array.length / width, type };
    if (bounds) {
      a.min = [Infinity, Infinity, Infinity];
      a.max = [-Infinity, -Infinity, -Infinity];
      array.forEach((v, i) => {
        a.min[i % 3] = Math.min(a.min[i % 3], v);
        a.max[i % 3] = Math.max(a.max[i % 3], v);
      });
    }
    this.json.accessors.push(a);
    return this.json.accessors.length - 1;
  }

  texture(pngData, sampler = 0) {
    this.json.images.push({ bufferView: this.view(pngData), mimeType: "image/png" });
    this.json.textures.push({ source: this.json.images.length - 1, sampler });
    return this.json.textures.length - 1;
  }

  material(name, def) {
    this.json.materials.push({ name, ...def });
    this.materialIndex.set(name, this.json.materials.length - 1);
  }

  mesh(name, mesh) {
    const primitives = [];
    for (const [material, m] of mesh.parts) {
      if (!m.i.length) continue;
      const vertices = m.p.length / 3;
      primitives.push({
        attributes: {
          POSITION: this.accessor(new Float32Array(m.p), "VEC3", 5126, 34962, true),
          NORMAL: this.accessor(new Float32Array(m.n), "VEC3", 5126, 34962),
          TANGENT: this.accessor(new Float32Array(m.t), "VEC4", 5126, 34962),
          TEXCOORD_0: this.accessor(new Float32Array(m.uv), "VEC2", 5126, 34962),
        },
        indices: this.accessor(vertices > 65535 ? new Uint32Array(m.i) : new Uint16Array(m.i), "SCALAR", vertices > 65535 ? 5125 : 5123, 34963),
        material: this.materialIndex.get(material),
      });
    }
    this.json.meshes.push({ name, primitives });
    return this.json.meshes.length - 1;
  }

  node(name, { mesh, translation, parent = null } = {}) {
    const n = { name };
    if (mesh !== undefined) n.mesh = mesh;
    if (translation) n.translation = translation;
    this.json.nodes.push(n);
    const id = this.json.nodes.length - 1;
    if (parent === null) this.json.scenes[0].nodes.push(id);
    else (this.json.nodes[parent].children ??= []).push(id);
    return id;
  }

  write(path) {
    this.json.buffers = [{ byteLength: this.size }];
    let json = JSON.stringify(this.json);
    json += " ".repeat((4 - (json.length % 4)) % 4);
    const head = Buffer.alloc(20);
    head.write("glTF", 0);
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(28 + json.length + this.size, 8);
    head.writeUInt32LE(json.length, 12);
    head.write("JSON", 16);
    const bin = Buffer.alloc(8);
    bin.writeUInt32LE(this.size, 0);
    bin.write("BIN\0", 4);
    writeFileSync(path, Buffer.concat([head, Buffer.from(json), bin, ...this.chunks]));
  }
}

// ---------------------------------------------------------------------------------- body lofts ---
function bodyLoft({ width, shoulder, valley, centre, sill, axles, steps }) {
  const archY = (z) => {
    let y = -1;
    for (const a of axles) {
      const d = Math.abs(z - a.z);
      if (d <= a.arch) y = Math.max(y, a.y + Math.sqrt(a.arch * a.arch - d * d));
    }
    return y;
  };
  const half = (z) => {
    const w = width(z);
    const ys = shoulder(z);
    const y0 = sill(z);
    const pts = spline(
      [
        [w * 0.93, y0],
        [w * 0.965, y0 + 0.09],
        [w * 0.925, lerp(y0, ys, 0.42)],
        [w * 1.0, ys - 0.13],
        [w * 0.985, ys - 0.03],
        [w * 0.87, ys],
        [w * 0.62, valley(z)],
        [w * 0.3, lerp(valley(z), centre(z), 0.86)],
        [0, centre(z)],
      ],
      steps,
    );
    const arch = archY(z);
    const limit = steps * 5;
    return pts.map(([x, y], i) => [x, i < limit ? Math.max(y, arch) : y]);
  };
  const section = (z) => {
    const h = half(z);
    return [...h.map(([x, y]) => [-x, y, z]), ...h.slice(0, -1).reverse().map(([x, y]) => [x, y, z])];
  };
  const top = (x, z) => {
    const h = half(z).slice(steps * 5);
    const ax = Math.abs(x);
    for (let i = 0; i < h.length - 1; i++) {
      if (ax <= h[i][0] && ax >= h[i + 1][0]) return lerp(h[i][1], h[i + 1][1], (h[i][0] - ax) / (h[i][0] - h[i + 1][0] || 1));
    }
    return h[0][1];
  };
  const side = (y, z) => {
    const h = half(z).slice(0, steps * 5);
    for (let i = 0; i < h.length - 1; i++) {
      if (y >= h[i][1] && y <= h[i + 1][1]) return lerp(h[i][0], h[i + 1][0], (y - h[i][1]) / (h[i + 1][1] - h[i][1] || 1));
    }
    return h[h.length - 1][0];
  };
  return { half, section, top, side, archY };
}

function stationsFor(z0, z1, spacing, axles, archSteps) {
  const z = new Set();
  const n = Math.round((z1 - z0) / spacing);
  for (let i = 0; i <= n; i++) z.add(+(z0 + ((z1 - z0) * i) / n).toFixed(4));
  for (const a of axles) {
    z.add(+(a.z - a.arch - 0.003).toFixed(4));
    z.add(+(a.z + a.arch + 0.003).toFixed(4));
    for (let k = 0; k <= archSteps; k++) z.add(+(a.z + a.arch * Math.cos((k / archSteps) * Math.PI)).toFixed(4));
  }
  const sorted = [...z].filter((v) => v >= z0 && v <= z1).sort((a, b) => a - b);
  return sorted.filter((v, i) => i === 0 || v - sorted[i - 1] > 0.0025);
}

/** Dark liner so nobody can look through the wheel arch into the hollow body shell. */
function wheelWell(mesh, material, axle, xInner, xOuter) {
  const steps = 16;
  for (const s of [-1, 1]) {
    for (let k = 0; k < steps; k++) {
      const p = [k, k + 1].map((q) => {
        const a = lerp(-0.22, Math.PI + 0.22, q / steps);
        return [Math.sin(a) * axle.arch * 1.01 + axle.y, Math.cos(a) * axle.arch * 1.01 + axle.z];
      });
      const [a, b] = p;
      const q = [[s * xInner, a[0], a[1]], [s * xOuter, a[0], a[1]], [s * xOuter, b[0], b[1]], [s * xInner, b[0], b[1]]];
      mesh.quad(material, ...(s > 0 ? q : q.reverse()));
      const hub = [s * xInner, axle.y, axle.z];
      const w = [hub, [s * xInner, a[0], a[1]], [s * xInner, b[0], b[1]], hub];
      mesh.quad(material, ...(s > 0 ? w : w.reverse()));
    }
  }
}

/** Verifies every outer-tread triangle of a tire mesh has strictly outward radial normals. */
function assertOutwardTire(mesh, materialName, minRadius, centre = [0, 0, 0], fromIndex = 0) {
  const part = mesh.part(materialName);
  let checked = 0;
  for (let t = fromIndex; t < part.i.length; t += 3) {
    const ia = part.i[t] * 3;
    const ib = part.i[t + 1] * 3;
    const ic = part.i[t + 2] * 3;
    const pa = [part.p[ia], part.p[ia + 1], part.p[ia + 2]];
    const pb = [part.p[ib], part.p[ib + 1], part.p[ib + 2]];
    const pc = [part.p[ic], part.p[ic + 1], part.p[ic + 2]];
    const mid = [(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3];
    const radial = [0, mid[1] - centre[1], mid[2] - centre[2]];
    const r = Math.hypot(radial[1], radial[2]);
    if (r < minRadius) continue;
    const fn = norm(cross(sub(pb, pa), sub(pc, pa)));
    const align = dot(fn, norm(radial));
    if (align <= 0.5) {
      throw new Error(`Tire triangle facing inward (align=${align.toFixed(3)}) on ${materialName}`);
    }
    checked++;
  }
  if (checked < 20) throw new Error(`Too few outer tire triangles (${checked}) on ${materialName}`);
}

/**
 * Builds a complete supercar wheel & radial tire:
 * - Sculpted wide radial tire with 4 recessed circumferential rain grooves, rounded shoulders & sidewall bulge
 * - Forged twin-5-spoke concave alloy rim with polished outer flange + gunmetal barrel
 * - Ventilated steel brake disc + center-lock anodized nut
 */
function buildWheel(radius, width, side) {
  const m = new Mesh();
  const h = width / 2;
  const rim = radius * 0.67; // 67% rim-to-tire ratio gives a meaty, visible radial sidewall!
  const seg = 48;

  // Profile goes from -h (inboard/right) to +h (outboard/left): dx > 0 -> outward (+r) normals!
  const groove = radius - 0.0075;
  m.latheX(
    "Rubber",
    [
      [rim - 0.008, -h + 0.022],
      [rim + 0.014, -h + 0.004],
      [lerp(rim, radius, 0.48), -h - 0.010], // inner sidewall bulge
      [radius - 0.030, -h + 0.002],
      [radius - 0.008, -h + 0.026],          // inner shoulder
      [radius, -h * 0.68],
      [radius, -h * 0.48],
      [groove, -h * 0.43],                   // rain groove 1
      [groove, -h * 0.36],
      [radius, -h * 0.31],
      [radius, -h * 0.16],
      [groove, -h * 0.11],                   // rain groove 2
      [groove, -h * 0.04],
      [radius, 0.0],                         // central rib
      [groove, h * 0.04],                    // rain groove 3
      [groove, h * 0.11],
      [radius, h * 0.16],
      [radius, h * 0.31],
      [groove, h * 0.36],                    // rain groove 4
      [groove, h * 0.43],
      [radius, h * 0.48],
      [radius, h * 0.68],
      [radius - 0.008, h - 0.026],           // outer shoulder
      [radius - 0.030, h - 0.002],
      [lerp(rim, radius, 0.48), h + 0.010],  // outer sidewall bulge + rim-protector rib
      [rim + 0.014, h - 0.004],
      [rim - 0.008, h - 0.022],
    ],
    seg,
    [0, 0, 0],
    { uRepeat: 5 },
  );

  // Alloy wheel barrel (+h to -h, dx < 0 -> faces inward toward axle) + polished outer flange.
  m.latheX(
    "Rim",
    [
      [rim - 0.004, h - 0.010],
      [rim - 0.022, h - 0.032],
      [rim - 0.032, 0],
      [rim - 0.022, -h + 0.032],
      [rim - 0.004, -h + 0.010],
    ],
    seg,
  );
  // Outboard & inboard machined rim lips:
  const lipOut = side > 0
    ? [[rim + 0.006, h - 0.005], [rim - 0.018, h - 0.003], [rim - 0.024, h - 0.018]]
    : [[rim - 0.024, -h + 0.018], [rim - 0.018, -h + 0.003], [rim + 0.006, -h + 0.005]];
  m.latheX("Chrome", lipOut, seg);

  // Dark inner backing plate so road/sky never leaks through the spokes.
  const backX = -side * 0.045;
  m.discX("Trim", [backX, 0, 0], rim - 0.028, 28, side, false);

  // Ventilated steel brake disc (-x -> +x outer edge, +r/-r faces).
  const rx = side * (h * 0.22);
  const rDisc = rim * 0.78;
  m.latheX(
    "Steel",
    [
      [0.055, rx - 0.014],
      [rDisc, rx - 0.014],
      [rDisc, rx + 0.014],
      [0.055, rx + 0.014],
    ],
    32,
  );

  // Forged 5-twin-spoke concave wheel face on the outboard side.
  const outFace = side * (h - 0.014);
  const hubFace = side * (h - 0.058);
  const hubRing = side > 0
    ? [[0.078, hubFace], [0.038, hubFace + 0.008], [0.002, hubFace + 0.008]]
    : [[0.002, hubFace - 0.008], [0.038, hubFace - 0.008], [0.078, hubFace]];
  m.latheX("Rim", hubRing, 24);

  const pairs = 5;
  for (let p = 0; p < pairs; p++) {
    for (const branch of [-1, 1]) {
      const a0 = (p / pairs) * Math.PI * 2 + branch * 0.13;
      const a1 = (p / pairs) * Math.PI * 2 + branch * 0.25;
      const rot = (ang, r, w) => {
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        return [ca * r - sa * w, sa * r + ca * w];
      };
      const rIn = 0.068;
      const rOut = rim - 0.016;
      const wIn = 0.016;
      const wOut = 0.011;
      const [iy0, iz0] = rot(a0, rIn, -wIn);
      const [iy1, iz1] = rot(a0, rIn, wIn);
      const [oy1, oz1] = rot(a1, rOut, wOut);
      const [oy0, oz0] = rot(a1, rOut, -wOut);
      const front = [
        [hubFace, iy0, iz0],
        [hubFace, iy1, iz1],
        [outFace, oy1, oz1],
        [outFace, oy0, oz0],
      ];
      const depth = -side * 0.028;
      const back = front.map(([x, y, z]) => [x + depth, y, z]);
      const orient = side > 0 ? (q) => q.reverse() : (q) => q;
      m.quad("Chrome", ...orient([...front]));
      m.quad("Rim", ...orient([front[1], back[1], back[2], front[2]]));
      m.quad("Rim", ...orient([back[0], front[0], front[3], back[3]]));
    }
  }

  // Anodized signal-yellow center-lock nut.
  const nut = side > 0
    ? [[0.044, hubFace - 0.004], [0.036, hubFace + 0.022], [0.001, hubFace + 0.026]]
    : [[0.001, hubFace - 0.026], [0.036, hubFace - 0.022], [0.044, hubFace + 0.004]];
  m.latheX("Accent", nut, 20);

  assertOutwardTire(m, "Rubber", radius - 0.004);
  return m;
}

// ----------------------------------------------------------------------------------- player car ---
function buildPlayerCar() {
  const glb = new Glb("rainline generate-models.mjs");
  const number = glb.texture(raceNumberPng(512), 0);
  const tireMaps = tireMapsPng(256);
  const tireBase = glb.texture(tireMaps.base, 1);
  const tireMr = glb.texture(tireMaps.mr, 1);
  const tireNormal = glb.texture(tireMaps.normal, 1);

  const coat = (factor, roughness) => ({ KHR_materials_clearcoat: { clearcoatFactor: factor, clearcoatRoughnessFactor: roughness } });
  const pbr = (rgb, metallicFactor, roughnessFactor, extra = {}) => ({
    pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor, roughnessFactor },
    ...extra,
  });
  glb.material("Paint", pbr([1.0, 0.56, 0.02], 0.45, 0.32, { extensions: coat(1, 0.04) }));
  glb.material("PaintBlack", pbr([0.014, 0.015, 0.018], 0.4, 0.32, { extensions: coat(1, 0.04) }));
  glb.material("Carbon", pbr([0.032, 0.034, 0.038], 0.3, 0.40, { extensions: coat(1, 0.10) }));
  glb.material("Glass", pbr([0.010, 0.015, 0.022], 0.05, 0.03, { extensions: coat(1, 0.02) }));
  glb.material("Chrome", pbr([0.88, 0.90, 0.93], 1.0, 0.15));
  glb.material("Rim", pbr([0.20, 0.21, 0.24], 0.92, 0.30));
  glb.material("Steel", pbr([0.46, 0.46, 0.48], 0.95, 0.38));
  glb.material("Accent", pbr([1.0, 0.56, 0.02], 0.65, 0.28));
  glb.material("Rubber", {
    pbrMetallicRoughness: {
      baseColorTexture: { index: tireBase },
      metallicRoughnessTexture: { index: tireMr },
      baseColorFactor: [1, 1, 1, 1],
      metallicFactor: 1.0,
      roughnessFactor: 1.0,
    },
    normalTexture: { index: tireNormal, scale: 1.1 },
  });
  glb.material("Trim", pbr([0.016, 0.017, 0.020], 0.05, 0.68));
  glb.material("TailLight", pbr([0.14, 0.005, 0.005], 0.0, 0.24, {
    emissiveFactor: [1.0, 0.035, 0.015],
    extensions: { KHR_materials_emissive_strength: { emissiveStrength: 5 } },
  }));
  glb.material("HeadLight", pbr([0.85, 0.90, 0.96], 0.0, 0.16, {
    emissiveFactor: [0.82, 0.92, 1.0],
    extensions: { KHR_materials_emissive_strength: { emissiveStrength: 8.5 } },
  }));
  const decal = (rgb) => ({
    pbrMetallicRoughness: { baseColorTexture: { index: number }, baseColorFactor: [...rgb, 1], metallicFactor: 0.1, roughnessFactor: 0.36 },
    alphaMode: "BLEND",
  });
  glb.material("NumberDark", decal([0.012, 0.013, 0.015]));
  glb.material("NumberLight", { ...decal([1.0, 0.56, 0.02]), emissiveTexture: { index: number }, emissiveFactor: [0.42, 0.21, 0.01] });

  const front = { z: 1.36, y: 0.34, r: 0.34, arch: 0.39, w: 0.275, x: 0.845 };
  const rear = { z: -1.30, y: 0.36, r: 0.36, arch: 0.41, w: 0.345, x: 0.845 };
  const axles = [front, rear];
  const zNose = 2.3;
  const zTail = -2.22;

  const loft = bodyLoft({
    steps: 5,
    axles,
    width: curve([[-2.22, 0.91], [-2.05, 0.965], [-1.75, 1.005], [-1.3, 1.025], [-0.85, 0.985], [-0.35, 0.925], [0.3, 0.905], [0.85, 0.94], [1.36, 0.99], [1.75, 0.955], [2.0, 0.87], [2.18, 0.76], [2.3, 0.6]]),
    shoulder: curve([[-2.22, 0.86], [-2.0, 0.905], [-1.7, 0.935], [-1.3, 0.94], [-0.9, 0.87], [-0.35, 0.735], [0.3, 0.7], [0.85, 0.755], [1.2, 0.83], [1.4, 0.835], [1.75, 0.765], [2.0, 0.66], [2.18, 0.55], [2.3, 0.44]]),
    valley: curve([[-2.22, 0.865], [-2.0, 0.855], [-1.6, 0.83], [-1.0, 0.8], [-0.3, 0.77], [0.3, 0.745], [0.85, 0.735], [1.36, 0.69], [1.75, 0.62], [2.0, 0.55], [2.18, 0.48], [2.3, 0.415]]),
    centre: curve([[-2.22, 0.895], [-2.0, 0.87], [-1.6, 0.86], [-1.0, 0.86], [-0.3, 0.86], [0.3, 0.85], [0.85, 0.815], [1.36, 0.74], [1.75, 0.66], [2.0, 0.585], [2.18, 0.51], [2.3, 0.435]]),
    // Higher rear bumper sill behind the rear axle exposes the wide radial rear tires to the chase camera!
    sill: curve([[-2.22, 0.44], [-1.90, 0.39], [-1.72, 0.24], [-0.9, 0.145], [0.95, 0.14], [1.75, 0.15], [2.3, 0.2]]),
  });

  const body = new Mesh();
  const stations = stationsFor(zTail, zNose, 0.052, axles, 18);
  const rows = stations.map((z) => loft.section(z));
  const half = loft.half(0).length - 1;
  const bandStart = 5 * 7;
  body.grid(rows, (i, j) => {
    const k = j < half ? j : 2 * half - 1 - j;
    const z = (stations[i] + stations[Math.min(i + 1, stations.length - 1)]) / 2;
    if (k < 5) return "Carbon";
    if (k >= bandStart) return "PaintBlack";
    if (z < 0.95 && z > -0.92 && k < 14) return "PaintBlack";
    return "Paint";
  });

  // Nose and tail caps.
  const cap = (row, material, facing) => {
    const cy = row.reduce((s, p) => s + p[1], 0) / row.length;
    const c = body.vertex(material, [0, cy, row[0][2]], [0, 0, facing], [0, 0], [1, 0, 0]);
    const v = row.map((p) => body.vertex(material, p, [0, 0, facing], [p[0], p[1]], [1, 0, 0]));
    for (let i = 0; i < v.length; i++) {
      const n = v[(i + 1) % v.length];
      if (facing > 0) body.tri(material, c, n, v[i]);
      else body.tri(material, c, v[i], n);
    }
  };
  cap(rows[rows.length - 1], "Trim", 1);
  cap(rows[0], "Trim", -1);
  for (const a of axles) wheelWell(body, "Trim", a, 0.48, 0.98);

  // Underbody floorpan — narrowed at the axles so it never slices through the 4 tires!
  body.quad("Trim", [-0.46, 0.15, -1.85], [0.46, 0.15, -1.85], [0.46, 0.15, 1.95], [-0.46, 0.15, 1.95]);
  body.quad("Trim", [-0.88, 0.15, -0.84], [0.88, 0.15, -0.84], [0.88, 0.15, 0.90], [-0.88, 0.15, 0.90]);

  // ---- Canopy --------------------------------------------------------------------------------
  const zc0 = -1.62;
  const zc1 = 1.02;
  const roof = curve([[-1.62, 0.875], [-1.3, 0.955], [-0.95, 1.045], [-0.55, 1.12], [-0.12, 1.155], [0.25, 1.125], [0.6, 1.01], [0.85, 0.885], [1.02, 0.79]]);
  const roofHalf = curve([[-1.62, 0.3], [-1.3, 0.43], [-0.95, 0.55], [-0.5, 0.655], [-0.1, 0.7], [0.3, 0.69], [0.65, 0.6], [0.9, 0.46], [1.02, 0.3]]);
  const canopyStations = [];
  for (let i = 0; i <= 52; i++) canopyStations.push(lerp(zc0, zc1, i / 52));
  const N = 18;
  const canopyPoint = (z, s) => {
    const w = roofHalf(z);
    const a = (s * Math.PI) / 2;
    const base = loft.top(w, z) - 0.03;
    const x = w * Math.sign(s) * Math.pow(Math.abs(Math.sin(a)), 0.86);
    return [x, base + (roof(z) - base) * Math.pow(Math.max(Math.cos(a), 0), 0.62), z];
  };
  const canopy = canopyStations.map((z) => Array.from({ length: 2 * N + 1 }, (_, j) => canopyPoint(z, (j - N) / N)));
  body.grid(canopy, (i, j) => {
    const z = (canopyStations[i] + canopyStations[i + 1]) / 2;
    const s = Math.abs(j + 0.5 - N) / N;
    if (z < -0.92) return s < 0.5 ? "Carbon" : "PaintBlack";
    if (z < 0.2 && s < 0.36) return "PaintBlack";
    if (z >= 0.2 && z < 0.28 && s < 0.6) return "PaintBlack";
    if (s > 0.58 && s < 0.65 && z > -0.45) return "PaintBlack";
    if (z < -0.4 && z > -0.5) return "PaintBlack";
    if (s > 0.93) return "PaintBlack";
    return "Glass";
  });
  const canopyTop = (x, z) => {
    let best = -1;
    for (let j = 0; j < 2 * N; j++) {
      const a = canopyPoint(z, (j - N) / N);
      const b = canopyPoint(z, (j + 1 - N) / N);
      if (x >= a[0] && x <= b[0]) best = Math.max(best, lerp(a[1], b[1], (x - a[0]) / (b[0] - a[0] || 1)));
    }
    return best;
  };

  // Single central motorsport windshield wiper & roof pitot antenna.
  body.box("Trim", [0.02, 0.96, 0.66], [0.022, 0.016, 0.52], { shearX: 0.04 });
  body.box("Trim", [0, roof(-0.35) + 0.035, -0.35], [0.012, 0.07, 0.05], { taperZ: 0.4, shearZ: -0.02 });

  // Engine-cover louvres.
  for (let i = 0; i < 6; i++) {
    const z = -0.98 - i * 0.095;
    const w = roofHalf(z) * 0.95;
    body.box("PaintBlack", [0, canopyTop(0, z) + 0.012, z], [w, 0.012, 0.062]);
  }

  // Shark fin.
  const finBase = (z) => Math.max(canopyTop(0, z), loft.top(0, z));
  const finProfile = [];
  for (let i = 0; i <= 16; i++) {
    const z = lerp(-0.85, -2.06, i / 16);
    const topY = curve([[-2.06, 1.12], [-1.4, 1.135], [-0.85, finBase(-0.85) + 0.004]])(z);
    finProfile.push([z, finBase(z) - 0.02, Math.max(topY, finBase(z))]);
  }
  for (let i = 0; i < 16; i++) {
    const [z0, b0, t0] = finProfile[i];
    const [z1, b1, t1] = finProfile[i + 1];
    const x = 0.007;
    body.quad("Paint", [x, b0, z0], [x, b1, z1], [x, t1, z1], [x, t0, z0]);
    body.quad("Paint", [-x, b1, z1], [-x, b0, z0], [-x, t0, z0], [-x, t1, z1]);
    body.quad("Paint", [-x, t0, z0], [x, t0, z0], [x, t1, z1], [-x, t1, z1]);
  }

  // ---- Rear wing -------------------------------------------------------------------------------
  const wingY = 1.115;
  const wingZ = -2.02;
  const chord = 0.36;
  const foil = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    foil.push([lerp(chord / 2, -chord / 2, t), 0.018 + 0.05 * t * t + 0.016 * Math.sin(Math.PI * t)]);
  }
  for (let i = 10; i >= 0; i--) {
    const t = i / 10;
    foil.push([lerp(chord / 2, -chord / 2, t), 0.05 * t * t - 0.012 * Math.sin(Math.PI * t) + (i === 10 ? 0.01 : 0)]);
  }
  const wingRows = [-0.9, -0.45, 0, 0.45, 0.9].map((x) => foil.map(([dz, dy]) => [x, wingY + dy - 0.02 * (x / 0.9) ** 2, wingZ + dz]));
  body.grid(wingRows, () => "Carbon", { flip: false });
  for (const s of [-1, 1]) {
    body.box("PaintBlack", [s * 0.91, wingY - 0.02, wingZ + 0.01], [0.016, 0.24, 0.46], { taperZ: 0.86 });
    body.box("Paint", [s * 0.921, wingY - 0.02, wingZ - 0.01], [0.006, 0.05, 0.4]);
    body.box("Carbon", [s * 0.42, (wingY + 0.86) / 2 + 0.005, wingZ + 0.05], [0.018, wingY - 0.86 + 0.02, 0.2], { taperZ: 0.7, shearZ: -0.05 });
  }

  // ---- Tail ------------------------------------------------------------------------------------
  const zt = zTail - 0.004;
  body.box("PaintBlack", [0, 0.8, zt - 0.012], [1.68, 0.1, 0.024]);
  body.box("TailLight", [0, 0.782, zt - 0.03], [1.60, 0.026, 0.02]);
  for (const s of [-1, 1]) {
    body.box("TailLight", [s * 0.787, 0.715, zt - 0.03], [0.026, 0.16, 0.02]);
    body.box("TailLight", [s * 0.69, 0.648, zt - 0.03], [0.22, 0.026, 0.02]);
    body.box("TailLight", [s * 0.71, 0.715, zt - 0.022], [0.1, 0.05, 0.02]);
    // Rear bumper pods stay inboard of the wide rear tires (|x| < 0.74) so the rear tires read clearly!
    body.box("Paint", [s * 0.56, 0.46, zt - 0.02], [0.26, 0.09, 0.04], { taperX: 0.92 });
  }
  body.box("TailLight", [0, 0.435, zt - 0.05], [0.05, 0.07, 0.02]);
  // Central diffuser (inboard of rear tires so tires remain exposed from behind).
  body.quad("Carbon", [-0.66, 0.36, zt - 0.05], [0.66, 0.36, zt - 0.05], [0.62, 0.15, -1.72], [-0.62, 0.15, -1.72]);
  body.quad("Carbon", [0.68, 0.39, zt - 0.055], [0.68, 0.39, zt + 0.04], [-0.68, 0.39, zt + 0.04], [-0.68, 0.39, zt - 0.055]);
  body.quad("Carbon", [0.68, 0.355, zt - 0.055], [0.68, 0.39, zt - 0.055], [-0.68, 0.39, zt - 0.055], [-0.68, 0.355, zt - 0.055]);
  for (const x of [-0.62, -0.41, -0.21, 0.21, 0.41, 0.62]) body.box("Carbon", [x, 0.25, zt + 0.1], [0.014, 0.20, 0.34], { shearZ: -0.04 });
  // Exhausts.
  for (const s of [-1, 1]) {
    const ring = [];
    for (let k = 0; k <= 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const c = [Math.cos(a), Math.sin(a)];
      ring.push([[0.066, -0.0], [0.075, -0.085], [0.064, -0.09], [0.052, 0.02]].map(([r, dz]) => [s * 0.2 + c[0] * r, 0.52 + c[1] * r, zt + dz]));
    }
    body.grid(ring, () => "Chrome", { flip: true });
    const disc = Array.from({ length: 24 }, (_, k) => [Math.cos((k / 24) * Math.PI * 2) * 0.053 + s * 0.2, Math.sin((k / 24) * Math.PI * 2) * 0.053 + 0.52, zt - 0.02]);
    for (let k = 0; k < 24; k++) body.quad("Trim", [s * 0.2, 0.52, zt - 0.02], disc[(k + 1) % 24], disc[k], [s * 0.2, 0.52, zt - 0.02]);
  }

  // ---- Front -----------------------------------------------------------------------------------
  const splitter = [];
  for (let i = 0; i <= 16; i++) {
    const x = lerp(-0.98, 0.98, i / 16);
    splitter.push([x, 2.4 - 0.42 * Math.pow(Math.abs(x) / 0.98, 3)]);
  }
  for (let i = 0; i < 16; i++) {
    const [x0, z0] = splitter[i];
    const [x1, z1] = splitter[i + 1];
    body.quad("Carbon", [x0, 0.135, z0], [x1, 0.135, z1], [x1, 0.135, 1.6], [x0, 0.135, 1.6], [[x0, z0], [x1, z1], [x1, 1.6], [x0, 1.6]]);
    body.quad("Carbon", [x0, 0.11, z0], [x1, 0.11, z1], [x1, 0.135, z1], [x0, 0.135, z0]);
    body.quad("Carbon", [x0, 0.11, 1.6], [x1, 0.11, 1.6], [x1, 0.11, z1], [x0, 0.11, z0]);
  }
  // Front air-dam intake + aerodynamic dive planes (canards).
  body.box("Trim", [0, 0.26, 2.24], [0.92, 0.16, 0.08]);
  for (const s of [-1, 1]) {
    body.box("Carbon", [s * 0.93, 0.15, 0.02], [0.05, 0.1, 1.68]);
    body.box("Carbon", [s * 0.86, 0.30, 2.06], [0.14, 0.016, 0.24], { shearZ: -0.05 });
    body.box("Trim", [s * 0.945, 0.56, -0.8], [0.09, 0.16, 0.2], { taperZ: 0.5 });
    body.box("PaintBlack", [s * 0.79, 0.86, 0.52], [0.2, 0.018, 0.04]);
    body.box("Paint", [s * 0.91, 0.895, 0.5], [0.13, 0.085, 0.1], { taperX: 0.8, taperZ: 0.6 });
    body.box("Chrome", [s * 0.91, 0.895, 0.448], [0.10, 0.062, 0.008]);
  }

  // Slim headlights that follow the fender crest.
  const strip = (z0, z1, s0, s1, material, offset) => {
    const n = 14;
    for (const sign of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const z = lerp(z0, z1, i / n);
        const h = loft.half(z);
        pts.push([s0, s1].map((s) => {
          const f = s * (h.length - 1);
          const k = Math.min(Math.floor(f), h.length - 2);
          return [sign * lerp(h[k][0], h[k + 1][0], f - k), lerp(h[k][1], h[k + 1][1], f - k) + offset, z + offset * 0.6];
        }));
      }
      body.grid(pts, () => material, { flip: sign > 0 });
    }
  };
  strip(1.86, 2.2, 0.535, 0.575, "HeadLight", 0.006);
  strip(1.98, 2.24, 0.66, 0.69, "HeadLight", 0.006);

  // ---- Race numbers ------------------------------------------------------------------------------
  const decalTop = (material, height, xc, zc, w, l, facing) => {
    const n = 18;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const u = i / n;
        const v = j / n;
        const x = xc - facing * (u - 0.5) * w;
        const z = zc + facing * (v - 0.5) * l;
        pts.push(body.vertex(material, [x, height(x, z) + 0.011, z], [0, 1, 0], [u, 1 - v]));
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const a = pts[i * (n + 1) + j];
        const b = pts[(i + 1) * (n + 1) + j];
        body.tri(material, a, b + 1, a + 1);
        body.tri(material, a, b, b + 1);
      }
    }
  };
  decalTop("NumberLight", canopyTop, 0, -0.24, 0.42, 0.56, 1);
  decalTop("NumberDark", (x, z) => loft.top(x, z), 0.5, 1.72, 0.3, 0.3, -1);
  const decalSide = (s, zc, yc, w, h) => {
    const n = 20;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const z = zc - s * (i / n - 0.5) * w;
        const y = yc + (j / n - 0.5) * h;
        pts.push(body.vertex("NumberLight", [s * (loft.side(y, z) + 0.012), y, z], [s, 0, 0], [i / n, 1 - j / n]));
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const a = pts[i * (n + 1) + j];
        const b = pts[(i + 1) * (n + 1) + j];
        body.tri("NumberLight", a, b, b + 1);
        body.tri("NumberLight", a, b + 1, a + 1);
      }
    }
  };
  decalSide(1, 0.12, 0.4, 0.36, 0.28);
  decalSide(-1, 0.12, 0.4, 0.36, 0.28);
  const zn = zt - 0.028;
  body.quad("PaintBlack", [0.36, 0.625, zt - 0.01], [-0.36, 0.625, zt - 0.01], [-0.36, 0.75, zt - 0.01], [0.36, 0.75, zt - 0.01]);
  body.quad("NumberLight", [0.13, 0.55, zn], [-0.13, 0.55, zn], [-0.13, 0.765, zn], [0.13, 0.765, zn], [[0, 1], [1, 1], [1, 0], [0, 0]]);

  glb.node("body", { mesh: glb.mesh("body", body) });
  const wheels = {
    FL: [front, 1], FR: [front, -1], RL: [rear, 1], RR: [rear, -1],
  };
  let triangles = body.triangles;
  for (const [name, [axle, side]] of Object.entries(wheels)) {
    const wheel = buildWheel(axle.r, axle.w, side);
    triangles += wheel.triangles;
    glb.node(`wheel_${name}`, { mesh: glb.mesh(`wheel_${name}`, wheel), translation: [side * axle.x, axle.y, axle.z] });
  }
  glb.node("nozzle_L", { translation: [0.2, 0.52, zt - 0.09] });
  glb.node("nozzle_R", { translation: [-0.2, 0.52, zt - 0.09] });
  glb.write(resolve(outDir, "car.glb"));
  return triangles;
}

// -------------------------------------------------------------------------------------- traffic ---
/**
 * Splits a traffic vehicle's logical parts into:
 *   - "TrafficPaint": clearcoated body panels tinted per-vehicle by baseColorFactor
 *   - "TrafficTrim" : untinted 4x4 PBR atlas (tires, alloy/steel rims, glass, grilles, LED lamps, plates, etc.)
 */
function packTrafficMesh(mesh) {
  const out = new Mesh();
  for (const [name, m] of mesh.parts) {
    if (name === "Body") {
      const dst = out.part("TrafficPaint");
      const base = dst.p.length / 3;
      for (const v of m.p) dst.p.push(v);
      for (const v of m.n) dst.n.push(v);
      for (const v of m.t) dst.t.push(v);
      for (const v of m.uv) dst.uv.push(v);
      for (const i of m.i) dst.i.push(i + base);
      continue;
    }
    const idx = TRIM_TILES.indexOf(name);
    if (idx < 0) throw new Error(`Unknown traffic material part: ${name}`);
    const tx = idx % 4;
    const ty = Math.floor(idx / 4);
    const dst = out.part("TrafficTrim");
    const base = dst.p.length / 3;
    for (const v of m.p) dst.p.push(v);
    for (const v of m.n) dst.n.push(v);
    for (const v of m.t) dst.t.push(v);
    const wrap01 = (v) => (v >= 0 && v <= 1 ? v : ((v % 1) + 1) % 1);
    for (let k = 0; k < m.p.length / 3; k++) {
      // Map local 0..1 UVs cleanly inside the padded 64x64 atlas tile so mipmaps never bleed across tiles.
      const lu = wrap01(m.uv[k * 2]);
      const lv = wrap01(m.uv[k * 2 + 1]);
      const pad = 0.06;
      dst.uv.push((tx + pad + lu * (1 - 2 * pad)) * 0.25, (ty + pad + lv * (1 - 2 * pad)) * 0.25);
    }
    for (const i of m.i) dst.i.push(i + base);
  }
  return out;
}

/**
 * Builds solid outward-facing 3D rubber tires + textured alloy/steel wheel faces on every axle.
 * Single central wheels (e.g. rickshaw front wheel at x = 0) are placed once with caps on both sides.
 */
function trafficWheels(m, axles, wheelMat = "AlloyWheel") {
  for (const a of axles) {
    const sides = Math.abs(a.x) < 0.05 ? [0] : [-1, 1];
    for (const s of sides) {
      const cx = s * a.x;
      const h = a.w / 2;
      const rim = a.r * 0.63;
      const seg = 22;
      const startIdx = m.part("Rubber").i.length;
      // Profile from -h to +h -> dx > 0 -> outward (+r) normals!
      m.latheX(
        "Rubber",
        [
          [rim - 0.01, -h + 0.015],
          [lerp(rim, a.r, 0.55), -h - 0.008],
          [a.r - 0.012, -h + 0.018],
          [a.r, -h * 0.55],
          [a.r, h * 0.55],
          [a.r - 0.012, h - 0.018],
          [lerp(rim, a.r, 0.55), h + 0.008],
          [rim - 0.01, h - 0.015],
        ],
        seg,
        [cx, a.y, a.z],
        { uRepeat: 1 },
      );
      if (s === 0) {
        m.discX(wheelMat, [cx + h - 0.012, a.y, a.z], rim, seg, 1, true);
        m.discX(wheelMat, [cx - h + 0.012, a.y, a.z], rim, seg, -1, true);
      } else {
        m.discX(wheelMat, [cx + s * (h - 0.012), a.y, a.z], rim, seg, s, true);
        m.discX("Trim", [cx - s * (h - 0.02), a.y, a.z], rim, 12, -s, false);
      }
      assertOutwardTire(m, "Rubber", a.r - 0.005, [cx, a.y, a.z], startIdx);
    }
  }
}

function buildSaloon({ length, width, belt, roofY, bonnet, boot, roofFrom, roofTo, taxi = false }) {
  const m = new Mesh();
  const L = length / 2;
  const W = width / 2;
  const axles = [
    { z: L - 0.84, y: 0.335, r: 0.335, arch: 0.385, w: 0.225, x: W - 0.11 },
    { z: -L + 0.86, y: 0.335, r: 0.335, arch: 0.385, w: 0.235, x: W - 0.11 },
  ];
  const loft = bodyLoft({
    steps: 3,
    axles,
    width: curve([[-L, W * 0.89], [-L + 0.25, W * 0.98], [0, W], [L - 0.35, W * 0.96], [L, W * 0.80]]),
    shoulder: curve([[-L, boot - 0.05], [-L + 0.3, boot], [-0.4, belt], [0.9, belt - 0.03], [L - 0.35, bonnet - 0.07], [L, bonnet - 0.22]]),
    valley: curve([[-L, boot - 0.03], [-L + 0.3, boot + 0.01], [0, belt + 0.01], [L - 0.35, bonnet - 0.02], [L, bonnet - 0.20]]),
    centre: curve([[-L, boot - 0.02], [-L + 0.3, boot + 0.02], [0, belt + 0.03], [0.9, belt], [L - 0.35, bonnet], [L, bonnet - 0.18]]),
    sill: curve([[-L, 0.40], [-L + 0.28, 0.27], [-L + 0.55, 0.22], [L - 0.4, 0.20], [L, 0.28]]),
  });
  const stations = stationsFor(-L, L, 0.22, axles, 9);
  const rows = stations.map((z) => loft.section(z));
  const half = loft.half(0).length - 1;
  m.grid(rows, (_, j) => ((j < half ? j : 2 * half - 1 - j) < 3 ? "Trim" : "Body"));
  for (const [row, facing] of [[rows[rows.length - 1], 1], [rows[0], -1]]) {
    const cy = row.reduce((s, p) => s + p[1], 0) / row.length;
    const c = m.vertex("Body", [0, cy, row[0][2]], [0, 0, facing]);
    const v = row.map((p) => m.vertex("Body", p, [0, 0, facing]));
    for (let i = 0; i < v.length; i++) {
      const n = v[(i + 1) % v.length];
      if (facing > 0) m.tri("Body", c, n, v[i]);
      else m.tri("Body", c, v[i], n);
    }
  }
  for (const a of axles) wheelWell(m, "Trim", a, W * 0.52, W * 0.96);

  const [r0, r1] = [roofFrom, roofTo];
  const baseFront = r1 + 0.78;
  const baseRear = Math.max(-L + 0.08, r0 - 0.66);
  const roof = curve([[baseRear, belt - 0.02], [r0, roofY - 0.02], [(r0 + r1) / 2, roofY], [r1, roofY - 0.03], [baseFront, belt - 0.04]]);
  const n = 16;
  const N = 7;
  const cab = [];
  const zs = [];
  for (let i = 0; i <= n; i++) {
    const z = lerp(baseRear, baseFront, i / n);
    zs.push(z);
    const base = loft.top(W * 0.8, z) - 0.03;
    const top = Math.max(roof(z), base + 0.01);
    const w = W * lerp(0.90, 0.84, (top - base) / (roofY - belt + 0.05));
    cab.push(Array.from({ length: 2 * N + 1 }, (_, j) => {
      const s = (j - N) / N;
      const a = (s * Math.PI) / 2;
      const y = Math.pow(Math.max(Math.cos(a), 0), 0.42);
      return [w * Math.sign(s) * Math.pow(Math.abs(Math.sin(a)), 0.5) * lerp(1, 0.8, y), base + (top - base) * y, z];
    }));
  }
  m.grid(cab, (i, j) => {
    const z = (zs[i] + zs[i + 1]) / 2;
    const s = Math.abs(j + 0.5 - N) / N;
    if (z < r1 + 0.05 && z > r0 - 0.05 && s < 0.60) return "Body";
    if (z < r1 && z > r0 && Math.abs(z - (r0 + r1) / 2) < 0.10) return "Trim";
    if (s > 0.92) return "Trim";
    return "Glass";
  }, { uvOf: (i, j) => [i / n, Math.abs(j - N) / N] });

  // Detailed LED rear cluster, connecting light bar, license plate, grille, mirrors & exhausts.
  const yl = boot - 0.15;
  m.box("Tail", [0, yl + 0.04, -L - 0.005], [W * 1.56, 0.028, 0.025], { unitUv: true });
  for (const s of [-1, 1]) {
    m.box("Tail", [s * (W * 0.64), yl, -L - 0.006], [W * 0.40, 0.11, 0.03], { unitUv: true });
    m.box("Amber", [s * (W * 0.72), yl - 0.065, -L - 0.004], [W * 0.22, 0.032, 0.03], { unitUv: true });
    m.box("Head", [s * (W * 0.60), bonnet - 0.30, L - 0.01], [0.32, 0.095, 0.05], { unitUv: true });
    m.box("Body", [s * (W + 0.04), belt + 0.05, 0.72], [0.16, 0.09, 0.10]);
    m.box("Trim", [s * (W - 0.03), belt + 0.02, 0.72], [0.08, 0.03, 0.04]);
    m.box("Chrome", [s * (W * 0.56), 0.31, -L - 0.01], [0.12, 0.055, 0.06]);
    if (taxi) {
      // Iconic taxi side stripe.
      m.box("YellowCowl", [s * (W * 0.985), 0.66, -0.05], [0.02, 0.075, 2.3], { unitUv: true });
    }
  }
  m.box("Grille", [0, bonnet - 0.35, L + 0.005], [W * 0.92, 0.20, 0.04], { unitUv: true });
  // Recessed trunk plate pocket + sculpted dark lower diffuser valance so rear tires are visible.
  m.box("Trim", [0, yl - 0.06, -L - 0.004], [0.64, 0.15, 0.016], { unitUv: true });
  m.box("Plate", [0, yl - 0.06, -L - 0.012], [0.48, 0.115, 0.018], { unitUv: true });
  m.box("Plate", [0, 0.42, L + 0.01], [0.46, 0.11, 0.02], { unitUv: true });
  m.box("Trim", [0, 0.42, -L - 0.004], [W * 1.62, 0.14, 0.05], { unitUv: true });
  m.box("Body", [0, roofY + 0.025, r0 + 0.15], [0.03, 0.06, 0.16], { taperZ: 0.3 }); // shark-fin antenna
  if (taxi) {
    m.box("Trim", [0, roofY + 0.02, (r0 + r1) / 2], [0.68, 0.03, 0.24]);
    m.box("RouteSign", [0, roofY + 0.10, (r0 + r1) / 2], [0.58, 0.14, 0.20], { taperX: 0.88, unitUv: true });
  }
  trafficWheels(m, axles, "AlloyWheel");
  return m;
}

function roundedBox(m, material, [cx, cy, cz], [sx, sy, sz], radius, pick = null) {
  const seg = 3;
  const outline = [];
  const corners = [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]];
  for (const [qx, qy, q] of corners) {
    for (let k = 0; k <= seg; k++) {
      const a = ((q + k / seg) * Math.PI) / 2;
      outline.push([qx * (sx / 2 - radius) + Math.cos(a) * radius, qy * (sy / 2 - radius) + Math.sin(a) * radius]);
    }
  }
  outline.push(outline[0]);
  const zs = [-sz / 2, -sz / 2 + radius * 0.4, sz / 2 - radius * 0.4, sz / 2];
  const inset = [radius * 0.45, 0, 0, radius * 0.45];
  const rows = zs.map((z, i) => outline.map(([x, y]) => [cx + x * (1 - inset[i] / (sx / 2)), cy + y * (1 - inset[i] / (sy / 2)), cz + z]));
  m.grid(rows, (i, j) => (pick ? pick(i, j) : material), {
    flip: true,
    uvOf: (i, j) => [i / (zs.length - 1), j / (outline.length - 1)],
  });
  for (const [row, facing] of [[rows[0], -1], [rows[3], 1]]) {
    const c = m.vertex(material, [cx, cy, row[0][2]], [0, 0, facing], [0.5, 0.5]);
    const v = row.map((p) => m.vertex(material, p, [0, 0, facing], [0.5, 0.5]));
    for (let i = 0; i < v.length - 1; i++) {
      if (facing > 0) m.tri(material, c, v[i], v[i + 1]);
      else m.tri(material, c, v[i + 1], v[i]);
    }
  }
}

/** Modern high-roof commercial Sprinter / Transit van. */
function buildVan() {
  const m = new Mesh();
  const L = 2.75;
  const axles = [
    { z: 1.75, y: 0.37, r: 0.37, arch: 0.42, w: 0.24, x: 0.87 },
    { z: -1.72, y: 0.37, r: 0.37, arch: 0.42, w: 0.25, x: 0.87 },
  ];
  roundedBox(m, "Body", [0, 1.56, -0.52], [2.02, 2.18, 4.36], 0.16);
  roundedBox(m, "Body", [0, 0.94, 2.02], [1.96, 0.96, 1.38], 0.18);
  // Lower black protective body cladding & bumpers.
  m.box("Trim", [0, 0.42, -0.2], [2.04, 0.18, 4.9], { unitUv: true });
  m.box("Trim", [0, 0.44, 2.66], [1.98, 0.24, 0.22], { unitUv: true });
  m.box("Trim", [0, 0.44, -L + 0.04], [2.02, 0.22, 0.18], { unitUv: true });
  m.box("Grille", [0, 0.86, 2.72], [1.12, 0.30, 0.04], { unitUv: true });
  // Raked windshield + side cab glass.
  m.quad("Glass", [-0.88, 1.36, 2.36], [0.88, 1.36, 2.36], [0.84, 2.28, 1.62], [-0.84, 2.28, 1.62]);
  for (const s of [-1, 1]) {
    const q = [[s * 0.99, 1.36, 2.28], [s * 0.99, 1.36, 0.98], [s * 0.99, 2.16, 0.98], [s * 0.99, 2.16, 1.70]];
    m.quad("Glass", ...(s > 0 ? q : q.reverse()));
    m.box("Trim", [s * 1.015, 0.48, 1.75], [0.05, 0.38, 0.86], { unitUv: true });
    m.box("Trim", [s * 1.015, 0.48, -1.72], [0.05, 0.38, 0.86], { unitUv: true });
    // Sliding door rail & recessed side panel line.
    m.box("Trim", [s * 1.012, 1.28, -0.45], [0.015, 0.03, 2.2], { unitUv: true });
    // Tall vertical rear lamp clusters.
    m.box("Tail", [s * 0.93, 1.24, -L + 0.03], [0.12, 0.48, 0.05], { unitUv: true });
    m.box("Amber", [s * 0.93, 0.92, -L + 0.03], [0.12, 0.12, 0.05], { unitUv: true });
    m.box("Head", [s * 0.74, 0.88, 2.71], [0.30, 0.15, 0.05], { unitUv: true });
    m.box("Glass", [s * 0.43, 1.92, -L + 0.035], [0.68, 0.62, 0.03], { unitUv: true });
    m.box("Trim", [s * 1.12, 1.58, 1.82], [0.16, 0.30, 0.10], { unitUv: true });
  }
  m.box("Trim", [0, 1.48, -L + 0.04], [0.035, 2.02, 0.03], { unitUv: true });
  m.box("Plate", [-0.42, 0.94, -L + 0.032], [0.46, 0.115, 0.02], { unitUv: true });
  m.box("Plate", [0, 0.46, 2.78], [0.46, 0.11, 0.02], { unitUv: true });
  m.box("Tail", [0, 2.56, -L + 0.05], [0.38, 0.04, 0.04], { unitUv: true });
  trafficWheels(m, axles, "AlloyWheel");
  return m;
}

/** Modern low-floor city transit bus with lit passenger cabin, destination LED sign & rooftop HVAC. */
function buildBus() {
  const m = new Mesh();
  const L = 4.6;
  const axles = [
    { z: 2.85, y: 0.48, r: 0.48, w: 0.30, x: 1.04 },
    { z: -2.65, y: 0.48, r: 0.48, w: 0.46, x: 0.98 },
  ];
  roundedBox(m, "Body", [0, 1.76, 0], [2.44, 2.66, L * 2], 0.18);
  // Rooftop HVAC air-conditioning unit + dark lower skirt.
  roundedBox(m, "Cargo", [0, 3.16, -0.3], [1.65, 0.24, 3.8], 0.06);
  m.box("Trim", [0, 0.50, 0], [2.46, 0.22, L * 2 - 0.24], { unitUv: true });
  for (const s of [-1, 1]) {
    // Flush panoramic passenger windows with lit interior silhouettes.
    for (let k = 0; k < 6; k++) {
      m.box("BusWindow", [s * 1.215, 2.06, -3.55 + k * 1.40], [0.03, 0.92, 1.28], { unitUv: true });
    }
    m.box("Trim", [s * 1.225, 0.62, 2.85], [0.05, 0.46, 1.12], { unitUv: true });
    m.box("Trim", [s * 1.225, 0.62, -2.65], [0.05, 0.46, 1.16], { unitUv: true });
    m.box("Tail", [s * 1.02, 1.02, -L - 0.006], [0.22, 0.36, 0.04], { unitUv: true });
    m.box("Tail", [s * 1.02, 2.88, -L + 0.03], [0.22, 0.09, 0.05], { unitUv: true });
    m.box("Amber", [s * 1.02, 1.34, -L - 0.006], [0.22, 0.14, 0.04], { unitUv: true });
    m.box("Head", [s * 0.88, 0.82, L + 0.005], [0.36, 0.18, 0.05], { unitUv: true });
    m.box("Trim", [s * 1.32, 2.15, L - 0.18], [0.16, 0.38, 0.14], { unitUv: true });
  }
  m.box("BusWindow", [0, 2.12, -L - 0.004], [1.92, 0.74, 0.03], { unitUv: true });
  m.box("RouteSign", [0, 2.74, -L + 0.01], [1.18, 0.24, 0.05], { unitUv: true });
  m.box("RouteSign", [0, 2.78, L + 0.01], [1.62, 0.26, 0.05], { unitUv: true });
  m.box("Glass", [0, 1.90, L + 0.005], [2.22, 1.28, 0.04], { unitUv: true });
  m.box("Grille", [0, 1.08, -L - 0.004], [1.38, 0.46, 0.03], { unitUv: true });
  m.box("Plate", [0, 0.68, -L - 0.008], [0.52, 0.12, 0.02], { unitUv: true });
  m.box("Plate", [0, 0.62, L + 0.01], [0.52, 0.12, 0.02], { unitUv: true });
  trafficWheels(m, axles, "SteelWheel");
  return m;
}

/** Realistic cab-over-engine commercial box truck: painted tilt-cab + corrugated aluminum cargo body. */
function buildTruck() {
  const m = new Mesh();
  const axles = [
    { z: 3.0, y: 0.49, r: 0.49, w: 0.30, x: 1.02 },
    { z: -1.65, y: 0.49, r: 0.49, w: 0.52, x: 0.96 },
    { z: -2.95, y: 0.49, r: 0.49, w: 0.52, x: 0.96 },
  ];
  // Painted tilt cab + dark chassis rails + front steel bumper.
  roundedBox(m, "Body", [0, 1.58, 3.06], [2.32, 2.24, 1.98], 0.18);
  m.box("Trim", [0, 0.64, -0.1], [1.96, 0.34, 8.4], { unitUv: true });
  m.box("Trim", [0, 0.52, 4.10], [2.34, 0.26, 0.20], { unitUv: true });
  m.box("Grille", [0, 1.02, 4.07], [1.46, 0.38, 0.04], { unitUv: true });
  // Untinted corrugated aluminum box body + aerodynamic cab roof fairing!
  roundedBox(m, "Cargo", [0, 2.18, -1.46], [2.48, 2.74, 6.28], 0.08);
  m.box("Body", [0, 2.92, 2.78], [2.16, 0.48, 0.95], { taperZ: 0.7, shearZ: -0.18 });
  m.box("Amber", [0, 3.58, 1.66], [1.8, 0.07, 0.08], { unitUv: true });
  // Cab glass.
  m.box("Glass", [0, 2.06, 4.06], [2.08, 0.76, 0.05], { unitUv: true });
  for (const s of [-1, 1]) {
    m.box("Glass", [s * 1.165, 2.02, 3.18], [0.04, 0.62, 1.02], { unitUv: true });
    m.box("Head", [s * 0.84, 0.96, 4.08], [0.42, 0.18, 0.05], { unitUv: true });
    m.box("Amber", [s * 1.06, 0.96, 4.06], [0.10, 0.18, 0.05], { unitUv: true });
    m.box("Tail", [s * 0.96, 0.74, -4.60], [0.30, 0.14, 0.05], { unitUv: true });
    m.box("Amber", [s * 0.68, 0.74, -4.60], [0.20, 0.14, 0.05], { unitUv: true });
    m.box("Tail", [s * 1.12, 3.44, -4.60], [0.14, 0.07, 0.04], { unitUv: true });
    for (let k = 0; k < 3; k++) m.box("Amber", [s * 1.245, 0.86, -4.1 + k * 2.4], [0.025, 0.06, 0.14], { unitUv: true });
    m.box("Trim", [s * 1.26, 2.12, 3.55], [0.12, 0.36, 0.10], { unitUv: true });
    // Mudflaps behind dual rear wheels + side fuel tank.
    m.box("Trim", [s * 0.96, 0.42, -3.55], [0.52, 0.46, 0.03], { unitUv: true });
    m.box("Chrome", [s * 0.98, 0.62, 0.6], [0.34, 0.34, 1.1]);
  }
  // Rear barn doors, chrome locking bars, underride guard & plate.
  m.box("Cargo", [0, 2.18, -4.61], [2.36, 2.56, 0.03], { unitUv: true });
  for (const x of [-0.42, 0.42]) m.box("Chrome", [x, 2.18, -4.635], [0.035, 2.48, 0.025]);
  m.box("Trim", [0, 0.48, -4.56], [2.28, 0.14, 0.12], { unitUv: true });
  m.box("Plate", [-0.52, 0.48, -4.63], [0.46, 0.12, 0.02], { unitUv: true });
  trafficWheels(m, axles, "SteelWheel");
  return m;
}

/** Authentic emerald-and-yellow 3-wheel CNG auto-rickshaw (tuk-tuk) with black canvas soft-top. */
function buildRickshaw() {
  const m = new Mesh();
  // Lower green body tub + curved front apron.
  roundedBox(m, "Body", [0, 0.74, -0.18], [1.34, 0.76, 1.72], 0.20);
  roundedBox(m, "Body", [0, 0.78, 0.78], [1.14, 0.78, 0.66], 0.22);
  // Signature golden-yellow waist band & front mudguard accent.
  m.box("YellowCowl", [0, 0.94, 0.78], [1.17, 0.14, 0.68], { unitUv: true });
  m.box("YellowCowl", [0, 0.88, -0.18], [1.37, 0.12, 1.74], { unitUv: true });
  roundedBox(m, "Body", [0, 0.48, 1.04], [0.34, 0.26, 0.56], 0.10);
  // Black weatherproof canvas hood + rear curtain with small window.
  roundedBox(m, "Canvas", [0, 1.66, -0.14], [1.36, 0.24, 2.02], 0.10);
  m.box("Canvas", [0, 1.32, -1.06], [1.30, 0.58, 0.06], { unitUv: true });
  m.box("Glass", [0, 1.38, -1.08], [0.68, 0.28, 0.03], { unitUv: true });
  // Raked front windshield in black frame + wiper + central headlamp pod.
  m.quad("Glass", [-0.52, 1.12, 1.02], [0.52, 1.12, 1.02], [0.48, 1.58, 0.78], [-0.48, 1.58, 0.78]);
  m.box("Trim", [0, 1.10, 1.02], [1.08, 0.05, 0.05], { unitUv: true });
  m.box("Head", [0, 0.78, 1.12], [0.22, 0.20, 0.06], { unitUv: true });
  // Interior bench seat & driver silhouette so open sides look genuinely inhabited.
  m.box("Trim", [0, 0.78, -0.58], [1.12, 0.24, 0.46], { unitUv: true });
  m.box("Trim", [0, 1.04, -0.78], [1.10, 0.36, 0.12], { unitUv: true });
  m.box("Trim", [0, 1.06, 0.28], [0.36, 0.48, 0.24], { unitUv: true });
  m.box("Trim", [0, 1.38, 0.28], [0.20, 0.20, 0.20], { unitUv: true });

  for (const s of [-1, 1]) {
    m.box("Trim", [s * 0.56, 1.34, 0.68], [0.05, 0.56, 0.05], { unitUv: true });
    m.box("Trim", [s * 0.61, 1.34, -0.15], [0.04, 0.56, 0.04], { unitUv: true });
    m.box("Trim", [s * 0.61, 1.34, -0.96], [0.05, 0.56, 0.05], { unitUv: true });
    m.box("Amber", [s * 0.46, 0.88, 1.08], [0.12, 0.08, 0.05], { unitUv: true });
    m.box("Tail", [s * 0.48, 0.76, -1.05], [0.22, 0.13, 0.04], { unitUv: true });
    m.box("Amber", [s * 0.48, 0.62, -1.05], [0.16, 0.07, 0.04], { unitUv: true });
    m.box("Trim", [s * 0.64, 1.28, 0.82], [0.12, 0.14, 0.05], { unitUv: true });
  }
  m.box("Grille", [0, 0.58, -1.05], [0.56, 0.24, 0.03], { unitUv: true });
  m.box("Plate", [0, 0.78, -1.06], [0.34, 0.11, 0.02], { unitUv: true });
  m.box("Chrome", [0, 0.42, -1.08], [1.22, 0.06, 0.06]);
  trafficWheels(
    m,
    [
      { z: 1.04, y: 0.26, r: 0.26, w: 0.13, x: 0.0 },
      { z: -0.74, y: 0.26, r: 0.26, w: 0.15, x: 0.60 },
    ],
    "SteelWheel",
  );
  return m;
}

function buildTraffic() {
  const glb = new Glb("rainline generate-models.mjs");
  const atlas = trafficTrimAtlasPng(256);
  const base = glb.texture(atlas.base, 0);
  const mr = glb.texture(atlas.mr, 0);
  const emissive = glb.texture(atlas.em, 0);

  glb.material("TrafficPaint", {
    pbrMetallicRoughness: {
      baseColorFactor: [1, 1, 1, 1],
      metallicFactor: 0.34,
      roughnessFactor: 0.26,
    },
    extensions: {
      KHR_materials_clearcoat: { clearcoatFactor: 1.0, clearcoatRoughnessFactor: 0.06 },
    },
  });

  glb.material("TrafficTrim", {
    pbrMetallicRoughness: {
      baseColorTexture: { index: base },
      metallicRoughnessTexture: { index: mr },
      metallicFactor: 1,
      roughnessFactor: 1,
    },
    emissiveTexture: { index: emissive },
    emissiveFactor: [1, 1, 1],
    extensions: { KHR_materials_emissive_strength: { emissiveStrength: 1.55 } },
  });

  const vehicles = {
    saloon: buildSaloon({ length: 4.65, width: 1.86, belt: 0.92, roofY: 1.42, bonnet: 0.90, boot: 0.98, roofFrom: -0.95, roofTo: 0.35 }),
    taxi: buildSaloon({ length: 4.70, width: 1.86, belt: 0.94, roofY: 1.46, bonnet: 0.92, boot: 1.00, roofFrom: -1.05, roofTo: 0.35, taxi: true }),
    van: buildVan(),
    bus: buildBus(),
    truck: buildTruck(),
    rickshaw: buildRickshaw(),
  };
  const counts = {};
  for (const [name, mesh] of Object.entries(vehicles)) {
    glb.node(name, { mesh: glb.mesh(name, packTrafficMesh(mesh)) });
    counts[name] = mesh.triangles;
  }
  glb.write(resolve(outDir, "traffic.glb"));
  return counts;
}

mkdirSync(outDir, { recursive: true });
console.log("car.glb triangles:", buildPlayerCar());
console.log("traffic.glb triangles:", buildTraffic());
