import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { solveElbow } from '../../src/avatar.js';
import { buildLevel, SPAWNS, TABLE } from '../../src/level.js';
import { World, makeHit } from '../../src/physics.js';
import { Locomotion } from '../../src/locomotion.js';

test('elbow keeps both arm halves connected, near, far and fully stretched', () => {
  const s = new Vector3(0, 1, 0);
  for (const h of [[0.1, 0.9, 0], [0.3, 0.6, -0.3], [0, 0.36, 0], [0, 1, -1.4]]) {
    const hand = new Vector3(...h), e = solveElbow(s, hand, new Vector3(1, -0.3, 0.7), 0.32, 0.32, new Vector3());
    assert.ok(Math.abs(e.distanceTo(s) - e.distanceTo(hand)) < 1e-6, `uneven at ${h}`);
    assert.ok(e.toArray().every(Number.isFinite));
  }
});

test('every player starts sitting on a chair, facing the table', () => {
  const world = new World(buildLevel());
  for (const [x, y, z] of SPAWNS) {
    const p = new Locomotion(world);
    p.teleport(x, y, z);
    assert.equal(world.overlap(p.bodyCenter(), 0.15, 0.1, p.contact), false, `spawn ${x},${z} is inside something`);
    for (let i = 0; i < 72; i++) p.update(1 / 72);
    assert.ok(Math.abs(p.head().y - y - 0.49) < 0.02, `spawn ${x},${z}: head at ${p.head().y}`);
  }
});

test('the table is round to the touch, can be stood on, and has room underneath', () => {
  const world = new World(buildLevel()), hit = makeHit();
  for (let i = 0; i < 97; i++) {
    const a = (i / 97) * Math.PI * 2, d = new Vector3(-Math.sin(a), 0, -Math.cos(a));
    const from = d.clone().multiplyScalar(-1.8).setY(TABLE.height - 0.03);
    assert.ok(world.rayCast(from, d, 3, hit));
    assert.ok(Math.abs(1.8 - hit.distance - TABLE.radius) < 0.01, `edge at ${1.8 - hit.distance} m`);
  }
  const p = new Locomotion(world);
  for (const [x, ground] of [[0.4, TABLE.height], [0.9, 0]]) { // on the table, then under it
    p.teleport(x, ground, 0);
    for (let i = 0; i < 72; i++) p.update(1 / 72);
    assert.ok(Math.abs(p.head().y - ground - 0.49) < 0.02 && Math.abs(p.head().x - x) < 0.02, `head at ${p.head().toArray()}`);
  }
});
