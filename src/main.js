import * as THREE from 'three';
import { World, makeHit } from './physics.js';
import { Locomotion } from './locomotion.js';
import { Ragdoll } from './ragdoll.js';
import { AIM_TO_HAND, Revolver } from './revolver.js';
import { RULES } from './rules.js';
import { AvatarRenderer, makeColors, makePose } from './avatar.js';
import { buildLevel, KILL_Y, SPAWNS, TABLE } from './level.js';
import { buildScene, Panel } from './scene.js';
import { foggy } from './mood.js';
import { DesktopInput, XRInput } from './input.js';
import { Sound, micConstraints } from './sound.js';
import { Net, cleanCode, makeCode } from './net.js';
import { cleanName } from './protocol.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const now = () => performance.now() / 1000;
const COLORS = [0x4fb0a5, 0xe0603f, 0x5b7fd6, 0xf0b63a, 0x9a6cc4, 0x7fb84a, 0xe58aa8, 0xd8dde0];

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(1);
document.body.prepend(renderer.domElement);

const boxes = buildLevel(), world = new World(boxes);
const { scene, shadows, flash, mood } = buildScene(boxes);
const camera = new THREE.PerspectiveCamera(75, 1, 0.02, 60);
const rig = new THREE.Group();
rig.add(camera); scene.add(rig);
const avatars = new AvatarRenderer(scene);
const loco = new Locomotion(world), pose = makePose();
const wrist = new Panel(0.15, 0.09);
wrist.mesh.visible = false; scene.add(wrist.mesh);
const board = new Panel(1.5, 0.42, 1024); // floats over the table, turned to each viewer
board.mesh.visible = false; scene.add(board.mesh);
const gun = new Revolver(renderer);
scene.add(gun.object);
gun.object.traverse((o) => { if (o.material) foggy(o.material); });
const curtain = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 8), new THREE.MeshBasicMaterial({ color: 0, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
curtain.renderOrder = 100; curtain.frustumCulled = false; curtain.visible = false; scene.add(curtain);
const colorsOf = new Map();
const colors = (hex) => { if (!colorsOf.has(hex)) colorsOf.set(hex, makeColors(hex)); return colorsOf.get(hex); };

let sound = null, net = null, micStream = null, micMuted = false, needPlace = false, playing = false, mode = 'menu';
let profile = { name: 'Player', color: COLORS[Math.floor(Math.random() * COLORS.length)] };
const shown = new Set(), drawn = new Map(), tags = new Map(), muted = new Set();

// ---- menu ----
const saved = (() => { try { return JSON.parse(localStorage.getItem('palmbound')) ?? {}; } catch { return {}; } })();
if (COLORS.includes(saved.color)) profile.color = saved.color;
$('name').value = saved.name ?? ''; $('smooth').checked = !!saved.smooth;
$('code').value = cleanCode(params.get('room'));
for (const c of COLORS) {
  const b = document.createElement('button');
  b.type = 'button'; b.style.background = `#${c.toString(16).padStart(6, '0')}`;
  b.setAttribute('aria-label', `Colour ${COLORS.indexOf(c) + 1}`); b.setAttribute('aria-pressed', c === profile.color);
  b.onclick = () => { profile.color = c; for (const o of $('swatches').children) o.setAttribute('aria-pressed', o === b); };
  $('swatches').append(b);
}
const status = (t) => { $('status').textContent = t; };
(async () => {
  const ok = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  $('vr').disabled = !ok;
  $('vr').textContent = ok ? 'Play in VR' : 'No VR headset found';
  if (!isSecureContext) status('VR and voice need an https:// address.');
})();

let micAsked = false;
async function openMic() {
  if (!$('mic').checked || micAsked) return;
  micAsked = true;
  try { micStream = await navigator.mediaDevices.getUserMedia(micConstraints); } catch { status('No microphone, so others will not hear you.'); }
}

async function join() {
  if (net) return;
  profile = { ...profile, name: cleanName($('name').value) };
  try { localStorage.setItem('palmbound', JSON.stringify({ name: $('name').value, color: profile.color, smooth: $('smooth').checked })); } catch { /* private mode */ }
  sound = new Sound();
  sound.resume();
  const code = cleanCode($('code').value) || makeCode();
  await openMic();
  const url = new URL(location.href);
  url.searchParams.set('room', code);
  history.replaceState(null, '', url);
  net = new Net({
    code, profile, stream: micStream, lan: params.has('lan'), now,
    onStream: (id, s) => { sound.addVoice(id, s); sound.setMuted(id, muted.has(id)); },
    onLeave: (id) => { sound.removeVoice(id); tags.get(id)?.dispose(); tags.delete(id); },
    onChange: showPlayers,
    onError: (e) => {
      notice(e.code === 'room-full' ? 'That room is full.' : e.code === 'relay-failed' ? 'Can’t reach the matchmaking servers. You can still play alone.'
        : e.code === 'peer-connect-failed' ? 'A player’s network blocked the direct connection.' : `Connection problem: ${e.code}`);
      console.warn('[net]', e.code, e.message);
    },
  });
  place(freeChair());
  showPlayers(); showMic();
}

let noticeText = '', noticeUntil = 0;
function notice(t, seconds = 6) { noticeText = t; noticeUntil = now() + seconds; status(t); }

function start(m) {
  mode = m; playing = true; desktop.active = m === 'desktop';
  $('menu').hidden = true; $('hud').hidden = false; $('help').hidden = m !== 'desktop';
}
$('desk').onclick = async () => {
  $('desk').disabled = $('vr').disabled = true;
  try { await join(); start('desktop'); } catch (e) { status(`Could not start: ${e.message}`); $('desk').disabled = false; }
};
$('vr').onclick = async () => {
  $('desk').disabled = $('vr').disabled = true;
  try {
    // Ask for the microphone before VR hides the page. If answering took too long, VR needs a fresh press.
    await openMic();
    if (navigator.userActivation && !navigator.userActivation.isActive) {
      $('vr').textContent = 'Enter VR'; $('desk').disabled = $('vr').disabled = false;
      return;
    }
    const session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'] });
    await join();
    session.addEventListener('end', () => { start('desktop'); needPlace = true; wrist.mesh.visible = false; });
    await renderer.xr.setSession(session);
    renderer.xr.getReferenceSpace().addEventListener?.('reset', () => { needPlace = true; });
    needPlace = true;
    start('vr');
  } catch (e) { status(`Could not start VR: ${e.message}`); $('desk').disabled = $('vr').disabled = false; }
};

function toggleMic() {
  if (!micStream) return notice('Your microphone is off. Reload and allow it to talk.');
  micMuted = !micMuted;
  for (const t of micStream.getAudioTracks()) t.enabled = !micMuted;
  showMic();
}
const micText = () => (!micStream ? 'No mic' : micMuted ? 'Mic muted' : 'Mic on');
function showMic() { $('micBtn').textContent = micText(); }
$('micBtn').onclick = toggleMic;
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); notice('Invite link copied.'); } catch { notice(`Room code: ${net.code}`); }
};

