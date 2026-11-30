import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";

const canvas = document.querySelector("#game-canvas");
const loading = document.querySelector("#loading");
const stateEl = document.querySelector("#state");
const ammoEl = document.querySelector("#ammo");
const enemiesEl = document.querySelector("#enemies");
const messageEl = document.querySelector("#message");
const crosshair = document.querySelector("#crosshair");
const restartButton = document.querySelector("#restart");

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9db4c4);
scene.fog = new THREE.Fog(0x9db4c4, 18, 85);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 150);
camera.position.set(0, 1.65, 4);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

scene.add(new THREE.HemisphereLight(0xddeeff, 0x59616a, 2.0));
const sun = new THREE.DirectionalLight(0xfff0d5, 2.2);
sun.position.set(-8, 15, 8);
sun.castShadow = true;
scene.add(sun);

const mat = (color, roughness=0.9) => new THREE.MeshStandardMaterial({ color, roughness });
const floorMat = mat(0x626a65);
const wallMat = mat(0x777b79);
const darkMat = mat(0x343a3d);
const enemyMat = new THREE.MeshStandardMaterial({ color:0x9c3028, roughness:.8 });
const hitMat = new THREE.MeshStandardMaterial({ color:0xffc14d, emissive:0x662200 });

const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 120), floorMat);
floor.rotation.x = -Math.PI/2;
floor.position.set(0, -0.04, -45);
floor.receiveShadow = true;
scene.add(floor);

// Simple corridor and cover props. The camera moves forward along negative Z.
for (const side of [-1, 1]) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1.2, 5, 110), wallMat);
  wall.position.set(side * 7.2, 2.5, -48);
  wall.castShadow = true; wall.receiveShadow = true; scene.add(wall);
}
for (let z=-12; z>-100; z-=12) {
  const left = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.5, 1.1), darkMat);
  left.position.set(-4.5, .75, z); left.castShadow=true; scene.add(left);
  const right = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.5, 1.1), darkMat);
  right.position.set(4.5, .75, z-5); right.castShadow=true; scene.add(right);
}

// Cover segments are authored as level data, not inferred from scenery.
const coverSegments = [
  { start: 22, end: 31, side: 1, wallX: 2.25 },
  { start: 54, end: 64, side: -1, wallX: -2.25 }
];
const coverMeshes = [];
for (const c of coverSegments) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(.55, 2.2, 8), wallMat);
  wall.position.set(c.wallX, 1.1, -(c.start+c.end)/2);
  wall.castShadow=true; wall.receiveShadow=true; scene.add(wall); coverMeshes.push(wall);
}

const enemies = [];
function addEnemy(z, x, y=1.0) {
  const group = new THREE.Group();
  group.position.set(x, 0, -z);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(.32, .72, 4, 8), enemyMat);
  body.position.y = y; body.castShadow=true; group.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.23, 12, 10), mat(0xc89a7a));
  head.position.y = y + .62; head.castShadow=true; group.add(head);
  group.userData.alive = true;
  group.userData.body = body;
  scene.add(group); enemies.push(group);
}
addEnemy(15, -1.6);
addEnemy(19, 2.0);
addEnemy(40, 1.2);
addEnemy(47, -2.1);
addEnemy(72, 0.2);

const raycaster = new THREE.Raycaster();
const center = new THREE.Vector2(0,0);
const clock = new THREE.Clock();
const MAX_AMMO = 12;
let ammo = MAX_AMMO;
let reserve = 48;
let progress = 0;
let yaw = 0;
let pitch = 0;
let pointerDown = false;
let lastPointer = null;
let state = "moving"; // moving | cover | reloading | finished
let coverIndex = 0;
let fireCooldown = 0;
let reloadTimer = 0;
let coverBlend = 0;
let resumeRequested = false;
const MOVE_SPEED = 3.0;
const LOOK_SENSITIVITY = 0.0025;
const FIRE_INTERVAL = 0.28;

