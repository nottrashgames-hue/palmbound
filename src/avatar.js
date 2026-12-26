// The player model: cube body, ball head, box arms with balls at the joints, and three fingers per
// hand built the same way. Everything is computed into two instanced meshes, so any number of
// players costs two draw calls.
import * as THREE from 'three';
import { foggy } from './mood.js';

const V = () => new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, -1);
export const HEAD_R = 0.14;
export const BODY = 0.3;
const BODY_DROP = 0.3;
const SHOULDER = { x: 0.19, y: -0.2 };
const UPPER = 0.32, LOWER = 0.32, ARM_W = 0.07, JOINT_R = 0.048;
// Palm frame in WebXR grip space: fingers point along -Y, the thumb is on the -Z side.
// `out` is distance along the fingers, `side` is towards the thumb, `spread` is the splay angle.
const FINGERS = [
  { out: 0.0, side: 0.048, spread: 0.95, len: [0.042, 0.036] }, // thumb
  { out: 0.05, side: 0.024, spread: 0.12, len: [0.05, 0.042] },
  { out: 0.05, side: -0.024, spread: -0.12, len: [0.05, 0.042] },
];
const GHOST = new THREE.Color(0xb9cbe0), LIMP = [0.35, 0.3, 0.4, 0.35, 0.3, 0.4];
const FINGER_W = 0.024, FINGER_R = 0.0165;

// Two-bone arm. Beyond its natural length the arm stretches evenly, so the hand is always connected.
export function solveElbow(shoulder, hand, pole, upper, lower, out) {
  const dir = hand.clone().sub(shoulder);
  const dist = Math.max(dir.length(), 1e-4);
  dir.multiplyScalar(1 / dist);
  const stretch = Math.max(1, dist / ((upper + lower) * 0.999));
  const a = upper * stretch, b = lower * stretch;
  const along = Math.min(a, Math.max(-a, (a * a - b * b + dist * dist) / (2 * dist)));
  const height = Math.sqrt(Math.max(0, a * a - along * along));
  const bend = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (bend.lengthSq() < 1e-6) bend.set(dir.y, -dir.x, 0.01);
  return out.copy(shoulder).addScaledVector(dir, along).addScaledVector(bend.normalize(), height);
}

