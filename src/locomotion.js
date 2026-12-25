// Arm locomotion. This is a JavaScript port of GorillaLocomotion's Player.cs and Surface.cs,
// Copyright (c) 2021 Another-Axiom, MIT License (see third_party/GorillaLocomotion/LICENSE).
// `update` keeps the order and constants of the original. Unity's Rigidbody is replaced by `stepBody`.
import { Quaternion, Vector3 } from 'three';
import { makeHit } from './physics.js';

// Values serialized in the official rig prefab. The body capsule is what holds the player up, so the
// head rests 0.24 + 0.25 = 0.49 m above the ground at any real height, seated or standing.
export const OFFICIAL = Object.freeze({
  maxArmLength: 1.5,
  unStickDistance: 1,
  velocityHistorySize: 8,
  velocityLimit: 0.4,
  maxJumpSpeed: 6.5,
  jumpMultiplier: 1.1,
  minimumRaycastDistance: 0.05,
  defaultSlideFactor: 0.03,
  defaultPrecision: 0.995,
  headRadius: 0.15,
  bodyRadius: 0.15,
  bodyHeight: 0.5,
  bodyOffset: Object.freeze([0, -0.24, 0.06]), // Unity's z is flipped here: this is behind the head
  gravity: 9.81,
  friction: 0.6, // Unity's default physics material
});
export const REST_HEAD_HEIGHT = -OFFICIAL.bodyOffset[1] + OFFICIAL.bodyHeight / 2;

const UP = new Vector3(0, 1, 0);
const pool = Array.from({ length: 256 }, () => new Vector3());
let poolAt = 0;
const tmp = () => pool[(poolAt = (poolAt + 1) & 255)]; // short-lived vectors, reused within a frame
const sub = (a, b) => tmp().copy(a).sub(b);
const add = (a, b) => tmp().copy(a).add(b);

export class Locomotion {
  constructor(world, config = {}) {
    Object.assign(this, OFFICIAL, { wiggle: 0.3 }, config);
    this.world = world;
    this.position = new Vector3(); // rig origin (tracking space origin)
    this.yaw = 0;
    this.velocity = new Vector3();
    // Tracked poses in rig space, written by the input layer each frame.
    this.headLocal = new Vector3(0, 1.6, 0);
    this.headQuatLocal = new Quaternion();
    this.leftLocal = new Vector3(-0.25, 1.2, -0.3);
    this.rightLocal = new Vector3(0.25, 1.2, -0.3);

    this.lastLeft = new Vector3();
    this.lastRight = new Vector3();
    this.lastHead = new Vector3();
    this.lastPosition = new Vector3();
    this.wasLeftTouching = false;
    this.wasRightTouching = false;
    this.leftSurface = null;
    this.rightSurface = null;
    this.disableMovement = false;
    this.grounded = false;
    this.velocityHistory = Array.from({ length: this.velocityHistorySize }, () => new Vector3());
    this.velocityIndex = 0;
    this.velocityAverage = new Vector3();
    this.rigQuat = new Quaternion();
    this.hit = makeHit();
    this.inner = makeHit();
    this.end = new Vector3();
    this.contact = { depth: 0, normal: new Vector3(), box: null };
    this.lastHitBox = null;
    this.reset();
  }

  toWorld(local, out = tmp()) { return out.copy(local).applyQuaternion(this.rigQuat).add(this.position); }
  head(out) { return this.toWorld(this.headLocal, out); }
  headQuat(out = new Quaternion()) { return out.copy(this.rigQuat).multiply(this.headQuatLocal); }
  bodyCenter(out = tmp()) {
    return out.set(...this.bodyOffset).applyQuaternion(this.headQuatLocal).applyQuaternion(this.rigQuat).add(this.head());
  }

  reset() {
    this.rigQuat.setFromAxisAngle(UP, this.yaw);
    this.velocity.set(0, 0, 0);
    this.velocityAverage.set(0, 0, 0);
    for (const v of this.velocityHistory) v.set(0, 0, 0);
    this.lastLeft.copy(this.currentHand(this.leftLocal));
    this.lastRight.copy(this.currentHand(this.rightLocal));
    this.lastHead.copy(this.head());
    this.lastPosition.copy(this.position);
    this.wasLeftTouching = this.wasRightTouching = false;
  }

