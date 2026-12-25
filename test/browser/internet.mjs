// Two pages that find each other through the public relays, as friends in different homes would.
import { browser, check, finish, player, serve, setDrawing, until } from './util.mjs';
const s = await serve(4183), b = await browser();
try {
  const room = Array.from({ length: 8 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[Math.floor(Math.random() * 23)]).join('');
  const pages = await Promise.all(['Ida', 'Jo'].map((n) => player(b, `${s.url}?debug&room=${room}`, n)));
  await Promise.all(pages.map((p) => setDrawing(p, false)));
  const t = Date.now();
  await Promise.all(pages.map((p) => p.click('#desk')));
  await Promise.all(pages.map((p) => until(p, () => window.palmbound?.net?.players.size === 1 && [...palmbound.net.players.values()][0].buffer.latest && palmbound.sound.voices.size === 1, null, 45000)));
  check('two players meet through the public relays, with voice attached', true, `${((Date.now() - t) / 1000).toFixed(1)} s`);
} catch (e) { check('public relay run finished', false, String(e.stack).slice(0, 600)); } finally { await finish(b); }
process.exit();