function showPlayers() {
  if (!net) return;
  const rows = [{ id: null, name: `${profile.name} (you)`, color: profile.color }, ...net.players.values()];
  $('players').replaceChildren(...rows.map((p) => {
    const li = document.createElement('li'), dot = document.createElement('i'), name = document.createElement('span');
    dot.style.background = `#${p.color.toString(16).padStart(6, '0')}`; name.textContent = p.name;
    li.append(dot, name);
    if (p.id) {
      const b = document.createElement('button');
      b.textContent = muted.has(p.id) ? 'Unmute' : 'Mute';
      b.onclick = () => { muted.has(p.id) ? muted.delete(p.id) : muted.add(p.id); sound.setMuted(p.id, muted.has(p.id)); showPlayers(); };
      li.append(b);
    }
    return li;
  }));
}

// ---- game ----
const options = { onMute: toggleMic, smoothTurn: () => $('smooth').checked };
const desktop = new DesktopInput(loco, pose, renderer.domElement, options);
const xr = new XRInput(loco, pose, options);

const freeChair = () => { // a random seat nobody is on
  const free = SPAWNS.filter(([x, , z]) => ![...drawn.values()].some((p) => Math.hypot(p.head.x - x, p.head.z - z) < 0.6));
  return free[Math.floor(Math.random() * free.length)] ?? SPAWNS[0];
};
// Rig direction that makes the player's own view, however they are turned in their real room, face the table.
function faceTable(x, z) {
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(loco.headQuatLocal);
  return Math.atan2(x, z) - Math.atan2(-f.x, -f.z);
}
function place([x, y, z]) { loco.teleport(x, y, z, faceTable(x, z)); }

