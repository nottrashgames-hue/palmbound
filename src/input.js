// Turns a headset and controllers, or a mouse and keyboard, into the same tracked poses.
import { Euler, Quaternion, Vector3 } from 'three';

const near = (cur, to, dt, rate = 18) => cur + (to - cur) * Math.min(1, dt * rate);

export class XRInput {
  constructor(loco, pose, options) {
    Object.assign(this, { loco, pose, options });
    this.aim = { left: new Quaternion(), right: new Quaternion() }; this.grip = { left: 0, right: 0 }; this.trigger = { left: 0, right: 0 };
    this.snapReady = true; this.muteWas = false; this.pads = {};
  }

  // Returns true when head and hands are tracked this frame.
  read(frame, space, dt) {
    const view = frame.getViewerPose(space);
    if (!view) return false;
    const { loco, pose } = this;
    loco.headLocal.copy(view.transform.position);
    loco.headQuatLocal.copy(view.transform.orientation);
    let mute = false;
    for (const src of frame.session.inputSources) {
      if (src.handedness !== 'left' && src.handedness !== 'right') continue;
      const left = src.handedness === 'left', at = left ? 0 : 3;
      const grip = src.gripSpace && frame.getPose(src.gripSpace, space);
      if (grip) {
        (left ? loco.leftLocal : loco.rightLocal).copy(grip.transform.position);
        this[left ? 'leftQuat' : 'rightQuat'] = new Quaternion().copy(grip.transform.orientation);
      }
      const ray = frame.getPose(src.targetRaySpace, space);
      if (ray) this.aim[src.handedness].copy(ray.transform.orientation);
      const pad = src.gamepad;
      if (!pad) continue;
      this.pads[src.handedness] = pad;
      const b = pad.buttons, v = (i) => b[i]?.value ?? 0;
      this.trigger[src.handedness] = v(0); this.grip[src.handedness] = v(1);
      const thumb = [3, 4, 5].some((i) => b[i]?.touched) ? 1 : 0.1; // resting on the stick or a button
      pose.curls[at] = near(pose.curls[at], thumb, dt);
      pose.curls[at + 1] = near(pose.curls[at + 1], Math.max(v(0), b[0]?.touched ? 0.25 : 0.05), dt);
      pose.curls[at + 2] = near(pose.curls[at + 2], Math.max(v(1), 0.05), dt);
      if (left) mute = !!b[4]?.pressed; // X
      else this.turn(pad.axes[2] ?? pad.axes[0] ?? 0, dt);
    }
    if (mute && !this.muteWas) this.options.onMute();
    this.muteWas = mute;
    return true;
  }
  turn(x, dt) {
    if (this.options.smoothTurn()) { if (Math.abs(x) > 0.2) this.loco.turn(-x * 2.4 * dt); return; }
    if (Math.abs(x) > 0.7 && this.snapReady) { this.loco.turn(-Math.sign(x) * Math.PI / 4); this.snapReady = false; }
    else if (Math.abs(x) < 0.4) this.snapReady = true;
  }
  buzz(hand, strength, ms) { this.pads[hand]?.hapticActuators?.[0]?.pulse?.(strength, ms)?.catch?.(() => {}); }
}

export class DesktopInput {
  constructor(loco, pose, canvas, options) {
    Object.assign(this, { loco, pose, canvas, options });
    this.pitch = 0; this.keys = new Set(); this.reach = 0; this.reaching = false; this.leftQuat = new Quaternion(); this.rightQuat = new Quaternion(); this.active = false;
    this.gun = false; this.fire = false; this.atSelf = false; // set by the game while it is your turn
    canvas.addEventListener('mousedown', () => {
      if (!this.active) return;
      if (document.pointerLockElement !== canvas) canvas.requestPointerLock?.()?.catch?.(() => {}); else if (this.gun) this.fire = true; else this.reaching = true;
    });
    addEventListener('mouseup', () => { this.reaching = false; });
    addEventListener('mousemove', (e) => {
      if (!this.active || document.pointerLockElement !== canvas) return;
      loco.turn(-e.movementX * 0.0025);
      this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch - e.movementY * 0.0025));
    });
    addEventListener('keydown', (e) => {
      if (!this.active || e.target.tagName === 'INPUT') return;
      if (e.code === 'KeyF' && !e.repeat) this.atSelf = !this.atSelf;
      if (e.code === 'KeyM' && !e.repeat) options.onMute();
      if (e.code === 'Space') e.preventDefault();
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }
  read(dt, time) {
    const { loco, keys } = this, k = (...c) => c.some((x) => keys.has(x));
    loco.headLocal.set(0, 1.6, 0);
    loco.headQuatLocal.setFromEuler(new Euler(this.pitch, 0, 0));
    const wish = new Vector3((k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0), 0, (k('KeyS', 'ArrowDown') ? 1 : 0) - (k('KeyW', 'ArrowUp') ? 1 : 0));
    const moving = wish.lengthSq() > 0;
    if (moving) wish.normalize().multiplyScalar(4.5).applyAxisAngle(new Vector3(0, 1, 0), loco.yaw);
    const grip = Math.min(1, dt * (loco.grounded ? 12 : 3));
    loco.velocity.x += (wish.x - loco.velocity.x) * grip; loco.velocity.z += (wish.z - loco.velocity.z) * grip;
    if (k('Space') && loco.grounded) loco.velocity.y = 5.6;
    this.reach = near(this.reach, this.reaching ? 1 : 0, dt, 14);
    const swing = moving && loco.grounded ? Math.sin(time * 9) * 0.22 : 0;
    const look = new Vector3(0.12, -0.05, -0.75).applyQuaternion(loco.headQuatLocal);
    loco.leftLocal.set(-0.3, 1.24, -0.3 + swing);
    loco.rightLocal.set(0.3, 1.24, -0.3 - swing).lerp(look.add(loco.headLocal), this.reach);
    // fingers forward and palms down: +X grip points up (right) or down (left)
    this.rightQuat.setFromEuler(new Euler(Math.PI / 2, 0, 0)).premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2));
    this.leftQuat.setFromEuler(new Euler(Math.PI / 2, 0, 0)).premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2));
    if (this.gun) { // held up where you look, or turned around to face you
      const aim = loco.headQuatLocal.clone();
      const at = this.atSelf ? new Vector3(0.05, -0.16, -0.5) : new Vector3(0.17, -0.2, -0.42);
      loco.rightLocal.copy(at.applyQuaternion(aim).add(loco.headLocal));
      if (this.atSelf) aim.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI)).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.2));
      else { // the barrel sits below and right of the eye, so turn it in to meet the crosshair across the table
        const muzzle = new Vector3(0.17, -0.13, -0.6), dir = new Vector3(0, 0, -4).sub(muzzle).normalize();
        aim.multiply(new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), dir));
      }
      this.gunAim = aim;
    }
    for (let i = 0; i < 6; i++) this.pose.curls[i] = 0.25;
  }
}
