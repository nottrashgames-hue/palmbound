// Two pages that find each other through the public relays, as friends in different homes would.
// Give an address to test a published copy: node test/browser/internet.mjs https://example.com/game/
import { browser, check, finish, player, serve, setDrawing, until } from './util.mjs';
const live = process.argv[2], s = live ? { url: live } : await serve(4183), b = await browser();
try {
  const room = Array.from({ length: 8 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[Math.floor(Math.random() * 23)]).join('');
  const pages = await Promise.all(['Ida', 'Jo'].map((n) => player(b, `${s.url}?debug&room=${room}`, n)));
  await Promise.all(pages.map((p) => setDrawing(p, false)));
  const t = Date.now();
  await Promise.all(pages.map((p) => p.click('#desk')));
  await Promise.all(pages.map((p) => until(p, () => window.palmbound?.net?.players.size === 1 && [...palmbound.net.players.values()][0].buffer.latest && palmbound.sound.voices.size === 1, null, 45000)));
  check('two players meet through the public relays, with voice attached', true, `${((Date.now() - t) / 1000).toFixed(1)} s`);
  check('the page can use VR and the microphone', await pages[0].evaluate(() => isSecureContext && !!navigator.xr));
  await Promise.all(pages.map((p) => until(p, () => palmbound.net.state.phase === 'play' && palmbound.seat, null, 30000)));
  check('the 20 second timer ends with both players seated', true);
  const errors = pages.flatMap((p) => p.errors).filter((e) => !e.startsWith("WebSocket connection to 'wss://")); // single public relays go down now and then; several are used
  check('no page errors', !errors.length, errors.join(' | '));
} catch (e) { check('public relay run finished', false, String(e.stack).slice(0, 600)); } finally { await finish(b); }
process.exit();
