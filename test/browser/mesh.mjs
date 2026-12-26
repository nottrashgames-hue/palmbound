// Three real pages in one room: poses, voice, footsteps, a match, a lying client and the host leaving.
import { browser, check, finish, player, serve, setDrawing, shot, until } from './util.mjs';
const s = await serve(4181), b = await browser();
try {
  const url = `${s.url}?debug&lan&room=TESTAB`;
  const pages = [];
  for (const n of ['Ada', 'Bo', 'Cy']) { const p = await player(b, url, n); await setDrawing(p, false); await p.click('#desk'); await until(p, () => window.palmbound?.net?.selfId); pages.push(p); }
  const [ada, bo, cy] = pages;
  // hold the timer until the connection checks are done
  await ada.evaluate(() => { window.hold = setInterval(() => { const x = palmbound.net.state; if (x.phase === 'countdown') x.left = 18; }, 50); });
  const t0 = Date.now();
  for (const p of pages) await until(p, () => palmbound.net.players.size === 2 && [...palmbound.net.players.values()].every((x) => x.buffer.latest && x.name !== 'Player'), null, 25000);
  check('three pages connect directly to each other', true, `${Date.now() - t0} ms after the last join`);
  const ids = await Promise.all(pages.map((p) => p.evaluate(() => palmbound.net.selfId)));
  const hosts = await Promise.all(pages.map((p) => p.evaluate(() => palmbound.net.hostId)));
  check('all agree that the first player hosts', hosts.every((h) => h === ids[0]));

  await Promise.all(pages.map(async (p, i) => {
    await until(p, () => palmbound.sound.voices.size === 2);
    const peak = await p.evaluate(async () => { const m = {}; for (let i = 0; i < 40; i++) { for (const [id] of palmbound.sound.voices) m[id] = Math.max(m[id] ?? 0, palmbound.sound.level(id)); await new Promise((r) => setTimeout(r, 75)); } return Object.values(m); });
    check(`player ${i + 1} receives sound from both microphones`, peak.length === 2 && peak.every((x) => x > 0.05), peak.map((x) => x.toFixed(2)).join(', '));
  }));
  // everyone to known spots, then compare what each page draws
  const spots = [[-4, 0, -1], [-4, 0, 1], [-5, 0, 0]];
  for (const [i, p] of pages.entries()) await p.evaluate((x) => palmbound.place(x), spots[i]);
  await bo.waitForTimeout(1200);
  const err = await bo.evaluate(([id, x, z]) => { const h = palmbound.drawn.get(id).head; return Math.hypot(h.x - x, h.z - z, h.y - 0.49); }, [ids[0], -4, -1]);
  check('others are drawn where they really are, head 0.49 m up', err < 0.05, `${(err * 100).toFixed(1)} cm off`);
  await cy.evaluate(() => { palmbound.place([-5.8, 0, 0]); palmbound.loco.turn(-Math.PI / 2 - palmbound.loco.yaw); });
  await setDrawing(cy, true); await cy.waitForTimeout(500); await shot(cy, 'mesh-players.png'); await setDrawing(cy, false);

  const steps = async (p) => (await p.evaluate(() => palmbound.sound.played.wood ?? 0));
  for (const p of pages) await until(p, () => palmbound.sound.recordings);
  const quiet = [await steps(cy), await steps(bo)];
  await cy.evaluate(() => palmbound.place([-5, 0, 4])); await cy.keyboard.down('KeyD'); await cy.waitForTimeout(1300); await cy.keyboard.up('KeyD'); await cy.waitForTimeout(300);
  const loud = [await steps(cy), await steps(bo)];
  check('walking makes steps that you and others hear', loud[0] - quiet[0] >= 2 && loud[1] - quiet[1] >= 2, loud.map((x, i) => x - quiet[i]).join(' and '));

  // a match: the timer, the chairs, a lying client, blank then self, a death, and the host leaving
  await ada.evaluate(() => clearInterval(hold)); await ada.waitForTimeout(700);
  const timer = await Promise.all(pages.map((p) => p.evaluate(() => [palmbound.net.state.phase, palmbound.net.state.left])));
  check('the match timer runs on every page', timer.every(([ph, l]) => ph === 'countdown' && l > 0 && l <= 20 && Math.abs(l - timer[0][1]) < 0.7), timer.map((t) => t[1].toFixed(1)).join(', '));
  await ada.evaluate(() => { palmbound.net.state.left = 0.1; }); // skip the wait; the 20 s itself is unit tested
  for (const p of pages) await until(p, () => palmbound.net.state.phase === 'play' && palmbound.seat);
  const seated = await Promise.all(pages.map((p) => p.evaluate(() => [palmbound.seat.n, palmbound.loco.head().distanceTo(palmbound.seat.anchor)])));
  check('everyone is in a chair of their own', new Set(seated.map((x) => x[0])).size === 3 && seated.every((x) => x[1] < 0.01), seated.map((x) => x[0]).join(', '));
  await cy.keyboard.down('KeyW'); await cy.waitForTimeout(600); await cy.keyboard.up('KeyW');
  check('and cannot walk out of it', await cy.evaluate(() => palmbound.loco.head().distanceTo(palmbound.seat.anchor)) < 0.01);

  const state = () => ada.evaluate(() => palmbound.net.state);
  const luck = (v) => ada.evaluate((x) => { palmbound.net.host.random = () => x; }, v);
  const open = () => until(ada, () => palmbound.net.state.cooldown === 0);
  const pageOf = (id) => pages[ids.indexOf(id)];
  await open(); await luck(0.999);
  let st = await state();
  const liar = pageOf(ids.find((x) => x !== st.turn && x !== ids[0]));
  await liar.evaluate(() => palmbound.net.shoot(palmbound.net.selfId)); await ada.waitForTimeout(400);
  check('a shot out of turn is refused', (await state()).last.n === st.last.n);
  // turn the shooter to look at another player and really pull the trigger
  const shooter = pageOf(st.turn), other = ids.find((x) => x !== st.turn);
  await shooter.evaluate(() => { Object.defineProperty(document, 'pointerLockElement', { get: () => document.querySelector('canvas'), configurable: true }); });
  const look = (id) => shooter.evaluate((x) => { const { loco, drawn, desktop } = palmbound, h = drawn.get(x).head, m = loco.head(); loco.turn(Math.atan2(m.x - h.x, m.z - h.z) - loco.yaw); desktop.pitch = 0; }, id);
  await look(other);
  await until(shooter, (id) => palmbound.target === id, other, 5000);
  const click = () => shooter.evaluate(() => document.querySelector('canvas').dispatchEvent(new MouseEvent('mousedown')));
  await click();
  await until(ada, () => palmbound.net.state.mustSelf, null, 5000);
  check('a blank at someone else means shooting yourself next', (await state()).turn === st.turn);
  await until(shooter, () => palmbound.target === palmbound.net.selfId && palmbound.net.state.cooldown === 0, null, 6000);
  await luck(0); await click();
  await until(ada, (id) => !palmbound.net.state.alive.includes(id), st.turn, 5000);
  for (const p of pages) await until(p, (id) => palmbound.ragdolls.has(id), st.turn, 5000);
  check('a live round drops a ragdoll on every page, and the dead player becomes a ghost', await shooter.evaluate(() => palmbound.ghost && !palmbound.seat));
  const see = (p) => p.evaluate(() => [...palmbound.shown]);
  await bo.waitForTimeout(300);
  const living = pages.filter((p) => p !== shooter), seenBy = await Promise.all(living.map(see)), byDead = await see(shooter);
  check('players still in cannot see the one who is out, who can still see them', seenBy.every((x) => x.length === 1 && !x.includes(st.turn)) && byDead.length === 2, `${seenBy.map((x) => x.length)} and ${byDead.length}`);
  const watcher = pages.find((p) => p !== shooter && p !== ada) ?? cy;
  await setDrawing(watcher, true); await watcher.waitForTimeout(1500); await shot(watcher, 'match-body.png'); await setDrawing(watcher, false);

  const matchNo = (await state()).match;
  await ada.close();
  await until(bo, () => palmbound.net.isHost, null, 10000);
  await bo.waitForTimeout(600);
  const after = await Promise.all([bo, cy].map((p) => p.evaluate(() => ({ ...palmbound.net.state, host: palmbound.net.hostId }))));
  check('when the host leaves, the next player hosts and the match goes on or ends properly', after.every((x) => x.match === matchNo && x.host === ids[1] && x.phase === after[0].phase && ['play', 'results'].includes(x.phase)), after[0].phase);
  // finish the match from the new host: whoever has the gun runs out of time on a live round
  await until(bo, () => { const n = palmbound.net; if (n.state.phase === 'play') { n.host.random = () => 0; n.state.cooldown = 0; n.state.left = 0; } return n.state.phase === 'results'; });
  await bo.evaluate(() => { palmbound.net.state.left = 0.2; });
  await until(cy, () => palmbound.net.state.phase === 'countdown', null, 5000);
  check('then a new match timer starts', await cy.evaluate(() => palmbound.net.state.left > 15));
  check('no page errors', pages.every((p) => !p.errors.length), pages.flatMap((p) => p.errors).join(' | '));
} catch (e) {
  for (const c of b.contexts()) for (const p of c.pages()) console.log(await p.evaluate(() => ({ self: palmbound.net?.selfId, state: palmbound.net?.state, top: document.querySelector('#top').textContent, peers: [...palmbound.net.players.values()].map((x) => [x.name, !!x.buffer.latest]), voices: palmbound.sound?.voices.size })).catch(String), p.errors);
  check('mesh run finished', false, String(e.stack).slice(0, 600)); } finally { await finish(b); }
process.exit();
