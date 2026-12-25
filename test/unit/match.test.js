import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { World } from '../../src/physics.js';
import { buildLevel, SPAWNS, ROOM } from '../../src/level.js';
import { Locomotion } from '../../src/locomotion.js';
import { Ragdoll } from '../../src/ragdoll.js';
import { RouletteHost, RULES, electHost, sanitizeState } from '../../src/rules.js';

const LIVE = 0, BLANK = 0.999;
function match(ids) {
  const luck = { next: 0 }, h = new RouletteHost(undefined, () => luck.next);
  h.tick(0.01, ids); h.tick(RULES.countdown, ids);
  const ready = () => h.tick(RULES.pause, ids);
  ready();
  const shoot = (from, to, v) => { luck.next = v; const ok = h.claim(from, to, h.state.last.n); if (ok) ready(); return ok; };
  return { h, s: h.state, shoot, ready };
}

test('a 20 second timer starts with two players, and not with one', () => {
  const h = new RouletteHost();
  h.tick(5, ['a']); assert.equal(h.state.phase, 'free');
  h.tick(0.01, ['a', 'b']); assert.equal(h.state.phase, 'countdown'); assert.equal(h.state.left, 20);
  h.tick(19.9, ['a', 'b']); assert.equal(h.state.phase, 'countdown');
  h.tick(0.2, ['a', 'b']); assert.equal(h.state.phase, 'play');
  h.tick(0.1, ['a']); assert.equal(h.state.phase, 'results');
  const g = new RouletteHost();
  g.tick(0.01, ['a', 'b']); g.tick(5, ['a']); assert.equal(g.state.phase, 'free', 'timer stops when someone leaves');
});

test('everyone gets their own chair, for 2 to 8 players', () => {
  for (let n = 2; n <= 8; n++) assert.equal(new Set(Object.values(match(Array.from({ length: n }, (_, i) => `p${i}`)).s.seats)).size, n);
});

test('a blank at someone else forces a shot at yourself, then the turn passes', () => {
  const { s, shoot } = match(['a', 'b', 'c']);
  assert.equal(s.turn, 'a');
  assert.equal(shoot('b', 'a', BLANK), false, 'not their turn');
  assert.equal(shoot('a', 'zz', BLANK), false, 'nobody by that name');
  assert.equal(shoot('a', 'b', BLANK), true);
  assert.equal(s.turn, 'a'); assert.equal(s.mustSelf, true); assert.equal(s.fired, 1);
  assert.equal(shoot('a', 'c', LIVE), false, 'must shoot themself now');
  assert.equal(shoot('a', 'a', BLANK), true);
  assert.equal(s.turn, 'b'); assert.equal(s.mustSelf, false); assert.equal(s.fired, 2);
  assert.equal(shoot('b', 'b', BLANK), true); assert.equal(s.turn, 'c');
});

test('a live round kills, reloads, and the last one alive wins; then it repeats', () => {
  const { h, s, shoot } = match(['a', 'b', 'c']);
  shoot('a', 'b', LIVE);
  assert.deepEqual(s.alive, ['a', 'c']); assert.equal(s.fired, 0); assert.equal(s.turn, 'c');
  shoot('c', 'c', LIVE);
  assert.equal(s.phase, 'results'); assert.equal(s.winner, 'a');
  h.tick(RULES.results, ['a', 'b', 'c']); assert.equal(s.phase, 'countdown'); assert.equal(s.left, 20);
  h.tick(20, ['a', 'b', 'c']); assert.equal(s.phase, 'play'); assert.equal(s.alive.length, 3); assert.equal(s.match, 2);
});

test('the round is equally likely in each of the six chambers and always fires by the sixth', () => {
  const at = Array(6).fill(0);
  for (let i = 0; i < 60000; i++) {
    const h = new RouletteHost(); h.tick(0.01, ['a', 'b', 'c']); h.tick(20, ['a', 'b', 'c']);
    for (let k = 0; ; k++) { assert.ok(k < 6); h.fire(h.state.turn, h.state.turn); if (h.state.last.live) { at[k]++; break; } }
  }
  for (const n of at) assert.ok(Math.abs(n / 60000 - 1 / 6) < 0.01, at.join(' '));
});

