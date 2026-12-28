import { MeshBuilder } from "./mesh";

type V3 = [number, number, number];

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Tapered 3D cylindrical segment from `a` (radius `ra`) to `b` (radius `rb`) with outward normals. */
function branchSegment(
  m: MeshBuilder,
  a: V3,
  b: V3,
  ra: number,
  rb: number,
  segments: number,
  v0: number,
  v1: number,
  extraY = 0,
) {
  const axis = norm(sub(b, a));
  const ref: V3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const uAxis = norm(cross(ref, axis));
  const vAxis = cross(axis, uAxis); // uAxis x vAxis = axis (right-handed)
  const len = Math.hypot(...sub(b, a)) || 1;
  const slope = (ra - rb) / len;

  const base = m.vertexCount;
  const ends: [V3, number, number][] = [[a, ra, v0], [b, rb, v1]];
  for (const [c, r, vv] of ends) {
    for (let s = 0; s <= segments; s++) {
      const th = (s / segments) * Math.PI * 2;
      const ct = Math.cos(th);
      const st = Math.sin(th);
      const rad: V3 = [uAxis[0] * ct + vAxis[0] * st, uAxis[1] * ct + vAxis[1] * st, uAxis[2] * ct + vAxis[2] * st];
      const tan: V3 = [-uAxis[0] * st + vAxis[0] * ct, -uAxis[1] * st + vAxis[1] * ct, -uAxis[2] * st + vAxis[2] * ct];
      const n = norm(add(rad, scale(axis, slope)));
      m.vertex(add(c, scale(rad, r)), n, tan, [(s / segments) * 2, vv], [0, extraY]);
    }
  }
  const w = segments + 1;
  for (let s = 0; s < segments; s++) {
    const i0 = base + s;
    m.indices.push(i0, i0 + 1, i0 + w, i0 + 1, i0 + w + 1, i0 + w);
  }
}

/**
 * Builds a 3D urban street tree skeleton: granite tree-pit curb on the pavement + flared trunk +
 * 6 primary and secondary forking boughs.
 */
export function buildTreeTrunkMesh(): MeshBuilder {
  const m = new MeshBuilder();

  // Sidewalk granite tree-pit curb + dark grate/mulch pit (uv1.y = 1).
  const hw = 0.68;
  const ch = 0.065;
  m.quad([-hw, ch, hw], [hw, ch, hw], [hw, ch, -hw], [-hw, ch, -hw], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1]);
  m.quad([-hw, 0, hw], [hw, 0, hw], [hw, ch, hw], [-hw, ch, hw], [[0, 0], [1, 0], [0.95, 0.15], [0.05, 0.15]], [0, 1]);
  m.quad([hw, 0, -hw], [-hw, 0, -hw], [-hw, ch, -hw], [hw, ch, -hw], [[0, 0], [1, 0], [0.95, 0.15], [0.05, 0.15]], [0, 1]);
  m.quad([hw, 0, hw], [hw, 0, -hw], [hw, ch, -hw], [hw, ch, hw], [[0, 0], [1, 0], [0.95, 0.15], [0.05, 0.15]], [0, 1]);
  m.quad([-hw, 0, -hw], [-hw, 0, hw], [-hw, ch, hw], [-hw, ch, -hw], [[0, 0], [1, 0], [0.95, 0.15], [0.05, 0.15]], [0, 1]);

  // Seamless single-loft organic trunk from root flare to main fork (zero polygon twist seams!).
  loftBody(
    m,
    [
      { x: 0.0, y: 0.0, z: 0.0, rx: 0.24, rz: 0.23, zone: 0.0, part: 0 },
      { x: 0.02, y: 0.45, z: -0.01, rx: 0.172, rz: 0.168, zone: 0.8, part: 0 },
      { x: -0.015, y: 1.35, z: 0.015, rx: 0.146, rz: 0.144, zone: 1.6, part: 0 },
      { x: 0.01, y: 2.28, z: -0.01, rx: 0.126, rz: 0.124, zone: 2.4, part: 0 },
      { x: 0.01, y: 2.34, z: -0.01, rx: 0.02, rz: 0.02, zone: 2.5, part: 0 },
    ],
    10,
  );

  // Six primary & secondary boughs tucked cleanly into their parent forks.
  const boughs: [V3, V3, V3, number, number, number][] = [
    [[0.01, 2.08, -0.01], [0.72, 3.22, 0.28], [1.26, 4.12, 0.48], 0.090, 0.048, 0.018],
    [[0.01, 2.13, -0.01], [-0.68, 3.30, 0.40], [-1.18, 4.22, 0.64], 0.086, 0.046, 0.018],
    [[0.01, 2.06, -0.01], [-0.62, 3.16, -0.54], [-1.08, 4.06, -0.90], 0.085, 0.045, 0.018],
    [[0.01, 2.14, -0.01], [0.60, 3.28, -0.52], [1.06, 4.18, -0.86], 0.085, 0.045, 0.018],
    [[0.01, 2.18, -0.01], [0.10, 3.42, 0.72], [0.18, 4.38, 1.15], 0.082, 0.042, 0.016],
    [[0.01, 2.20, -0.01], [-0.04, 3.60, -0.08], [0.04, 4.88, 0.03], 0.094, 0.052, 0.018],
  ];
  for (const [p0, p1, p2, r0, r1, r2] of boughs) {
    branchSegment(m, p0, p1, r0, r1, 7, 2.4, 3.4, 0);
    const overlap = sub(p1, scale(norm(sub(p2, p1)), 0.05));
    branchSegment(m, overlap, p2, r1 * 0.96, r2, 6, 3.4, 4.3, 0);
  }
  return m;
}

