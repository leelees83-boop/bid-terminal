// 입찰 터미널 — 우주정거장 격납고(착륙 직후) 3D 배경
import * as THREE from 'three';
import { EffectComposer } from './three/postprocessing/EffectComposer.js';
import { RenderPass } from './three/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './three/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './three/postprocessing/OutputPass.js';
import { RoomEnvironment } from './three/environments/RoomEnvironment.js';

export function startHangar(canvas, opts = {}) {
  const mobile = innerWidth <= 900;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.still });
  } catch (e) { return null; }
  renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.25 : 1.6));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .85;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05090d);
  scene.fog = new THREE.FogExp2(0x08131c, 0.011);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;

  const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 400);
  const LOOK = new THREE.Vector3(0, 4.2, -14);

  /* ---------- helpers ---------- */
  const canvasTex = (w, h, draw, repeat) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
    return t;
  };
  const glow = (color, i = 4) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: i });
  const metal = (c, r = .4, m = .85) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const box = (w, h, d, mat, x, y, z, parent = scene) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); parent.add(m); return m; };

  /* ---------- hangar dimensions ---------- */
  const HW = 21, HH = 17, ZN = 30, ZF = -40; // half width, height, near z, far z (bay door)

  /* floor */
  const floorTex = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#10161b'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * .025})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    g.strokeStyle = '#05080b'; g.lineWidth = 6;
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * w / 4, 0); g.lineTo(i * w / 4, h); g.stroke(); g.beginPath(); g.moveTo(0, i * h / 4); g.lineTo(w, i * h / 4); g.stroke(); }
    g.strokeStyle = '#1c252d'; g.lineWidth = 2;
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * w / 4 + 4, 0); g.lineTo(i * w / 4 + 4, h); g.stroke(); }
    g.fillStyle = '#0b0f13';
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { g.beginPath(); g.arc(x * w / 4 + 22, y * h / 4 + 22, 5, 0, 7); g.fill(); }
  }, [10, 14]);
  const floorRough = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#5a5a5a'; g.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) { const v = 60 + Math.random() * 120 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); } }, [30, 40]);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(HW * 2, ZN - ZF + 30), new THREE.MeshStandardMaterial({ map: floorTex, roughnessMap: floorRough, roughness: .82, metalness: .3 }));
  floor.rotation.x = -Math.PI / 2; floor.position.z = (ZN + ZF) / 2 - 10; scene.add(floor);

  /* guide lines & hazard stripes on floor */
  const lineMat = glow(0x2ee6c5, 2.2);
  for (const x of [-6.5, 6.5]) for (let z = ZN - 4; z > ZF + 2; z -= 3.2) box(.16, .02, 1.8, lineMat, x, .02, z);
  const hazard = canvasTex(512, 64, (g, w, h) => { g.fillStyle = '#d9a514'; g.fillRect(0, 0, w, h); g.fillStyle = '#111'; for (let x = -h; x < w; x += 48) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 24, h); g.lineTo(x + 24 + h, 0); g.lineTo(x + h, 0); g.fill(); } }, [8, 1]);
  for (const x of [-HW + 2.2, HW - 2.2]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, ZN - ZF), new THREE.MeshStandardMaterial({ map: hazard, roughness: .7, metalness: .2 })); m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI / 2; m.position.set(x, .015, (ZN + ZF) / 2); m.material.map.repeat.set(30, 1); scene.add(m); }

  /* landing pad */
  const PAD = new THREE.Vector3(0, 0, -5);
  const padGroup = new THREE.Group(); padGroup.position.copy(PAD); scene.add(padGroup);
  const ring = (r1, r2, mat) => { const m = new THREE.Mesh(new THREE.RingGeometry(r1, r2, 96), mat); m.rotation.x = -Math.PI / 2; m.position.y = .025; padGroup.add(m); return m; };
  ring(8.6, 8.85, glow(0x2ee6c5, 3));
  ring(6.2, 6.3, glow(0x2ee6c5, 1.6));
  const padLabel = canvasTex(1024, 1024, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.translate(w / 2, h / 2);
    g.strokeStyle = 'rgba(46,230,197,.5)'; g.lineWidth = 6;
    for (let a = 0; a < 8; a++) { g.save(); g.rotate(a * Math.PI / 4); g.beginPath(); g.moveTo(-40, -330); g.lineTo(0, -370); g.lineTo(40, -330); g.stroke(); g.restore(); }
    g.fillStyle = 'rgba(255,255,255,.55)'; g.font = 'bold 120px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('BAY 07', 0, -150);
    g.font = 'bold 54px sans-serif'; g.fillStyle = 'rgba(46,230,197,.7)'; g.fillText('BID TERMINAL', 0, 170);
  });
  const lbl = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshBasicMaterial({ map: padLabel, transparent: true, depthWrite: false }));
  lbl.rotation.x = -Math.PI / 2; lbl.position.y = .03; padGroup.add(lbl);
  const padLights = [];
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * Math.PI * 2, m = new THREE.Mesh(new THREE.SphereGeometry(.08, 8, 6), glow(0xffffff, 3));
    m.position.set(Math.cos(a) * 9.4, .1, Math.sin(a) * 9.4); padGroup.add(m); padLights.push(m);
  }

  /* walls with panels & windows */
  const wallTex = canvasTex(1024, 512, (g, w, h) => {
    g.fillStyle = '#121a21'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#070b0f'; g.lineWidth = 4;
    for (let x = 0; x <= w; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    for (let y = 0; y <= h; y += 128) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(${Math.random() > .5 ? '120,200,255' : '255,255,255'},${.05 + Math.random() * .08})`; g.fillRect(Math.random() * w | 0, Math.random() * h | 0, 30 + Math.random() * 60, 6); }
  }, [6, 2]);
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: .6, metalness: .7 });
  for (const s of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(ZN - ZF, HH), wallMat);
    wall.position.set(s * HW, HH / 2, (ZN + ZF) / 2); wall.rotation.y = -s * Math.PI / 2; scene.add(wall);
    // observation deck windows (warm) along the wall
    for (let z = ZN - 6; z > ZF + 6; z -= 5) box(.1, 1.1, 3.6, glow(0x4f8fd0, .35), s * (HW - .05), 10.5, z);
    // mint light strip
    box(.15, .15, ZN - ZF, glow(0x2ee6c5, 2.5), s * (HW - .1), 4.2, (ZN + ZF) / 2);
    // catwalk
    box(2.2, .25, ZN - ZF, metal(0x1a2128, .5, .8), s * (HW - 1.1), 8.6, (ZN + ZF) / 2);
    for (let z = ZN - 2; z > ZF; z -= 2) box(.06, 1, .06, metal(0x2a333b), s * (HW - 2.15), 9.2, z);
    box(.06, .06, ZN - ZF, metal(0x3a444d), s * (HW - 2.15), 9.7, (ZN + ZF) / 2);
  }
  /* ceiling */
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(HW * 2, ZN - ZF), new THREE.MeshStandardMaterial({ color: 0x0a0f14, roughness: .8, metalness: .6 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.set(0, HH, (ZN + ZF) / 2); scene.add(ceil);
  /* structural ribs (arches) + ceiling light bars */
  const ribMat = metal(0x1b232b, .45, .9);
  for (let z = ZN - 3; z > ZF; z -= 7) {
    box(1.4, HH, 1.4, ribMat, -HW + .7, HH / 2, z); box(1.4, HH, 1.4, ribMat, HW - .7, HH / 2, z);
    box(HW * 2, 1.2, 1.4, ribMat, 0, HH - .6, z);
    // diagonal knee braces
    for (const s of [-1, 1]) { const b = box(.5, 6.5, .5, ribMat, s * (HW - 2.6), HH - 2.6, z); b.rotation.z = s * Math.PI / 4; }
    box(HW * 1.6, .14, .4, glow(0xe8f6ff, 1.0), 0, HH - 1.3, z + .8);
  }
  for (const x of [-9, 0, 9]) box(.4, .12, ZN - ZF, glow(0xbfe6ff, 1.2), x, HH - .1, (ZN + ZF) / 2);

  /* bay opening to space */
  const tl = new THREE.TextureLoader();
  const spaceTex = tl.load(opts.space || 'assets/hero-bg.jpg'); spaceTex.colorSpace = THREE.SRGBColorSpace;
  const space = new THREE.Mesh(new THREE.PlaneGeometry(150, 98), new THREE.MeshBasicMaterial({ map: spaceTex, fog: false, color: 0x56709a }));
  space.position.set(6, 22, -110); scene.add(space);
  // bay frame
  const fMat = metal(0x1e272f, .4, .9);
  box(HW * 2, 3.2, 2.5, fMat, 0, HH - 1.6, ZF); // top lintel
  box(4.5, HH, 2.5, fMat, -HW + 2.25, HH / 2, ZF); box(4.5, HH, 2.5, fMat, HW - 2.25, HH / 2, ZF);
  // half-open blast doors
  const doorTex = canvasTex(256, 512, (g, w, h) => { g.fillStyle = '#18212a'; g.fillRect(0, 0, w, h); g.strokeStyle = '#0a0e12'; g.lineWidth = 6; for (let y = 0; y < h; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } g.fillStyle = '#d9a514'; for (let y = 20; y < h; y += 128) g.fillRect(w - 26, y, 16, 60); });
  for (const s of [-1, 1]) { const d = new THREE.Mesh(new THREE.BoxGeometry(5.5, HH - 3.2, 1.2), new THREE.MeshStandardMaterial({ map: doorTex, roughness: .55, metalness: .8 })); d.position.set(s * (HW - 6.6), (HH - 3.2) / 2, ZF - .6); scene.add(d); }
  // frame edge lights
  box(HW * 2 - 9, .2, .2, glow(0x2ee6c5, 4), 0, HH - 3.3, ZF + 1.3);
  for (const s of [-1, 1]) box(.2, HH - 3.2, .2, glow(0x2ee6c5, 4), s * (HW - 4.6), (HH - 3.2) / 2, ZF + 1.3);
  // atmosphere force field
  const field = new THREE.Mesh(new THREE.PlaneGeometry(HW * 2 - 9, HH - 3.2), new THREE.MeshBasicMaterial({ color: 0x3fb8ff, transparent: true, opacity: .06, depthWrite: false, blending: THREE.AdditiveBlending }));
  field.position.set(0, (HH - 3.2) / 2, ZF + 1); scene.add(field);
  // a second ship approaching far outside
  const farShip = new THREE.Group();
  box(1.6, .35, .8, metal(0x9aa6b0, .3, .9), 0, 0, 0, farShip);
  const fGlow = new THREE.Mesh(new THREE.SphereGeometry(.22, 10, 8), glow(0x7fd8ff, 12)); fGlow.position.set(-.9, 0, 0); farShip.add(fGlow);
  farShip.position.set(-30, 18, -90); scene.add(farShip);

  /* side props: crates & carts for scale */
  const crateTex = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#2b333a'; g.fillRect(0, 0, w, h); g.strokeStyle = '#151a1f'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8); g.fillStyle = '#2ee6c5'; g.fillRect(10, h - 22, w - 20, 6); });
  const crateMat = new THREE.MeshStandardMaterial({ map: crateTex, roughness: .6, metalness: .6 });
  const crates = [[-16, 18], [-17.5, 15], [-15, 8], [16.5, 14], [15, 20], [17, 2], [-17, -18], [16.5, -22]];
  for (const [x, z] of crates) { const s = 1.2 + Math.random() * .8; const c = box(s * 1.6, s, s, crateMat, x, s / 2, z); c.rotation.y = Math.random(); if (Math.random() > .5) { const c2 = box(s, s * .8, s, crateMat, x + .2, s + s * .4, z + .1); c2.rotation.y = Math.random(); } }
  // fuel cart with blinking light
  const cart = new THREE.Group(); box(3, 1.2, 1.6, metal(0x3a4048, .5, .6), 0, .9, 0, cart); box(1, .9, 1.4, metal(0xd9a514, .5, .3), 1.9, .75, 0, cart);
  const cartLight = new THREE.Mesh(new THREE.SphereGeometry(.15, 8, 6), glow(0xffa630, 8)); cartLight.position.set(0, 1.65, 0); cart.add(cartLight);
  cart.position.set(10.5, 0, -2); cart.rotation.y = -.5; scene.add(cart);
  const hose = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(9.2, .8, -2.6), new THREE.Vector3(7.5, .1, -5), new THREE.Vector3(5.2, .2, -7.2), new THREE.Vector3(4.2, 1.6, -8.2)]), 40, .09, 8), metal(0x111111, .7, .3));
  scene.add(hose);

  /* ---------- the ship (just landed) ---------- */
  const ship = new THREE.Group();
  const hullTex = canvasTex(1024, 512, (g, w, h) => {
    g.fillStyle = '#b9c3cc'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * .05})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
    g.strokeStyle = 'rgba(40,48,56,.55)'; g.lineWidth = 2;
    for (let x = 0; x < w; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    for (let y = 0; y < h; y += 96) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.fillStyle = '#0e8c78'; g.fillRect(0, h * .46, w, 14); g.fillStyle = '#2ee6c5'; g.fillRect(0, h * .46 + 18, w, 4);
    g.fillStyle = 'rgba(20,28,36,.85)'; g.font = 'bold 54px sans-serif'; g.fillText('BT-07', w * .62, h * .4);
    // soot near rear
    const gr = g.createLinearGradient(0, 0, w * .25, 0); gr.addColorStop(0, 'rgba(20,16,12,.55)'); gr.addColorStop(1, 'rgba(20,16,12,0)'); g.fillStyle = gr; g.fillRect(0, 0, w * .25, h);
  });
  const hullMat = new THREE.MeshStandardMaterial({ map: hullTex, color: 0x9aa6b2, roughness: .32, metalness: .85 });
  const darkMat = metal(0x1c2228, .45, .8);
  // fuselage: lathe along Y then rotated to point +Z (nose toward camera-left)
  const prof = [];
  const L = 15;
  for (let i = 0; i <= 40; i++) { const t = i / 40; const r = t < .12 ? .9 + t * 6 : t > .7 ? 1.62 * Math.pow(Math.max(0, Math.cos(Math.min(1, (t - .7) / .3) * Math.PI / 2)), .7) : 1.62 + Math.sin(t * Math.PI) * .12; prof.push(new THREE.Vector2(Math.max(.02, r), t * L - L / 2)); }
  const fus = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), hullMat);
  fus.rotation.x = Math.PI / 2; fus.scale.set(1.25, 1, .78); ship.add(fus);
  // canopy
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.2, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0x0a1822, roughness: .05, metalness: .3, clearcoat: 1, emissive: 0x0b3b44, emissiveIntensity: .8 }));
  canopy.scale.set(1, .7, 2.3); canopy.position.set(0, .9, 3.4); ship.add(canopy);
  // wings (swept)
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 2.6); wingShape.lineTo(7.8, -1.2); wingShape.lineTo(8.3, -3.2); wingShape.lineTo(6.8, -3.6); wingShape.lineTo(0, -4.3); wingShape.lineTo(0, 2.6);
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: .32, bevelEnabled: true, bevelThickness: .08, bevelSize: .08, bevelSegments: 2 });
  for (const s of [-1, 1]) {
    const wg = new THREE.Mesh(wingGeo, hullMat); wg.rotation.x = -Math.PI / 2; wg.scale.x = s; wg.position.set(s * 1.4, -.25, 0); wg.rotation.z = 0; wg.rotation.y = s * -.06; ship.add(wg);
    // wing tip nav light
    const nav = new THREE.Mesh(new THREE.SphereGeometry(.16, 10, 8), glow(s < 0 ? 0xff3344 : 0x33ff88, 9)); nav.position.set(s * 9.6, -.1, -3.2); ship.add(nav); nav.userData.nav = true;
    // tail fin
    const finShape = new THREE.Shape(); finShape.moveTo(0, 0); finShape.lineTo(2.8, 0); finShape.lineTo(3.6, 2.9); finShape.lineTo(2.7, 2.9); finShape.lineTo(0, 0);
    const fin = new THREE.Mesh(new THREE.ExtrudeGeometry(finShape, { depth: .22, bevelEnabled: false }), hullMat);
    fin.rotation.y = Math.PI / 2; fin.rotation.z = 0; fin.position.set(s * 1.1, .7, -4.2); fin.rotation.x = s * .25; ship.add(fin);
    // engine nacelle
    const nac = new THREE.Mesh(new THREE.CylinderGeometry(.85, 1, 4.2, 28), darkMat); nac.rotation.x = Math.PI / 2; nac.position.set(s * 2.4, .1, -5.6); ship.add(nac);
    const ringN = new THREE.Mesh(new THREE.TorusGeometry(.95, .1, 8, 28), metal(0x5a646e, .3, .9)); ringN.position.set(s * 2.4, .1, -7.7); ship.add(ringN);
    const noz = new THREE.Mesh(new THREE.CircleGeometry(.8, 28), new THREE.MeshStandardMaterial({ color: 0, emissive: 0xff7a2a, emissiveIntensity: 5 }));
    noz.position.set(s * 2.4, .1, -7.75); noz.rotation.y = Math.PI; ship.add(noz); noz.userData.noz = true;
  }
  // under-belly details & intake
  box(2.4, .5, 6, darkMat, 0, -1.05, -.5, ship);
  box(3.2, .3, .8, glow(0x2ee6c5, 3), 0, -.25, 4.4, ship).scale.set(.6, .4, .3);
  // landing gear
  const gearMat = metal(0x2a3138, .4, .9);
  const gears = [[0, 4.6], [-3.1, -3.2], [3.1, -3.2]];
  for (const [x, z] of gears) {
    const st = new THREE.Mesh(new THREE.CylinderGeometry(.16, .2, 2.1, 10), gearMat); st.position.set(x, -2.05, z); ship.add(st);
    const pd = new THREE.Mesh(new THREE.CylinderGeometry(.7, .8, .22, 18), gearMat); pd.position.set(x, -3.05, z); ship.add(pd);
    const pist = new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, 1.6, 8), metal(0xb8c2cc, .2, 1)); pist.position.set(x + .3, -1.9, z); pist.rotation.z = .2; ship.add(pist);
  }
  // top beacon
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(.18, 10, 8), glow(0xffffff, 10)); beacon.position.set(0, 1.35, -2.5); ship.add(beacon);
  // ramp lowered at rear-side with interior light
  const ramp = box(2.2, .14, 3.4, metal(0x39424b, .4, .8), 0, -2.2, -8.8, ship); ramp.rotation.x = -.42;
  const rampLight = box(1.8, 1.3, .1, glow(0xffd9a0, 3.5), 0, -.8, -7.3, ship);
  ship.position.set(PAD.x, 3.1, PAD.z); ship.rotation.y = .62; scene.add(ship);
  // contact shadow
  const shadowTex = canvasTex(256, 256, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(0,0,0,.85)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(24, 18), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.rotation.z = .62; shadow.position.set(PAD.x, .04, PAD.z); scene.add(shadow);

  /* ---------- lights ---------- */
  scene.add(new THREE.HemisphereLight(0x3a5f80, 0x050607, .3));
  const earth = new THREE.DirectionalLight(0xbfdcff, .7); earth.position.set(10, 60, -30); earth.target.position.set(0, 0, -5); scene.add(earth, earth.target);
  const spots = [];
  const spotDefs = [[-11, HH - 1, -8, 0xffffff, 150], [11, HH - 1, -12, 0xd8f4ff, 130], [0, HH - 1, -16, 0x9ff5e6, 90]];
  for (const [x, y, z, c, i] of spotDefs) { const s = new THREE.SpotLight(c, i, 50, .34, .6, 1.3); s.position.set(x, y, z); s.target.position.copy(PAD); scene.add(s, s.target); spots.push(s); }
  const engineLight = new THREE.PointLight(0xff7a2a, 20, 14, 2); scene.add(engineLight);
  const rampPL = new THREE.PointLight(0xffd9a0, 10, 12, 2); scene.add(rampPL);

  /* ---------- volumetric concert-style beams ---------- */
  const beamMat = (color) => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uStr: { value: .32 } },
    vertexShader: `varying float vY; varying vec3 vN; varying vec3 vV;
      void main(){ vY = uv.y; vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uStr; varying float vY; varying vec3 vN; varying vec3 vV;
      void main(){ float edge = pow(abs(dot(vN,vV)), 1.6); float a = edge * pow(vY, 1.4) * uStr; gl_FragColor = vec4(uColor*a, a); }`
  });
  const beams = [];
  const beamDefs = [[-14, -6, 0x9fd8ff], [-6, -18, 0x2ee6c5], [6, -18, 0xffffff], [14, -6, 0x8c7dff], [-15, -26, 0xffffff], [15, -26, 0x2ee6c5]];
  for (const [x, z, c] of beamDefs) {
    const g = new THREE.ConeGeometry(3.6, 20, 32, 1, true); g.translate(0, -10, 0);
    const b = new THREE.Mesh(g, beamMat(c)); b.position.set(x, HH - 1.2, z); b.userData.ph = Math.random() * 6; b.userData.sp = .25 + Math.random() * .2; scene.add(b); beams.push(b);
    box(1.2, .6, 1.2, metal(0x111518), x, HH - .9, z); // fixture
  }

  /* ---------- particles: steam from engines + dust motes ---------- */
  const softTex = canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  const N = mobile ? 160 : 360;
  const sGeo = new THREE.BufferGeometry(), sPos = new Float32Array(N * 3), sLife = new Float32Array(N);
  const vent = () => { const s = Math.random() > .5 ? 1 : -1; const v = new THREE.Vector3(s * 2.4, .1, -7.6).applyEuler(ship.rotation).add(ship.position); return v; };
  for (let i = 0; i < N; i++) { const v = Math.random() > .35 ? vent() : new THREE.Vector3(PAD.x + (Math.random() - .5) * 8, .3, PAD.z + (Math.random() - .5) * 6); sPos.set([v.x, v.y + Math.random() * 6, v.z], i * 3); sLife[i] = Math.random(); }
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3)); sGeo.setAttribute('life', new THREE.BufferAttribute(sLife, 1));
  const steam = new THREE.Points(sGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { map: { value: softTex }, scale: { value: innerHeight } },
    vertexShader: `attribute float life; varying float vL; uniform float scale;
      void main(){ vL = life; vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = min(140.0, (2.2 + life*7.0) * scale / -mv.z * .35); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform sampler2D map; varying float vL;
      void main(){ vec4 t = texture2D(map, gl_PointCoord); float a = t.a * (1.0-vL) * smoothstep(0.,.15,vL) * .05; gl_FragColor = vec4(vec3(.82,.88,.92), a); }`
  }));
  scene.add(steam); if (opts.noSteam) steam.visible = false;
  const D = mobile ? 300 : 700, dGeo = new THREE.BufferGeometry(), dPos = new Float32Array(D * 3);
  for (let i = 0; i < D; i++) dPos.set([(Math.random() - .5) * HW * 2, Math.random() * HH, ZF + Math.random() * (ZN - ZF)], i * 3);
  dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  const dust = new THREE.Points(dGeo, new THREE.PointsMaterial({ map: softTex, size: .12, transparent: true, opacity: .55, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xcfefff }));
  scene.add(dust);

  /* ---------- post processing ---------- */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), mobile ? .5 : .6, .5, .82);
  composer.addPass(bloom); if (opts.noBloom) bloom.enabled = false;
  composer.addPass(new OutputPass());

  /* ---------- resize / input ---------- */
  function resize() {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    renderer.setSize(w, h, false); composer.setSize(w, h); bloom.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = w / h < 1 ? 80 : 46; // portrait screens: wider
    camera.updateProjectionMatrix();
    steam.material.uniforms.scale.value = h;
  }
  addEventListener('resize', resize); resize();
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  addEventListener('pointermove', e => { mouse.tx = e.clientX / innerWidth - .5; mouse.ty = e.clientY / innerHeight - .5; });

  /* ---------- animation ---------- */
  const clock = new THREE.Clock();
  let running = true, raf = 0, T0 = opts.t0 || 0;
  const navs = [], nozzles = [];
  ship.traverse(o => { if (o.userData.nav) navs.push(o); if (o.userData.noz) nozzles.push(o); });
  const worldNoz = new THREE.Vector3(), worldRamp = new THREE.Vector3();
  function frame() {
    const dt = Math.min(clock.getDelta(), .05), t = clock.elapsedTime + T0;
    // camera slow dolly & parallax (CJ-like living shot)
    mouse.x += (mouse.tx - mouse.x) * .03; mouse.y += (mouse.ty - mouse.y) * .03;
    camera.position.set(Math.sin(t * .07) * 2.2 + mouse.x * 2.5, 2.4 + Math.sin(t * .11) * .25 - mouse.y * 1.2, 21 - Math.sin(t * .05) * 2.5);
    camera.lookAt(LOOK.x + mouse.x * 1.5, LOOK.y - (camera.aspect < 1 ? 3.2 : 0), LOOK.z);
    // beams sweep
    for (const b of beams) { const p = t * b.userData.sp + b.userData.ph; b.rotation.z = Math.sin(p) * .5; b.rotation.x = Math.cos(p * .8) * .35 + .1; }
    // cooling engines: slow breathing glow
    const cool = 2.6 + Math.sin(t * 1.3) * .9 + Math.sin(t * 7.1) * .15;
    for (const n of nozzles) n.material.emissiveIntensity = cool;
    nozzles[0].getWorldPosition(worldNoz); engineLight.position.copy(worldNoz).add(new THREE.Vector3(1.5, 0, -1)); engineLight.intensity = 8 + cool * 5;
    rampLight.getWorldPosition(worldRamp); rampPL.position.copy(worldRamp).add(new THREE.Vector3(0, -1, -2));
    // blinking lights
    const blink = (Math.sin(t * 3) > .6) ? 9 : .3;
    for (const n of navs) n.material.emissiveIntensity = blink;
    beacon.material.emissiveIntensity = (t % 1.6) < .12 ? 14 : .4;
    cartLight.material.emissiveIntensity = 4 + Math.sin(t * 6) * 4;
    padLights.forEach((m, i) => { m.material.emissiveIntensity = ((i - t * 12) % 24 + 24) % 24 < 3 ? 5 : .6; });
    // steam rises
    for (let i = 0; i < N; i++) {
      sLife[i] += dt * (.12 + (i % 7) * .02);
      if (sLife[i] >= 1) { sLife[i] = 0; const v = i % 3 ? vent() : new THREE.Vector3(PAD.x + (Math.random() - .5) * 9, .2, PAD.z + (Math.random() - .5) * 7); sPos[i * 3] = v.x; sPos[i * 3 + 1] = v.y; sPos[i * 3 + 2] = v.z; }
      sPos[i * 3 + 1] += dt * 1.1; sPos[i * 3] += Math.sin(t + i) * dt * .25; sPos[i * 3 + 2] += dt * .3;
    }
    sGeo.attributes.position.needsUpdate = true; sGeo.attributes.life.needsUpdate = true;
    // dust drift
    for (let i = 0; i < D; i++) { dPos[i * 3 + 1] += dt * .12; if (dPos[i * 3 + 1] > HH) dPos[i * 3 + 1] = 0; }
    dGeo.attributes.position.needsUpdate = true;
    // far ship approaching
    farShip.position.x = -30 + ((t * 1.6) % 70); farShip.position.y = 18 - ((t * .2) % 7);
    field.material.opacity = .05 + Math.sin(t * 2) * .015;
    composer.render();
    if (running && !opts.still) raf = requestAnimationFrame(frame);
  }
  frame();
  document.addEventListener('visibilitychange', () => { if (document.hidden) { running = false; cancelAnimationFrame(raf); } else if (!opts.still) { running = true; clock.getDelta(); frame(); } });
  return {
    pause() { running = false; cancelAnimationFrame(raf); },
    resume() { if (!running && !opts.still) { running = true; clock.getDelta(); frame(); } },
    renderOnce() { frame(); }
  };
}