  // Moves the player so the head is over (x, z) with the body resting on `groundY`.
  teleport(x, groundY, z, yaw = this.yaw) {
    this.yaw = yaw;
    this.rigQuat.setFromAxisAngle(UP, yaw);
    const h = tmp().copy(this.headLocal).applyQuaternion(this.rigQuat);
    this.position.set(x - h.x, groundY + REST_HEAD_HEIGHT + 0.05 - h.y, z - h.z);
    this.reset();
  }

  turn(radians) {
    const h = tmp().copy(this.head());
    this.yaw += radians;
    this.rigQuat.setFromAxisAngle(UP, this.yaw);
    this.position.add(h.sub(this.head())); // rotate around the head
    this.velocityAverage.applyAxisAngle(UP, radians);
    for (const v of this.velocityHistory) v.applyAxisAngle(UP, radians);
  }

  // Hand position, pulled in to maxArmLength from the head.
  currentHand(local) {
    const hand = this.toWorld(local), head = this.head();
    const off = sub(hand, head);
    return off.length() < this.maxArmLength ? hand : head.add(off.normalize().multiplyScalar(this.maxArmLength));
  }

  // Gravity, collision and friction for the head sphere and body capsule.
  stepBody(dt) {
    this.grounded = false;
    const steps = Math.max(1, Math.ceil(dt / (1 / 90) - 1e-6), Math.ceil((this.velocity.length() * dt) / 0.05));
    const h = dt / steps;
    const halfSeg = this.bodyHeight / 2 - this.bodyRadius;
    for (let i = 0; i < steps; i++) {
      this.velocity.y -= this.gravity * h;
      this.position.addScaledVector(this.velocity, h);
      for (let k = 0; k < 4; k++) {
        const a = this.world.overlap(this.bodyCenter(), this.bodyRadius, halfSeg, this.contact);
        if (a) this.solveContact();
        const b = this.world.overlap(this.head(), this.headRadius, 0, this.contact);
        if (b) this.solveContact();
        if (!a && !b) break;
      }
    }
  }

  solveContact() {
    const n = this.contact.normal, v = this.velocity;
    this.position.addScaledVector(n, this.contact.depth);
    if (n.y > 0.5) this.grounded = true;
    const vn = v.dot(n);
    if (vn >= 0) return;
    v.addScaledVector(n, -vn);
    const speed = v.length();
    if (speed > 0) v.multiplyScalar(Math.max(0, speed + vn * this.friction) / speed);
  }

