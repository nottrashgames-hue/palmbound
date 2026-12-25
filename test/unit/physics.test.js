import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { Box, World, makeHit } from '../../src/physics.js';

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const range = (a, b) => a + (b - a) * rnd();
const gap = (b, p) => {
  const l = p.clone().sub(b.center).applyQuaternion(b.inv);
  return new Vector3(Math.max(0, Math.abs(l.x) - b.half.x), Math.max(0, Math.abs(l.y) - b.half.y), Math.max(0, Math.abs(l.z) - b.half.z)).length();
};

test('sphereCast matches an independent sphere-marching reference on 20000 random casts', () => {
  let hits = 0;
  for (let i = 0; i < 20000; i++) {
    const q = new Quaternion(range(-1, 1), range(-1, 1), range(-1, 1), range(-1, 1)).normalize();
    const b = new Box({ pos: [range(-1, 1), range(-1, 1), range(-1, 1)], size: [range(.2, 2), range(.2, 2), range(.2, 2)], rot: q.toArray() });
    const from = new Vector3(range(-4, 4), range(-4, 4), range(-4, 4));
    const aim = new Vector3(range(-1.5, 1.5), range(-1.5, 1.5), range(-1.5, 1.5)).add(b.center);
    const dir = aim.sub(from).normalize();
    const r = range(0.02, 0.3), max = 6, hit = makeHit();
    const got = new World([b]).sphereCast(from, r, dir, max, hit);
    if (gap(b, from) <= r) { assert.equal(got, false); continue; }
    let t = 0, want = null, nearest = Infinity;
    for (let k = 0; k < 4000 && t <= max; k++) {
      const g = gap(b, from.clone().addScaledVector(dir, t)) - r;
      nearest = Math.min(nearest, g);
      if (g < 1e-7) { want = t; break; }
      t += g;
    }
    if (want === null && nearest < 1e-4) continue; // grazing: the reference cannot decide
    assert.equal(got, want !== null, `cast ${i}`);
    if (got) {
      hits++;
      assert.ok(Math.abs(hit.distance - want) < 2e-3, `distance ${hit.distance} vs ${want}`);
      const c = from.clone().addScaledVector(dir, hit.distance);
      assert.ok(hit.point.clone().addScaledVector(hit.normal, r).distanceTo(c) < 1e-6);
    }
  }
  assert.ok(hits > 1000, `only ${hits} hits`);
});

test('casts ignore overlapped boxes and zero directions, as Unity does', () => {
  const w = new World([new Box({ pos: [0, -0.5, 0], size: [10, 1, 10] })]);
  const hit = makeHit();
  assert.equal(w.sphereCast(new Vector3(0, 0.04, 0), 0.05, new Vector3(0, -1, 0), 1, hit), false);
  assert.equal(w.sphereCast(new Vector3(0, 1, 0), 0.05, new Vector3(0, 0, 0), 1, hit), false);
  assert.equal(w.rayCast(new Vector3(0, 1, 0), new Vector3(0, -2, 0), 2, hit), true);
  assert.ok(Math.abs(hit.distance - 1) < 1e-9 && hit.normal.y === 1);
});
