// Voice chat and recorded effects, all placed in 3D around the listener.
import { Vector3 } from 'three';

export const micConstraints = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
const f = new Vector3(), u = new Vector3();

// Where each recording sits in sounds/effects.mp3: start and length in seconds.
const CUTS = {
  shot: [[0.1, 0.8969], [1.0969, 0.9047], [2.1016, 0.9015]], dry: [[3.1032, 0.373], [3.5761, 0.361]], cock: [[4.0371, 0.5288]], spin: [[4.6659, 0.2847], [5.0505, 0.2369]],
  wood: [[5.3874, 0.1673], [5.6547, 0.2052], [5.96, 0.2175], [6.2775, 0.231], [6.6085, 0.2163], [6.9247, 0.2493]], table: [[7.274, 0.5254]],
  concrete: [[7.8995, 0.1795], [8.1789, 0.1796], [8.4585, 0.1827], [8.7413, 0.2228]],
};

export class Sound {
  constructor() {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    this.master = this.ctx.createDynamicsCompressor();
    this.master.connect(this.ctx.destination);
    this.effects = this.ctx.createGain(); // ducked while someone talks
    this.effects.connect(this.master);
    this.voices = new Map();
    // The room's echo: a second of fading, darkening noise, as bare concrete gives back.
    const rate = this.ctx.sampleRate, n = this.ctx.createBuffer(2, rate * 1.1, rate);
    for (const c of [0, 1]) { const d = n.getChannelData(c); let v = 0; for (let i = 0; i < d.length; i++) { const x = i / d.length; v += (Math.random() * 2 - 1 - v) * (0.75 - 0.6 * x); d[i] = v * (1 - x) ** 5; } }
    this.echo = new ConvolverNode(this.ctx, { buffer: n }); this.echo.connect(this.effects);
    this.recordings = null; this.lastCut = {}; this.played = {};
    this.load();
  }
  async load(tries = 4) {
    try {
      const r = await fetch('sounds/effects.mp3');
      if (!r.ok) throw new Error(r.status);
      this.recordings = await this.ctx.decodeAudioData(await r.arrayBuffer());
    } catch (e) {
      console.warn('[sound] effects did not load', e.message);
      if (tries > 1) setTimeout(() => this.load(tries - 1), 1500);
    }
  }
  resume() { return this.ctx.state === 'running' ? null : this.ctx.resume(); }

