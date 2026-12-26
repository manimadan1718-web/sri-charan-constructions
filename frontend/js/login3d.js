/* Login page 3D scene: an excavator fills a tipper truck with sand.
   Loaded only on wide screens (see login.html). Uses the local three.js build. */
import * as THREE from '/js/vendor/three.module.min.js';

export function start(canvas, opts) {
  opts = opts || {};
  const still = !!opts.still;                       // reduced motion: draw one frame only
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const FOG = 0x1b2638;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(FOG, 24, 58);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 200);
  const target = new THREE.Vector3(1.0, 1.9, 2.0);

  /* lights */
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x6b5a44, 0.85));
  const sun = new THREE.DirectionalLight(0xffe2b8, 2.1);
  sun.position.set(10, 16, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 1, far: 50 });
  sun.shadow.bias = -0.0006;
  scene.add(sun);

  const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.72, metalness: 0.08, flatShading: true }, o || {}));
  const mat = {
    yellow: M(0xf2a900), dark: M(0x2a2f38), steel: M(0x8b94a3, { metalness: 0.4 }), black: M(0x15181d),
    orange: M(0xe2740a), white: M(0xf2f4f7), sand: M(0xdcb878, { roughness: 1 }), dirt: M(0x7a644a, { flatShading: false, roughness: 1 }),
    road: M(0x363b44, { flatShading: false }), line: M(0xe8e2c8, { flatShading: false }), glass: M(0x9fd4ff, { metalness: 0.5, roughness: 0.2 }),
    concrete: M(0xaab0ba), cone: M(0xff6a13)
  };
  const box = (w, h, d, m, x, y, z, parent) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x || 0, y || 0, z || 0);
    o.castShadow = true; o.receiveShadow = true; if (parent) parent.add(o); return o;
  };
  const cyl = (rt, rb, h, seg, m, parent) => {
    const o = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); o.castShadow = true; o.receiveShadow = true; if (parent) parent.add(o); return o;
  };

  /* ground + road */
  const ground = new THREE.Mesh(new THREE.CircleGeometry(90, 48), mat.dirt);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const FWD = new THREE.Vector3(Math.cos(-Math.PI / 6), 0, -Math.sin(-Math.PI / 6));   // truck driving direction
  const roadGroup = new THREE.Group(); roadGroup.position.set(-2.5, 0, 4.33); roadGroup.rotation.y = -Math.PI / 6; scene.add(roadGroup);
  box(120, 0.06, 5.2, mat.road, 0, 0.03, 0, roadGroup).castShadow = false;
  for (let i = -28; i <= 28; i++) { const l = box(1.4, 0.02, 0.14, mat.line, i * 2.2, 0.07, 0, roadGroup); l.castShadow = false; }

  /* sand pile (lumpy cone) */
  const pileG = new THREE.ConeGeometry(2.6, 2.1, 14, 4);
  const pp = pileG.attributes.position;
  for (let i = 0; i < pp.count; i++) {
    const x = pp.getX(i), y = pp.getY(i), z = pp.getZ(i);
    const k = (1.05 - (y + 1.05) / 2.1) > 0.02 ? 0.22 : 0;
    pp.setXYZ(i, x + Math.sin(i * 12.9) * k, y, z + Math.cos(i * 7.7) * k);
  }
  pileG.computeVertexNormals();
  const pile = new THREE.Mesh(pileG, mat.sand); pile.castShadow = pile.receiveShadow = true;
  const PILE_X = 6.7; pile.position.set(PILE_X, 1.05, 0); scene.add(pile);
  for (let i = 0; i < 7; i++) {                       // loose stones around the pile
    const s = box(0.3 + (i % 3) * 0.12, 0.22, 0.3, mat.concrete, PILE_X - 2.4 + i * 0.8, 0.1, 2.2 + Math.sin(i * 3) * 0.7); s.rotation.y = i;
  }

  /* site props */
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group(); g.position.set(-9 + i * 3.4, 0, -13); scene.add(g);
    box(0.7, 7 + i * 1.2, 0.7, mat.concrete, 0, (7 + i * 1.2) / 2, 0, g);
    for (let k = 1; k <= 2 + i; k++) box(3.2, 0.3, 3.2, M(0x9aa1ad), 1.6, k * 2.2, 0, g);
  }
  const coneAt = (x, z) => { const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g); cyl(0.05, 0.28, 0.7, 8, mat.cone, g).position.y = 0.35; cyl(0.34, 0.34, 0.06, 8, mat.cone, g).position.y = 0.03; };
  [[-0.5, 6.9], [1.2, 6.9], [-4.4, 1.9], [-5.2, 3.1], [3.6, 7.6]].forEach(a => coneAt(a[0], a[1]));

  /* ---------- excavator ---------- */
  const ex = new THREE.Group(); scene.add(ex);
  // tracks
  [-1.15, 1.15].forEach(z => {
    box(3.3, 0.8, 0.8, mat.dark, 0, 0.4, z, ex);
    box(3.5, 0.2, 0.9, mat.black, 0, 0.1, z, ex);
    [-1.35, 1.35].forEach(x => { const w = cyl(0.42, 0.42, 0.85, 14, mat.black, ex); w.rotation.x = Math.PI / 2; w.position.set(x, 0.42, z); });
  });
  box(2.0, 0.35, 1.9, mat.dark, 0, 0.95, 0, ex);
  const turret = new THREE.Group(); turret.position.y = 1.12; ex.add(turret);
  box(2.9, 0.5, 2.2, mat.yellow, -0.2, 0.25, 0, turret);               // body
  box(1.1, 1.15, 2.0, mat.yellow, -0.55, 1.05, -0.05, turret);        // engine hood
  box(1.5, 1.45, 1.1, mat.yellow, 0.55, 1.2, -0.45, turret);          // cab
  box(1.52, 0.9, 1.12, mat.glass, 0.57, 1.45, -0.45, turret).scale.set(1.0, 0.8, 1.0);
  box(1.6, 0.12, 1.2, mat.dark, 0.55, 1.98, -0.45, turret);           // roof
  box(0.4, 0.8, 2.2, mat.dark, -1.65, 0.65, 0, turret);               // counterweight
  box(0.25, 0.4, 0.25, mat.steel, -0.9, 1.9, 0.5, turret);             // exhaust
  const boom = new THREE.Group(); boom.position.set(0.7, 0.55, 0.62); turret.add(boom);
  const L1 = 3.4, L2 = 2.2;
  box(L1, 0.5, 0.5, mat.yellow, L1 / 2, 0.1, 0, boom);
  box(1.0, 0.8, 0.6, mat.yellow, 0.4, 0.0, 0, boom);
  const stick = new THREE.Group(); stick.position.set(L1, 0.1, 0); boom.add(stick);
  box(L2, 0.36, 0.36, mat.yellow, L2 / 2, 0, 0, stick);
  const bucket = new THREE.Group(); bucket.position.set(L2, 0, 0); stick.add(bucket);
  const shape = new THREE.Shape();
  shape.moveTo(-0.15, 0.3); shape.lineTo(0.4, 0.42); shape.lineTo(1.05, -0.02); shape.lineTo(0.95, -0.38); shape.lineTo(0.15, -0.34); shape.closePath();
  const bg = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false }); bg.translate(0, 0, -0.5);
  const bm = new THREE.Mesh(bg, mat.steel); bm.castShadow = true; bucket.add(bm);
  const load = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.25, 0.9), mat.sand); load.position.set(0.55, 0.12, 0); load.castShadow = true; bucket.add(load); load.visible = false;
  // hydraulic ram (decor)
  const ram = box(0.14, 0.14, 2.0, mat.steel, 0, 0, 0, boom); ram.visible = false;

  /* ---------- tipper truck ---------- */
  const truck = new THREE.Group(); scene.add(truck);
  const chassis = new THREE.Group(); truck.add(chassis);
  box(7.2, 0.35, 1.5, mat.dark, 0.7, 0.85, 0, chassis);
  const cab = new THREE.Group(); cab.position.set(3.55, 0, 0); chassis.add(cab);
  box(1.7, 1.55, 2.1, mat.orange, 0, 1.85, 0, cab);
  box(0.55, 1.0, 2.14, mat.glass, 0.6, 2.1, 0, cab);
  box(0.12, 0.7, 2.14, mat.white, 0.9, 1.4, 0, cab);
  box(0.3, 0.35, 2.3, mat.dark, 0.95, 1.05, 0, cab);
  box(0.18, 0.18, 0.5, mat.cone, 0.1, 2.75, 0.55, cab);
  [[0.95, 0.35], [0.95, -0.35]].forEach(a => box(0.06, 0.2, 0.34, M(0xfff2b0, { emissive: 0xffe9a0, emissiveIntensity: 0.9 }), a[0] + 0.02, 1.2, a[1] * 2.4 - 0.0, cab));
  const bed = new THREE.Group(); bed.position.set(0, 1.05, 0); truck.add(bed);
  const bedW = 2.5, bedL = 4.6, wallH = 1.25;
  box(bedL, 0.18, bedW, mat.steel, 0, 0.09, 0, bed);
  box(bedL, wallH, 0.14, mat.orange, 0, wallH / 2, bedW / 2 - 0.07, bed);
  box(bedL, wallH, 0.14, mat.orange, 0, wallH / 2, -bedW / 2 + 0.07, bed);
  box(0.14, wallH + 0.3, bedW, mat.orange, bedL / 2 - 0.07, (wallH + 0.3) / 2, 0, bed);
  box(0.14, wallH, bedW, mat.orange, -bedL / 2 + 0.07, wallH / 2, 0, bed);
  box(bedL + 0.1, 0.1, 0.2, mat.dark, 0, wallH + 0.02, bedW / 2 - 0.07, bed);
  box(bedL + 0.1, 0.1, 0.2, mat.dark, 0, wallH + 0.02, -bedW / 2 + 0.07, bed);
  // sand in the bed: lumpy mound that grows
  const moundG = new THREE.BoxGeometry(bedL - 0.4, 1, bedW - 0.35, 8, 1, 4);
  const mp = moundG.attributes.position;
  for (let i = 0; i < mp.count; i++) if (mp.getY(i) > 0) mp.setY(i, 0.5 + Math.sin(i * 5.3) * 0.08 + (1 - Math.abs(mp.getZ(i)) / (bedW / 2)) * 0.2 - Math.pow(mp.getX(i) / (bedL / 2), 2) * 0.15);
  moundG.computeVertexNormals();
  const mound = new THREE.Mesh(moundG, mat.sand); mound.receiveShadow = true; mound.castShadow = true; bed.add(mound);
  mound.position.y = 0.18; mound.scale.y = 0.001;
  // wheels
  const wheels = [];
  [[-2.1, 0], [-0.95, 0], [3.55, 0]].forEach(a => [-1, 1].forEach(s => {
    const w = new THREE.Group(); w.position.set(a[0], 0.62, s * 1.12); truck.add(w);
    const t = cyl(0.62, 0.62, 0.55, 18, mat.black, w); t.rotation.x = Math.PI / 2;
    const hub = cyl(0.3, 0.3, 0.58, 8, mat.steel, w); hub.rotation.x = Math.PI / 2;
    box(0.12, 0.9, 0.58, mat.steel, 0, 0, 0, w);
    wheels.push(w);
  }));

  /* sand particles for the dump */
  const parts = [];
  const pGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
  for (let i = 0; i < 70; i++) { const m = new THREE.Mesh(pGeo, mat.sand); m.visible = false; m.castShadow = true; scene.add(m); parts.push({ m, v: new THREE.Vector3(), life: 0 }); }
  let pi = 0;
  const wp = new THREE.Vector3();
  function spawn(n) {
    bucket.getWorldPosition(wp);
    const dir = new THREE.Vector3(Math.cos(turret.rotation.y), 0, -Math.sin(turret.rotation.y));
    for (let k = 0; k < n; k++) {
      const p = parts[pi++ % parts.length];
      p.m.position.copy(wp).addScaledVector(dir, 0.5 + Math.random() * 0.6); p.m.position.y += 0.3 * Math.random();
      p.v.set((Math.random() - 0.5) * 0.8, -1 - Math.random() * 1.5, (Math.random() - 0.5) * 0.8).addScaledVector(dir, 1.2);
      p.life = 1.4; p.m.visible = true; p.m.scale.setScalar(0.7 + Math.random() * 0.8);
    }
  }

  /* ---------- animation ---------- */
  const D2R = Math.PI / 180;
  const BOOM = { x: 0.7, y: 1.12 + 0.55 };                       // boom pivot, radial distance and world height
  const THETA_T = -120 * D2R;
  function pose(theta, tr, th, beta) {                           // tip at radius tr, world height th
    const x = tr - BOOM.x, y = th - BOOM.y;
    let d = Math.hypot(x, y); d = Math.max(Math.abs(L1 - L2) + 0.05, Math.min(L1 + L2 - 0.05, d));
    const a1 = Math.atan2(y, x) + Math.acos((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d));
    const sx = x - L1 * Math.cos(a1), sy = y - L1 * Math.sin(a1);
    const a2 = Math.atan2(sy, sx) - a1;
    return { theta, a1, a2, a3: beta * D2R - (a1 + a2) };
  }
  const P_DIG0 = pose(0, 6.2, 1.15, -62), P_DIG1 = pose(0, 4.9, 0.55, -8), P_LIFT = pose(0, 3.6, 3.4, 15),
        P_DUMP0 = pose(THETA_T, 5.0, 3.55, -5), P_DUMP1 = pose(THETA_T, 5.0, 3.1, -100);
  const lerp = (a, b, t) => a + (b - a) * t, ease = t => t * t * (3 - 2 * t);
  const mix = (A, B, t) => { t = ease(Math.max(0, Math.min(1, t))); return { theta: lerp(A.theta, B.theta, t), a1: lerp(A.a1, B.a1, t), a2: lerp(A.a2, B.a2, t), a3: lerp(A.a3, B.a3, t) }; };
  function apply(p) { turret.rotation.y = p.theta; boom.rotation.z = p.a1; stick.rotation.z = p.a2; bucket.rotation.z = p.a3; }
  apply(P_DIG0);

  // truck lane: distance along FWD from the bed-centre position
  let truckPos = -36, truckState = 'in', fill = 0, buckets = 0, tm = 0, phase = 0, loaded = false, dumpSpawned = 0, pileLevel = 1;
  function placeTruck() { truck.position.set(-2.5 + FWD.x * truckPos, 0, 4.33 + FWD.z * truckPos); truck.rotation.y = -Math.PI / 6; }
  placeTruck();
  const PH = [1.0, 1.1, 1.9, 0.9, 1.6];                           // approach, drag, lift+swing, dump, swing back

  function step(dt) {
    // truck
    if (truckState === 'in') {
      const v = Math.max(1.2, Math.min(7, -truckPos * 0.9)); truckPos += v * dt;
      wheels.forEach(w => w.rotation.z -= v * dt / 0.62);
      if (truckPos >= -0.02) { truckPos = 0; truckState = 'load'; }
    } else if (truckState === 'out') {
      const v = Math.min(9, 1.5 + truckPos * 1.6); truckPos += v * dt;
      wheels.forEach(w => w.rotation.z -= v * dt / 0.62);
      if (truckPos > 38) { truckPos = -38; fill = 0; buckets = 0; pileLevel = 1; mound.scale.y = 0.001; truckState = 'in'; }
    }
    placeTruck();
    mound.scale.y = Math.max(0.001, fill * 0.95); mound.position.y = 0.18;
    pile.scale.y = pileLevel; pile.position.y = 1.05 * pileLevel;

    // excavator cycle (waits at the pile while there is no truck under it)
    const ready = truckState === 'load';
    if (phase === 0 && !ready && tm >= PH[0]) { tm = PH[0]; }     // hold at dig pose
    tm += dt;
    let p;
    if (phase === 0) { p = mix(P_DIG0, P_DIG0, 0); load.visible = false; if (tm >= PH[0] && ready) { phase = 1; tm = 0; } else if (tm >= PH[0]) tm = PH[0]; }
    else if (phase === 1) { p = mix(P_DIG0, P_DIG1, tm / PH[1]); if (tm > PH[1] * 0.5) load.visible = true; if (tm >= PH[1]) { phase = 2; tm = 0; pileLevel = Math.max(0.78, pileLevel - 0.055); } }
    else if (phase === 2) {
      const t = tm / PH[2];
      p = t < 0.35 ? mix(P_DIG1, P_LIFT, t / 0.35) : mix(P_LIFT, P_DUMP0, (t - 0.35) / 0.65);
      if (t >= 1) { phase = 3; tm = 0; dumpSpawned = 0; }
    } else if (phase === 3) {
      p = mix(P_DUMP0, P_DUMP1, tm / PH[3]);
      if (tm / PH[3] > 0.25 && dumpSpawned < 3) { spawn(14); dumpSpawned++; }
      if (tm / PH[3] > 0.35) { load.visible = false; fill = Math.min(1, fill + dt * 0.25 / PH[3] * 1.4); }
      if (tm >= PH[3]) { phase = 4; tm = 0; buckets++; if (buckets >= 4) truckState = 'out'; }
    } else {
      const t = tm / PH[4];
      p = t < 0.3 ? mix(P_DUMP1, P_DUMP0, t / 0.3) : mix(P_DUMP0, P_DIG0, (t - 0.3) / 0.7);
      if (t >= 1) { phase = 0; tm = 0; }
    }
    apply(p || P_DIG0);

    // particles
    parts.forEach(q => {
      if (!q.m.visible) return;
      q.life -= dt; q.v.y -= 9 * dt; q.m.position.addScaledVector(q.v, dt);
      if (q.life <= 0 || q.m.position.y < 1.35) q.m.visible = false;
    });
  }

  /* camera: slow drift + drag to rotate */
  let azim = 0.42, azimTarget = null, drag = false, lastX = 0, idle = 0, tAbs = 0;
  const R = 26;
  canvas.addEventListener('pointerdown', e => { drag = true; lastX = e.clientX; idle = 0; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; });
  canvas.addEventListener('pointermove', e => { if (!drag) return; azim -= (e.clientX - lastX) * 0.006; lastX = e.clientX; azim = Math.max(-0.2, Math.min(1.6, azim)); });
  const up = () => { drag = false; idle = 0; canvas.style.cursor = 'grab'; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.style.cursor = 'grab';

  function resize() {
    const w = canvas.clientWidth || 800, h = canvas.clientHeight || 600;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = Math.max(30, Math.min(52, 34 * (1.1 / Math.min(1.1, w / h)))); camera.updateProjectionMatrix();
  }
  resize(); window.addEventListener('resize', resize);

  function view() {
    const a = azim + (drag || idle < 4 ? 0 : Math.sin(tAbs * 0.12) * 0.1);
    camera.position.set(target.x + Math.sin(a) * R, 12.5, target.z + Math.cos(a) * R);
    camera.lookAt(target);
  }
  let last = performance.now(), raf = 0, running = true;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now; tAbs += dt; idle += dt;
    step(dt); view(); renderer.render(scene, camera);
    if (running) raf = requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { running = false; cancelAnimationFrame(raf); }
    else if (!still && !running) { running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  if (still) { truckPos = 0; truckState = 'load'; fill = 0.55; apply(P_DUMP0); step(0.001); view(); renderer.render(scene, camera); running = false; }
  else raf = requestAnimationFrame(frame);
  return { renderer, scene, camera, step, view, setAzim: v => { azim = v; } };
}
