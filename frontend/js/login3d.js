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
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;

  const FOG = 0x1b2638;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(FOG, 24, 58);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 200);
  const target = new THREE.Vector3(1.0, 1.9, 2.0);

  /* lights */
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x6b5a44, 0.5));
  const sun = new THREE.DirectionalLight(0xffe2b8, 2.4);
  sun.position.set(10, 16, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 1, far: 50 });
  sun.shadow.bias = -0.0006;
  scene.add(sun);

  /* ---- materials: real paint colours, smooth shading ---- */
  const P = (c, o) => new THREE.MeshPhysicalMaterial(Object.assign({ color: c, roughness: 0.42, metalness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.35, envMapIntensity: 0.55 }, o || {}));
  const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75, metalness: 0.1, envMapIntensity: 0.3 }, o || {}));
  const mat = {
    exOrange: P(0xe8570c), cabYellow: P(0xf2ad12), bedBlack: P(0x22262c, { roughness: 0.55, clearcoat: 0.25 }),
    dark: M(0x2a2e35), steel: M(0xa6adb8, { metalness: 0.7, roughness: 0.35 }), black: M(0x121417, { roughness: 0.9 }), rubber: M(0x1a1c1f, { roughness: 1 }),
    bucket: M(0x30343b, { metalness: 0.5, roughness: 0.5 }), chrome: M(0xd5dae2, { metalness: 0.9, roughness: 0.2 }),
    sand: M(0xd2ac68, { roughness: 1, envMapIntensity: 0.05 }), glass: new THREE.MeshPhysicalMaterial({ color: 0x20303f, roughness: 0.05, metalness: 0.6, clearcoat: 1 }),
    concrete: M(0xaab0ba, { roughness: 0.95 }), cone: M(0xff6a13), white: M(0xf2f4f7),
    lamp: M(0xfff6d0, { emissive: 0xfff0b0, emissiveIntensity: 1.1 }), red: M(0xc0261f, { emissive: 0x500000, emissiveIntensity: 0.6 })
  };
  const finish = (o, parent, x, y, z) => { o.castShadow = o.receiveShadow = true; o.position.set(x || 0, y || 0, z || 0); if (parent) parent.add(o); return o; };
  const box = (w, h, d, m, x, y, z, parent) => finish(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m), parent, x, y, z);
  const cyl = (rt, rb, h, seg, m, parent) => finish(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m), parent);
  /* bevelled (rounded-edge) block */
  const bev = (w, h, d, m, x, y, z, parent, r) => {
    r = r === undefined ? 0.07 : r;
    const sh = new THREE.Shape(); const hw = w / 2 - r, hh = h / 2 - r;
    sh.moveTo(-hw, -hh); sh.lineTo(hw, -hh); sh.lineTo(hw, hh); sh.lineTo(-hw, hh); sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.01, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 3, curveSegments: 4 });
    g.translate(0, 0, -(d - 2 * r) / 2); return finish(new THREE.Mesh(g, m), parent, x, y, z);
  };
  /* bevelled extrusion of a side profile (x,y points) */
  const prof = (pts, depth, m, parent, r) => {
    r = r === undefined ? 0.05 : r;
    const sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
    const g = new THREE.ExtrudeGeometry(sh, { depth: depth - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 4 });
    g.translate(0, 0, -(depth - 2 * r) / 2); return finish(new THREE.Mesh(g, m), parent);
  };
  /* speckled ground textures */
  const speckle = (base, n, spread, rep) => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    x.fillStyle = base; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < n; i++) { const v = Math.floor(128 + (Math.random() - 0.5) * spread); x.fillStyle = `rgba(${v},${v},${v},0.16)`; x.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 3, 1 + Math.random() * 3); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  };
  mat.dirt = new THREE.MeshStandardMaterial({ map: speckle('#6a563e', 5000, 160, 40), roughness: 1, envMapIntensity: 0 });
  mat.road = new THREE.MeshStandardMaterial({ map: speckle('#30343c', 4000, 120, 22), roughness: 0.95, envMapIntensity: 0 });
  mat.line = M(0xe8e2c8, { roughness: 0.9 });

  /* soft studio-style reflections for the paint and steel */
  (function () {
    const env = new THREE.Scene();
    env.add(new THREE.Mesh(new THREE.BoxGeometry(30, 14, 30), new THREE.MeshBasicMaterial({ color: 0x5a6679, side: THREE.BackSide })));
    [[0, 6.5, 0, 12, 12, 0xffffff, 6], [-12, 3, 4, 6, 6, 0xffe6c0, 4], [10, 3, -6, 6, 6, 0xcfe0ff, 3]].forEach(a => {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(a[3], a[4]), new THREE.MeshBasicMaterial({ color: new THREE.Color(a[5]).multiplyScalar(a[6]), side: THREE.DoubleSide }));
      l.position.set(a[0], a[1], a[2]); l.lookAt(0, 0, 0); env.add(l);
    });
    const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(env, 0.04).texture; pm.dispose();
  })();

  /* ground + road */
  const ground = new THREE.Mesh(new THREE.CircleGeometry(90, 48), mat.dirt);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const FWD = new THREE.Vector3(Math.cos(-Math.PI / 6), 0, -Math.sin(-Math.PI / 6));   // truck driving direction
  const roadGroup = new THREE.Group(); roadGroup.position.set(-2.5, 0, 4.33); roadGroup.rotation.y = -Math.PI / 6; scene.add(roadGroup);
  box(120, 0.06, 5.2, mat.road, 0, 0.03, 0, roadGroup).castShadow = false;
  for (let i = -28; i <= 28; i++) { const l = box(1.4, 0.02, 0.14, mat.line, i * 2.2, 0.07, 0, roadGroup); l.castShadow = false; }

  /* sand pile (lumpy cone) */
  const pileG = new THREE.ConeGeometry(2.6, 2.1, 22, 6);
  const pp = pileG.attributes.position;
  for (let i = 0; i < pp.count; i++) {
    const x = pp.getX(i), y = pp.getY(i), z = pp.getZ(i);
    const k = (1.05 - (y + 1.05) / 2.1) > 0.02 ? 0.2 : 0;
    pp.setXYZ(i, x + Math.sin(i * 12.9) * k, y + Math.sin(i * 3.1) * 0.05, z + Math.cos(i * 7.7) * k);
  }
  pileG.computeVertexNormals();
  const pile = new THREE.Mesh(pileG, mat.sand); pile.castShadow = pile.receiveShadow = true;
  const PILE_X = 6.7; pile.position.set(PILE_X, 1.05, 0); scene.add(pile);
  for (let i = 0; i < 7; i++) { const s = box(0.3 + (i % 3) * 0.12, 0.22, 0.3, mat.concrete, PILE_X - 2.4 + i * 0.8, 0.1, 2.2 + Math.sin(i * 3) * 0.7); s.rotation.y = i; }

  /* site props: unfinished building frame + cones */
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group(); g.position.set(-9 + i * 3.4, 0, -13); scene.add(g);
    box(0.7, 7 + i * 1.2, 0.7, mat.concrete, 0, (7 + i * 1.2) / 2, 0, g);
    for (let k = 1; k <= 2 + i; k++) box(3.2, 0.3, 3.2, M(0x9aa1ad), 1.6, k * 2.2, 0, g);
  }
  const coneAt = (x, z) => { const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g); cyl(0.05, 0.28, 0.7, 12, mat.cone, g).position.y = 0.35; cyl(0.34, 0.34, 0.06, 12, mat.cone, g).position.y = 0.03; cyl(0.17, 0.2, 0.12, 12, mat.white, g).position.y = 0.4; };
  [[-0.5, 6.9], [1.2, 6.9], [-4.4, 1.9], [-5.2, 3.1], [3.6, 7.6]].forEach(a => coneAt(a[0], a[1]));

  /* hydraulic cylinder between two anchors (updated every frame) */
  const rams = [];
  function makeRam(a, b, rBarrel) {
    const barrel = cyl(rBarrel, rBarrel, 1, 14, mat.black, scene), rod = cyl(rBarrel * 0.62, rBarrel * 0.62, 1, 12, mat.chrome, scene);
    rams.push({ a, b, barrel, rod });
  }
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
  function updateRams() {
    rams.forEach(r => {
      r.a.getWorldPosition(_a); r.b.getWorldPosition(_b); _d.subVectors(_b, _a); const len = _d.length(); _d.normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(_up, _d); const lb = len * 0.55;
      r.barrel.scale.set(1, lb, 1); r.barrel.position.copy(_a).addScaledVector(_d, lb / 2); r.barrel.quaternion.copy(q);
      r.rod.scale.set(1, len - lb, 1); r.rod.position.copy(_a).addScaledVector(_d, lb + (len - lb) / 2); r.rod.quaternion.copy(q);
    });
  }
  const anchor = (parent, x, y, z) => { const o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o; };

  /* ---------- excavator (orange, black crawler tracks, curved boom) ---------- */
  const ex = new THREE.Group(); scene.add(ex);
  [-1.2, 1.2].forEach(z => {
    bev(3.6, 0.62, 0.78, mat.rubber, 0, 0.5, z, ex, 0.2);                      // track belt
    for (let i = 0; i < 17; i++) { const gx = -1.7 + i * 0.212; box(0.09, 0.07, 0.84, mat.black, gx, 0.17, z, ex); box(0.09, 0.07, 0.84, mat.black, gx, 0.84, z, ex); }
    [-1.45, 1.45].forEach(x => { const w = cyl(0.36, 0.36, 0.8, 18, mat.dark, ex); w.rotation.x = Math.PI / 2; w.position.set(x, 0.5, z); });
    [-0.75, -0.25, 0.25, 0.75].forEach(x => { const w = cyl(0.2, 0.2, 0.84, 14, mat.steel, ex); w.rotation.x = Math.PI / 2; w.position.set(x, 0.3, z); });
    bev(2.9, 0.12, 0.7, mat.exOrange, 0, 0.93, z * 1.0, ex, 0.04);              // track guard
  });
  bev(2.3, 0.4, 1.8, mat.dark, 0, 0.9, 0, ex, 0.1);
  const turret = new THREE.Group(); turret.position.y = 1.12; ex.add(turret);
  bev(3.2, 0.42, 2.5, mat.exOrange, -0.15, 0.2, 0, turret, 0.12);               // deck
  bev(1.5, 1.0, 2.2, mat.exOrange, -0.95, 0.9, 0, turret, 0.16);                // engine cover
  for (let i = 0; i < 4; i++) box(0.04, 0.5, 1.5, mat.dark, -0.18 + 0.0, 0.95 - i * 0.0, 0, turret).visible = false;
  for (let i = 0; i < 5; i++) box(0.05, 0.06, 1.6, mat.dark, -1.72, 0.7 + i * 0.13, 0, turret);   // radiator grille slats
  bev(0.7, 0.95, 2.3, mat.dark, -1.95, 0.55, 0, turret, 0.12);                  // counterweight
  const cab = new THREE.Group(); cab.position.set(0.55, 0, -0.62); turret.add(cab);
  bev(1.55, 1.7, 1.15, mat.exOrange, 0, 1.1, 0, cab, 0.1);
  bev(0.06, 1.1, 0.95, mat.glass, 0.78, 1.35, 0, cab, 0.02);                    // windscreen
  bev(1.1, 1.0, 0.06, mat.glass, 0.0, 1.35, 0.58, cab, 0.02);                   // side window
  bev(1.1, 1.0, 0.06, mat.glass, 0.0, 1.35, -0.58, cab, 0.02);
  bev(1.75, 0.1, 1.3, mat.dark, 0, 2.0, 0, cab, 0.04);                          // roof
  box(0.07, 0.07, 1.25, mat.dark, 0.88, 2.04, 0, cab);                          // light bar
  box(0.2, 0.5, 0.18, mat.steel, -0.2, 2.2, 0.4, cab);                          // exhaust pipe
  const boom = new THREE.Group(); boom.position.set(0.7, 0.55, 0.62); turret.add(boom);
  const L1 = 3.4, L2 = 2.2;
  prof([[-0.35, -0.4], [-0.35, 0.15], [0.6, 0.78], [1.9, 0.66], [L1 - 0.15, 0.3], [L1 + 0.2, 0.24], [L1 + 0.2, -0.24], [L1 - 0.15, -0.22], [1.9, 0.1], [0.9, -0.02], [0.2, -0.4]], 0.56, mat.exOrange, boom, 0.06);
  const stick = new THREE.Group(); stick.position.set(L1, 0.1, 0); boom.add(stick);
  prof([[-0.3, -0.22], [-0.3, 0.2], [0.35, 0.46], [L2 - 0.35, 0.22], [L2 + 0.2, 0.18], [L2 + 0.2, -0.18], [L2 - 0.35, -0.2], [0.4, -0.2]], 0.42, mat.exOrange, stick, 0.05);
  const bucket = new THREE.Group(); bucket.position.set(L2, 0, 0); stick.add(bucket);
  const shape = new THREE.Shape();
  shape.moveTo(-0.2, 0.34); shape.lineTo(0.3, 0.5); shape.lineTo(0.95, 0.12); shape.lineTo(1.12, -0.22); shape.lineTo(1.05, -0.42); shape.lineTo(0.2, -0.38); shape.lineTo(-0.2, -0.05); shape.closePath();
  const bg = new THREE.ExtrudeGeometry(shape, { depth: 0.95, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2 }); bg.translate(0, 0, -0.475);
  finish(new THREE.Mesh(bg, mat.bucket), bucket);
  for (let i = 0; i < 5; i++) { const t = box(0.22, 0.1, 0.1, mat.steel, 1.17, -0.38, -0.36 + i * 0.18, bucket); t.rotation.z = -0.45; }   // teeth
  const load = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.25, 0.85), mat.sand); finish(load, bucket, 0.55, 0.16, 0); load.visible = false;
  // hydraulic cylinders: boom (two), stick, bucket
  [0.4, -0.4].forEach(dz => makeRam(anchor(turret, 0.45, 0.35, 0.62 + dz), anchor(boom, 1.1, 0.5, dz), 0.1));
  makeRam(anchor(boom, 1.95, 0.85, 0), anchor(stick, 0.2, 0.55, 0), 0.09);
  makeRam(anchor(stick, 0.45, 0.45, 0), anchor(bucket, 0.15, 0.4, 0), 0.075);

  /* ---------- tipper truck (yellow cab, black high-sided body, 6x4) ---------- */
  const truck = new THREE.Group(); scene.add(truck);
  bev(7.4, 0.3, 1.5, mat.dark, 0.6, 0.95, 0, truck, 0.05);                       // chassis
  const tank = cyl(0.3, 0.3, 1.1, 16, mat.steel, truck); tank.rotation.x = Math.PI / 2; tank.position.set(1.7, 0.7, 0.95);
  const cab2 = new THREE.Group(); cab2.position.set(3.45, 0, 0); truck.add(cab2);
  bev(1.9, 1.75, 2.25, mat.cabYellow, 0.0, 2.0, 0, cab2, 0.16);                  // cab body
  bev(0.9, 1.1, 2.25, mat.cabYellow, 0.45, 1.35, 0, cab2, 0.14);                 // lower nose
  bev(0.1, 0.95, 1.75, mat.glass, 0.98, 2.25, 0, cab2, 0.03);                    // windscreen
  bev(1.0, 0.8, 0.06, mat.glass, 0.05, 2.25, 1.12, cab2, 0.02); bev(1.0, 0.8, 0.06, mat.glass, 0.05, 2.25, -1.12, cab2, 0.02);
  bev(0.1, 0.6, 1.4, mat.black, 1.0, 1.4, 0, cab2, 0.03);                        // grille panel
  for (let i = 0; i < 5; i++) box(0.04, 0.05, 1.3, mat.steel, 1.06, 1.2 + i * 0.12, 0, cab2);
  [0.8, -0.8].forEach(z => { box(0.08, 0.2, 0.34, mat.lamp, 1.0, 1.15, z, cab2); box(0.08, 0.14, 0.2, M(0xff9c1a, { emissive: 0xff7a00, emissiveIntensity: 0.6 }), 1.0, 1.4, z * 1.15, cab2); });
  bev(0.35, 0.3, 2.35, mat.black, 1.05, 0.88, 0, cab2, 0.08);                    // bumper
  [1.3, -1.3].forEach(z => { box(0.1, 0.5, 0.06, mat.black, 0.7, 2.3, z, cab2); box(0.12, 0.45, 0.1, mat.dark, 0.9, 2.1, z * 0.96, cab2); });   // mirrors
  const fender = cyl(0.8, 0.8, 0.5, 16, mat.cabYellow, cab2); fender.rotation.x = Math.PI / 2; fender.scale.set(1, 1, 0.55); fender.position.set(0.1, 0.75, 1.12);
  const fender2 = fender.clone(); fender2.position.z = -1.12; cab2.add(fender2);
  const stack = cyl(0.09, 0.09, 2.2, 10, mat.steel, cab2); stack.position.set(-0.95, 2.3, 1.15);
  bev(0.1, 0.3, 0.8, M(0x666d79), 0.3, 0.6, 1.2, cab2, 0.03);                    // step
  const bed = new THREE.Group(); bed.position.set(-0.2, 1.12, 0); truck.add(bed);
  const bedW = 2.5, bedL = 4.7, wallH = 1.4;
  bev(bedL, 0.2, bedW, mat.bedBlack, 0, 0.1, 0, bed, 0.05);
  bev(bedL, wallH, 0.14, mat.bedBlack, 0, wallH / 2, bedW / 2 - 0.07, bed, 0.04);
  bev(bedL, wallH, 0.14, mat.bedBlack, 0, wallH / 2, -bedW / 2 + 0.07, bed, 0.04);
  bev(0.14, wallH, bedW, mat.bedBlack, -bedL / 2 + 0.07, wallH / 2, 0, bed, 0.04);
  bev(0.14, wallH + 0.3, bedW, mat.bedBlack, bedL / 2 - 0.07, (wallH + 0.3) / 2, 0, bed, 0.04);
  const canopy = bev(1.3, 0.1, bedW + 0.1, mat.bedBlack, bedL / 2 + 0.55, wallH + 0.3, 0, bed, 0.04);   // cab-guard canopy
  [-1.8, -0.9, 0, 0.9, 1.8].forEach(x => [1, -1].forEach(s => box(0.1, wallH, 0.08, M(0x30353d), x, wallH / 2, s * (bedW / 2 + 0.02), bed)));   // body ribs
  bev(bedL + 0.1, 0.1, 0.2, M(0x30353d), 0, wallH + 0.03, bedW / 2 - 0.07, bed, 0.03); bev(bedL + 0.1, 0.1, 0.2, M(0x30353d), 0, wallH + 0.03, -bedW / 2 + 0.07, bed, 0.03);
  const moundG = new THREE.BoxGeometry(bedL - 0.4, 1, bedW - 0.35, 8, 1, 4);
  const mp = moundG.attributes.position;
  for (let i = 0; i < mp.count; i++) if (mp.getY(i) > 0) mp.setY(i, 0.5 + Math.sin(i * 5.3) * 0.08 + (1 - Math.abs(mp.getZ(i)) / (bedW / 2)) * 0.2 - Math.pow(mp.getX(i) / (bedL / 2), 2) * 0.15);
  moundG.computeVertexNormals();
  const mound = new THREE.Mesh(moundG, mat.sand); mound.receiveShadow = true; mound.castShadow = true; bed.add(mound);
  mound.position.y = 0.2; mound.scale.y = 0.001;
  const wheels = [];
  [[-2.3, 0.0], [-1.1, 0.0], [3.45, 0.0]].forEach(a => [-1, 1].forEach(s => {
    const w = new THREE.Group(); w.position.set(a[0] + (a[0] > 3 ? 0.25 : 0), 0.72, s * 1.08); truck.add(w);
    const t = cyl(0.72, 0.72, 0.62, 28, mat.rubber, w); t.rotation.x = Math.PI / 2;
    for (let k = 0; k < 18; k++) { const lug = box(0.14, 0.08, 0.64, mat.black, Math.cos(k / 18 * Math.PI * 2) * 0.73, Math.sin(k / 18 * Math.PI * 2) * 0.73, 0, w); lug.rotation.z = k / 18 * Math.PI * 2; }
    const hub = cyl(0.38, 0.38, 0.66, 20, mat.steel, w); hub.rotation.x = Math.PI / 2; hub.position.z = s * 0.02;
    const cap = cyl(0.14, 0.14, 0.7, 12, mat.dark, w); cap.rotation.x = Math.PI / 2;
    for (let k = 0; k < 8; k++) { const bolt = cyl(0.03, 0.03, 0.72, 6, mat.black, w); bolt.rotation.x = Math.PI / 2; bolt.position.set(Math.cos(k / 8 * 6.283) * 0.26, Math.sin(k / 8 * 6.283) * 0.26, 0); }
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
  function apply(p) { turret.rotation.y = p.theta; boom.rotation.z = p.a1; stick.rotation.z = p.a2; bucket.rotation.z = p.a3; turret.updateMatrixWorld(true); updateRams(); }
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
    mound.scale.y = Math.max(0.001, fill * 0.95); mound.position.y = 0.2;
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
      if (q.life <= 0 || q.m.position.y < 1.45) q.m.visible = false;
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