// ---- match ----
let seat = null, ghost = false, seenShot = null, seenMatch = null, darkness = 0;
const ragdolls = new Map(); // player id -> { body, color }
const isAlive = (id) => net.state.phase === 'play' && net.state.alive.includes(id);

function followMatch(dt) {
  const s = net.state, me = net.selfId;
  if (s.phase === 'play' && s.match !== seenMatch) { ragdolls.clear(); seenMatch = s.match; sound.spinCylinder(gun.object.position, 0.4); }
  const n = isAlive(me) ? s.seats[me] : null;
  if (n !== null && n !== undefined && seat?.n !== n) { // into the chair, floating just above it
    const [x, y, z] = SPAWNS[n];
    seat = { n, anchor: new THREE.Vector3(x, y + 0.57, z) };
    loco.sit(seat.anchor, faceTable(x, z)); desktop.pitch = -0.15; darkness = 1;
  } else if ((n === null || n === undefined) && seat) {
    const died = s.last.to === me && s.last.live;
    seat = null; loco.reset();
    if (died) { const [x, , z] = SPAWNS[freeCorner()]; place([x * 2.2, 0, z * 2.2]); darkness = 1.6; }
  }
  ghost = s.phase === 'play' && !isAlive(me);
  darkness = Math.max(0, darkness - dt * 1.4);

  if (seenShot === null) { if (me && (net.isHost || s.phase !== 'free')) seenShot = s.last.n; return; } // joined part way: skip old shots
  if (s.last.n === seenShot) return;
  seenShot = s.last.n;
  showShot(s.last);
}
const freeCorner = () => Math.floor(Math.random() * SPAWNS.length);

const poseOf = (id) => (id === net.selfId ? pose : drawn.get(id));
const muzzle = new THREE.Vector3(), aimDir = new THREE.Vector3(), toHead = new THREE.Vector3();
let flashLeft = 0;
function showShot({ from, to, live }) {
  gun.muzzle(muzzle); gun.shot(live);
  const nameOf = who, self = from === to;
  if (!live) {
    sound.click(muzzle);
    notice(self ? `Click. ${nameOf(to)} ${to === net.selfId ? 'live' : 'lives'}.` : `Click. ${nameOf(from)} missed ${to === net.selfId ? 'you' : nameOf(to)}: blank.`, 2.4);
    return;
  }
  sound.gunshot(muzzle); sound.spinCylinder(muzzle, 1.3);
  flashLeft = 0.09;
  if (from === net.selfId) for (const h of ['left', 'right']) xr.buzz(h, 1, 160);
  notice(`Bang! ${nameOf(to)} ${to === net.selfId ? 'are' : 'is'} out.`, 2.4);
  const victim = lastPose.get(to);
  if (!victim) return;
  if (self) aimDir.set(Math.random() - 0.5, 0.3, Math.random() - 0.5).normalize(); // topple somewhere
  else { gun.direction(aimDir); aimDir.y = Math.max(aimDir.y, 0) + 0.25; aimDir.normalize(); }
  ragdolls.set(to, { body: new Ragdoll(world, victim, aimDir.clone().multiplyScalar(3.6)), color: to === net.selfId ? profile.color : net.players.get(to)?.color ?? 0x888888 });
}
const lastPose = new Map(); // each living player's joints, kept so a body can fall from them

