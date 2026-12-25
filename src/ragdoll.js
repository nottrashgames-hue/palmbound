// A limp version of the player model: point masses joined by rods, colliding with the room.
// Each page simulates its own copy from the same starting pose; bodies are for looks only.
import { Matrix4, Quaternion, Vector3 } from 'three';

const STEP = 1 / 90, HALF = 0.15, ARM = 0.32;
const X = new Vector3(), Y = new Vector3(), Z = new Vector3(), D = new Vector3(), M = new Matrix4();

export class Ragdoll {
  // start: { head, body, bodyQuat, elbows: [l, r], hands: [l, r] }; push is a velocity in m/s applied at the head.
  constructor(world, start, push) {
    this.world = world;
    this.points = []; this.rods = [];
    this.time = 0; this.still = 0; this.asleep = false; this.carry = 0;
    this.contact = { depth: 0, normal: new Vector3(), box: null };
    const point = (p, r, w, v = 0) => { this.points.push({ p: p.clone(), q: p.clone().addScaledVector(push, -v * STEP), r, w }); return this.points.length - 1; };
    const local = (x, y, z) => new Vector3(x, y, z).applyQuaternion(start.bodyQuat).add(start.body);
    this.corners = [];
    for (let i = 0; i < 8; i++) this.corners.push(point(local(i & 1 ? HALF : -HALF, i & 2 ? HALF : -HALF, i & 4 ? HALF : -HALF), 0.02, 0.5, i & 2 ? 0.7 : 0.35));
    for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) this.rod(this.corners[a], this.corners[b]);
    this.head = point(start.head, 0.14, 0.7, 1.3);
    const top = this.corners.filter((_, i) => i & 2);
    for (const c of top) this.rod(this.head, c, undefined, 0.002); // a limp neck
    this.neck = { a: this.head, top, min: 0.13, max: 0.2, clear: 0.25 }; // distances from the top of the body, and from its middle
    this.elbows = []; this.hands = [];
    for (const s of [0, 1]) {
      const shoulder = point(local(s ? 0.19 : -0.19, 0.1, -0.04), 0.04, 1);
      for (const c of [0, 3, 5, 6]) this.rod(shoulder, this.corners[c]);
      const elbow = point(start.elbows[s], 0.04, 1.4, 0.5), hand = point(start.hands[s], 0.045, 1.4, 0.3);
      this.rod(shoulder, elbow, ARM); this.rod(elbow, hand, ARM);
      this.elbows.push(elbow); this.hands.push(hand);
      (this.shoulders ??= []).push(shoulder);
    }
    this.body = new Vector3(); this.bodyQuat = new Quaternion(); this.headQuat = new Quaternion();
    this.frame();
  }
  rod(a, b, length = this.points[a].p.distanceTo(this.points[b].p), k = 1) { this.rods.push({ a, b, length, k }); }
  at(i) { return this.points[i].p; }

  update(dt) {
    if (this.asleep) return;
    this.carry = Math.min(this.carry + dt, 0.05);
    while (this.carry >= STEP) { this.carry -= STEP; this.step(); }
    this.frame();
  }

  step() {
    let fastest = 0;
    for (const o of this.points) {
      D.copy(o.p).sub(o.q).multiplyScalar(0.996);
      if (D.length() > 0.08) D.setLength(0.08); // slower than any wall is thick
      o.q.copy(o.p);
      fastest = Math.max(fastest, D.length());
      o.p.add(D); o.p.y -= 9.81 * STEP * STEP;
    }
    for (let k = 0; k < 10; k++) {
      for (const { a, b, length, k: stiff } of this.rods) this.pull(this.points[a], this.points[b], length, stiff);
      // the neck bends freely but never stretches or folds into the body
      const n = this.neck, h = this.points[n.a];
      X.set(0, 0, 0); for (const c of n.top) X.addScaledVector(this.at(c), 0.25);
      D.copy(h.p).sub(X); const d = D.length() || 1e-6, want = Math.min(Math.max(d, n.min), n.max);
      if (want !== d) { D.multiplyScalar((want - d) / d); h.p.addScaledVector(D, 0.5); for (const c of n.top) this.at(c).addScaledVector(D, -0.5); }
      X.set(0, 0, 0); for (const c of this.corners) X.addScaledVector(this.at(c), 1 / 8);
      D.copy(h.p).sub(X); const e = D.length() || 1e-6;
      if (e < n.clear) { D.multiplyScalar((n.clear - e) / e); h.p.addScaledVector(D, 0.6); for (const c of this.corners) this.at(c).addScaledVector(D, -0.4); }
      for (const o of this.points) this.collide(o);
    }
    this.time += STEP;
    this.still = fastest < 0.0012 ? this.still + STEP : 0;
    if (this.still > 0.5 || this.time > 12) this.asleep = true;
  }

  pull(a, b, length, k) {
    D.copy(b.p).sub(a.p);
    const d = D.length() || 1e-6;
    D.multiplyScalar((k * (d - length)) / d / (a.w + b.w));
    a.p.addScaledVector(D, a.w); b.p.addScaledVector(D, -b.w);
  }

  collide(o) {
    if (!this.world.overlap(o.p, o.r, 0, this.contact)) return;
    const { normal, depth } = this.contact;
    o.p.addScaledVector(normal, depth);
    // friction: remove most of the sliding part of this step's movement
    D.copy(o.p).sub(o.q); D.addScaledVector(normal, -D.dot(normal));
    o.p.addScaledVector(D, -0.12);
  }

  // Body and head orientation from the point positions.
  frame() {
    const c = this.corners, side = (axis, bit) => { axis.set(0, 0, 0); for (let i = 0; i < 8; i++) axis.addScaledVector(this.at(c[i]), i & bit ? 1 : -1); };
    side(X, 1); side(Y, 2);
    X.normalize(); Y.addScaledVector(X, -Y.dot(X)).normalize(); Z.crossVectors(X, Y);
    this.bodyQuat.setFromRotationMatrix(M.makeBasis(X, Y, Z));
    this.body.set(0, 0, 0); for (const i of c) this.body.addScaledVector(this.at(i), 1 / 8);
    D.copy(this.at(this.head)).sub(this.body).normalize();
    this.headQuat.setFromUnitVectors(Y, D).multiply(this.bodyQuat);
  }
}
