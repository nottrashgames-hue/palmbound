import * as THREE from 'three';
import { LAMP_Y } from './level.js';

export function buildScene(boxes) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070a);
  // Dark, but never black: a little cool light keeps far players and walls readable.
  scene.add(new THREE.HemisphereLight(0x8a9cc4, 0x3a2e30, 1.1));
  const lamp = new THREE.SpotLight(0xffc27a, 34, 0, 1.2, 0.7, 1.6);
  lamp.position.set(0, LAMP_Y, 0);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.camera.near = 0.2; lamp.shadow.camera.far = 12;
  lamp.shadow.bias = -0.0005; lamp.shadow.normalBias = 0.02;
  lamp.shadow.autoUpdate = false; lamp.shadow.needsUpdate = true; // the room never moves, so its shadows are drawn once
  scene.add(lamp, lamp.target);
  const flash = new THREE.PointLight(0xffd08a, 0, 9, 1.4); // muzzle flash
  scene.add(flash);

  // One draw call for the room. Wood gets planks and grain; the rest gets faint 1 m lines, which help
  // the eye judge speed and reach. Both follow world position, so the table's boxes join invisibly.
  const mat = new THREE.MeshLambertMaterial();
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float kind; varying float vK; varying vec3 vW; varying vec3 vN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvK = kind; vW = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz; vN = normalize(mat3(instanceMatrix) * (normal / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz))));');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying float vK; varying vec3 vW; varying vec3 vN;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vK > 0.5 && vK < 1.5) {
          float across = vW.z * 5.0 + (abs(vN.y) < 0.5 ? vW.y * 5.0 : 0.0), plank = floor(across);
          float edge = abs(fract(across) - 0.5) * 2.0, w = fwidth(across) * 2.0;
          float grain = noise(vec2(vW.x * 3.0 + plank * 7.0, across * 14.0));
          float fade = 1.0 - smoothstep(0.1, 0.6, fwidth(across) * 14.0);
          diffuseColor.rgb *= 0.86 + 0.2 * hash(vec2(plank, 3.0)) + (grain - 0.5) * 0.4 * fade;
          diffuseColor.rgb *= 1.0 - 0.4 * smoothstep(0.96 - w, 0.96 + w * 0.2, edge);
        } else if (vK < 0.5) {
          vec3 g = abs(fract(vW - 0.5) - 0.5) / max(fwidth(vW), vec3(1e-4));
          g += step(0.7, abs(vN)) * 100.0;
          diffuseColor.rgb *= 1.0 - 0.2 * (1.0 - min(min(g.x, min(g.y, g.z)), 1.0));
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (vK > 1.5) totalEmissiveRadiance += diffuseColor.rgb;');
  };
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, boxes.length);
  mesh.geometry.setAttribute('kind', new THREE.InstancedBufferAttribute(new Float32Array(boxes.map((b) => ({ wood: 1, glow: 2 })[b.tag] ?? 0)), 1));
  mesh.castShadow = mesh.receiveShadow = true;
  const m = new THREE.Matrix4(), c = new THREE.Color();
  boxes.forEach((b, i) => {
    mesh.setMatrixAt(i, m.compose(b.center, b.quat, b.half.clone().multiplyScalar(2)));
    mesh.setColorAt(i, c.set(b.color));
  });
  mesh.frustumCulled = false;
  scene.add(mesh);

  const shadows = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20),
    new THREE.MeshBasicMaterial({ color: 0x0b1620, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 32);
  shadows.frustumCulled = false; shadows.count = 0;
  scene.add(shadows);
  return { scene, shadows, flash };
}

// A small text panel drawn on a canvas, redrawn only when its text changes.
export class Panel {
  constructor(w, h, px = 512) {
    this.canvas = Object.assign(document.createElement('canvas'), { width: px, height: Math.round((px * h) / w) });
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, fog: false }));
    this.key = null;
  }
  draw(lines, background = '#17212b') {
    const key = background + JSON.stringify(lines);
    if (key === this.key) return;
    this.key = key;
    const g = this.canvas.getContext('2d'), { width: w, height: h } = this.canvas;
    g.clearRect(0, 0, w, h);
    if (background) { g.fillStyle = background; g.fillRect(0, 0, w, h); }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    lines.forEach(([text, color], i) => {
      const size = (h / lines.length) * 0.66;
      g.font = `bold ${size}px "Trebuchet MS", Verdana, sans-serif`;
      if (!background) { g.lineWidth = size * 0.16; g.strokeStyle = '#17212b'; g.strokeText(text, w / 2, (h * (i + 0.5)) / lines.length, w * 0.94); }
      g.fillStyle = color; g.fillText(text, w / 2, (h * (i + 0.5)) / lines.length, w * 0.94);
    });
    this.texture.needsUpdate = true;
  }
  dispose() { this.texture.dispose(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.removeFromParent(); }
}
