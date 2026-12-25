// A tiny topic relay for playing on one network without the internet (?lan). It only introduces
// players: messages arrive encrypted and nothing about the game passes through it.
import { WebSocketServer } from 'ws';

function attach(httpServer) {
  if (!httpServer) return;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const topics = new Map();
  httpServer.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://x').pathname !== '/signal') return; // leave Vite's own socket alone
    let origin; try { origin = new URL(req.headers.origin).host; } catch { /* no origin */ }
    if (origin !== req.headers.host) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const mine = new Set();
      const drop = (t) => { mine.delete(t); topics.get(t)?.delete(ws); if (!topics.get(t)?.size) topics.delete(t); };
      ws.on('error', () => {});
      ws.on('close', () => { for (const t of [...mine]) drop(t); });
      ws.on('message', (raw) => {
        let m; try { m = JSON.parse(raw); } catch { return ws.close(); }
        const ok = (t) => typeof t === 'string' && t.length < 256;
        if (ok(m?.sub) && mine.size < 64) { mine.add(m.sub); if (!topics.has(m.sub)) topics.set(m.sub, new Set()); topics.get(m.sub).add(ws); }
        else if (ok(m?.unsub)) drop(m.unsub);
        else if (ok(m?.pub)) for (const peer of topics.get(m.pub) ?? []) if (peer !== ws && peer.readyState === 1) peer.send(JSON.stringify({ topic: m.pub, msg: m.msg }));
      });
    });
  });
}
export const signalPlugin = () => ({ name: 'palmbound-signal', configureServer: (s) => attach(s.httpServer), configurePreviewServer: (s) => attach(s.httpServer) });
