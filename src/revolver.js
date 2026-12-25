// A double-action service revolver, modelled part by part in millimetres and not based on any one make.
// Side view: +x is towards the muzzle and +y is up, with the bore on y = 0. The finished group has its
// barrel along -Z, up along +Y, and its origin where the palm holds the grip.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const SCALE = 0.00115, GRIP = [-34, -60], AXIS_Y = -11.5, MUZZLE_X = 148;
export const MUZZLE = new THREE.Vector3(0, -GRIP[1] * SCALE, -(MUZZLE_X - GRIP[0]) * SCALE);
// Gun space to the avatar's hand space: the barrel follows the fingers (-Y) and up is the thumb side (-Z).
const IN_HAND = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
// An aiming pose (-Z forward, +Y up) to the hand orientation that holds the gun that way.
export const AIM_TO_HAND = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

const flat = (g) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal'].includes(k)) n.deleteAttribute(k); return n; };
const shape = (pts, smooth) => {
  const s = new THREE.Shape(), v = pts.map(([x, y]) => new THREE.Vector2(x, y));
  if (smooth) s.setFromPoints(new THREE.CatmullRomCurve3(v.map((p) => new THREE.Vector3(p.x, p.y, 0)), true, 'centripetal').getPoints(pts.length * 6).map((p) => new THREE.Vector2(p.x, p.y)));
  else s.setFromPoints(v);
  return s;
};
const plate = (s, width, bevel = 0.8, x = 0) => flat(new THREE.ExtrudeGeometry(s, { depth: width - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 20 }).translate(0, 0, x - (width / 2 - bevel)));
const block = (x0, x1, y0, y1, w, z = 0) => flat(new THREE.BoxGeometry(x1 - x0, y1 - y0, w).translate((x0 + x1) / 2, (y0 + y1) / 2, z));
const turned = (profile, y) => flat(new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(r, x)), 36).rotateZ(-Math.PI / 2).translate(0, y, 0)); // lathe axis onto +x
const screw = (x, y, z, r = 2.4) => flat(new THREE.CylinderGeometry(r, r, 1.4, 16).rotateX(Math.PI / 2).translate(x, y, z));

function cylinderParts() {
  const holes = (s) => { for (let i = 0; i < 6; i++) { const a = Math.PI / 2 + (i * Math.PI) / 3; s.holes.push(new THREE.Path().absarc(Math.cos(a) * 11.5, Math.sin(a) * 11.5, 4.7, 0, Math.PI * 2, true)); } return s; };
  const outline = (depth) => {
    const pts = [];
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * Math.PI * 2, off = Math.abs((((a - Math.PI / 2 - Math.PI / 6) % (Math.PI / 3)) + Math.PI / 3 + Math.PI / 6) % (Math.PI / 3) - Math.PI / 6); // from the nearest flute
      const r = 18.5 - depth * Math.max(0, 1 - (off / 0.24) ** 2);
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    return shape(pts);
  };
  const along = (s, x0, x1, bevel) => flat(new THREE.ExtrudeGeometry(s, { depth: x1 - x0 - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 14 }).rotateY(Math.PI / 2).translate(x0 + bevel, 0, 0));
  const notches = Array.from({ length: 6 }, (_, i) => flat(new THREE.BoxGeometry(5, 0.6, 3).translate(5, 18.5, 0).rotateX((i * Math.PI) / 3 + 0.3)));
  // the chambers are blocked part way in, so nobody can peek at where the round is
  const plugs = Array.from({ length: 6 }, (_, i) => flat(new THREE.CylinderGeometry(4.75, 4.75, 1, 16).rotateZ(Math.PI / 2).translate(24, Math.sin(Math.PI / 2 + (i * Math.PI) / 3) * 11.5, Math.cos(Math.PI / 2 + (i * Math.PI) / 3) * 11.5)));
  return { steel: [along(holes(outline(0)), 0, 13, 0), along(holes(outline(3.2)), 13, 40, 0.8)], dark: [...notches, ...plugs] };
}