/**
 * Builds a lush, full 3D multi-cluster deciduous tree crown from twisted & arched 2x2 leaf-bough
 * shells spanning horizontal, angled, and vertical planes so the crown has deep volume from street level.
 */
export function buildTreeCanopyMesh(): MeshBuilder {
  const m = new MeshBuilder();
  const crownCentre: V3 = [0, 3.85, 0];

  const clusters: [number, number, number, number][] = [
    [0.0, 4.92, 0.0, 1.72],
    [0.0, 3.85, 0.0, 1.85],   // dense central heart
    [1.06, 3.88, 0.42, 1.66],
    [-1.02, 3.96, 0.56, 1.66],
    [-0.92, 3.76, -0.80, 1.62],
    [0.90, 3.86, -0.76, 1.62],
    [0.16, 4.08, 1.02, 1.58],
    [-0.12, 4.16, -0.92, 1.54],
    [0.35, 3.15, 0.25, 1.48], // lower skirt boughs around primary forks
  ];

  clusters.forEach(([cx, cy, cz, size], ci) => {
    const cards = 6;
    for (let c = 0; c < cards; c++) {
      const az = c * 2.39996 + ci * 1.13;
      const pitch = -0.28 + (c % 4) * 0.38;
      const dir: V3 = [Math.cos(az) * Math.cos(pitch), Math.sin(pitch), Math.sin(az) * Math.cos(pitch)];
      const baseRight = norm(cross([0, 1, 0], dir));
      const baseUp = norm(cross(dir, baseRight));
      // Twist alternating bough cards by 55 degrees around their stem so vertical & diagonal foliage fills the silhouette!
      const twist = (c * 1.02 + ci * 0.5) % Math.PI;
      const ct = Math.cos(twist);
      const st = Math.sin(twist);
      const right: V3 = [baseRight[0] * ct + baseUp[0] * st, baseRight[1] * ct + baseUp[1] * st, baseRight[2] * ct + baseUp[2] * st];
      const cardUp: V3 = [-baseRight[0] * st + baseUp[0] * ct, -baseRight[1] * st + baseUp[1] * ct, -baseRight[2] * st + baseUp[2] * ct];

      const grid: V3[][] = [];
      for (let iv = 0; iv <= 2; iv++) {
        const fv = iv / 2; // 0 = inner stem, 1 = outer bough tip
        const row: V3[] = [];
        for (let iu = 0; iu <= 2; iu++) {
          const fu = iu / 2 - 0.5;
          const arch = Math.sin(fv * Math.PI) * 0.16 - fv * fv * 0.22 - fu * fu * 0.14;
          const pos: V3 = [
            cx + dir[0] * (fv - 0.18) * size + right[0] * fu * size * 0.94 + cardUp[0] * arch,
            cy + dir[1] * (fv - 0.18) * size + right[1] * fu * size * 0.94 + cardUp[1] * arch,
            cz + dir[2] * (fv - 0.18) * size + right[2] * fu * size * 0.94 + cardUp[2] * arch,
          ];
          row.push(pos);
        }
        grid.push(row);
      }

      const ids: number[][] = grid.map((row, iv) =>
        row.map((pos, iu) => {
          const outDir = norm(sub(pos, crownCentre));
          const blendedN = norm(add(scale(cardUp, 0.28), scale(outDir, 0.72)));
          const dist = Math.hypot(pos[0] - crownCentre[0], (pos[1] - crownCentre[1]) * 0.85, pos[2] - crownCentre[2]);
          const exposure = Math.min(1, Math.max(0.08, (dist - 0.45) / 1.85));
          // v = 1 at stem base (0.96 in foliage texture), v = 0 at outer leaf tip!
          return m.vertex(pos, blendedN, right, [iu / 2, 1 - iv / 2], [0, exposure]);
        }),
      );

      for (let iv = 0; iv < 2; iv++) {
        for (let iu = 0; iu < 2; iu++) {
          const a = ids[iv][iu];
          const b = ids[iv][iu + 1];
          const d = ids[iv + 1][iu];
          const e = ids[iv + 1][iu + 1];
          m.indices.push(a, b, e, a, e, d);
        }
      }
    }
  });

  return m;
}