  update(dt) {
    if (!(dt > 0)) return;
    this.rigQuat.setFromAxisAngle(UP, this.yaw);
    this.stepBody(dt);

    let leftColliding = false, rightColliding = false;
    const firstLeft = tmp().set(0, 0, 0), firstRight = tmp().set(0, 0, 0);
    const down = tmp().set(0, -2 * 9.8 * dt * dt, 0);
    const end = this.end;

    // left hand
    let travel = sub(this.currentHand(this.leftLocal), this.lastLeft).add(down);
    if (this.iterativeCast(this.lastLeft, this.minimumRaycastDistance, travel, this.defaultPrecision, end, true)) {
      // While the hand keeps touching, the first contact point stays its zero point.
      firstLeft.copy(this.wasLeftTouching ? this.lastLeft : end).sub(this.currentHand(this.leftLocal));
      this.velocity.set(0, 0, 0);
      leftColliding = true;
      this.leftSurface = this.lastHitBox;
    }

    // right hand
    travel = sub(this.currentHand(this.rightLocal), this.lastRight).add(down);
    if (this.iterativeCast(this.lastRight, this.minimumRaycastDistance, travel, this.defaultPrecision, end, true)) {
      firstRight.copy(this.wasRightTouching ? this.lastRight : end).sub(this.currentHand(this.rightLocal));
      this.velocity.set(0, 0, 0);
      rightColliding = true;
      this.rightSurface = this.lastHitBox;
    }

    // average the two hands, or add them when only one is in use
    const move = add(firstLeft, firstRight);
    if ((leftColliding || this.wasLeftTouching) && (rightColliding || this.wasRightTouching)) move.multiplyScalar(0.5);

    // keep the head out of geometry
    const headTravel = add(this.head(), move).sub(this.lastHead);
    if (this.iterativeCast(this.lastHead, this.headRadius, headTravel, this.defaultPrecision, end, false)) {
      move.copy(end).sub(this.lastHead);
      const check = sub(this.head(), this.lastHead).add(move);
      if (this.world.rayCast(this.lastHead, check, check.length() + this.headRadius * this.defaultPrecision * 0.999, this.hit)) {
        move.copy(this.lastHead).sub(this.head());
      }
    }
    this.position.add(move);
    this.lastHead.copy(this.head());

    // final hand positions
    const oneHand = () => !((leftColliding || this.wasLeftTouching) && (rightColliding || this.wasRightTouching));
    travel = sub(this.currentHand(this.leftLocal), this.lastLeft);
    if (this.iterativeCast(this.lastLeft, this.minimumRaycastDistance, travel, this.defaultPrecision, end, oneHand())) {
      this.lastLeft.copy(end);
      leftColliding = true;
    } else this.lastLeft.copy(this.currentHand(this.leftLocal));

    travel = sub(this.currentHand(this.rightLocal), this.lastRight);
    if (this.iterativeCast(this.lastRight, this.minimumRaycastDistance, travel, this.defaultPrecision, end, oneHand())) {
      this.lastRight.copy(end);
      rightColliding = true;
    } else this.lastRight.copy(this.currentHand(this.rightLocal));

    this.storeVelocities(dt);

    if ((leftColliding || rightColliding) && !this.disableMovement) {
      const speed = this.velocityAverage.length();
      if (speed > this.velocityLimit) {
        this.velocity.copy(this.velocityAverage)
          .multiplyScalar(speed * this.jumpMultiplier > this.maxJumpSpeed ? this.maxJumpSpeed / speed : this.jumpMultiplier);
      }
    }

    if (leftColliding && this.isStuck(this.leftLocal, this.lastLeft)) {
      this.lastLeft.copy(this.currentHand(this.leftLocal));
      leftColliding = false;
    }
    if (rightColliding && this.isStuck(this.rightLocal, this.lastRight)) {
      this.lastRight.copy(this.currentHand(this.rightLocal));
      rightColliding = false;
    }
    this.wasLeftTouching = leftColliding;
    this.wasRightTouching = rightColliding;
  }

  // Holds the head at `anchor`, facing `yaw`, wherever the player really stands.
  sit(anchor, yaw) {
    this.yaw = yaw;
    this.rigQuat.setFromAxisAngle(UP, yaw);
    this.position.add(sub(anchor, this.head()));
    this.reset();
  }

  // Seated at the table: hands still stop at surfaces, but nothing they do moves the player. Leaning
  // works up to `wiggle` metres, and then the seat holds them back.
  updateSeated(dt, anchor) {
    this.rigQuat.setFromAxisAngle(UP, this.yaw);
    const lean = sub(this.head(), anchor), over = lean.length() - this.wiggle;
    if (over > 0) this.position.addScaledVector(lean.normalize(), -over);
    for (const [local, last, touch] of [[this.leftLocal, this.lastLeft, 'wasLeftTouching'], [this.rightLocal, this.lastRight, 'wasRightTouching']]) {
      const now = this.currentHand(local);
      const hit = this.iterativeCast(last, this.minimumRaycastDistance, sub(now, last), this.defaultPrecision, this.end, false);
      last.copy(hit ? this.end : now);
      this[touch] = hit;
      if (hit && last.distanceTo(now) > 0.35) { last.copy(now); this[touch] = false; } // never leave a hand behind
    }
    this.lastHead.copy(this.head());
    this.lastPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.velocityAverage.set(0, 0, 0);
    for (const v of this.velocityHistory) v.set(0, 0, 0);
  }