export class Revolver {
  constructor(renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    const mat = (color, metalness, roughness, envMapIntensity) => new THREE.MeshStandardMaterial({ color, metalness, roughness, envMap: env, envMapIntensity });
    const steel = mat(0x5d636c, 0.92, 0.3, 0.42), polished = mat(0x8a8f97, 0.95, 0.22, 0.45), wood = mat(0x43200f, 0, 0.5, 0.2), dark = mat(0x0b0c0e, 0.4, 0.7, 0.1);

    const frame = shape([[52, 13], [46, 14], [-5, 14], [-6, 3], [-13, -5], [-24, -14], [-31, -25], [-41, -50], [-57, -88], [-62, -104], [-40, -108], [-31, -86], [-20, -62], [-12, -44], [-6, -39], [38, -38], [50, -33], [53, -20]]);
    frame.holes.push(new THREE.Path([[-1, -30.5], [41, -30.5], [41, 8], [-1, 8]].map(([x, y]) => new THREE.Vector2(x, y))));
    const guard = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[39, -37], [38, -48], [31, -59], [17, -65], [2, -63], [-8, -54], [-12, -42]].map(([x, y]) => new THREE.Vector3(x, y, 0))), 40, 1.7, 10).scale(1, 1, 2.6);
    const gripPanel = shape([[-20, -24], [-31, -23], [-37, -34], [-43, -52], [-59, -88], [-66, -106], [-52, -113], [-36, -110], [-31, -90], [-20, -66], [-13, -50], [-14, -34]], true);
    const group = (parts, material) => new THREE.Mesh(mergeGeometries(parts), material);
    const body = new THREE.Group();
    body.add(group([
      plate(frame, 15, 1.2),
      turned([[4.6, 46], [8.6, 46], [8.4, 60], [7.6, MUZZLE_X - 1.5], [6.6, MUZZLE_X], [4.6, MUZZLE_X], [4.6, 100], [4.6, 46]], 0), // barrel, bored through
      turned([[0, -9], [16.5, -9], [18.6, -6], [18.6, -1.2], [0, -1.2]], AXIS_Y), // recoil shield
      plate(shape([[50, 6], [146, 6], [146, 10], [50, 10.5]]), 6, 0.5), // rib
      plate(shape([[52, -4], [106, -4], [103, -16.5], [56, -17.5]]), 9.5, 2), // ejector shroud
      flat(guard),
      block(-13, -4, 13.5, 15.5, 9), block(-12, -7, 15, 18, 3, 3), block(-12, -7, 15, 18, 3, -3), // rear sight with its notch
      plate(shape([[120, 9.5], [146, 9.5], [143, 17.5], [139, 17.5]]), 3.2, 0.4), // front sight ramp
      block(-20, -9, -19, -12, 3, -8.6), // cylinder latch
    ], steel));
    body.add(group([
      flat(new THREE.CylinderGeometry(2.6, 2.2, 9, 16).rotateZ(-Math.PI / 2).translate(109, AXIS_Y, 0)), // ejector rod
      screw(-16, -30, 7.6), screw(8, -34, 7.6), screw(33, -34.5, 7.6), screw(-44, -78, 14), screw(-44, -78, -14), screw(-27, -40, 14, 4), screw(-27, -40, -14, 4),
    ], polished));
    body.add(group([plate(gripPanel, 28, 5)], wood));
    body.add(group([flat(new THREE.CylinderGeometry(4.5, 4.5, 1, 20).rotateZ(Math.PI / 2).translate(100, 0, 0))], dark));

    this.cylinder = new THREE.Group(); this.cylinder.position.y = AXIS_Y;
    const c = cylinderParts();
    this.cylinder.add(group(c.steel, steel), group(c.dark, dark));
    const pivoted = (pts, width, px, py, material) => { const g = new THREE.Group(); g.position.set(px, py, 0); g.add(group([plate(shape(pts.map(([x, y]) => [x - px, y - py])), width, 0.7)], material)); return g; };
    this.hammer = pivoted([[-10, -22], [-9, -5], [-3, 0], [-3, 6], [-9, 9], [-18, 9], [-27, 13.5], [-33, 13], [-30, 9], [-20, 1], [-17, -8], [-20, -22]], 6.5, -15, -20, polished);
    this.trigger = pivoted([[11, -34], [20, -34], [19, -42], [15, -50], [9, -57], [7, -56], [10.5, -48], [12, -41]], 6, 16, -35, polished);
    body.add(this.cylinder, this.hammer, this.trigger);

    body.position.set(-GRIP[0], -GRIP[1], 0);
    const turn = new THREE.Group(); // side view to barrel along -Z
    turn.rotation.y = Math.PI / 2; turn.scale.setScalar(SCALE); turn.add(body);
    this.kickGroup = new THREE.Group(); this.kickGroup.add(turn);
    this.object = new THREE.Group(); this.object.add(this.kickGroup);
    this.object.traverse((o) => { o.frustumCulled = false; });
    this.spin = 0; this.spinTo = 0; this.kick = 0; this.fell = 0;
    this.goalPos = new THREE.Vector3(); this.goalQuat = new THREE.Quaternion();
  }

  // Held poses follow the hand exactly; anything else glides there.
  holdIn(pos, handQuat, side) {
    this.goalQuat.copy(handQuat).multiply(IN_HAND);
    this.goalPos.set(-side * 0.026, -0.05, 0.0).applyQuaternion(handQuat).add(pos); // against the palm
    this.object.position.copy(this.goalPos); this.object.quaternion.copy(this.goalQuat);
  }
  restAt(pos, quat, dt) {
    const k = 1 - Math.exp(-dt * 6);
    this.object.position.lerp(pos, k); this.object.quaternion.slerp(quat, k);
  }
  muzzle(out) { return out.copy(MUZZLE).applyQuaternion(this.object.quaternion).add(this.object.position); }
  direction(out) { return out.set(0, 0, -1).applyQuaternion(this.object.quaternion); }

  shot(live) { this.fell = 0.18; if (live) { this.kick = 1; this.spinTo += Math.PI * 6; } } // a live round is reloaded and the cylinder spun
  animate(dt, fired, pull) {
    const step = this.spinTo - (fired * Math.PI) / 3;
    this.spin += (step - this.spin) * (1 - Math.exp(-dt * 7));
    this.cylinder.rotation.x = this.spin;
    this.fell = Math.max(0, this.fell - dt);
    this.hammer.rotation.z = this.fell > 0 ? 0 : pull * 0.62;
    this.trigger.rotation.z = -pull * 0.3;
    this.kick *= Math.exp(-dt * 9);
    this.kickGroup.rotation.x = this.kick * 0.7;
    this.kickGroup.position.z = this.kick * 0.04;
  }
}
