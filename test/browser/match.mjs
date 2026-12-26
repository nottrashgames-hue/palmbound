// A VR player and a desktop player at the table: locked seat, picking up the revolver, aiming, firing.
import { fileURLToPath } from 'node:url';
import { browser, check, finish, player, serve, setDrawing, shot, until } from './util.mjs';
const iwer = fileURLToPath(new URL('../../node_modules/iwer/build/iwer.min.js', import.meta.url));
const s = await serve(4184), b = await browser();
try {
  const url = `${s.url}?debug&lan&room=TESTMATCH`;
  const vr = await player(b, url, 'Vee', async (p) => {
    await p.addInitScript({ path: iwer });
    await p.addInitScript(() => { const d = new IWER.XRDevice(IWER.metaQuest3); d.installRuntime({ forceInstall: true }); d.stereoEnabled = false; window.xrDevice = d; });
  });
  await until(vr, () => !document.querySelector('#vr').disabled);
  await vr.evaluate(() => {
    window.hands = (y, z = -0.3, x = 0.25) => { for (const h of ['left', 'right']) xrDevice.controllers[h].position.set(h === 'left' ? -x : x, y, z); };
    xrDevice.position.set(0, 1.7, 0); hands(1.4);
    window.frames = (n) => new Promise((r) => { const at = palmbound.stats.frames + n; const f = () => (palmbound.stats.frames >= at ? r() : setTimeout(f, 4)); f(); });
  });
  await vr.click('#vr');
  await until(vr, () => palmbound.renderer.xr.isPresenting && palmbound.net?.selfId);
  const pc = await player(b, url, 'Pat'); await setDrawing(pc, false); await pc.click('#desk');
  await until(vr, () => palmbound.net.state.phase === 'countdown' && palmbound.net.isHost, null, 25000);
  await vr.evaluate(() => { const n = palmbound.net; n.host.random = () => 0; n.state.left = 0.1; }); // first seat (the VR host) starts
  await until(vr, () => palmbound.seat); await until(pc, () => palmbound.seat);
  await vr.evaluate(() => { palmbound.net.host.random = () => 0.999; return frames(40); });
  const thrash = await vr.evaluate(async () => { let far = 0; for (let i = 0; i < 40; i++) { hands(1.2 + Math.sin(i) * 0.6); await frames(1); far = Math.max(far, palmbound.loco.head().distanceTo(palmbound.seat.anchor)); } hands(1.4); return far; });
  check('seated in VR, arms do not move you', thrash < 0.005, `${(thrash * 100).toFixed(2)} cm`);
  const lean = await vr.evaluate(async () => { const d = []; for (const x of [0.15, 1.5]) { xrDevice.position.set(x, 1.7, 0); await frames(4); d.push(palmbound.loco.head().distanceTo(palmbound.seat.anchor)); } xrDevice.position.set(0, 1.7, 0); await frames(4); palmbound.loco.sit(palmbound.seat.anchor, palmbound.loco.yaw); return d; });
  check('leaning works, up to a 30 cm limit', Math.abs(lean[0] - 0.15) < 0.01 && Math.abs(lean[1] - 0.3) < 0.01, lean.map((x) => x.toFixed(2)).join(', '));
  await vr.evaluate(() => { xrDevice.quaternion.set(-0.12, 0, 0, 0.993); hands(1.42, -0.35, 0.2); return frames(60); });
  await shot(vr, 'match-table.png');
  check('the revolver waits on the table', await vr.evaluate(() => palmbound.pose.gun === null && Math.abs(palmbound.gun.object.position.y - 0.8) < 0.06));

  // point the right controller at a world position, using the hand's own place in the rig
  await vr.evaluate(() => {
    const V = palmbound.pose.head.constructor, Q = palmbound.pose.headQuat.constructor;
    window.pointAt = async (get, tries = 6) => { for (let i = 0; i < tries; i++) { const m = palmbound.gun.muzzle(new V()), d = palmbound.gun.direction(new V()), want = get(V).sub(m).normalize(), inv = palmbound.loco.rigQuat.clone().invert(); d.applyQuaternion(inv); want.applyQuaternion(inv); const c = xrDevice.controllers.right, q = new Q().setFromUnitVectors(d, want).multiply(new Q(c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w)); c.quaternion.set(q.x, q.y, q.z, q.w); await frames(3); } };
    window.press = async (name, v) => { xrDevice.controllers.right.updateButtonValue(name, v); await frames(4); };
  });
  await vr.evaluate(async () => { xrDevice.controllers.right.position.set(0.14, 1.5, -0.42); await press('squeeze', 1); await pointAt(() => [...palmbound.drawn.values()][0].head.clone()); });
  const aim = await vr.evaluate(() => [palmbound.pose.gun, palmbound.target === [...palmbound.net.players.keys()][0]]);
  check('squeezing the grip picks it up, and pointing at a player targets them', aim[0] === 'right' && aim[1], aim.join(', '));
  await shot(vr, 'match-aim.png');
  // what the other person sees: the same hand, turned the same way, with the barrel on them
  const angles = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((s, x, i) => s + x * b[i], 0)))) * 180 / Math.PI;
  const mine = await vr.evaluate(async () => { await frames(20); return { q: palmbound.pose.rightQuat.toArray(), p: palmbound.pose.right.toArray() }; });
  await pc.waitForTimeout(400);
  const theirs = await pc.evaluate(() => { const V = palmbound.pose.head.constructor, r = [...palmbound.drawn.values()][0], m = palmbound.gun.muzzle(new V()), d = palmbound.gun.direction(new V()), to = palmbound.pose.head.clone().sub(m); return { q: r.rightQuat.toArray(), p: r.right.toArray(), miss: d.angleTo(to) * 180 / Math.PI }; });
  check('the person aimed at sees the hand turned the same way, with the barrel pointing at them', angles(mine.q, theirs.q) < 2 && theirs.miss < 6 && Math.hypot(...mine.p.map((x, i) => x - theirs.p[i])) < 0.02, `hand ${angles(mine.q, theirs.q).toFixed(1)} deg off, barrel ${theirs.miss.toFixed(1)} deg off`);
  await setDrawing(pc, true); await pc.evaluate(() => { document.querySelector('#hud').style.opacity = 0; }); await pc.waitForTimeout(500); await shot(pc, 'match-aimed-at.png'); await setDrawing(pc, false);
  await until(vr, () => palmbound.net.state.cooldown === 0);
  await vr.evaluate(() => press('trigger', 1));
  await until(pc, () => palmbound.net.state.mustSelf, null, 5000);
  check('the other player sees the gun in the hand and hears the blank', await pc.evaluate(() => [...palmbound.drawn.values()][0].gun === 'right' && palmbound.net.state.last.live === false));
  await vr.evaluate(() => press('trigger', 0));
  await until(vr, () => palmbound.net.state.cooldown === 0);
  await vr.evaluate(() => press('trigger', 1)); await vr.evaluate(() => press('trigger', 0));
  check('after a blank, the gun will not fire at anyone but yourself', await vr.evaluate(() => palmbound.net.state.last.n === 1));
  await vr.evaluate(async () => { xrDevice.controllers.right.position.set(0.32, 1.72, -0.12); await pointAt(() => palmbound.pose.head.clone(), 8); });
  check('turning the barrel to your own head targets you', await vr.evaluate(() => palmbound.target === palmbound.net.selfId));
  await vr.evaluate(() => press('trigger', 1));
  await until(vr, () => palmbound.net.state.last.n === 2 && palmbound.net.state.turn !== palmbound.net.selfId, null, 5000);
  check('surviving passes the turn on', true);
  await until(pc, () => palmbound.pose.gun === 'right' && palmbound.net.state.cooldown === 0);
  const back = await vr.evaluate(() => { const V = palmbound.pose.head.constructor, m = palmbound.gun.muzzle(new V()), d = palmbound.gun.direction(new V()); return [d.angleTo(palmbound.pose.head.clone().sub(m)) * 180 / Math.PI, d.toArray(), [...palmbound.drawn.values()][0].rightQuat.toArray()]; });
  const real = await pc.evaluate(() => [palmbound.gun.direction(new palmbound.pose.head.constructor()).toArray(), palmbound.pose.rightQuat.toArray()]);
  check('and a mouse player holding the gun looks right in VR', angles(back[2], real[1]) < 2 && Math.hypot(...back[1].map((x, i) => x - real[0][i])) < 0.05, `hand ${angles(back[2], real[1]).toFixed(1)} deg off`);
  await vr.evaluate(async () => { await press('trigger', 0); await press('squeeze', 0); hands(1.42, -0.35, 0.2); await frames(20); });
  await shot(vr, 'match-opponent.png');
  await vr.evaluate(() => { palmbound.net.host.random = () => 0; });
  await pc.evaluate(() => palmbound.net.shoot(palmbound.net.selfId));
  await until(vr, () => palmbound.net.state.phase === 'results' && palmbound.ragdolls.size === 1, null, 5000);
  const calls = await vr.evaluate(async () => { await frames(90); return palmbound.renderer.info.render.calls; });
  check('the survivor wins and is free to move again', await vr.evaluate(() => palmbound.net.state.winner === palmbound.net.selfId && !palmbound.seat));
  await shot(vr, 'match-over.png');
  const heard = await vr.evaluate(() => palmbound.sound.played);
  check('recorded sounds play: hammer, blank, gunshot, cylinder', ['cock', 'dry', 'shot', 'spin'].every((k) => heard[k] > 0), JSON.stringify(heard));
  check('still light enough for a headset', calls <= 40, `${calls} draw calls`);
  check('no page errors', !vr.errors.length && !pc.errors.length, [...vr.errors, ...pc.errors].join(' | '));
} catch (e) { check('match run finished', false, String(e.stack).slice(0, 700)); } finally { await finish(b); }
process.exit();