  // Body physics only. Used by the keyboard mode, where there are no tracked hands to push with.
  updateBodyOnly(dt) {
    if (!(dt > 0)) return;
    this.rigQuat.setFromAxisAngle(UP, this.yaw);
    this.stepBody(dt);
    this.lastHead.copy(this.head());
    this.lastLeft.copy(this.currentHand(this.leftLocal));
    this.lastRight.copy(this.currentHand(this.rightLocal));
    this.storeVelocities(dt);
    this.wasLeftTouching = this.wasRightTouching = false;
  }

  isStuck(local, last) {
    const current = this.currentHand(local);
    if (sub(current, last).length() <= this.unStickDistance) return false;
    const head = this.head(), way = sub(current, head);
    return !this.world.sphereCast(head, this.minimumRaycastDistance * this.defaultPrecision, way,
      way.length() - this.minimumRaycastDistance, this.hit);
  }

  iterativeCast(start, radius, movement, precision, end, singleHand) {
    const hit = this.hit;
    if (this.collisionCast(start, radius * precision, movement, precision, end, hit)) {
      this.lastHitBox = hit.box;
      // slide a little along the surface
      const first = tmp().copy(end);
      const slip = hit.box.slip ?? (singleHand ? 0.001 : this.defaultSlideFactor);
      const target = add(start, movement);
      const along = sub(target, first).projectOnPlane(hit.normal).multiplyScalar(slip);
      if (this.collisionCast(first, radius, along, precision * precision, end, hit)) return true;
      const slid = add(along, first);
      if (this.collisionCast(slid, radius, sub(target, slid), precision * precision * precision, end, hit)) return true;
      end.copy(first); // the slide went around a corner, so do not slide
      return true;
    }
    // smaller cast, for when the first one started out touching the surface
    const len = movement.length();
    const nudged = tmp().copy(movement);
    if (len > 1e-5) nudged.multiplyScalar((len + radius * precision * 0.34) / len); else nudged.set(0, 0, 0);
    if (this.collisionCast(start, radius * precision * 0.66, nudged, precision * 0.66, end, hit)) {
      this.lastHitBox = hit.box;
      end.copy(start);
      return true;
    }
    end.set(0, 0, 0);
    return false;
  }

  collisionCast(start, radius, movement, precision, final, hit) {
    const w = this.world, len = movement.length();
    const from = tmp().copy(start); // `final` may alias `start`
    if (w.sphereCast(from, radius * precision, movement, len + radius * (1 - precision), hit)) {
      final.copy(hit.point).addScaledVector(hit.normal, radius);
      const way = sub(final, from), wayLen = way.length();
      if (w.sphereCast(from, radius * precision * precision, way, wayLen + radius * (1 - precision * precision), this.inner)) {
        final.copy(from).addScaledVector(way.normalize(), Math.max(0, hit.distance - radius * (1 - precision * precision)));
        this.copyHit(hit);
      } else if (w.rayCast(from, way, wayLen + radius * precision * precision * 0.999, this.inner)) {
        final.copy(from);
        this.copyHit(hit);
      }
      return true;
    }
    if (w.rayCast(from, movement, len + radius * precision * 0.999, hit)) { final.copy(from); return true; }
    final.set(0, 0, 0);
    return false;
  }

  copyHit(hit) {
    hit.distance = this.inner.distance; hit.box = this.inner.box;
    hit.point.copy(this.inner.point); hit.normal.copy(this.inner.normal);
  }

  storeVelocities(dt) {
    this.velocityIndex = (this.velocityIndex + 1) % this.velocityHistorySize;
    const slot = this.velocityHistory[this.velocityIndex];
    const now = sub(this.position, this.lastPosition).multiplyScalar(1 / dt);
    this.velocityAverage.add(sub(now, slot).multiplyScalar(1 / this.velocityHistorySize));
    slot.copy(now);
    this.lastPosition.copy(this.position);
  }
}