// Who the revolver points at: a player id or null. You count when the barrel is turned on your own head.
function aimedAt() {
  gun.muzzle(muzzle); gun.direction(aimDir);
  toHead.copy(pose.head).sub(muzzle);
  const own = toHead.length(), t = toHead.dot(aimDir);
  if (own < 0.12 || (own < 1 && t > 0 && toHead.addScaledVector(aimDir, -t).length() < 0.2)) return net.selfId;
  let best = null, nearest = Infinity;
  for (const [id, p] of drawn) {
    if (!isAlive(id)) continue;
    for (const drop of [0, 0.3]) {
      toHead.copy(p.head).sub(muzzle); toHead.y -= drop;
      const along = toHead.dot(aimDir);
      if (along <= 0 || along >= nearest) continue;
      if (toHead.addScaledVector(aimDir, -along).length() < 0.2 + along * 0.03) { best = id; nearest = along; }
    }
  }
  return best;
}

let target = null, pulled = true, askedFor = -1, pull = 0;
const restPos = new THREE.Vector3(), restQuat = new THREE.Quaternion();
function updateGun(dt, inVR) {
  const s = net.state, myTurn = isAlive(net.selfId) && s.turn === net.selfId;
  let holder = null, hand = null;
  pose.gun = null; target = null;
  desktop.gun = myTurn && !inVR;
  if (!desktop.gun) desktop.atSelf = false; else if (s.mustSelf) desktop.atSelf = true;
  if (myTurn) {
    if (inVR) { // squeeze either grip to pick it up, let go to put it down
      const held = held0 && xr.grip[held0] > 0.35 ? held0 : ['right', 'left'].find((h) => xr.grip[h] > 0.6) ?? null;
      pose.gun = held;
    } else pose.gun = 'right';
    if (pose.gun) { holder = pose; hand = pose.gun; }
  } else if (s.phase === 'play' && drawn.get(s.turn)?.gun) { holder = drawn.get(s.turn); hand = holder.gun; }
  held0 = pose.gun;
  if (holder && !cocked) sound.cock(holder[hand], s.cooldown > 1 ? 0.8 : 0); // not on top of the last shot
  cocked = !!holder;

  if (holder) {
    const at = hand === 'left' ? 0 : 3;
    if (holder === pose) {
      const aim = inVR ? xr.aim[hand] : desktop.gunAim;
      if (aim) pose[`${hand}Quat`].copy(loco.rigQuat).multiply(aim).multiply(AIM_TO_HAND);
      const squeeze = inVR ? xr.trigger[hand] : 0;
      pose.curls[at] = 0.55; pose.curls[at + 1] = 0.35 + 0.4 * squeeze; pose.curls[at + 2] = 0.95; // wrapped round the grip
    }
    pull = Math.max(0, Math.min(1, (holder.curls[at + 1] - 0.35) / 0.4));
    gun.holdIn(holder[hand], holder[`${hand}Quat`], hand === 'left' ? -1 : 1);
  } else { // lying on its side on the table, in front of whoever is next
    pull = 0;
    const n = s.phase === 'play' ? s.seats[s.turn] : null, a = n != null ? (n / SPAWNS.length) * Math.PI * 2 : 0, r = n != null ? 1.28 : 0;
    restPos.set(Math.sin(a) * r, TABLE.height + 0.024, Math.cos(a) * r);
    restQuat.setFromEuler(new THREE.Euler(0, a, 0)).multiply(sideways);
    gun.restAt(restPos, restQuat, dt);
  }
  gun.animate(dt, s.fired, pull);
  gun.object.updateMatrixWorld();

  if (holder === pose) {
    target = aimedAt();
    if (s.mustSelf && target !== net.selfId) target = null;
    const now1 = inVR ? xr.trigger[hand] > 0.75 : desktop.fire;
    if (now1 && !pulled && target && s.cooldown <= 0 && askedFor !== s.last.n) { askedFor = s.last.n; askedAt = now(); net.shoot(target); }
    pulled = now1;
    if (askedFor === s.last.n && now() - askedAt > 1.5) askedFor = -1; // the claim was lost, so allow another try
  } else pulled = true;
  desktop.fire = false;
}
let held0 = null, askedAt = 0, cocked = false;
const sideways = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

