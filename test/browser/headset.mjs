// The HTTPS server used by `npm run headset`: secure page, microphone, and players introduced over wss.
import { preview } from 'vite';
import { browser, check, finish, setDrawing, until } from './util.mjs';
const s = await preview({ mode: 'headset', logLevel: 'error' }), b = await browser();
try {
  const lan = s.resolvedUrls.network[0];
  check('serves an HTTPS address on the network', !!lan && lan.startsWith('https://'));
  const pages = [];
  for (const n of ['Lu', 'Mo']) {
    const c = await b.newContext({ ignoreHTTPSErrors: true, permissions: ['microphone'], viewport: { width: 640, height: 400 } }), p = await c.newPage();
    await p.goto(`${lan}?debug&lan&room=TESTHS`); await p.fill('#name', n); await setDrawing(p, false); pages.push(p);
  }
  check('the page is a secure context, as VR and the microphone need', await pages[0].evaluate(() => isSecureContext && !!navigator.xr));
  for (const p of pages) await p.click('#desk');
  for (const p of pages) await until(p, () => window.palmbound?.net?.players.size === 1 && palmbound.sound.voices.size === 1, null, 25000);
  check('two players meet over the local network with voice', true);
  check('credits ship with the game', (await (await pages[0].request.get(`${lan}licenses.txt`)).text()).includes('Another-Axiom'));
} catch (e) { check('headset run finished', false, String(e.stack).slice(0, 400)); } finally { await finish(b); }
process.exit();