function setState(next, message) {
  state = next;
  stateEl.textContent = ({moving:"이동 / 조준", cover:"엄폐", reloading:"재장전", finished:"구간 완료"})[next];
  if (message) messageEl.textContent = message;
}
function updateHud() {
  ammoEl.textContent = `${ammo} / ${MAX_AMMO}  ·  예비 ${reserve}`;
  enemiesEl.textContent = enemies.filter(e=>e.userData.alive).length;
}
function activeCover() {
  return coverSegments[coverIndex] || null;
}
function isInCoverZone() {
  const c = activeCover();
  return !!c && progress >= c.start && progress <= c.end;
}
function beginCover() {
  if (state !== "moving" || !isInCoverZone()) return;
  pointerDown = false;
  setState("cover", "엄폐 중 · 화면을 터치하면 다시 진행");
  resumeRequested = false;
  if (ammo < MAX_AMMO && reserve > 0) {
    setState("reloading", "엄폐 중 자동 재장전");
    reloadTimer = 1.65;
  }
}
function resumeFromCover() {
  if (state !== "cover") return;
  setState("moving", "조준하여 적을 섬멸하세요");
  coverIndex++;
  progress = Math.max(progress, coverSegments[coverIndex-1].end + .15);
  pointerDown = true;
  lastPointer = null;
}
function tryFire(dt) {
  fireCooldown -= dt;
  if (state !== "moving" || fireCooldown > 0 || ammo <= 0) return;
  raycaster.setFromCamera(center, camera);
  const targets = enemies.filter(e=>e.userData.alive);
  const hits = raycaster.intersectObjects(targets, true);
  const targetHit = hits.find(h => h.object.parent?.userData?.alive || h.object.parent?.parent?.userData?.alive);
  if (!targetHit) { crosshair.classList.remove("hit"); return; }
  let target = targetHit.object.parent;
  if (!target.userData.alive) target = target.parent;
  if (!target?.userData?.alive) return;
  ammo--;
  target.userData.alive = false;
  target.visible = false;
  fireCooldown = FIRE_INTERVAL;
  crosshair.classList.add("hit");
  messageEl.textContent = "명중 · 적 제거";
  updateHud();
}
function updateCamera(dt) {
  const c = activeCover();
  const targetX = state === "cover" || state === "reloading" ? (c?.wallX ?? 0) - (c?.side ?? 1)*.75 : 0;
  const targetY = state === "cover" || state === "reloading" ? 1.05 : 1.65;
  const targetZ = -progress + 4;
  camera.position.x = THREE.MathUtils.damp(camera.position.x, targetX + Math.sin(yaw)*.08, 7, dt);
  camera.position.y = THREE.MathUtils.damp(camera.position.y, targetY, 7, dt);
  camera.position.z = THREE.MathUtils.damp(camera.position.z, targetZ, 7, dt);
  camera.rotation.order = "YXZ";
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
}
function update(dt) {
  if (state === "moving") {
    const nextCover = activeCover();
    if (nextCover && progress >= nextCover.start) {
      // Stop at the cover line until the player releases input to take cover.
      progress = nextCover.start;
      if (!pointerDown) beginCover();
    } else {
      progress += MOVE_SPEED * dt;
    }
  } else if (state === "reloading") {
    reloadTimer -= dt;
    if (reloadTimer <= 0) {
      const needed = MAX_AMMO - ammo;
      const loaded = Math.min(needed, reserve);
      ammo += loaded; reserve -= loaded;
      updateHud();
      setState("cover", "재장전 완료 · 화면을 터치하면 진행");
    }
  }
  if (state === "moving") tryFire(dt);
  updateCamera(dt);
  if (progress > 88 && state === "moving") setState("finished", "구간 완료");
}
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), .05);
  update(dt);
  renderer.render(scene, camera);
}
animate();

function pointerStart(e) {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  e.preventDefault();
  if (state === "cover") { resumeFromCover(); }
  else if (state === "reloading") { return; }
  pointerDown = true;
  lastPointer = { x:e.clientX, y:e.clientY };
  try { canvas.setPointerCapture(e.pointerId); } catch {}
}
function pointerMove(e) {
  if (!pointerDown || !lastPointer || (state !== "moving")) return;
  e.preventDefault();
  const dx = e.clientX - lastPointer.x;
  const dy = e.clientY - lastPointer.y;
  yaw -= dx * LOOK_SENSITIVITY;
  pitch = THREE.MathUtils.clamp(pitch - dy * LOOK_SENSITIVITY, -0.62, 0.62);
  lastPointer = { x:e.clientX, y:e.clientY };
}
function pointerEnd(e) {
  if (!pointerDown) return;
  e.preventDefault();
  pointerDown = false;
  lastPointer = null;
  if (state === "moving" && isInCoverZone()) beginCover();
}
canvas.addEventListener("pointerdown", pointerStart, {passive:false});
canvas.addEventListener("pointermove", pointerMove, {passive:false});
canvas.addEventListener("pointerup", pointerEnd, {passive:false});
canvas.addEventListener("pointercancel", pointerEnd, {passive:false});
canvas.addEventListener("contextmenu", e=>e.preventDefault());

function reset() {
  ammo = MAX_AMMO; reserve = 48; progress = 0; yaw = 0; pitch = 0;
  pointerDown = false; lastPointer = null; coverIndex = 0; fireCooldown = 0; reloadTimer = 0;
  enemies.forEach(e=>{ e.userData.alive=true; e.visible=true; });
  camera.position.set(0,1.65,4);
  setState("moving", "화면을 누르고 움직여 조준하세요");
  updateHud();
}
restartButton.addEventListener("click", reset);
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));
});
updateHud();
loading.style.display = "none";