test('double shots, slow players and leavers never jam a match', () => {
  const { h, s } = match(['a', 'b', 'c']);
  h.random = () => BLANK;
  assert.equal(h.claim('a', 'b', 0), true); assert.equal(h.claim('a', 'a', 0), false, 'same trigger pull twice');
  h.tick(RULES.pause, ['a', 'b', 'c']); h.tick(RULES.turn, ['a', 'b', 'c']);
  assert.deepEqual([s.last.from, s.last.to, s.turn], ['a', 'a', 'b'], 'out of time fires at yourself');
  h.tick(0.1, ['a', 'c']); assert.equal(s.turn, 'c'); assert.equal(s.phase, 'play');
});

test('hosting and bad state', () => {
  const old = { id: 'z', joinedAt: 1 }, a = { id: 'a', joinedAt: 5 }, b = { id: 'b', joinedAt: 5 };
  assert.equal(electHost([b, a, old]), 'z'); assert.equal(electHost([b, a]), 'a'); assert.equal(electHost([a, b]), 'a');
  assert.equal(sanitizeState({ phase: 'x' }), null);
  assert.equal(sanitizeState({ phase: 'play', alive: ['a'], seats: {}, turn: 'a' }), null);
  const { s } = match(['a', 'b']);
  assert.deepEqual(sanitizeState(JSON.parse(JSON.stringify(s))), s);
});

test('a seated player hovers in place: arms cannot move them, leaning can, up to the limit', () => {
  const p = new Locomotion(new World(buildLevel())), [x, , z] = SPAWNS[2], anchor = new Vector3(x, 1.02, z);
  p.sit(anchor, 0);
  for (let i = 0; i < 300; i++) { // thrash both hands through the table and floor
    p.leftLocal.set(-0.3, 1.2 + Math.sin(i * 0.5) * 0.8, -0.5); p.rightLocal.set(0.3, 1.2 - Math.sin(i * 0.4) * 0.8, -0.5);
    p.updateSeated(1 / 72, anchor);
    assert.ok(p.head().distanceTo(anchor) < 1e-6, 'arms moved the player');
  }
  p.headLocal.x += 0.2; p.updateSeated(1 / 72, anchor);
  assert.ok(Math.abs(p.head().distanceTo(anchor) - 0.2) < 1e-6);
  p.headLocal.x += 2; p.updateSeated(1 / 72, anchor);
  assert.ok(Math.abs(p.head().distanceTo(anchor) - p.wiggle) < 1e-6);
});

test('ragdolls fall from every chair, hold together, stay in the room and come to rest', () => {
  const world = new World(buildLevel());
  for (const [i, [x, , z]] of SPAWNS.entries()) for (const force of [2, 5]) {
    const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(x, z)), at = (a, b, c) => new Vector3(a, b, c).applyQuaternion(yaw).add(new Vector3(x, 1.02, z));
    const push = new Vector3(Math.sin(i * 2.1 + force), 0.2, Math.cos(i * 2.1 + force)).multiplyScalar(force);
    const r = new Ragdoll(world, { head: at(0, 0, 0), body: at(0, -0.3, 0.1), bodyQuat: yaw, elbows: [at(-0.4, -0.35, 0), at(0.4, -0.35, 0)], hands: [at(-0.3, -0.25, -0.35), at(0.3, -0.25, -0.35)] }, push);
    for (let k = 0; k < 72 * 12.5 && !r.asleep; k++) r.update(1 / 72);
    assert.ok(r.asleep);
    for (const o of r.points) assert.ok(o.p.toArray().every(Number.isFinite) && o.p.y > -0.02 && Math.abs(o.p.x) < ROOM.half && Math.abs(o.p.z) < ROOM.half, `chair ${i}: ${o.p.toArray()}`);
    const onTable = Math.hypot(r.at(r.head).x, r.at(r.head).z) < 1.75; // slumped over the table is fine
    assert.ok(r.at(r.head).y < (onTable ? 0.94 : 0.84), `chair ${i}, push ${force}: head still at ${r.at(r.head).y.toFixed(2)}`);
    for (const [a, b] of [[r.shoulders[0], r.elbows[0]], [r.elbows[1], r.hands[1]]]) assert.ok(Math.abs(r.at(a).distanceTo(r.at(b)) - 0.32) < 0.04, 'arm came apart');
    assert.ok(Math.abs(r.at(r.head).distanceTo(r.body) - 0.3) < 0.1, `neck ${r.at(r.head).distanceTo(r.body)}`);
  }
});