interface LoftRing {
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  zone: number;
  part: number;
}

/**
 * Lofts elliptical cross-sections ordered from bottom (low y) to top (high y) with guaranteed
 * outward-facing normals and smooth shading.
 */
function loftBody(m: MeshBuilder, rings: LoftRing[], segments: number) {
  const base = m.vertexCount;
  rings.forEach((r, k) => {
    const prev = rings[Math.max(0, k - 1)];
    const next = rings[Math.min(rings.length - 1, k + 1)];
    const dy = next.y - prev.y || 0.01;
    const dr = ((next.rx + next.rz) - (prev.rx + prev.rz)) * 0.5;
    const ny = -dr / Math.max(Math.abs(dy), 0.005);

    for (let s = 0; s <= segments; s++) {
      const th = (s / segments) * Math.PI * 2;
      const st = Math.sin(th);
      const ct = Math.cos(th);
      const p: V3 = [r.x + st * r.rx, r.y, r.z + ct * r.rz];
      const n = norm([st / Math.max(r.rx, 0.002), ny, ct / Math.max(r.rz, 0.002)]);
      const t = norm([ct * r.rx, 0, -st * r.rz]);
      m.vertex(p, n, t, [s / segments, r.zone], [0, r.part]);
    }
  });
  const w = segments + 1;
  for (let k = 0; k < rings.length - 1; k++) {
    for (let s = 0; s < segments; s++) {
      const a = base + k * w + s;
      m.indices.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
  }
}

/**
 * Builds a complete 3D articulated pedestrian (~520 tris):
 * sculpted torso/coat, neck, 3D head + hair/beanie cap, articulated left/right arms + hands,
 * articulated left/right legs + sneakers, backpack, and a 3D domed rain umbrella!
 */
export function buildPedestrianMesh(): MeshBuilder {
  const m = new MeshBuilder();

  // 0. Torso / Coat + Neck + 3D Head + Hair Cap (part = 0)
  loftBody(
    m,
    [
      { x: 0, y: 0.75, z: 0.0, rx: 0.01, rz: 0.01, zone: 0.5, part: 0.05 },
      { x: 0, y: 0.76, z: 0.0, rx: 0.172, rz: 0.118, zone: 0.5, part: 0.05 },
      { x: 0, y: 0.92, z: 0.0, rx: 0.158, rz: 0.106, zone: 0.5, part: 0.05 },
      { x: 0, y: 1.10, z: 0.005, rx: 0.154, rz: 0.104, zone: 0.5, part: 0.05 },
      { x: 0, y: 1.28, z: 0.01, rx: 0.188, rz: 0.118, zone: 0.5, part: 0.05 },
      { x: 0, y: 1.41, z: 0.0, rx: 0.212, rz: 0.106, zone: 0.5, part: 0.05 },
      { x: 0, y: 1.47, z: 0.0, rx: 0.102, rz: 0.086, zone: 0.5, part: 0.05 },
      { x: 0, y: 1.48, z: 0.005, rx: 0.054, rz: 0.056, zone: 0.1, part: 0.05 },
      { x: 0, y: 1.54, z: 0.010, rx: 0.052, rz: 0.055, zone: 0.1, part: 0.05 },
      { x: 0, y: 1.58, z: 0.016, rx: 0.082, rz: 0.096, zone: 0.1, part: 0.05 },
      { x: 0, y: 1.65, z: 0.014, rx: 0.088, rz: 0.104, zone: 0.1, part: 0.05 },
      { x: 0, y: 1.72, z: 0.008, rx: 0.072, rz: 0.086, zone: 0.1, part: 0.05 },
      { x: 0, y: 1.745, z: 0.004, rx: 0.005, rz: 0.005, zone: 0.1, part: 0.05 },
    ],
    10,
  );
  // Sculpted hair / hood / beanie crown (offset slightly backward so face shows in front).
  loftBody(
    m,
    [
      { x: 0, y: 1.57, z: -0.022, rx: 0.076, rz: 0.082, zone: 0.3, part: 0.05 },
      { x: 0, y: 1.65, z: -0.012, rx: 0.094, rz: 0.106, zone: 0.3, part: 0.05 },
      { x: 0, y: 1.725, z: -0.004, rx: 0.082, rz: 0.096, zone: 0.3, part: 0.05 },
      { x: 0, y: 1.76, z: -0.002, rx: 0.006, rz: 0.006, zone: 0.3, part: 0.05 },
    ],
    10,
  );

  // 1 & 2. Left Arm (part = 1) & Right Arm (part = 2) with hands
  for (const [side, partId] of [[-1, 1], [1, 2]] as const) {
    const sx = side * 0.205;
    loftBody(
      m,
      [
        { x: sx, y: 0.78, z: 0.055, rx: 0.004, rz: 0.004, zone: 0.1, part: partId + 0.92 },
        { x: sx, y: 0.80, z: 0.055, rx: 0.032, rz: 0.038, zone: 0.1, part: partId + 0.90 },
        { x: sx, y: 0.86, z: 0.045, rx: 0.030, rz: 0.034, zone: 0.1, part: partId + 0.82 },
        { x: sx, y: 0.87, z: 0.042, rx: 0.045, rz: 0.046, zone: 0.5, part: partId + 0.78 },
        { x: sx, y: 1.12, z: 0.010, rx: 0.053, rz: 0.054, zone: 0.5, part: partId + 0.45 },
        { x: sx, y: 1.38, z: 0.0, rx: 0.064, rz: 0.064, zone: 0.5, part: partId + 0.06 },
        { x: sx, y: 1.42, z: 0.0, rx: 0.006, rz: 0.006, zone: 0.5, part: partId + 0.02 },
      ],
      8,
    );
  }

  // 3 & 4. Left Leg (part = 3) & Right Leg (part = 4) with 3D shoes
  for (const [side, partId] of [[-1, 3], [1, 4]] as const) {
    const hx = side * 0.095;
    loftBody(
      m,
      [
        { x: hx, y: 0.0, z: 0.038, rx: 0.005, rz: 0.005, zone: 0.85, part: partId + 0.94 },
        { x: hx, y: 0.008, z: 0.038, rx: 0.052, rz: 0.118, zone: 0.85, part: partId + 0.94 },
        { x: hx, y: 0.055, z: 0.032, rx: 0.050, rz: 0.110, zone: 0.85, part: partId + 0.91 },
        { x: hx, y: 0.092, z: 0.006, rx: 0.045, rz: 0.055, zone: 0.85, part: partId + 0.87 },
        { x: hx, y: 0.10, z: 0.0, rx: 0.048, rz: 0.052, zone: 0.70, part: partId + 0.85 },
        { x: hx, y: 0.47, z: 0.008, rx: 0.060, rz: 0.064, zone: 0.70, part: partId + 0.46 },
        { x: hx, y: 0.86, z: 0.0, rx: 0.080, rz: 0.084, zone: 0.70, part: partId + 0.04 },
        { x: hx, y: 0.89, z: 0.0, rx: 0.008, rz: 0.008, zone: 0.70, part: partId + 0.02 },
      ],
      8,
    );
  }

  // 5. Rounded urban backpack (part = 5)
  loftBody(
    m,
    [
      { x: 0, y: 1.00, z: -0.155, rx: 0.006, rz: 0.006, zone: 0.95, part: 5.1 },
      { x: 0, y: 1.02, z: -0.155, rx: 0.132, rz: 0.066, zone: 0.95, part: 5.1 },
      { x: 0, y: 1.24, z: -0.160, rx: 0.136, rz: 0.072, zone: 0.95, part: 5.1 },
      { x: 0, y: 1.36, z: -0.145, rx: 0.108, rz: 0.054, zone: 0.95, part: 5.1 },
      { x: 0, y: 1.38, z: -0.140, rx: 0.006, rz: 0.006, zone: 0.95, part: 5.1 },
    ],
    8,
  );

  // 6. 3D Domed Rain Umbrella + Shaft held by raised right hand (part = 6)
  // With right arm pitched by -0.92 rad around (0.205, 1.39, 0), hand sits near (0.205, 1.08, 0.48).
  branchSegment(m, [0.19, 1.06, 0.44], [0.04, 1.98, 0.06], 0.010, 0.008, 5, 0.85, 0.85, 6.1);
  // Domed 10-ribbed umbrella canopy (double-walled thin dome so underside is shaded cleanly too).
  loftBody(
    m,
    [
      { x: 0.04, y: 1.81, z: 0.06, rx: 0.54, rz: 0.54, zone: 0.95, part: 6.1 },
      { x: 0.04, y: 1.82, z: 0.06, rx: 0.55, rz: 0.55, zone: 0.95, part: 6.1 },
      { x: 0.04, y: 1.91, z: 0.06, rx: 0.42, rz: 0.42, zone: 0.95, part: 6.1 },
      { x: 0.04, y: 1.98, z: 0.06, rx: 0.18, rz: 0.18, zone: 0.95, part: 6.1 },
      { x: 0.04, y: 2.01, z: 0.06, rx: 0.008, rz: 0.008, zone: 0.95, part: 6.1 },
    ],
    10,
  );

  return m;
}