  panner(refDistance) {
    return new PannerNode(this.ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance, rolloffFactor: 1, maxDistance: 200 });
  }
  place(p, pos) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; }

  addVoice(id, stream) {
    this.removeVoice(id);
    // Chrome only delivers a remote WebRTC stream to Web Audio while a media element also plays it.
    const el = new Audio();
    el.muted = true; el.srcObject = stream;
    el.play().catch(() => {});
    const source = this.ctx.createMediaStreamSource(stream);
    const analyser = this.ctx.createAnalyser(); analyser.fftSize = 512;
    const gain = this.ctx.createGain(), panner = this.panner(2.5);
    source.connect(analyser); source.connect(gain).connect(panner).connect(this.master);
    this.voices.set(id, { el, source, gain, panner, analyser, data: new Float32Array(512), level: 0, muted: false });
  }
  removeVoice(id) {
    const v = this.voices.get(id);
    if (!v) return;
    v.source.disconnect(); v.gain.disconnect(); v.panner.disconnect(); v.el.srcObject = null;
    this.voices.delete(id);
  }
  setMuted(id, muted) { const v = this.voices.get(id); if (v) { v.muted = muted; v.gain.gain.value = muted ? 0 : 1; } }
  isMuted(id) { return this.voices.get(id)?.muted ?? false; }

  // Call once a frame. `headOf(id)` gives each speaker's position.
  update(position, quat, headOf) {
    const l = this.ctx.listener;
    f.set(0, 0, -1).applyQuaternion(quat); u.set(0, 1, 0).applyQuaternion(quat);
    if (l.positionX) {
      l.positionX.value = position.x; l.positionY.value = position.y; l.positionZ.value = position.z;
      l.forwardX.value = f.x; l.forwardY.value = f.y; l.forwardZ.value = f.z; l.upX.value = u.x; l.upY.value = u.y; l.upZ.value = u.z;
    } else { l.setPosition(position.x, position.y, position.z); l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z); }
    let talking = false;
    for (const [id, v] of this.voices) {
      const head = headOf(id);
      if (head) this.place(v.panner, head);
      v.analyser.getFloatTimeDomainData(v.data);
      let sum = 0;
      for (const x of v.data) sum += x * x;
      const target = v.muted ? 0 : Math.min(1, Math.sqrt(sum / v.data.length) * 8);
      v.level += (target - v.level) * (target > v.level ? 0.5 : 0.12);
      if (v.level > 0.12) talking = true;
    }
    this.effects.gain.setTargetAtTime(talking ? 0.6 : 1, this.ctx.currentTime, 0.1);
  }
  level(id) { return this.voices.get(id)?.level ?? 0; }

  // Plays a recording at a place in the room. `echo` is how much of it the concrete throws back.
  play(name, pos, { gain = 1, rate = 1, delay = 0, near = 2, echo = 0.25, pick = null } = {}) {
    if (!this.recordings) return;
    const cuts = CUTS[name];
    let i = pick ?? Math.floor(Math.random() * cuts.length);
    if (pick === null && cuts.length > 1 && i === this.lastCut[name]) i = (i + 1) % cuts.length; // never the same one twice running
    this.lastCut[name] = i;
    const [from, length] = cuts[i], t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource(), g = this.ctx.createGain(), p = this.panner(near), e = this.ctx.createGain();
    s.buffer = this.recordings; s.playbackRate.value = rate; g.gain.value = gain; e.gain.value = echo;
    this.place(p, pos);
    s.connect(g).connect(p); p.connect(this.effects); p.connect(e).connect(this.echo);
    s.start(t, from, length); s.onended = () => { p.disconnect(); e.disconnect(); };
    this.played[name] = (this.played[name] ?? 0) + 1;
  }
  // A hand or foot landing on 'wood', 'table' or 'concrete'.
  hit(surface, pos, strength = 0.5) {
    const k = Math.min(1, strength);
    this.play(surface, pos, { gain: (0.3 + 0.9 * k) * (surface === 'table' ? 0.6 : 1), rate: 0.9 + Math.random() * 0.16 + k * 0.06, near: 1.6, echo: surface === 'concrete' ? 0.35 : 0.22 });
  }
  gunshot(pos) { this.play('shot', pos, { gain: 1.7, near: 5, echo: 0.9 }); this.play('shot', pos, { gain: 0.7, rate: 0.55, near: 5, echo: 0.6 }); } // the second, slowed down, is the weight under it
  click(pos) { this.play('dry', pos, { gain: 1.3, near: 3, echo: 0.4 }); }
  cock(pos, delay = 0) { this.play('cock', pos, { gain: 0.8, near: 2.5, delay }); }
  spinCylinder(pos, delay = 0) { [1, 0.94, 0.85, 0.72].forEach((rate, i) => { this.play('spin', pos, { gain: 0.5 - i * 0.07, rate, delay: delay + i * 0.27, pick: i % 2, near: 2.5 }); }); }

  // A low hum and moving air that come up for the match.
  dread(level) {
    if (!this.hum) {
      const { ctx } = this, out = ctx.createGain(), low = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 240 });
      out.gain.value = 0; low.connect(out).connect(this.effects);
      for (const [f0, v] of [[55, 0.5], [58.2, 0.42], [82.6, 0.2], [110.7, 0.12]]) { const o = new OscillatorNode(ctx, { frequency: f0, type: 'triangle' }), g = new GainNode(ctx, { gain: v }); o.connect(g).connect(low); o.start(); }
      const n = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = n.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const air = new AudioBufferSourceNode(ctx, { buffer: n, loop: true }), band = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 190, Q: 1.4 }), sway = new OscillatorNode(ctx, { frequency: 0.07 }), depth = new GainNode(ctx, { gain: 80 });
      sway.connect(depth).connect(band.frequency); air.connect(band).connect(low); air.start(); sway.start();
      this.hum = out;
    }
    this.hum.gain.setTargetAtTime(level * 0.16, this.ctx.currentTime, 0.8);
  }

  tones(notes, type = 'triangle', gain = 0.16) {
    let t = this.ctx.currentTime;
    for (const [freq, len] of notes) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + len);
      o.connect(g).connect(this.effects); o.start(t); o.stop(t + len + 0.02);
      t += len * 0.7;
    }
  }
}