// What a hand is touching, or else what is under it.
const under = { depth: 0, normal: new THREE.Vector3(), box: null };
function surfaceAt(p) {
  const box = world.overlap(p, 0.12, 0, under) ? under.box : world.rayCast(p, ray, 6, hit) ? hit.box : null;
  return box?.tag === '' ? 'concrete' : box?.tag === 'table' || box?.tag === 'metal' ? 'table' : 'wood';
}
// With a keyboard there are no hands on the ground, so each stride counts as a touch. Others hear it the same way.
let stride = 0, airborne = false;
function step() {
  const walking = loco.grounded && Math.hypot(loco.velocity.x, loco.velocity.z) > 1, beat = Math.sin(now() * 9);
  stride = walking ? (Math.abs(beat) > 0.35 ? Math.sign(beat) : 0) : 0;
  loco.wasLeftTouching = stride > 0 || (airborne && loco.grounded); loco.wasRightTouching = stride < 0;
  airborne = !loco.grounded;
}

function updateSelf(dt, frame) {
  const space = renderer.xr.getReferenceSpace();
  const inVR = renderer.xr.isPresenting && frame && space;
  const input = inVR ? xr : desktop;
  if (inVR) {
    if (!xr.read(frame, space, dt)) return;
    if (needPlace) { needPlace = false; if (seat) loco.sit(seat.anchor, faceTable(seat.anchor.x, seat.anchor.z)); else place(freeChair()); }
    if (seat) loco.updateSeated(dt, seat.anchor); else loco.update(dt);
  } else {
    desktop.read(dt, now());
    if (needPlace) { needPlace = false; if (seat) loco.sit(seat.anchor, faceTable(seat.anchor.x, seat.anchor.z)); else place(freeChair()); }
    if (seat) loco.updateSeated(dt, seat.anchor); else loco.updateBodyOnly(dt);
  }
  if (!inVR && !seat) step();
  loco.head(pose.head); loco.headQuat(pose.headQuat);
  if (pose.head.y < KILL_Y) { place(freeChair()); loco.head(pose.head); }
  for (const [hand, last, touch, was] of [['left', loco.lastLeft, loco.wasLeftTouching, pose.leftTouch], ['right', loco.lastRight, loco.wasRightTouching, pose.rightTouch]]) {
    if (touch && !was) {
      const hit = Math.min(1, last.distanceTo(pose[hand]) / Math.max(dt, 1e-3) / 5);
      sound?.hit(surfaceAt(last), last, hit); xr.buzz(hand, 0.25 + hit * 0.6, 35);
    }
    pose[hand].copy(last);
    if (input[`${hand}Quat`]) pose[`${hand}Quat`].copy(loco.rigQuat).multiply(input[`${hand}Quat`]);
    pose[`${hand}Touch`] = touch;
  }
  rig.position.copy(loco.position); rig.quaternion.copy(loco.rigQuat);
  if (!inVR) { camera.position.copy(loco.headLocal); camera.quaternion.copy(loco.headQuatLocal); }
}

const body = new THREE.Vector3(), ray = new THREE.Vector3(0, -1, 0), hit = makeHit(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1);
function shadow(p, r) {
  if (shadows.count >= 32 || !world.rayCast(p, ray, 14, hit)) return;
  const k = r * (1 + hit.distance * 0.12);
  shadows.setMatrixAt(shadows.count++, M.compose(hit.point.addScaledVector(hit.normal, 0.006), Q.setFromUnitVectors(Z, hit.normal), S.set(k, k, k)));
}

