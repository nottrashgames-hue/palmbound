import * as THREE from 'three';
import { LAMP_Y } from './level.js';
import { Mood, foggy } from './mood.js';

// The three surfaces as one layered texture: concrete, floor planks, polished wood.
function layered(data, size, color) {
  const t = new THREE.DataArrayTexture(data, size, size, 3);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
const layers = (rgb, color) => layered(new Uint8Array(rgb.flatMap((c) => [...c, 255])), 1, color); // plain colours until the pictures arrive
async function loadLayers(url, color) { // the picture holds the three squares one above the other
  const img = await createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none' });
  const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0); img.close();
  return layered(new Uint8Array(g.getImageData(0, 0, c.width, c.height).data.buffer), c.width, color);
}

export function buildScene(boxes) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070a);
  // Dark, but never black: a little cool light keeps far players and walls readable.
  const sky = new THREE.HemisphereLight(0x9fb0d0, 0x4a3c3a, 0.95);
  scene.add(sky);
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

  // One draw call for the room. Its surfaces are photographs of concrete, planks and polished wood, laid
  // on in metres. Walls, floor and table follow world position, so the table's boxes join invisibly;
  // chair parts follow their own shape, with the grain along their length.
  const maps = { tColor: { value: layers([[91, 89, 84], [91, 74, 57], [89, 52, 19]], true) }, tDetail: { value: layers([[128, 128, 176], [128, 128, 154], [128, 128, 84]]) } };
  loadLayers('textures/color.webp', true).then((t) => { maps.tColor.value = t; }).catch(() => console.warn('[room] textures did not load'));
  loadLayers('textures/detail.jpg').then((t) => { maps.tDetail.value = t; }).catch(() => {});
  const mat = new THREE.MeshStandardMaterial({ metalness: 0 });
  mat.userData.key = 'room';
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, maps);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 look; varying float vLayer; varying vec2 vAt; varying vec3 vAlong; varying vec3 vAcross; varying vec3 vOut;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        mat3 turn = mat3(instanceMatrix[0].xyz / size.x, instanceMatrix[1].xyz / size.y, instanceMatrix[2].xyz / size.z);
        vOut = turn * normal; vLayer = look.x;
        if (look.y < 0.5) {
          vec3 at = (instanceMatrix * vec4(position, 1.0)).xyz; bool level = abs(vOut.y) > 0.5;
          vAlong = level ? vec3(1.0, 0.0, 0.0) : normalize(vec3(vOut.z, 0.0, -vOut.x)); vAcross = level ? vec3(0.0, 0.0, 1.0) : vec3(0.0, -1.0, 0.0);
          vAt = vec2(dot(at, vAlong), dot(at, vAcross)) / look.z;
        } else {
          vec3 g = look.w < 0.5 ? vec3(1.0, 0.0, 0.0) : look.w < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
          if (abs(dot(normal, g)) > 0.5) g = g.yzx;
          vec3 h = cross(normal, g), at = position * size;
          vAlong = turn * g; vAcross = turn * h; vAt = vec2(dot(at, g), dot(at, h)) / look.z + vec2(0.37, 0.61) * float(gl_InstanceID);
        }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2DArray tColor, tDetail; varying float vLayer; varying vec2 vAt; varying vec3 vAlong; varying vec3 vAcross; varying vec3 vOut;')
      .replace('#include <map_fragment>', `vec3 detail = vec3(0.5, 0.5, 0.6);
        if (vLayer > -0.5) { diffuseColor.rgb *= texture(tColor, vec3(vAt, vLayer)).rgb; detail = texture(tDetail, vec3(vAt, vLayer)).rgb; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(detail.z + 0.08, 0.25, 1.0);')
      .replace('#include <normal_fragment_maps>', `vec2 bump = (detail.xy * 2.0 - 1.0) * 1.2;
        if (vLayer > -0.5) normal = normalize(mat3(viewMatrix) * (vAlong * bump.x + vAcross * bump.y + vOut * sqrt(max(0.05, 1.0 - dot(bump, bump)))));`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (vLayer < -1.5) totalEmissiveRadiance += diffuseColor.rgb;');
  };
  foggy(mat);
  // look: texture layer (-1 plain, -2 glowing), follow own shape, metres per repeat, long axis
  const LOOK = { '': [0, 0, 3], floor: [1, 0, 2.2], table: [2, 0, 1.3], wood: [2, 1, 0.9], metal: [-1, 0, 1], glow: [-2, 0, 1] };
  const looks = new Float32Array(boxes.flatMap((b) => [...LOOK[b.tag], b.half.x >= b.half.y && b.half.x >= b.half.z ? 0 : b.half.y >= b.half.z ? 1 : 2]));
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, boxes.length);
  mesh.geometry.setAttribute('look', new THREE.InstancedBufferAttribute(looks, 4));
  mesh.castShadow = mesh.receiveShadow = true;
  const m = new THREE.Matrix4(), c = new THREE.Color();
  boxes.forEach((b, i) => {
    mesh.setMatrixAt(i, m.compose(b.center, b.quat, b.half.clone().multiplyScalar(2)));
    mesh.setColorAt(i, c.set(b.color));
  });
  mesh.frustumCulled = false;
  scene.add(mesh);

  const shadows = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20),
    foggy(new THREE.MeshBasicMaterial({ color: 0x05070a, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })), 32);
  shadows.frustumCulled = false; shadows.count = 0;
  scene.add(shadows);
  return { scene, shadows, flash, mood: new Mood(sky, lamp) };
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