export class AvatarRenderer {
  constructor(scene, maxPlayers = 8) {
    const material = foggy(new THREE.MeshLambertMaterial());
    this.boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, maxPlayers * 48);
    this.balls = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), material, maxPlayers * 64);
    this.glows = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffe2a8 }), 4); // muzzle flash
    this.glows.frustumCulled = false; scene.add(this.glows);
    for (const m of [this.boxes, this.balls]) {
      m.receiveShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color()); // allocates the colour buffer before the first compile
      m.frustumCulled = false;
      scene.add(m);
    }
    this.m = new THREE.Matrix4(); this.s = V(); this.q = new THREE.Quaternion(); this.p = V();
    this.begin();
  }

  begin() { this.nb = 0; this.ns = 0; this.ng = 0; }
  glow(pos, r) {
    if (this.ng >= 4) return;
    this.glows.setMatrixAt(this.ng++, this.m.makeScale(r, r, r).setPosition(pos));
  }
  ball(pos, r, color) {
    if (this.ns >= this.balls.instanceMatrix.count) return;
    this.m.makeScale(r, r, r).setPosition(pos);
    this.balls.setMatrixAt(this.ns, this.m); this.balls.setColorAt(this.ns++, color);
  }
  box(pos, quat, x, y, z, color) {
    if (this.nb >= this.boxes.instanceMatrix.count) return;
    this.m.compose(pos, quat, this.s.set(x, y, z));
    this.boxes.setMatrixAt(this.nb, this.m); this.boxes.setColorAt(this.nb++, color);
  }
  bone(a, b, width, color) {
    this.p.copy(b).sub(a);
    const len = this.p.length();
    if (len < 1e-5) return;
    this.q.setFromUnitVectors(UP, this.p.multiplyScalar(1 / len));
    this.box(this.p.copy(a).add(b).multiplyScalar(0.5), this.q, width, len, width, color);
  }
  end() {
    this.glows.count = this.ng; this.glows.instanceMatrix.needsUpdate = true;
    this.boxes.count = this.nb; this.balls.count = this.ns;
    for (const m of [this.boxes, this.balls]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
  }

  // pose: { head, headQuat, left, leftQuat, right, rightQuat, curls[6] }; curls are thumb, first, second per hand.
  draw(pose, colors, { hideHead = false, talk = 0, ghost = false } = {}) {
    const { main, joint, dark } = colors;
    const head = pose.head;
    if (ghost) { // the dead look on as a pale head and hands
      if (!hideHead) this.face(head, pose.headQuat, HEAD_R * 0.85, GHOST, dark);
      this.hand(pose.left, pose.leftQuat, -1, pose.curls, 0, GHOST, GHOST);
      this.hand(pose.right, pose.rightQuat, 1, pose.curls, 3, GHOST, GHOST);
      return;
    }
    const f = V().copy(FWD).applyQuaternion(pose.headQuat); f.y = 0;
    if (f.lengthSq() < 1e-4) f.set(0, 1, 0).applyQuaternion(pose.headQuat).setY(0);
    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(-f.x, -f.z));
    const body = V().set(0, -BODY_DROP, 0.1).applyQuaternion(yaw).add(head); // set back, so looking down shows your hands
    this.box(body, yaw, BODY, BODY, BODY, main);
    if (!hideHead) {
      this.face(head, pose.headQuat, HEAD_R * (1 + talk * 0.18), joint, dark);
    }
    for (const side of [-1, 1]) {
      const hand = side < 0 ? pose.left : pose.right, hq = side < 0 ? pose.leftQuat : pose.rightQuat;
      const shoulder = V().set(SHOULDER.x * side, SHOULDER.y, 0.06).applyQuaternion(yaw).add(head);
      const pole = V().set(side * 0.7, -0.35, 0.75).applyQuaternion(yaw);
      const elbow = solveElbow(shoulder, hand, pole, UPPER, LOWER, V());
      this.ball(shoulder, JOINT_R * 1.15, joint);
      this.bone(shoulder, elbow, ARM_W, main);
      this.ball(elbow, JOINT_R, joint);
      this.bone(elbow, hand, ARM_W * 0.9, main);
      this.hand(hand, hq, side, pose.curls, side < 0 ? 0 : 3, main, joint);
    }
  }

  face(head, quat, r, color, dark, shut = false) {
    this.ball(head, r, color);
    for (const x of [-0.05, 0.05]) this.box(V().set(x, 0.02, -r * 0.93).applyQuaternion(quat).add(head), quat, shut ? 0.045 : 0.03, shut ? 0.01 : 0.045, 0.03, dark);
  }

  // Where the joints of a standing pose are, so a ragdoll can start from exactly that shape.
  static joints(pose) {
    const f = V().copy(FWD).applyQuaternion(pose.headQuat);
    const bodyQuat = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(-f.x, -f.z));
    const elbows = [-1, 1].map((s) => solveElbow(V().set(SHOULDER.x * s, SHOULDER.y, 0.06).applyQuaternion(bodyQuat).add(pose.head), s < 0 ? pose.left : pose.right,
      V().set(s * 0.7, -0.35, 0.75).applyQuaternion(bodyQuat), UPPER, LOWER, V()));
    return { head: pose.head.clone(), body: V().set(0, -BODY_DROP, 0.1).applyQuaternion(bodyQuat).add(pose.head), bodyQuat, elbows, hands: [pose.left.clone(), pose.right.clone()] };
  }

  drawRagdoll(r, colors) {
    const { main, joint, dark } = colors;
    this.box(r.body, r.bodyQuat, BODY, BODY, BODY, main);
    this.face(r.at(r.head), r.headQuat, HEAD_R, joint, dark, true);
    for (const s of [0, 1]) {
      const a = r.at(r.shoulders[s]), b = r.at(r.elbows[s]), c = r.at(r.hands[s]);
      this.ball(a, JOINT_R * 1.15, joint); this.bone(a, b, ARM_W, main);
      this.ball(b, JOINT_R, joint); this.bone(b, c, ARM_W * 0.9, main);
      const q = new THREE.Quaternion().setFromUnitVectors(V().set(0, -1, 0), V().copy(c).sub(b).normalize());
      this.hand(c, q, s ? 1 : -1, LIMP, s * 3, main, joint);
    }
  }

  hand(pos, quat, side, curls, at, main, joint) {
    this.ball(pos, 0.04, joint); // wrist ball
    const out = V().set(0, -1, 0), thumb = V().set(0, 0, -1), palm = V().set(-side, 0, 0); // left palm faces +X, right palm -X
    this.box(V().copy(out).multiplyScalar(0.03).applyQuaternion(quat).add(pos), quat, 0.035, 0.07, 0.085, main);
    const dir = V(), a = V(), b = V();
    for (let i = 0; i < 3; i++) {
      const g = FINGERS[i], curl = curls[at + i];
      const flat = V().copy(out).multiplyScalar(Math.cos(g.spread)).addScaledVector(thumb, Math.sin(g.spread));
      a.copy(out).multiplyScalar(0.015 + g.out).addScaledVector(thumb, g.side);
      let angle = 0.12;
      const world = (v) => V().copy(v).applyQuaternion(quat).add(pos);
      this.ball(world(a), FINGER_R, joint);
      for (let k = 0; k < 2; k++) {
        angle += curl * (i === 0 ? 0.8 : 1.35);
        dir.copy(flat).multiplyScalar(Math.cos(angle)).addScaledVector(palm, Math.sin(angle));
        b.copy(a).addScaledVector(dir, g.len[k]);
        this.bone(world(a), world(b), FINGER_W, main);
        this.ball(world(b), FINGER_R, joint);
        a.copy(b);
      }
    }
  }
}

export function makeColors(hex) {
  const main = new THREE.Color(hex);
  return {
    hex, main, joint: main.clone().lerp(new THREE.Color(0xffffff), 0.45),
    dark: new THREE.Color(0x14181f),
  };
}

export const makePose = () => ({
  head: V(), headQuat: new THREE.Quaternion(), left: V(), leftQuat: new THREE.Quaternion(),
  right: V(), rightQuat: new THREE.Quaternion(), curls: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2], leftTouch: false, rightTouch: false, gun: null,
});
