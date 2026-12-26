// The look of a match: a ring of dark, drifting fog around the table, and a failing lamp. The fog is
// worked out inside the materials of whatever stands in it, so it costs no extra see-through layers.
import * as THREE from 'three';

export const FOG_RADIUS = 2.75; // from the middle of the table, just behind the chairs
const noise = (() => { // soft tiling noise
  const n = 128, data = new Uint8Array(n * n * 4), octaves = [8, 16, 32].map((c) => ({ c, v: Float32Array.from({ length: c * c }, Math.random) }));
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let sum = 0, amp = 0.55;
    for (const { c, v } of octaves) {
      const fx = (x / n) * c, fy = (y / n) * c, i = Math.floor(fx), j = Math.floor(fy), u = smooth(fx - i), w = smooth(fy - j), at = (a, b) => v[(b % c) * c + (a % c)];
      sum += amp * ((at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w); amp *= 0.5;
    }
    const k = (y * n + x) * 4; data[k] = data[k + 1] = data[k + 2] = Math.min(255, sum * 255); data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
})();
const uniforms = { uFog: { value: 0 }, uFogTime: { value: 0 }, uMist: { value: noise } };

const FRAGMENT = `
  uniform float uFog, uFogTime; uniform sampler2D uMist; varying vec3 vFogW;
  float mistAt(vec3 p) {
    float a = atan(p.z, p.x) / 6.2831853;
    return texture2D(uMist, vec2(a * 3.0 + uFogTime * 0.008, p.y * 0.3 - uFogTime * 0.012)).r * texture2D(uMist, vec2(a * 5.0 - uFogTime * 0.013, p.y * 0.5 + uFogTime * 0.006 + 0.37)).r * 2.2;
  }
  vec3 throughFog(vec3 color) {
    // how much of the line of sight runs outside the clear circle around the table
    vec3 d = vFogW - cameraPosition; float len = length(d);
    float a = max(dot(d.xz, d.xz), 1e-6), b = dot(cameraPosition.xz, d.xz), c = dot(cameraPosition.xz, cameraPosition.xz) - ${(FOG_RADIUS ** 2).toFixed(4)};
    float h = b * b - a * c, t0 = 0.0, t1 = 0.0;
    if (h > 0.0) { h = sqrt(h); t0 = clamp((-b - h) / a, 0.0, 1.0); t1 = clamp((-b + h) / a, 0.0, 1.0); }
    float outside = len * (1.0 - t1 + t0), beyond = len * (1.0 - t1);
    vec3 way = d / max(len, 1e-4), edge = cameraPosition + d * t1;
    float near = mistAt(edge + way * min(beyond, 0.25)), far = mistAt(edge + way * min(beyond, 1.1) + vec3(0.0, 0.7, 0.0));
    float mist = near * 0.6 + far * 0.4;
    float thick = 1.0 - exp(-outside * (0.7 + 2.6 * mist));
    float creep = texture2D(uMist, vFogW.xz * 0.22 + uFogTime * vec2(0.011, -0.007)).r * texture2D(uMist, vFogW.zx * 0.37 - uFogTime * 0.009).r * 2.2;
    mist = mix(creep, mist, smoothstep(0.0, 0.8, outside)); // along the floor under the table too
    thick = max(thick, (0.25 + creep) * 0.8 * smoothstep(0.42, 0.0, vFogW.y));
    float low = 1.0 - smoothstep(0.2, 3.0, edge.y);
    vec3 tint = vec3(0.014, 0.017, 0.022) + vec3(0.12, 0.128, 0.14) * mist * mist * (0.35 + 0.65 * low);
    return mix(color, tint, thick * uFog);
  }`;

export function foggy(material) {
  if (material.userData.foggy) return material;
  material.userData.foggy = true;
  const inner = material.onBeforeCompile, key = `foggy-${material.type}-${material.userData.key ?? ''}`;
  material.onBeforeCompile = (s, r) => {
    inner.call(material, s, r);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFogW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 fogAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fogAt = instanceMatrix * fogAt;
        #endif
        vFogW = (modelMatrix * fogAt).xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FRAGMENT}`)
      .replace('#include <fog_fragment>', '#include <fog_fragment>\ngl_FragColor.rgb = throughFog(gl_FragColor.rgb);');
  };
  material.customProgramCacheKey = () => key;
  return material;
}

export class Mood {
  constructor(sky, lamp) { Object.assign(this, { sky, lamp, level: 0, fog: 0, time: 0, dip: 0, nextDip: 6 }); }
  // `inMatch` turns the lights down and brings the fog in. Those only watching see through more of it.
  update(dt, inMatch, watching) {
    const ease = (cur, to) => cur + (to - cur) * (1 - Math.exp(-dt * 1.8));
    this.level = ease(this.level, inMatch ? 1 : 0); this.fog = ease(this.fog, inMatch ? (watching ? 0.6 : 1) : 0);
    this.time += dt;
    // Slow sags in the light, a few seconds apart. Never a strobe.
    if (this.time > this.nextDip) { this.dip = 1; this.nextDip = this.time + 5 + Math.random() * 9; }
    this.dip = Math.max(0, this.dip - dt * 0.9);
    const sag = Math.sin(this.dip * Math.PI) ** 2 * 0.55 + (Math.sin(this.time * 2.1) + Math.sin(this.time * 3.7)) * 0.02;
    this.sky.intensity = 1.9 + (0.2 - 1.9) * this.level;
    this.lamp.intensity = (46 + (21 - 46) * this.level) * (1 - sag * this.level);
    uniforms.uFog.value = this.fog; uniforms.uFogTime.value = this.time;
    return 1 - sag * this.level;
  }
}
