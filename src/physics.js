// Collision against oriented boxes, with the query semantics GorillaLocomotion relies on in Unity:
//  - casts ignore a box that the ray origin or sphere already overlaps
//  - a zero-length direction hits nothing
//  - hits report distance travelled, contact point and surface normal
import { Quaternion, Vector3 } from 'three';

const EPS = 1e-9;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export class Box {
  constructor({ pos, size, rot = [0, 0, 0, 1], color = 0x888888, slip = null, solid = true, tag = '' }) {
    this.center = new Vector3(...pos);
    this.half = new Vector3(size[0] / 2, size[1] / 2, size[2] / 2);
    this.quat = new Quaternion(...rot).normalize();
    this.inv = this.quat.clone().invert();
    this.color = color;
    this.slip = slip; // Surface.slipPercentage, or null for the default
    this.solid = solid;
    this.tag = tag;
    const e = this.half;
    const ax = new Vector3(1, 0, 0).applyQuaternion(this.quat);
    const ay = new Vector3(0, 1, 0).applyQuaternion(this.quat);
    const az = new Vector3(0, 0, 1).applyQuaternion(this.quat);
    const ext = new Vector3(
      Math.abs(ax.x) * e.x + Math.abs(ay.x) * e.y + Math.abs(az.x) * e.z,
      Math.abs(ax.y) * e.x + Math.abs(ay.y) * e.y + Math.abs(az.y) * e.z,
      Math.abs(ax.z) * e.x + Math.abs(ay.z) * e.y + Math.abs(az.z) * e.z);
    this.min = this.center.clone().sub(ext);
    this.max = this.center.clone().add(ext);
  }
}

const o = new Vector3(), d = new Vector3(), dir = new Vector3();
const O = [0, 0, 0], D = [0, 0, 0], H = [0, 0, 0], P = [0, 0, 0];

function slab(hx, hy, hz) {
  let t0 = -Infinity, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    const h = i === 0 ? hx : i === 1 ? hy : hz;
    if (Math.abs(D[i]) < EPS) { if (Math.abs(O[i]) > h) return Infinity; continue; }
    let a = (-h - O[i]) / D[i], b = (h - O[i]) / D[i];
    if (a > b) { const s = a; a = b; b = s; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return Infinity;
  }
  return t0 >= 0 ? t0 : Infinity;
}

// Entry time of the local ray O + tD into a box H rounded by r. The start must be outside.
function roundedBoxEntry(r) {
  let best = Math.min(slab(H[0] + r, H[1], H[2]), slab(H[0], H[1] + r, H[2]), slab(H[0], H[1], H[2] + r));
  for (let a = 0; a < 3; a++) {
    const u = (a + 1) % 3, v = (a + 2) % 3;
    const A = D[u] * D[u] + D[v] * D[v];
    if (A < EPS) continue;
    for (let s = 0; s < 4; s++) {
      const ou = O[u] - (s & 1 ? H[u] : -H[u]), ov = O[v] - (s & 2 ? H[v] : -H[v]);
      const B = ou * D[u] + ov * D[v], C = ou * ou + ov * ov - r * r, disc = B * B - A * C;
      if (disc < 0) continue;
      const t = (-B - Math.sqrt(disc)) / A;
      if (t >= 0 && t < best && Math.abs(O[a] + D[a] * t) <= H[a]) best = t;
    }
  }
  for (let s = 0; s < 8; s++) {
    const x = O[0] - (s & 1 ? H[0] : -H[0]), y = O[1] - (s & 2 ? H[1] : -H[1]), z = O[2] - (s & 4 ? H[2] : -H[2]);
    const B = x * D[0] + y * D[1] + z * D[2], C = x * x + y * y + z * z - r * r, disc = B * B - C;
    if (disc < 0) continue;
    const t = -B - Math.sqrt(disc);
    if (t >= 0 && t < best) best = t;
  }
  return best;
}

export class World {
  constructor(boxes = []) { this.boxes = boxes.filter((b) => b.solid); }

