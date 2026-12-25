import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { Box, World } from '../../src/physics.js';
import { Locomotion, OFFICIAL, REST_HEAD_HEIGHT } from '../../src/locomotion.js';

const DT = 1 / 72;
const floor = () => new Box({ pos: [0, -0.5, 0], size: [200, 1, 200] });
function player(boxes = [floor()], realHead = 1.6) {
  const p = new Locomotion(new World(boxes));
  p.headLocal.set(0, realHead, 0);
  p.leftLocal.set(-0.25, realHead - 0.2, -0.2);
  p.rightLocal.set(0.25, realHead - 0.2, -0.2);
  p.teleport(0, 0, 0, 0);
  return p;
}
const run = (p, s, f = () => {}) => { for (let i = 0; i < Math.round(s / DT); i++) { f(i * DT, i); p.update(DT); } };

test('constants match Player.cs defaults', () => {
  const src = readFileSync(new URL('../../third_party/GorillaLocomotion/Player.cs', import.meta.url), 'utf8');
  for (const k of ['maxArmLength', 'unStickDistance', 'minimumRaycastDistance', 'defaultSlideFactor', 'defaultPrecision']) {
    assert.equal(OFFICIAL[k], Number(src.match(new RegExp(`${k} = ([\\d.]+)f`))[1]), k);
  }
});

test('head rests 0.49 m above ground for a child, an adult and a seated player', () => {
  assert.ok(Math.abs(REST_HEAD_HEIGHT - 0.49) < 1e-9);
  for (const real of [0.7, 1.1, 1.6, 1.95]) {
    const p = player(undefined, real);
    run(p, 1);
    assert.ok(Math.abs(p.head().y - 0.49) < 0.01, `real height ${real}: head at ${p.head().y}`);
  }
});

test('a hand 0.44 m below the head touches the ground, and 0.42 m does not', () => {
  for (const [drop, touches] of [[0.42, false], [0.45, true]]) {
    const p = player();
    run(p, 0.5);
    run(p, 0.5, () => p.leftLocal.set(-0.25, 1.6 - drop, -0.2));
    assert.equal(p.wasLeftTouching, touches, `hand ${drop} m below the head`);
  }
});

test('pushing down on the ground lifts the player', () => {
  const p = player();
  run(p, 0.5);
  run(p, 1.5, (t) => { const y = 1.6 - 0.4 - Math.min(0.5, t); p.leftLocal.y = y; p.rightLocal.y = y; });
  assert.ok(p.wasLeftTouching && p.wasRightTouching);
  assert.ok(Math.abs(p.head().y - 0.95) < 0.05, `head at ${p.head().y}`);
});

test('dragging the hands back moves the player forward by the same distance', () => {
  const p = player();
  run(p, 0.5);
  run(p, 0.3, (t) => { p.leftLocal.y = p.rightLocal.y = 1.6 - Math.min(0.55, 0.3 + t * 2); });
  const z = p.head().z;
  run(p, 0.5, (t) => { p.leftLocal.z = p.rightLocal.z = -0.2 + t * 0.6; });
  assert.ok(Math.abs(p.head().z - z + 0.3) < 0.03, `moved ${p.head().z - z}`);
});

test('a hard swing jumps, and never faster than the official 6.5 m/s cap', () => {
  const p = player();
  run(p, 0.5);
  run(p, 0.2, () => { p.leftLocal.y = p.rightLocal.y = 1.6 - 0.46; });
  let launch = 0, apex = 0;
  run(p, 0.08, (t) => { p.leftLocal.y = p.rightLocal.y = 1.6 - 0.46 - t * 12; launch = Math.max(launch, p.velocity.length()); });
  run(p, 1.2, () => { p.leftLocal.y = p.rightLocal.y = 1.6; launch = Math.max(launch, p.velocity.length()); apex = Math.max(apex, p.head().y); });
  assert.ok(launch > 3 && launch <= 6.5 + 1e-6, `launch ${launch}`);
  assert.ok(apex > 1.2, `apex ${apex}`);
});

test('arms are clamped to 1.5 m from the head', () => {
  const p = player();
  run(p, 0.2, () => p.rightLocal.set(3, 1.6, 0));
  assert.ok(Math.abs(p.lastRight.distanceTo(p.head()) - 1.5) < 1e-6);
});

test('hands climb between two walls and never pass through them, at 72 Hz and at 30 Hz', () => {
  for (const dt of [1 / 72, 1 / 30]) {
    const side = (x) => new Box({ pos: [x, 10, 0], size: [0.6, 20, 4] }); // inner faces at x = +-0.5
    const p = player([floor(), side(-0.8), side(0.8)]);
    for (let i = 0; i * dt < 5; i++) {
      const t = (i * dt) % 0.5, pull = t < 0.35;
      const y = 1.6 + (pull ? 0.35 - 2 * t : -0.35 + ((t - 0.35) / 0.15) * 0.7), x = pull ? 0.52 : 0.3;
      p.leftLocal.set(-x, y, -0.1); p.rightLocal.set(x, y, -0.1);
      p.update(dt);
      for (const h of [p.lastLeft, p.lastRight, p.head()]) assert.ok(Math.abs(h.x) < 0.5, `went through a wall: ${h.x}`);
    }
    assert.ok(p.head().y > 3, `climbed only to ${p.head().y} at ${Math.round(1 / dt)} Hz`);
  }
});

test('no tunnelling when dropped from 40 m onto a thin plate', () => {
  const p = player([new Box({ pos: [0, 0, 0], size: [4, 0.1, 4] })]);
  p.teleport(0, 40, 0);
  for (let i = 0; i < 400; i++) p.update(1 / 30);
  assert.ok(Math.abs(p.head().y - 0.54) < 0.02, `ended at ${p.head().y}`);
});

test('turning pivots around the head', () => {
  const p = player();
  p.headLocal.set(0.4, 1.6, 0.3);
  p.update(DT);
  const a = p.head(new Vector3());
  p.turn(1);
  assert.ok(p.head(new Vector3()).distanceTo(a) < 1e-9);
});
