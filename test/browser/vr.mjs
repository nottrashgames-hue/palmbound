// The real page in an emulated Quest 3: enter VR, reach the ground, push off, climb out, pinch the fingers.
import { fileURLToPath } from 'node:url';
import { browser, check, finish, player, serve, shot, until } from './util.mjs';
const iwer = fileURLToPath(new URL('../../node_modules/iwer/build/iwer.min.js', import.meta.url));
const s = await serve(4182), b = await browser();
try {
  const page = await player(b, `${s.url}?debug&lan&room=TESTVR`, 'Vee', async (p) => {
    await p.addInitScript({ path: iwer });
    await p.addInitScript(() => { const d = new IWER.XRDevice(IWER.metaQuest3); d.installRuntime({ forceInstall: true }); d.stereoEnabled = false; window.xrDevice = d; });
  });
  await until(page, () => !document.querySelector('#vr').disabled);
  await page.evaluate(() => {
    window.hands = (y, z = -0.25, x = 0.25) => { for (const h of ['left', 'right']) { const c = xrDevice.controllers[h]; c.position.set(h === 'left' ? -x : x, y, z); c.quaternion.set(Math.SQRT1_2, 0, 0, Math.SQRT1_2); } };
    xrDevice.position.set(0, 1.7, 0); hands(1.4);
    window.frames = (n) => new Promise((r) => { const at = palmbound.stats.frames + n; const f = () => (palmbound.stats.frames >= at ? r() : setTimeout(f, 4)); f(); });
  });
  await page.click('#vr');
  await until(page, () => palmbound.renderer.xr.isPresenting && palmbound.loco.grounded);
  check('enters VR and lands', true);
  await page.evaluate(() => { palmbound.place([-5, 0, 0]); return frames(30); });
  const rest = await page.evaluate(() => palmbound.loco.head().y);
  check('standing player 1.70 m tall: head 0.49 m above the virtual ground', Math.abs(rest - 0.49) < 0.02, rest.toFixed(3));
  const reach = await page.evaluate(async () => { for (let d = 0.36; d < 0.8; d += 0.01) { hands(1.7 - d); await frames(2); if (palmbound.loco.wasLeftTouching && palmbound.loco.wasRightTouching) return d; } return null; });
  check('both hands touch the ground with a small reach down', reach && reach < 0.48, `${reach?.toFixed(2)} m below the eyes`);
  const drag = await page.evaluate(async () => {
    hands(1.7 - 0.55); await frames(20);
    const a = palmbound.loco.head().clone();
    for (let i = 0; i <= 20; i++) { hands(1.7 - 0.55, -0.25 + i * 0.02); await frames(1); }
    const b = palmbound.loco.head(); return Math.hypot(b.x - a.x, b.z - a.z);
  });
  check('pulling the hands back 0.40 m moves the player', drag > 0.3, `${drag.toFixed(2)} m`);
  await page.evaluate(async () => { hands(1.4); await frames(60); });
  const jump = await page.evaluate(async () => {
    hands(1.7 - 0.46); await frames(15);
    let top = 0;
    for (let i = 0; i < 10; i++) { hands(1.7 - 0.46 - i * 0.05); await frames(1); }
    hands(1.5);
    for (let i = 0; i < 60; i++) { await frames(1); top = Math.max(top, palmbound.loco.head().y); }
    return top;
  });
  check('a fast push jumps', jump > 0.9, `head reached ${jump.toFixed(2)} m`);
  const curl = await page.evaluate(async () => { hands(1.45, -0.45, 0.14); const a = [...palmbound.pose.curls]; xrDevice.controllers.left.updateButtonValue('trigger', 1); await frames(40); return [a, [...palmbound.pose.curls]]; });
  check('the trigger curls only its own finger', curl[1][1] > 0.9 && curl[1][2] < 0.2 && curl[1][4] < 0.3, curl[1].map((x) => x.toFixed(2)).join(' '));
  await page.evaluate(() => { xrDevice.position.set(0, 1.7, 0); xrDevice.quaternion.set(-0.2, 0, 0, 0.98); return frames(10); });
  await shot(page, 'vr-hands.png');

  const mute = await page.evaluate(async () => { const c = xrDevice.controllers.left; c.updateButtonValue('x-button', 1); await frames(6); c.updateButtonValue('x-button', 0); await frames(3); return document.querySelector('#micBtn').textContent; });
  check('X mutes the microphone', mute === 'Mic muted', mute);
  const yaw = await page.evaluate(async () => { const y = palmbound.loco.yaw; xrDevice.controllers.right.updateAxes('thumbstick', 1, 0); await frames(12); return y - palmbound.loco.yaw; });
  check('the right stick snaps 45 degrees once', Math.abs(yaw - Math.PI / 4) < 1e-6);
  const calls = await page.evaluate(() => palmbound.renderer.info.render.calls);
  check('the scene stays light enough for a headset', calls <= 40, `${calls} draw calls`);
  check('no page errors', !page.errors.length, page.errors.join(' | '));
} catch (e) { check('VR run finished', false, String(e.stack).slice(0, 600)); } finally { await finish(b); }
process.exit();
