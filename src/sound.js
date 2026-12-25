// Voice chat and synthesized sounds, all placed in 3D around the listener.
import { Vector3 } from 'three';

export const micConstraints = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
const f = new Vector3(), u = new Vector3();

export class Sound {
  constructor() {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    this.master = this.ctx.createDynamicsCompressor();
    this.master.connect(this.ctx.destination);
    this.effects = this.ctx.createGain(); // ducked while someone talks
    this.effects.connect(this.master);
    this.voices = new Map();
    const n = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.2, this.ctx.sampleRate), d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = n;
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

  slap(pos, strength = 0.5) {
    const t = this.ctx.currentTime, g = this.ctx.createGain(), p = this.panner(1.5), s = this.ctx.createBufferSource(), b = this.ctx.createBiquadFilter();
    s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    b.type = 'bandpass'; b.frequency.value = 280 + Math.random() * 160; b.Q.value = 1.1;
    g.gain.setValueAtTime(0.25 + 0.9 * strength, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    this.place(p, pos);
    s.connect(b).connect(g).connect(p).connect(this.effects);
    s.start(t); s.stop(t + 0.15); s.onended = () => p.disconnect();
  }
  // One burst of filtered noise, placed in the room.
  burst(pos, { type = 'lowpass', from, to = from, q = 0.7, gain, length, delay = 0, near = 2 }) {
    const t = this.ctx.currentTime + delay, g = this.ctx.createGain(), p = this.panner(near), s = this.ctx.createBufferSource(), b = this.ctx.createBiquadFilter();
    s.buffer = this.noise; s.loop = true; b.type = type; b.Q.value = q;
    b.frequency.setValueAtTime(from, t); b.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0008, t + length);
    this.place(p, pos);
    s.connect(b).connect(g).connect(p).connect(this.effects);
    s.start(t); s.stop(t + length + 0.02); s.onended = () => p.disconnect();
  }
  gunshot(pos) {
    this.burst(pos, { type: 'highpass', from: 1500, gain: 0.8, length: 0.05 });
    this.burst(pos, { from: 5200, to: 300, gain: 1.3, length: 0.28 });
    this.burst(pos, { from: 900, to: 90, gain: 0.7, length: 1.1, delay: 0.03 }); // the room answering
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.2);
    g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(this.effects); o.start(t); o.stop(t + 0.27);
  }
  click(pos, delay = 0, gain = 0.8) {
    this.burst(pos, { type: 'bandpass', from: 2600, q: 5, gain, length: 0.03, delay });
    this.burst(pos, { type: 'bandpass', from: 900, q: 3, gain: gain * 0.6, length: 0.05, delay: delay + 0.008 });
  }
  spinCylinder(pos, delay = 0) { for (let i = 0; i < 14; i++) this.click(pos, delay + 0.035 * i + 0.0035 * i * i, 0.22); }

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
