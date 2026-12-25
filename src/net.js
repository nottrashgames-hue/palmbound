// Peer-to-peer mesh. Public relays (or the LAN server) only introduce players, with encrypted
// messages. After that, poses, game state and voice go straight from browser to browser.
import { joinRoom as joinPublic } from 'trystero';
import { createTopicStrategy, makeSocket, toJson, fromJson } from '@trystero-p2p/core';
import { makePeerConnection } from './peer-connection.js';
import { APP_ID, MAX_PLAYERS, TURN_SERVERS } from './config.js';
import { PoseBuffer, cleanColor, cleanName, packPose, unpackPose } from './protocol.js';
import { RouletteHost, electHost, emptyState, sanitizeState } from './rules.js';

const lanTopics = new Map();
const joinLan = createTopicStrategy({
  init: () => {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/signal`;
    const resub = () => { for (const t of lanTopics.keys()) client.send(toJson({ sub: t })); };
    const client = makeSocket(url, (raw) => {
      const { topic, msg } = fromJson(raw);
      for (const f of lanTopics.get(topic) ?? []) f(topic, msg);
    }, resub);
    return client.ready;
  },
  subscribeTopic: (client, topic, onMessage) => {
    if (!lanTopics.has(topic)) lanTopics.set(topic, new Set());
    lanTopics.get(topic).add(onMessage);
    client.send(toJson({ sub: topic }));
    return () => { lanTopics.get(topic)?.delete(onMessage); if (!lanTopics.get(topic)?.size) { lanTopics.delete(topic); client.send(toJson({ unsub: topic })); } };
  },
  publishTopic: (client, topic, msg) => { client.send(toJson({ pub: topic, msg })); return 5000; },
});

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
export const makeCode = () => Array.from(crypto.getRandomValues(new Uint32Array(6)), (n) => ALPHABET[n % ALPHABET.length]).join('');
export const cleanCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

export class Net {
  constructor({ code, profile, lan, stream, onStream, onLeave, onChange, onError, now }) {
    Object.assign(this, { code, profile, stream, onStream, onLeave, onChange, onError, now });
    this.players = new Map(); // remote players by peer id
    this.selfId = null;
    this.state = emptyState();
    this.host = new RouletteHost(this.state);
    this.wasHost = false;
    this.sendAt = 0; this.stateAt = 0;
    this.sending = new Set();
    this.packet = new Float32Array(29);
    this.joinedAt = Date.now(); this.startedAt = now(); this.updatedAt = now();

    const config = { appId: APP_ID, password: code, maxUsers: MAX_PLAYERS, identity: 'none', rtcPolyfill: makePeerConnection() };
    if (TURN_SERVERS.length) config.turnConfig = TURN_SERVERS;
    this.room = (lan ? joinLan : joinPublic)(config, code);
    const room = this.room;
    this.poseAction = room.makeAction('pose');
    this.helloAction = room.makeAction('hello');
    this.stateAction = room.makeAction('state');
    this.claimAction = room.makeAction('shoot');
    for (const [a, max] of [[this.poseAction, 116], [this.helloAction, 400], [this.stateAction, 6000], [this.claimAction, 300]]) {
      a.onReceive(({ byteLength }) => byteLength <= max);
    }

    room.onError((e) => this.onError?.(e));
    room.onPeerJoin(({ peerId }) => {
      this.player(peerId);
      this.helloAction.send({ ...this.profile, joinedAt: this.joinedAt }, { target: peerId }).catch(() => {});
      if (this.stream) room.addStream(this.stream, { target: peerId }).catch(() => {});
      if (this.isHost) this.sendState(peerId);
      this.onChange?.();
    });
    room.onPeerLeave(({ peerId }) => {
      this.players.delete(peerId);
      this.onLeave?.(peerId);
      this.onChange?.();
    });
    room.onPeerStream((s, { peerId }) => { this.player(peerId); this.onStream?.(peerId, s); });
    this.helloAction.onMessage((d, { peerId }) => {
      const p = this.player(peerId);
      p.name = cleanName(d?.name); p.color = cleanColor(d?.color);
      p.joinedAt = Number.isFinite(d?.joinedAt) ? d.joinedAt : Infinity;
      this.onChange?.();
    });
    this.poseAction.onMessage((d, { peerId }) => {
      const u = unpackPose(d);
      if (!u) return;
      const p = this.player(peerId);
      p.heardAt = this.now();
      p.buffer.push(u.time, u.pose, p.heardAt);
    });
    this.stateAction.onMessage((d, { peerId }) => {
      // Only the host decides. A newcomer also listens to anyone, in case clocks disagree on who is first.
      if (peerId !== this.hostId && this.now() - this.startedAt > 4) return;
      const s = sanitizeState(d);
      if (s) { this.state = s; this.host.state = s; }
    });
    this.claimAction.onMessage((d, { peerId }) => {
      if (this.isHost && typeof d?.to === 'string') this.judge(peerId, d.to, d.n);
    });
    this.ready = room.getSelf().then((me) => { this.selfId = me.peerId; this.onChange?.(); });
  }

  player(id) {
    let p = this.players.get(id);
    if (!p) this.players.set(id, (p = { id, name: 'Player', color: 0x4fb0a5, joinedAt: Infinity, heardAt: this.now(), buffer: new PoseBuffer() }));
    return p;
  }
  get ids() { return this.selfId ? [this.selfId, ...this.players.keys()] : []; }
  // A hidden or frozen page stops sending poses, so after 3 s someone else hosts until it is back.
  get hostId() {
    const now = this.now(), awake = [];
    if (this.selfId && now - this.updatedAt < 3) awake.push({ id: this.selfId, joinedAt: this.joinedAt });
    for (const p of this.players.values()) if (now - p.heardAt < 3) awake.push(p);
    return electHost(awake);
  }
  get isHost() {
    if (!this.selfId || this.hostId !== this.selfId) return false;
    return !this.players.size || this.now() - this.startedAt > 2; // let a running round reach us first
  }

  // The microphone can be allowed after joining.
  setStream(stream) {
    if (this.stream) this.room.removeStream(this.stream);
    this.stream = stream;
    if (stream) return this.room.addStream(stream);
  }

  // Pull the trigger at someone, or at yourself. The host decides whether it was allowed and if it was live.
  shoot(to) {
    const n = this.state.last.n;
    if (this.isHost) this.judge(this.selfId, to, n);
    else this.claimAction.send({ to, n }, { target: this.hostId }).catch(() => {});
  }
  judge(from, to, n) { if (this.host.claim(from, to, n)) this.sendState(); }
  sendState(target) { this.stateAction.send(this.state, target ? { target } : undefined).catch(() => {}); this.stateAt = this.now() + 0.5; }

  update(pose) {
    if (!this.selfId) return;
    const now = this.now(), dt = Math.min(now - this.updatedAt, 1); // real time, so a slow page keeps a true clock
    this.updatedAt = now;
    if (this.isHost) {
      const changed = this.host.tick(dt, this.ids);
      this.state = this.host.state;
      if (changed || !this.wasHost || now >= this.stateAt) this.sendState();
    } else { // run the clock locally between host updates
      const s = this.state;
      if (s.cooldown > 0) s.cooldown = Math.max(0, s.cooldown - dt); else s.left = Math.max(0, s.left - dt);
    }
    this.wasHost = this.isHost;
    if (now >= this.sendAt) {
      this.sendAt = Math.max(this.sendAt + 1 / 30, now - 1 / 30);
      packPose(pose, now, this.packet);
      for (const id of this.players.keys()) {
        if (this.sending.has(id)) continue; // a slow peer gets fresher poses later, not a backlog
        this.sending.add(id);
        this.poseAction.send(this.packet.slice(), { target: id }).catch(() => {}).finally(() => this.sending.delete(id));
      }
    }
  }
  leave() { return this.room.leave(); }
}
