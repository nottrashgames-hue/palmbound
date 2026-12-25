// The pose packet: 29 floats, sent 30 times a second to every peer.
import { makePose } from './avatar.js';

export const POSE_FLOATS = 29;
const PARTS = ['head', 'headQuat', 'left', 'leftQuat', 'right', 'rightQuat'];

export function packPose(pose, time, out = new Float32Array(POSE_FLOATS)) {
  let i = 0;
  out[i++] = time;
  for (const k of PARTS) { pose[k].toArray(out, i); i += k.endsWith('Quat') ? 4 : 3; }
  for (const c of pose.curls) out[i++] = c;
  out[i] = (pose.leftTouch ? 1 : 0) | (pose.rightTouch ? 2 : 0) | (pose.gun === 'left' ? 4 : pose.gun === 'right' ? 8 : 0);
  return out;
}

// Returns null for anything malformed, so a bad packet can never reach the scene.
export function unpackPose(data) {
  let f;
  if (data instanceof ArrayBuffer) { if (data.byteLength !== POSE_FLOATS * 4) return null; f = new Float32Array(data); }
  else if (ArrayBuffer.isView(data)) {
    if (data.byteLength !== POSE_FLOATS * 4) return null;
    f = new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  } else return null;
  for (const v of f) if (!Number.isFinite(v) || Math.abs(v) > 1e7) return null;
  const pose = makePose();
  let i = 1;
  for (const k of PARTS) {
    pose[k].fromArray(f, i);
    if (k.endsWith('Quat')) { if (pose[k].length() < 0.1) return null; pose[k].normalize(); i += 4; } else i += 3;
  }
  for (const k of ['left', 'right']) if (pose[k].distanceTo(pose.head) > 1.8) pose[k].sub(pose.head).setLength(1.8).add(pose.head);
  pose.curls = pose.curls.map(() => Math.min(1, Math.max(0, f[i++])));
  pose.leftTouch = !!(f[i] & 1); pose.rightTouch = !!(f[i] & 2);
  pose.gun = f[i] & 4 ? 'left' : f[i] & 8 ? 'right' : null; // the hand holding the revolver
  return { time: f[0], pose };
}

export const cleanName = (s) => (typeof s === 'string' ? s.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16) : '') || 'Player';
export const cleanColor = (c) => (Number.isInteger(c) && c >= 0 && c <= 0xffffff ? c : 0x4fb0a5);

// Draws a remote player a fixed 100 ms behind, so uneven packet arrival does not show.
export class PoseBuffer {
  constructor(delay = 0.1, maxAhead = 0.15) { this.delay = delay; this.maxAhead = maxAhead; this.items = []; this.offsets = []; this.out = makePose(); }
  push(time, pose, now) {
    const last = this.items.at(-1);
    if (last && time <= last.time) { if (last.time - time < 2) return; this.items = []; this.offsets = []; } // the sender restarted
    this.items.push({ time, pose });
    if (this.items.length > 40) this.items.shift();
    this.offsets.push({ at: now, v: now - time });
    while (this.offsets.length > 1 && now - this.offsets[0].at > 2) this.offsets.shift();
  }
  get latest() { return this.items.at(-1)?.pose ?? null; }
  sample(now) {
    const it = this.items;
    if (!it.length) return null;
    let offset = Infinity;
    for (const o of this.offsets) if (o.v < offset) offset = o.v;
    const t = Math.min(now - offset - this.delay, it.at(-1).time + this.maxAhead);
    let b = it.findIndex((x) => x.time >= t);
    if (b === 0 || it.length === 1) return this.blend(it[0].pose, it[0].pose, 0);
    if (b < 0) b = it.length - 1;
    const p = it[b - 1], n = it[b];
    return this.blend(p.pose, n.pose, (t - p.time) / (n.time - p.time));
  }
  blend(a, b, k) {
    const o = this.out, kq = Math.min(1, k);
    for (const key of ['head', 'left', 'right']) {
      if (a[key].distanceToSquared(b[key]) > 9) o[key].copy(b[key]); else o[key].lerpVectors(a[key], b[key], k); // a respawn is a cut
      o[`${key}Quat`].slerpQuaternions(a[`${key}Quat`], b[`${key}Quat`], kq);
    }
    for (let i = 0; i < 6; i++) o.curls[i] = a.curls[i] + (b.curls[i] - a.curls[i]) * kq;
    o.leftTouch = b.leftTouch; o.rightTouch = b.rightTouch; o.gun = b.gun;
    return o;
  }
}
