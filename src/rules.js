// Matches of roulette around the table. One peer (the host) decides; everyone else sends claims.
export const RULES = { countdown: 20, turn: 30, pause: 2.5, results: 8, chambers: 6, minPlayers: 2, chairs: 8 };

// The longest-present player hosts. Every peer works this out alone from the same join times, so a
// replacement is known at once when the host leaves, and a newcomer never takes over a running match.
export const electHost = (players) => players.reduce((a, b) => (!a || b.joinedAt < a.joinedAt || (b.joinedAt === a.joinedAt && b.id < a.id) ? b : a), null)?.id;

export const emptyState = () => ({
  phase: 'free', left: 0, cooldown: 0, match: 0,
  seats: {}, // player id -> chair number, kept for the whole match so the turn order survives deaths
  alive: [], turn: null, mustSelf: false, fired: 0, winner: null,
  last: { n: 0, from: null, to: null, live: false }, // the latest shot; n goes up by one each time
});

export class RouletteHost {
  constructor(state = emptyState(), random = Math.random) { this.state = state; this.random = random; }

  // Returns true when something changed that everyone should hear about now.
  tick(dt, ids) {
    const s = this.state;
    if (ids.length < RULES.minPlayers && s.phase !== 'results') {
      if (s.phase === 'free') return false;
      if (s.phase === 'play') return this.finish(s.alive.filter((id) => ids.includes(id))[0] ?? null);
      Object.assign(s, emptyState(), { match: s.match, last: s.last });
      return true;
    }
    if (s.phase === 'free') { s.phase = 'countdown'; s.left = RULES.countdown; return true; }
    if (s.cooldown > 0) { s.cooldown = Math.max(0, s.cooldown - dt); if (s.phase === 'play') return this.dropMissing(ids); }
    else s.left = Math.max(0, s.left - dt);
    if (s.phase === 'countdown' && s.left === 0) { this.begin(ids); return true; }
    if (s.phase === 'results' && s.left === 0) {
      Object.assign(s, emptyState(), { match: s.match, last: s.last });
      if (ids.length >= RULES.minPlayers) { s.phase = 'countdown'; s.left = RULES.countdown; }
      return true;
    }
    if (s.phase !== 'play') return false;
    if (this.dropMissing(ids)) return true;
    if (s.left === 0) { this.fire(s.turn, s.turn); return true; } // out of time
    return false;
  }

  begin(ids) {
    const s = this.state, players = ids.slice(0, RULES.chairs);
    s.seats = Object.fromEntries(players.map((id, i) => [id, Math.floor((i * RULES.chairs) / players.length)])); // spread around the table
    Object.assign(s, { phase: 'play', match: s.match + 1, alive: [...players], turn: players[Math.floor(this.random() * players.length)], mustSelf: false, fired: 0, winner: null, left: RULES.turn, cooldown: RULES.pause });
  }

  dropMissing(ids) {
    const s = this.state;
    if (s.alive.every((id) => ids.includes(id))) return false;
    s.alive = s.alive.filter((id) => ids.includes(id));
    if (s.alive.length <= 1) return this.finish(s.alive[0] ?? null);
    if (!s.alive.includes(s.turn)) this.pass();
    return true;
  }

  finish(winner) {
    Object.assign(this.state, { phase: 'results', left: RULES.results, cooldown: 0, winner, turn: null, mustSelf: false, alive: winner ? [winner] : [] });
    return true;
  }

  // The next living player around the table.
  pass() {
    const s = this.state, at = s.seats[s.turn] ?? 0, step = (id) => ((s.seats[id] - at + RULES.chairs - 1) % RULES.chairs);
    s.turn = s.alive.reduce((a, b) => (step(b) < step(a) ? b : a));
    s.mustSelf = false;
    s.left = RULES.turn;
  }

  claim(from, to, n) {
    const s = this.state;
    if (s.phase !== 'play' || from !== s.turn || s.cooldown > 0 || n !== s.last.n || !s.alive.includes(to)) return false;
    if (s.mustSelf && to !== from) return false;
    this.fire(from, to);
    return true;
  }

  // One round in six chambers with no spin between shots. Drawing 1 in (chambers left) each time gives
  // exactly those odds, and means no peer ever holds a secret that could be read or lost.
  fire(from, to) {
    const s = this.state, live = this.random() * (RULES.chambers - s.fired) < 1;
    s.last = { n: s.last.n + 1, from, to, live };
    s.cooldown = RULES.pause;
    if (live) {
      s.fired = 0; // reloaded with one round and spun
      s.alive = s.alive.filter((id) => id !== to);
      if (s.alive.length <= 1) this.finish(s.alive[0] ?? null); else this.pass();
    } else {
      s.fired++;
      if (to === from) this.pass(); else { s.mustSelf = true; s.left = RULES.turn; }
    }
  }
}

export function sanitizeState(x) {
  if (!x || typeof x !== 'object' || !['free', 'countdown', 'play', 'results'].includes(x.phase)) return null;
  const num = (v, max = 1e6) => (Number.isFinite(v) ? Math.min(Math.max(v, 0), max) : 0);
  const id = (v) => (typeof v === 'string' ? v.slice(0, 128) : null);
  const seats = {};
  for (const [k, v] of Object.entries(x.seats ?? {}).slice(0, RULES.chairs)) seats[k.slice(0, 128)] = Math.floor(num(v, RULES.chairs - 1));
  const alive = (Array.isArray(x.alive) ? x.alive : []).filter((v) => typeof v === 'string' && v in seats).slice(0, RULES.chairs);
  if (x.phase === 'play' && !alive.includes(x.turn)) return null;
  return {
    phase: x.phase, left: num(x.left), cooldown: num(x.cooldown), match: num(x.match), seats, alive, turn: id(x.turn), mustSelf: x.mustSelf === true,
    fired: Math.floor(num(x.fired, RULES.chambers - 1)), winner: id(x.winner),
    last: { n: Math.floor(num(x.last?.n, 1e9)), from: id(x.last?.from), to: id(x.last?.to), live: x.last?.live === true },
  };
}
