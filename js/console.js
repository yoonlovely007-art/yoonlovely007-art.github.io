// 상단의 실버 3D 게임기 — 기존 사이트 코드를 그대로 옮긴 것 (작품 대표 이미지를 5초마다 보여줌)
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const PAUSE_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/></svg>';
const PLAY_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/></svg>';

const stage = document.getElementById("console-stage");
const pauseBtn = document.getElementById("console-pause");
const resetBtn = document.getElementById("console-reset");
const images = (window.PORTFOLIO.works || []).filter((w) => w.images && w.images.length).map((w) => w.images[0]);

const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
let playing = !motion.matches;
function syncPause() {
  pauseBtn.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
  const t = playing ? "회전 및 슬라이드 일시정지" : "회전 및 슬라이드 재생";
  pauseBtn.setAttribute("aria-label", t); pauseBtn.title = t;
}
syncPause();

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
} catch {
  document.getElementById("console-controls").hidden = true;
  document.getElementById("console-note").hidden = false;
}

if (renderer) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  stage.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 40);
  camera.position.set(0, 0.2, 7.2);
  camera.lookAt(0, 0, 0);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envRT = pmrem.fromScene(room, 0.04);
  scene.environment = envRT.texture;
  room.dispose(); pmrem.dispose();

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb2b3b6, 2));
  const key = new THREE.DirectionalLight(0xffffff, 5);
  key.position.set(-3, 6, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.normalBias = 0.03;
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5 });
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 2);
  rim.position.set(4, 0, -2);
  scene.add(rim);

  const g = new THREE.Group();
  scene.add(g);

  const silver = new THREE.MeshStandardMaterial({ color: 0xd5d6d8, metalness: 0.8, roughness: 0.28 });
  const silverDark = new THREE.MeshStandardMaterial({ color: 0xb5b6b9, metalness: 0.7, roughness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x292c30, metalness: 0.45, roughness: 0.28 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0x8b8e93, metalness: 0.82, roughness: 0.24 });

  const box = (w, h, d, r, mat, x, y, z) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 5, r), mat);
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
    g.add(m); return m;
  };
  box(1.54, 2.44, 0.26, 0.13, silverDark, 0, 0, -0.07);
  box(1.55, 2.45, 0.18, 0.12, silver, 0, 0, 0.095);
  box(1.33, 1.15, 0.055, 0.09, dark, 0, 0.47, 0.208);
  box(1.12, 0.89, 0.02, 0.04, new THREE.MeshPhysicalMaterial({ color: 0x30353a, metalness: 0.48, roughness: 0.11, clearcoat: 1, clearcoatRoughness: 0.06 }), 0, 0.48, 0.246);

  // 화면
  const screen = document.createElement("canvas");
  screen.width = 160; screen.height = 128;
  const sctx = screen.getContext("2d");
  sctx.fillStyle = "#30353a"; sctx.fillRect(0, 0, 160, 128);
  const tex = new THREE.CanvasTexture(screen);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.NearestFilter; tex.magFilter = THREE.NearestFilter; tex.generateMipmaps = false;
  const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.045, 0.812), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  screenMesh.position.set(0, 0.48, 0.263);
  screenMesh.visible = false;
  g.add(screenMesh);

  const cache = new Map(), pending = new Map();
  function load(src) {
    if (cache.has(src)) return Promise.resolve(cache.get(src));
    if (pending.has(src)) return pending.get(src);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onerror = () => resolve(null);
      img.onload = () => {
        try {
          const c = document.createElement("canvas"); c.width = 160; c.height = 128;
          const x = c.getContext("2d");
          x.fillStyle = "#303831"; x.fillRect(0, 0, 160, 128);
          const s = Math.min(160 / img.naturalWidth, 128 / img.naturalHeight);
          const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
          x.drawImage(img, Math.floor((160 - w) / 2), Math.floor((128 - h) / 2), w, h);
          const data = x.getImageData(0, 0, 160, 128), px = data.data;
          for (let i = 0; i < px.length; i += 4) {
            const row = Math.floor(i / 4 / 160), col = (i / 4) % 160;
            const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
            const noise = ((col * 17 + row * 29) % 11) - 5, scan = row % 3 === 0 ? 0.84 : 1;
            for (let k = 0; k < 3; k++) {
              const v = ((lum + (px[i + k] - lum) * 0.34) * 0.88 + 18 + noise + (k === 0 ? 3 : k === 2 ? -3 : 0)) * scan;
              px[i + k] = Math.max(0, Math.min(255, Math.round(v / 12) * 12));
            }
          }
          x.putImageData(data, 0, 0);
          if (cache.size >= 3) cache.delete(cache.keys().next().value);
          cache.set(src, c);
          resolve(c);
        } catch { resolve(null); }
      };
      img.src = src;
    });
    pending.set(src, p);
    p.finally(() => pending.delete(src));
    return p;
  }
  let slide = 0, token = 0;
  async function show(i) {
    const t = ++token;
    const c = await load(images[i]);
    if (t !== token) return;
    if (c) { sctx.drawImage(c, 0, 0); tex.needsUpdate = true; screenMesh.visible = true; }
    if (images.length > 1) load(images[(i + 1) % images.length]);
  }
  if (images.length) show(0);
  if (images.length > 1) setInterval(() => {
    if (!playing || document.hidden) return;
    slide = (slide + 1) % images.length; show(slide);
  }, 5000);

  // 화면 반사광
  const glare = new THREE.Shape();
  glare.moveTo(-0.54, 0.91); glare.lineTo(0.5, 0.91); glare.lineTo(-0.25, 0.06); glare.lineTo(-0.54, 0.06); glare.closePath();
  const glareMesh = new THREE.Mesh(new THREE.ShapeGeometry(glare), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.055, depthWrite: false }));
  glareMesh.position.z = 0.267;
  g.add(glareMesh);

  // 십자키
  const cross = new THREE.Shape(), a = 0.085, b = 0.245;
  [[-a, b], [a, b], [a, a], [b, a], [b, -a], [a, -a], [a, -b], [-a, -b], [-a, -a], [-b, -a], [-b, a], [-a, a]]
    .forEach(([x, y], i) => (i ? cross.lineTo(x, y) : cross.moveTo(x, y)));
  cross.closePath();
  const dpad = new THREE.Mesh(new THREE.ExtrudeGeometry(cross, { depth: 0.055, bevelEnabled: true, bevelSegments: 3, steps: 1, bevelSize: 0.015, bevelThickness: 0.015 }), chrome);
  dpad.position.set(-0.4, -0.43, 0.2); dpad.castShadow = true;
  g.add(dpad);

  const cyl = (r, h, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 48), mat);
    m.rotation.x = Math.PI / 2; m.position.set(x, y, z); m.castShadow = true;
    g.add(m); return m;
  };
  for (const [x, y] of [[0.23, -0.54], [0.5, -0.38]]) { cyl(0.132, 0.035, dark, x, y, 0.21); cyl(0.11, 0.08, chrome, x, y, 0.25); }
  box(0.18, 0.045, 0.035, 0.022, dark, -0.12, -0.92, 0.22);
  box(0.18, 0.045, 0.035, 0.022, dark, 0.15, -0.92, 0.22);
  for (let i = 0; i < 4; i++) box(0.023, 0.13, 0.01, 0.01, dark, 0.43 + i * 0.055, -0.91, 0.194);
  for (const [x, y] of [[-0.63, 1.06], [0.63, 1.06], [-0.63, -1.06], [0.63, -1.06]]) {
    cyl(0.027, 0.005, chrome, x, y, 0.19);
    box(0.025, 0.004, 0.008, 0.001, dark, x, y, 0.195);
  }
  box(0.025, 0.16, 0.05, 0.015, chrome, 0.788, 0.5, -0.02).rotation.z = 0.01;
  box(0.84, 0.89, 0.015, 0.05, silverDark, 0, -0.15, -0.215);
  box(0.31, 0.04, 0.013, 0.01, dark, 0, 0.48, -0.215);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -1.75; floor.receiveShadow = true;
  scene.add(floor);

  // 조작
  let base = -0.55, sway = 0, dragging = false, lastX = 0, t = 0, prev = 0;
  resetBtn.addEventListener("click", () => { base = -0.55; sway = 0; t = 0; });
  pauseBtn.addEventListener("click", () => { playing = !playing; syncPause(); });
  motion.addEventListener("change", () => { playing = !motion.matches; syncPause(); });
  stage.addEventListener("pointerdown", (e) => { dragging = true; lastX = e.clientX; stage.setPointerCapture(e.pointerId); });
  stage.addEventListener("pointermove", (e) => { if (dragging) { base += (e.clientX - lastX) * 0.012; lastX = e.clientX; } });
  const end = () => { dragging = false; };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
  stage.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); base += e.key === "ArrowLeft" ? -0.15 : 0.15; }
  });

  new ResizeObserver(() => {
    const { width, height } = stage.getBoundingClientRect();
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }).observe(stage);

  const frame = (now) => {
    requestAnimationFrame(frame);
    const dt = Math.min((now - prev) / 1000, 0.04);
    prev = now;
    if (playing && !dragging && !document.hidden) t += dt;
    sway = playing ? Math.sin(t * 0.35) * 0.23 : sway;
    g.rotation.set(0.09, base + sway, 0.09);
    g.position.y = Math.sin(t * 0.7) * 0.055;
    renderer.render(scene, camera);
  };
  requestAnimationFrame(frame);
}