const who = (id) => (id === net.selfId ? 'You' : net.players.get(id)?.name ?? 'Someone');
function headline() {
  const s = net.state;
  if (now() < noticeUntil) return noticeText;
  if (s.phase === 'countdown') return `Match starts in ${Math.ceil(s.left)}`;
  if (s.phase === 'play') {
    if (s.turn !== net.selfId) return `${who(s.turn)} ${s.mustSelf ? 'must shoot themself' : 'has the revolver'}`;
    return s.mustSelf ? 'Blank! Now shoot yourself' : 'Your turn: shoot someone, or yourself';
  }
  if (s.phase === 'results') return s.winner === net.selfId ? 'You survived. You win!' : s.winner ? `${who(s.winner)} survived and wins` : 'Nobody survived';
  return 'Waiting for one more player';
}
function detail() { // second line: what to do, then the odds
  const s = net.state;
  if (s.phase === 'results') return 'Next match soon';
  if (s.phase !== 'play') return s.phase === 'countdown' ? `${net.ids.length} players, ${RULES.chairs} chairs` : `Room ${net.code}`;
  const left = RULES.chambers - s.fired, odds = `1 round in ${left} ${left === 1 ? 'chamber' : 'chambers'}`;
  if (s.turn !== net.selfId || s.cooldown > 0) return ghost ? `You are a ghost. ${odds}` : odds;
  const time = `${Math.ceil(s.left)} s`;
  if (!pose.gun) return `Squeeze a grip to pick it up   ${time}`;
  if (target) return `Aiming at ${target === net.selfId ? 'YOURSELF' : who(target)}   ${time}`;
  return mode === 'vr' ? `Point it at ${s.mustSelf ? 'your own head' : 'a head'}, pull the trigger   ${time}` : `Look at a player and click, or press F for yourself   ${time}`;
}
let lastPhase = 'free', lastTick = 0, dreading = false;
function cues() {
  const s = net.state;
  if (s.phase !== lastPhase) {
    if (s.phase === 'play') sound.tones([[196, 0.25], [147, 0.6]], 'triangle', 0.14);
    if (s.phase === 'results') sound.tones([[294, 0.2], [370, 0.2], [440, 0.5]]);
    lastPhase = s.phase;
  }
  const tick = Math.ceil(s.left);
  if (s.phase === 'countdown' && tick !== lastTick && tick <= 5 && tick > 0) sound.tones([[660, 0.07]], 'square', 0.05);
  lastTick = tick;
}

let last = now();
const touches = new Map(), basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0));
const wristTurn = new THREE.Quaternion().setFromRotationMatrix(basis);
const stats = { frames: 0 };

