// Runs the independent browser checks side by side. Build first: npm run build
import { spawn } from 'node:child_process';
const names = process.argv.slice(2).length ? process.argv.slice(2) : ['mesh', 'match', 'vr', 'headset', 'internet'];
const run = (n) => new Promise((done) => {
  let out = '';
  const p = spawn(process.execPath, [`test/browser/${n}.mjs`]);
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (c) => { console.log(`== ${n}\n${out}`); done(c); });
});
// The three-player check needs a small PC to itself; the lighter ones can share it in pairs.
const codes = [], alone = names.filter((n) => n === 'mesh'), queue = names.filter((n) => n !== 'mesh');
for (const n of alone) codes.push(await run(n));
await Promise.all([0, 1].map(async () => { while (queue.length) codes.push(await run(queue.shift())); }));
process.exit(codes.some(Boolean) ? 1 : 0);
