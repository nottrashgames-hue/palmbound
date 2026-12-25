import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
export const OUT = new URL('../output/', import.meta.url);
mkdirSync(OUT, { recursive: true });
export const shot = (page, name) => page.screenshot({ path: decodeURIComponent(new URL(name, OUT).pathname).replace(/^\/([A-Z]:)/, '$1') });
export async function serve(port) {
  const s = await preview({ preview: { port, strictPort: true, host: 'localhost' }, logLevel: 'error' });
  return { url: `http://localhost:${port}/`, close: () => s.close() };
}
export const browser = () => chromium.launch({ channel: 'chrome', headless: true, args: [
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--use-angle=d3d11'] });
// Game logic, networking and voice run in full; only the GPU work is skipped, so several pages fit on a small PC.
export const setDrawing = (page, on) => page.evaluate((v) => { const r = palmbound.renderer; r.realRender ??= r.render; r.render = v ? r.realRender : () => {}; }, on);
export async function player(b, url, name, init) {
  const ctx = await b.newContext({ viewport: { width: 640, height: 400 }, permissions: ['microphone'] });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  if (init) await init(page);
  await page.goto(url);
  await page.fill('#name', name);
  return page;
}
export const until = (page, fn, arg, timeout = 10000) => page.waitForFunction(fn, arg, { timeout, polling: 100 });
export function check(name, ok, detail = '') { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? `  (${detail})` : ''}`); if (!ok) process.exitCode = 1; }
// Leaving the process also ends the browser and server, so do not wait long for a tidy close.
export const finish = (b) => Promise.race([b.close().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