renderer.setAnimationLoop((_, frame) => {
  const t = now(), dt = Math.min(Math.max(t - last, 1e-4), 0.05);
  last = t;
  avatars.begin(); shadows.count = 0;
  if (playing) {
    updateSelf(dt, frame);
    drawn.clear();
    for (const p of net.players.values()) {
      const r = p.buffer.sample(t);
      if (!r) continue;
      drawn.set(p.id, r);
    }
    updateGun(dt, renderer.xr.isPresenting);
    net.update(pose); // only now, so others get the hand as it aims the gun
    followMatch(dt);
    lastPose.clear(); shown.clear();
    for (const id of net.state.alive) { const p = poseOf(id); if (p) lastPose.set(id, AvatarRenderer.joints(p)); }
    for (const p of net.players.values()) {
      const r = drawn.get(p.id);
      if (!r) continue;
      const dead = net.state.phase === 'play' && !isAlive(p.id);
      if (dead && isAlive(net.selfId)) { // players at the table never see those who are out or only watching
        touches.delete(p.id);
        if (tags.has(p.id)) tags.get(p.id).mesh.visible = false;
        continue;
      }
      shown.add(p.id);
      avatars.draw(r, colors(p.color), { talk: sound.level(p.id), ghost: dead });
      if (!dead) shadow(r.head, 0.24);
      const was = touches.get(p.id) ?? {};
      if (r.leftTouch && !was.l) sound.hit(surfaceAt(r.left), r.left);
      if (r.rightTouch && !was.r) sound.hit(surfaceAt(r.right), r.right);
      touches.set(p.id, { l: r.leftTouch, r: r.rightTouch });
      let tag = tags.get(p.id);
      if (!tag) { tag = new Panel(0.6, 0.12, 256); tags.set(p.id, tag); scene.add(tag.mesh); }
      tag.draw([[p.name, target === p.id ? '#ff6a4d' : dead ? '#9fb2c8' : '#ffffff']], '');
      tag.mesh.visible = true;
      tag.mesh.position.copy(r.head).setY(r.head.y + 0.28);
      tag.mesh.lookAt(pose.head);
    }
    avatars.draw(pose, colors(profile.color), { hideHead: true, ghost });
    for (const { body: b, color } of ragdolls.values()) { b.update(dt); avatars.drawRagdoll(b, colors(color)); shadow(b.body, 0.2); }
    flashLeft = Math.max(0, flashLeft - dt);
    flash.intensity = flashLeft > 0 ? 40 : 0;
    if (flashLeft > 0) { gun.muzzle(flash.position); avatars.glow(flash.position, 0.035 + Math.random() * 0.03); avatars.glow(gun.direction(aimDir).multiplyScalar(0.06).add(flash.position), 0.025); }
    shadow(pose.head, 0.24); shadow(pose.left, 0.06); shadow(pose.right, 0.06);
    cues();
    const inMatch = net.state.phase === 'play' || net.state.phase === 'results';
    mood.update(dt, inMatch, net.state.phase === 'play' && !isAlive(net.selfId));
    if (inMatch !== dreading) { dreading = inMatch; sound.dread(inMatch ? 1 : 0); }
    sound.update(pose.head, pose.headQuat, (id) => drawn.get(id)?.head);
    const line = headline(), sub = detail();
    if ($('top').textContent !== line) $('top').textContent = line;
    if ($('sub').textContent !== sub) $('sub').textContent = sub;
    $('cross').hidden = !(desktop.gun && mode === 'desktop');
    board.mesh.visible = mode === 'vr';
    if (board.mesh.visible) { board.draw([[line, '#ffd27a'], [sub, target ? '#ff8a6b' : '#ffffff']], ''); board.mesh.position.set(0, 1.72, 0); board.mesh.lookAt(pose.head.x, 1.6, pose.head.z); }
    curtain.visible = darkness > 0; curtain.material.opacity = Math.min(1, darkness); curtain.position.copy(pose.head);
    if (mode === 'vr') {
      wrist.mesh.visible = true;
      wrist.mesh.position.set(-0.055, 0.12, 0).applyQuaternion(pose.leftQuat).add(pose.left);
      wrist.mesh.quaternion.copy(pose.leftQuat).multiply(wristTurn);
      wrist.draw([[line, '#ffd27a'], [`Room ${net.code}   ${net.ids.length} here`, '#ffffff'], [`${micText()} (X)`, micMuted || !micStream ? '#ff9b80' : '#9be8b0']]);
    }
  } else { // slow circle of the table behind the menu
    rig.position.set(0, 0, 0); rig.quaternion.identity();
    camera.position.set(Math.cos(t * 0.05) * 5, 2.1, Math.sin(t * 0.05) * 5); camera.lookAt(0, 0.8, 0);
  }
  avatars.end(); shadows.instanceMatrix.needsUpdate = true;
  renderer.render(scene, camera);
  stats.frames++;
});

function resize() {
  if (renderer.xr.isPresenting) return;
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
addEventListener('pagehide', () => net?.leave());

if (params.has('debug')) window.palmbound = { scene, camera, loco, pose, world, renderer, stats, shown, mood, get net() { return net; }, get sound() { return sound; }, drawn, place, gun, xr, desktop, ragdolls, get seat() { return seat; }, get ghost() { return ghost; }, get target() { return target; } };