  // Returns true on a hit and fills `hit` with { distance, point, normal, box }.
  sphereCast(origin, radius, direction, maxDistance, hit) {
    const len = direction.length();
    if (len < 1e-10 || maxDistance <= 0) return false;
    dir.copy(direction).multiplyScalar(1 / len);
    const r = radius;
    const ex = origin.x + dir.x * maxDistance, ey = origin.y + dir.y * maxDistance, ez = origin.z + dir.z * maxDistance;
    const lx = Math.min(origin.x, ex) - r, hx = Math.max(origin.x, ex) + r;
    const ly = Math.min(origin.y, ey) - r, hy = Math.max(origin.y, ey) + r;
    const lz = Math.min(origin.z, ez) - r, hz = Math.max(origin.z, ez) + r;
    let best = maxDistance, found = null;
    for (const b of this.boxes) {
      if (b.min.x > hx || b.max.x < lx || b.min.y > hy || b.max.y < ly || b.min.z > hz || b.max.z < lz) continue;
      o.copy(origin).sub(b.center).applyQuaternion(b.inv);
      d.copy(dir).applyQuaternion(b.inv);
      O[0] = o.x; O[1] = o.y; O[2] = o.z; D[0] = d.x; D[1] = d.y; D[2] = d.z;
      H[0] = b.half.x; H[1] = b.half.y; H[2] = b.half.z;
      let gap = 0;
      for (let i = 0; i < 3; i++) { const e = Math.max(0, Math.abs(O[i]) - H[i]); gap += e * e; }
      if (gap <= r * r) continue; // already overlapping: ignored, as Unity does
      const t = r > 0 ? roundedBoxEntry(r) : slab(H[0], H[1], H[2]);
      if (t > best || t === Infinity) continue;
      best = t; found = b;
      for (let i = 0; i < 3; i++) P[i] = O[i] + D[i] * t;
      const cx = clamp(P[0], -H[0], H[0]), cy = clamp(P[1], -H[1], H[1]), cz = clamp(P[2], -H[2], H[2]);
      if (r > 0) hit.normal.set(P[0] - cx, P[1] - cy, P[2] - cz).normalize();
      else {
        let axis = 0, m = -Infinity;
        for (let i = 0; i < 3; i++) { const q = Math.abs(P[i]) - H[i]; if (q > m) { m = q; axis = i; } }
        hit.normal.set(axis === 0 ? Math.sign(P[0]) : 0, axis === 1 ? Math.sign(P[1]) : 0, axis === 2 ? Math.sign(P[2]) : 0);
      }
      hit.normal.applyQuaternion(b.quat);
      hit.point.set(cx, cy, cz).applyQuaternion(b.quat).add(b.center);
    }
    if (!found) return false;
    hit.distance = best; hit.box = found;
    return true;
  }

  rayCast(origin, direction, maxDistance, hit) { return this.sphereCast(origin, 0, direction, maxDistance, hit); }

  // Deepest overlap of a vertical capsule (a sphere when halfSeg is 0). Fills out.normal and out.depth.
  overlap(center, radius, halfSeg, out) {
    out.depth = 0;
    for (const b of this.boxes) {
      if (b.min.x > center.x + radius || b.max.x < center.x - radius || b.min.z > center.z + radius || b.max.z < center.z - radius
        || b.min.y > center.y + halfSeg + radius || b.max.y < center.y - halfSeg - radius) continue;
      // Closest points between the segment and the box, by alternating projection onto two convex sets.
      let s = 0;
      for (let k = 0; k < 12; k++) {
        o.set(center.x, center.y + s, center.z).sub(b.center).applyQuaternion(b.inv);
        d.set(clamp(o.x, -b.half.x, b.half.x), clamp(o.y, -b.half.y, b.half.y), clamp(o.z, -b.half.z, b.half.z));
        if (halfSeg === 0) break;
        const y = dir.copy(d).applyQuaternion(b.quat).y + b.center.y - center.y;
        const next = clamp(y, -halfSeg, halfSeg);
        if (Math.abs(next - s) < 1e-6) break;
        s = next;
      }
      dir.copy(o).sub(d);
      const dist = dir.length();
      if (dist >= radius) continue;
      let depth;
      if (dist > 1e-6) { dir.multiplyScalar(1 / dist); depth = radius - dist; }
      else {
        const px = b.half.x - Math.abs(o.x), py = b.half.y - Math.abs(o.y), pz = b.half.z - Math.abs(o.z);
        if (px <= py && px <= pz) { dir.set(Math.sign(o.x) || 1, 0, 0); depth = px + radius; }
        else if (py <= pz) { dir.set(0, Math.sign(o.y) || 1, 0); depth = py + radius; }
        else { dir.set(0, 0, Math.sign(o.z) || 1); depth = pz + radius; }
      }
      if (depth > out.depth) { out.depth = depth; out.normal.copy(dir).applyQuaternion(b.quat); out.box = b; }
    }
    return out.depth > 0;
  }
}

export const makeHit = () => ({ distance: 0, point: new Vector3(), normal: new Vector3(), box: null });
