// A dark room with a round wooden table in the middle and chairs around it. Every solid is a box, or a
// ring of boxes for round shapes, so what you see is exactly what you touch.
import { Euler, Quaternion } from 'three';
import { Box } from './physics.js';

// Tints over the photographed surfaces; the lamp has none and shows these as they are.
const C = { floor: 0xd8cfc6, wall: 0xdfe3e8, trim: 0x6b5c55, ceiling: 0x9aa0a8, table: 0xffffff, tableLeg: 0xb0a098, chair: 0xc2b2a8, lamp: 0x23262c, bulb: 0xffd9a0 };
const yaw = (a) => new Quaternion().setFromEuler(new Euler(0, a, 0)).toArray();

export const ROOM = { half: 7, height: 4.5 };
export const TABLE = { radius: 1.6, height: 0.78, thickness: 0.07 };
export const LAMP_Y = 2.55;
const CHAIRS = 8, CHAIR_R = 2.15, SEAT = 0.45;

// One chair per player. Everyone starts on a seat, facing the table.
export const SPAWNS = Array.from({ length: CHAIRS }, (_, i) => {
  const a = (i / CHAIRS) * Math.PI * 2;
  return [Math.sin(a) * CHAIR_R, SEAT, Math.cos(a) * CHAIR_R];
});
export const KILL_Y = -1; // below the floor

export function buildLevel() {
  const out = [];
  const add = (pos, size, color, extra = {}) => out.push(new Box({ pos, size, color, ...extra }));
  // n boxes through one centre make a regular polygon with 2n sides
  const round = (y, height, radius, n, color, extra) => {
    for (let i = 0; i < n; i++) add([0, y, 0], [2 * radius, height, 2 * radius * Math.tan(Math.PI / (2 * n))], color, { rot: yaw((i * Math.PI) / n), ...extra });
  };

  const { half: h, height: H } = ROOM;
  add([0, -0.5, 0], [2 * h + 2, 1, 2 * h + 2], C.floor, { tag: 'floor' });
  add([0, H + 0.5, 0], [2 * h + 2, 1, 2 * h + 2], C.ceiling);
  for (const s of [-1, 1]) {
    add([s * (h + 0.5), H / 2, 0], [1, H, 2 * h + 2], C.wall);
    add([0, H / 2, s * (h + 0.5)], [2 * h, H, 1], C.wall);
    add([s * (h - 0.03), 0.09, 0], [0.06, 0.18, 2 * h], C.trim, { tag: 'wood' });
    add([0, 0.09, s * (h - 0.03)], [2 * h - 0.12, 0.18, 0.06], C.trim, { tag: 'wood' });
  }

  // table: a 32-sided top on a central pedestal, with room to crawl underneath
  const t = TABLE;
  round(t.height - t.thickness / 2, t.thickness, t.radius, 16, C.table, { tag: 'table' });
  round((t.height - t.thickness + 0.08) / 2, t.height - t.thickness - 0.08, 0.13, 4, C.tableLeg, { tag: 'table' });
  round(0.04, 0.08, 0.5, 8, C.tableLeg, { tag: 'table' });

  // chairs
  for (let i = 0; i < CHAIRS; i++) {
    const a = (i / CHAIRS) * Math.PI * 2, rot = yaw(a), sin = Math.sin(a), cos = Math.cos(a);
    const part = (x, y, z, size) => add([sin * (CHAIR_R + z) + cos * x, y, cos * (CHAIR_R + z) - sin * x], size, C.chair, { rot, tag: 'wood' }); // +z is away from the table
    part(0, SEAT - 0.025, 0, [0.5, 0.05, 0.5]);
    for (const x of [-0.22, 0.22]) {
      part(x, (SEAT - 0.05) / 2, -0.22, [0.05, SEAT - 0.05, 0.05]);
      part(x, 0.52, 0.275, [0.05, 1.04, 0.05]);
    }
    for (const y of [0.66, 0.82, 0.98]) part(0, y, 0.275, [0.39, 0.08, 0.03]);
  }

  // lamp hanging over the table
  add([0, (LAMP_Y + 0.25 + H) / 2, 0], [0.03, H - LAMP_Y - 0.25, 0.03], C.lamp, { tag: 'metal' });
  round(LAMP_Y + 0.17, 0.16, 0.3, 8, C.lamp, { tag: 'metal' });
  round(LAMP_Y + 0.07, 0.05, 0.12, 6, C.bulb, { tag: 'glow' });
  return out;
}
