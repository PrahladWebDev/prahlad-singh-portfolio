/**
 * The 3D robot drone. Modelled in code (no model file to download) and
 * bundled with the parts of three.js it uses into ../bot-3d.js.
 * Rebuild after a change: npm install && npm run build, inside agent-bot/src.
 */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, CapsuleGeometry,
  CatmullRomCurve3, Color, CylinderGeometry, DirectionalLight, DoubleSide, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NeutralToneMapping, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator,
  RepeatWrapping, RingGeometry, Scene, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry,
  TubeGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Head: a sphere squared off a little (superellipsoid), like a moulded shell.
const A = 0.98, B = 0.82, C = 0.86, P = 2.45;
const power = (v, s) => Math.pow(Math.abs(v / s), P);
const frontZ = (x, y) => C * Math.pow(Math.max(0, 1 - power(x, A) - power(y, B)), 1 / P);
const shellNormal = (x, y, z) => {
  const g = (v, s) => (Math.sign(v) * Math.pow(Math.abs(v / s), P - 1)) / s;
  return new Vector3(g(x, A), g(y, B), g(z, C)).normalize();
};

function shellGeometry(grow = 0) {
  const geo = new SphereGeometry(1, 96, 64);
  const pos = geo.attributes.position, nor = geo.attributes.normal, d = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i);
    d.multiplyScalar(Math.pow(power(d.x, A) + power(d.y, B) + power(d.z, C), -1 / P));
    const n = shellNormal(d.x, d.y, d.z);
    pos.setXYZ(i, d.x + n.x * grow, d.y + n.y * grow, d.z + n.z * grow);
    nor.setXYZ(i, n.x, n.y, n.z);
  }
  return geo;
}

/** A rounded-rectangle patch that follows the front of the shell. */
const patchEdge = (t, w, h, n = 3.4) => {
  const c = Math.cos(t), s = Math.sin(t);
  const k = Math.pow(Math.pow(Math.abs(c), n) + Math.pow(Math.abs(s), n), -1 / n);
  return [c * k * w, s * k * h];
};
function patchGeometry(w, h, cy, lift, rings = 20, segs = 80) {
  const pos = [], index = [];
  for (let r = 0; r <= rings; r++) {
    for (let s = 0; s <= segs; s++) {
      const [ex, ey] = patchEdge((s / segs) * Math.PI * 2, w, h);
      const f = r / rings, x = ex * f, y = cy + ey * f;
      pos.push(x, y, frontZ(x, y) + lift);
    }
  }
  const row = segs + 1;
  for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
    const a = r * row + s, b = a + row;
    index.push(a, b, b + 1, a, b + 1, a + 1);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}
function patchRim(w, h, cy, lift, radius) {
  const points = [];
  for (let i = 0; i < 72; i++) {
    const [x, y] = patchEdge((i / 72) * Math.PI * 2, w, h);
    points.push(new Vector3(x, cy + y, frontZ(x, cy + y) + lift));
  }
  return new TubeGeometry(new CatmullRomCurve3(points, true), 160, radius, 10, true);
}

/** A thin seam over the shell at a fixed x, as on a two-part moulding. */
function seam(x, from, to) {
  const points = [];
  for (let i = 0; i <= 40; i++) {
    const t = from + ((to - from) * i) / 40, dy = Math.sin(t), dz = Math.cos(t);
    const left = Math.max(0.0001, 1 - power(x, A));
    const k = Math.pow(left / (power(dy, B) + power(dz, C)), 1 / P);
    const n = shellNormal(x, dy * k, dz * k);
    points.push(new Vector3(x, dy * k, dz * k).addScaledVector(n, 0.0015));
  }
  return new TubeGeometry(new CatmullRomCurve3(points), 60, 0.0065, 6);
}

const lathe = (points, segs = 64) => new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), segs);

function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'));
  return new CanvasTexture(canvas);
}
const glowTexture = () => canvasTexture(128, 128, (g) => {
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.25, 'rgba(255,255,255,.45)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
});
/** Very fine uneven gloss: perfectly smooth plastic is what looks fake. */
const glossTexture = () => {
  const t = canvasTexture(256, 256, (g) => {
    const img = g.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 205 + Math.random() * 50;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(4, 3);
  return t;
};
/** What a fast propeller looks like to the eye: soft streaks, clear near the hub. */
const blurTexture = () => {
  const t = canvasTexture(256, 256, (g) => {
    g.translate(128, 128);
    for (let i = 0; i < 5; i++) {
      const c = g.createConicGradient((i / 5) * Math.PI * 2, 0, 0);
      c.addColorStop(0, 'rgba(22,26,34,.55)');
      c.addColorStop(0.13, 'rgba(22,26,34,0)');
      c.addColorStop(1, 'rgba(22,26,34,0)');
      g.fillStyle = c;
      g.beginPath();
      g.arc(0, 0, 126, 0, 7);
      g.fill();
    }
  });
  t.colorSpace = SRGBColorSpace;
  return t;
};

export function createBot(canvas, { accent = '#ff8f7a', width, height }) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.toneMapping = NeutralToneMapping; // keeps the theme colour true
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.5;
  pmrem.dispose();
  const key = new DirectionalLight(0xfff1e0, 2.3);
  key.position.set(-3.2, 6, 4.2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 5;
  key.shadow.normalBias = 0.03;
  Object.assign(key.shadow.camera, { left: -3, right: 3, top: 2, bottom: -2, near: 1, far: 15 });
  const rim = new DirectionalLight(0xbcd4ff, 2.2);
  rim.position.set(4, 2, -4);
  scene.add(key, rim);

  const camera = new PerspectiveCamera(18.4, 1.6, 0.1, 50);
  camera.position.set(0, 1.5, 11.2);
  camera.lookAt(0, 0.02, 0);

  const gloss = glossTexture();
  const mat = {
    shell: new MeshPhysicalMaterial({ color: 0xe9ebee, roughness: 0.4, roughnessMap: gloss, clearcoat: 1, clearcoatRoughness: 0.07 }),
    dark: new MeshPhysicalMaterial({ color: 0x1b1f27, roughness: 0.5, metalness: 0.15, clearcoat: 0.35, clearcoatRoughness: 0.3 }),
    rubber: new MeshStandardMaterial({ color: 0x101217, roughness: 0.85 }),
    metal: new MeshStandardMaterial({ color: 0xb9c0c9, roughness: 0.24, metalness: 1 }),
    glass: new MeshPhysicalMaterial({ color: 0x04060a, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02 }),
    accent: new MeshPhysicalMaterial({ color: accent, roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.12 }),
    seam: new MeshStandardMaterial({ color: 0x555b66, roughness: 0.9 }),
    eye: new MeshBasicMaterial({ color: 0x7df3ff, toneMapped: false }),
    blade: new MeshStandardMaterial({ color: 0x20242c, roughness: 0.45, side: DoubleSide, transparent: true, opacity: 0.55 }),
    blur: new MeshBasicMaterial({ map: blurTexture(), transparent: true, depthWrite: false, side: DoubleSide }),
  };
  const mesh = (geo, material, parent, x = 0, y = 0, z = 0) => {
    const m = new Mesh(geo, material);
    m.position.set(x, y, z);
    m.castShadow = material !== mat.blur && material !== mat.eye;
    m.receiveShadow = material !== mat.blur && material !== mat.eye;
    parent.add(m);
    return m;
  };
  const glow = glowTexture();
  const light = (color, size, parent, x, y, z) => {
    const s = new Sprite(new SpriteMaterial({ map: glow, color, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
    s.scale.setScalar(size);
    s.position.set(x, y, z);
    parent.add(s);
    return s;
  };

  const drone = new Group(); // flies and banks
  const head = new Group(); // looks around, inside the drone
  scene.add(drone);
  drone.add(head);

  // ---- Head -------------------------------------------------------------
  mesh(shellGeometry(), mat.shell, head);
  const VISOR = { w: 0.72, h: 0.43, cy: 0.03 };
  mesh(patchGeometry(VISOR.w, VISOR.h, VISOR.cy, 0.012), mat.glass, head);
  mesh(patchRim(VISOR.w, VISOR.h, VISOR.cy, 0.004, 0.027), mat.rubber, head);
  for (const x of [-0.42, 0.42]) mesh(seam(x, 0.56, Math.PI + 0.9), mat.seam, head);
  // Seam under the face, and the screws that hold the front half on.
  {
    const points = [];
    for (let i = 0; i <= 60; i++) {
      const x = -0.86 + (1.72 * i) / 60, y = -0.5 + 0.1 * Math.pow(x / 0.86, 2);
      points.push(new Vector3(x, y, frontZ(x, y) + 0.001));
    }
    mesh(new TubeGeometry(new CatmullRomCurve3(points), 80, 0.0065, 6), mat.seam, head);
    for (const [x, y] of [[-0.62, 0.53], [0.62, 0.53], [-0.55, -0.56], [0.55, -0.56]]) {
      const z = frontZ(x, y), n = shellNormal(x, y, z);
      const screw = new Group();
      screw.position.set(x, y, z);
      screw.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), n);
      head.add(screw);
      mesh(new CylinderGeometry(0.034, 0.034, 0.008, 24), mat.seam, screw);
      mesh(new CylinderGeometry(0.026, 0.026, 0.014, 6), mat.metal, screw);
    }
  }
  // Accent band over the crown, between the seams.
  {
    const band = [];
    const idx = [];
    const N = 40, M = 6;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= M; j++) {
      const t = 0.86 + ((Math.PI - 1.15) * i) / N, x = -0.11 + (0.22 * j) / M;
      const dy = Math.sin(t), dz = Math.cos(t);
      const k = Math.pow((1 - power(x, A)) / (power(dy, B) + power(dz, C)), 1 / P);
      const n = shellNormal(x, dy * k, dz * k);
      band.push(x + n.x * 0.004, dy * k + n.y * 0.004, dz * k + n.z * 0.004);
      if (i < N && j < M) {
        const a = i * (M + 1) + j, b = a + M + 1;
        idx.push(a, a + 1, b + 1, a, b + 1, b);
      }
    }
    const strip = new BufferGeometry();
    strip.setAttribute('position', new BufferAttribute(new Float32Array(band), 3));
    strip.setIndex(idx);
    strip.computeVertexNormals();
    mat.accent.side = DoubleSide;
    mesh(strip, mat.accent, head);
  }

  // ---- Eyes (light behind the glass) -------------------------------------
  const face = new Group();
  head.add(face);
  const eyes = [-1, 1].map((side) => {
    const eye = new Group();
    const x = side * 0.27, y = 0.06;
    eye.position.set(x, y, frontZ(x, y) + 0.022);
    eye.rotation.y = side * 0.1;
    const open = mesh(new CapsuleGeometry(0.078, 0.1, 6, 20), mat.eye, eye);
    open.scale.z = 0.12;
    const happy = mesh(new TorusGeometry(0.092, 0.03, 10, 28, Math.PI), mat.eye, eye, 0, -0.03, 0);
    happy.scale.z = 0.3;
    happy.visible = false;
    const halo = light(0x2fd6ee, 0.62, eye, 0, 0, 0.03);
    halo.material.opacity = 0.5;
    const dizzy = mesh(new TorusGeometry(0.075, 0.022, 10, 32, Math.PI * 1.55), mat.eye, eye);
    dizzy.scale.z = 0.3;
    dizzy.visible = false;
    face.add(eye);
    return { eye, open, happy, dizzy, halo };
  });
  // A small bar that moves while it "speaks".
  const mouth = mesh(new CapsuleGeometry(0.016, 0.1, 4, 10), mat.eye, face, 0, -0.2, frontZ(0, -0.2) + 0.022);
  mouth.rotation.z = Math.PI / 2;

  // ---- Side pods, arms and ducted fans -----------------------------------
  const fans = [];
  for (const side of [-1, 1]) {
    const pod = new Group();
    pod.position.set(side * 0.9, 0.02, -0.02);
    pod.rotation.z = -side * Math.PI / 2; // local +y points outwards
    drone.add(pod);
    mesh(lathe([[0, 0.17], [0.2, 0.17], [0.27, 0.14], [0.3, 0.08], [0.31, 0], [0.31, -0.1]]), mat.shell, pod);
    mesh(new TorusGeometry(0.225, 0.016, 10, 48), mat.accent, pod, 0, 0.165, 0).rotation.x = Math.PI / 2;
    mesh(lathe([[0.31, 0.02], [0.325, 0.01], [0.325, -0.05], [0.31, -0.06]]), mat.dark, pod);
    mesh(new CylinderGeometry(0.075, 0.115, 0.3, 28), mat.dark, pod, 0, 0.27, 0);
    mesh(new CylinderGeometry(0.09, 0.09, 0.045, 28), mat.metal, pod, 0, 0.36, 0);

    const fan = new Group();
    fan.position.set(side * 1.86, 0.08, -0.02);
    drone.add(fan);
    const R = 0.56;
    // Duct wall: a closed, rounded aerofoil section turned around the axis.
    const outer = [], inner = [];
    for (let i = 0; i <= 14; i++) {
      const t = -Math.PI / 2 + (Math.PI * i) / 14;
      outer.push([R + 0.03 + 0.055 * Math.cos(t), 0.15 * Math.sin(t)]);
      inner.push([R + 0.03 - 0.04 * Math.cos(t), 0.15 * Math.sin(t)]);
    }
    mesh(lathe(outer, 80), mat.shell, fan);
    mesh(lathe([...inner].reverse(), 80), mat.dark, fan);
    mesh(new TorusGeometry(R + 0.082, 0.014, 8, 80), mat.accent, fan).rotation.x = Math.PI / 2;
    // Motor on four stator arms, below the propeller.
    mesh(lathe([[0, -0.13], [0.09, -0.13], [0.11, -0.09], [0.11, 0], [0.095, 0.02], [0, 0.02]], 32), mat.dark, fan);
    for (let i = 0; i < 4; i++) {
      const arm = mesh(new CylinderGeometry(0.014, 0.018, R, 10), mat.dark, fan, 0, -0.07, 0);
      arm.rotation.set(0, (i * Math.PI) / 2 + Math.PI / 4, Math.PI / 2, 'YXZ');
      arm.translateY(R / 2);
    }
    const prop = new Group();
    prop.position.y = 0.05;
    fan.add(prop);
    mesh(lathe([[0.075, -0.03], [0.075, 0.01], [0.06, 0.05], [0.03, 0.085], [0, 0.1]], 32), mat.metal, prop);
    for (let i = 0; i < 5; i++) {
      const blade = new PlaneGeometry(0.46, 0.13, 10, 3);
      const p = blade.attributes.position;
      for (let v = 0; v < p.count; v++) {
        const along = (p.getX(v) + 0.23) / 0.46;
        const chord = p.getY(v) * (0.75 + 0.55 * Math.sin(along * Math.PI * 0.85));
        const twist = 0.85 - along * 0.55;
        p.setXYZ(v, 0.06 + along * 0.46, chord * Math.sin(twist), chord * Math.cos(twist) + along * 0.03);
      }
      blade.computeVertexNormals();
      mesh(blade, mat.blade, prop).rotation.y = (i / 5) * Math.PI * 2;
    }
    const disc = mesh(new RingGeometry(0.08, R - 0.015, 64), mat.blur, prop, 0, 0.02, 0);
    disc.rotation.x = -Math.PI / 2;
    // Navigation lights: red on its right wing tip, green on its left, as on aircraft.
    const nav = side < 0 ? 0xff3b30 : 0x34e27a;
    mesh(new SphereGeometry(0.03, 16, 12), new MeshBasicMaterial({ color: nav, toneMapped: false }), fan, side * (R + 0.085), 0.0, 0.0);
    light(nav, 0.3, fan, side * (R + 0.09), 0, 0.02).material.opacity = 0.75;
    fans.push({ fan, prop, side });
  }

  // ---- Antenna and camera gimbal -----------------------------------------
  const antenna = new Group();
  antenna.position.set(0.42, 0.62, -0.36);
  antenna.rotation.set(-0.25, 0, -0.2);
  head.add(antenna);
  mesh(new CylinderGeometry(0.045, 0.06, 0.07, 20), mat.dark, antenna);
  mesh(new CylinderGeometry(0.011, 0.016, 0.36, 12), mat.metal, antenna, 0, 0.2, 0);
  const tipMat = new MeshBasicMaterial({ color: accent, toneMapped: false });
  mesh(new SphereGeometry(0.036, 20, 14), tipMat, antenna, 0, 0.4, 0);
  const tip = light(accent, 0.36, antenna, 0, 0.4, 0);

  const gimbal = new Group();
  gimbal.position.set(0, -0.8, 0.18);
  drone.add(gimbal);
  mesh(new CylinderGeometry(0.17, 0.21, 0.09, 36), mat.dark, gimbal, 0, 0.03, 0);
  for (const side of [-1, 1]) mesh(new CapsuleGeometry(0.026, 0.13, 4, 12), mat.metal, gimbal, side * 0.165, -0.09, 0);
  const eyeball = new Group();
  eyeball.position.y = -0.13;
  gimbal.add(eyeball);
  mesh(new SphereGeometry(0.135, 32, 24), mat.dark, eyeball);
  const barrel = mesh(new CylinderGeometry(0.085, 0.09, 0.07, 32), mat.metal, eyeball, 0, 0, 0.12);
  barrel.rotation.x = Math.PI / 2;
  const lens = mesh(new SphereGeometry(0.1, 28, 14, 0, Math.PI * 2, 0, 0.82), new MeshPhysicalMaterial({
    color: 0x0a1030, roughness: 0.03, clearcoat: 1, iridescence: 1, iridescenceIOR: 1.6,
  }), eyeball, 0, 0, 0.088);
  lens.rotation.x = Math.PI / 2;
  const scanLight = light(0x6fe9ff, 0.7, eyeball, 0, 0, 0.24);

  // ---- Animation ----------------------------------------------------------
  const ease = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));
  const now = { yaw: -0.3, pitch: 0, bank: 0, lean: 0, spin: 26, sleep: 0, held: 0, project: 0 };
  let nextBlink = 2.5;

  // Tricks: one full turn or a short routine, eased so it starts and ends at
  // rest. Each returns what to add to the normal pose at progress 0..1.
  const TAU = Math.PI * 2;
  const smooth = (p) => p * p * p * (p * (p * 6 - 15) + 10);
  const bell = (p) => Math.sin(p * Math.PI);
  const TRICKS = {
    roll: [1.25, (p) => ({ z: -TAU * smooth(p), y: bell(p) * 0.12, happy: true })],
    spin: [1.3, (p) => ({ yaw: TAU * smooth(p), y: bell(p) * 0.16, happy: true })],
    loop: [1.4, (p) => ({ x: -TAU * smooth(p), y: Math.sin(p * TAU) * 0.22 + bell(p) * 0.1, happy: true })],
    dance: [3.2, (p, t) => ({ z: Math.sin(t * 7.5) * 0.24 * bell(p), sx: Math.sin(t * 3.75) * 0.22 * bell(p), y: Math.abs(Math.sin(t * 7.5)) * 0.13 * bell(p), happy: true })],
    wave: [1.8, (p, t) => ({ z: Math.sin(t * 14) * 0.26 * bell(p), happy: true })],
    scan: [6.5, (p) => ({ look: Math.sin(p * TAU * 2) * 1.05, x: 0.12 * bell(p), scan: bell(p) })],
    hop: [0.7, (p) => ({ y: bell(p) * 0.34, wide: true })],
    shake: [0.9, (p) => ({ look: Math.sin(p * TAU * 3) * 0.5 * bell(p) })],
  };
  let trick = null;
  function play(name) {
    if (!TRICKS[name]) return 0;
    trick = { name, at: 0 };
    return TRICKS[name][0];
  }

  function resize(w, h) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Same size on screen whatever the canvas height: extra height is room to roll.
    camera.fov = (Math.atan(0.2592 / camera.aspect) * 360) / Math.PI;
    camera.updateProjectionMatrix();
  }

  /**
   * Draws one frame. `s`: lookX/lookY (-1..1, where to look), vx/vy (how
   * fast it is moving, for banking), mood ('idle' | 'happy' | 'thinking' |
   * 'talking' | 'sleep' | 'grabbed' | 'dizzy' | 'project').
   */
  function frame(t, dt, s) {
    let pose = {};
    if (trick) {
      const [length, shape] = TRICKS[trick.name];
      trick.at += dt / length;
      if (trick.at >= 1) trick = null;
      else pose = shape(trick.at, t);
    }
    const asleep = s.mood === 'sleep', held = s.mood === 'grabbed', dizzy = s.mood === 'dizzy';
    now.sleep = ease(now.sleep, asleep ? 1 : 0, 2.2, dt);
    now.held = ease(now.held, held ? 1 : 0, 9, dt);
    now.yaw = ease(now.yaw, pose.look ?? (asleep ? -0.2 : s.lookX * 0.62), pose.look === undefined ? 6 : 14, dt);
    now.pitch = ease(now.pitch, asleep ? 0.34 : s.lookY * 0.34, asleep ? 2 : 6, dt);
    const maxBank = held ? 0.7 : 0.34;
    now.bank = ease(now.bank, Math.max(-maxBank, Math.min(maxBank, -s.vx * 0.0009)), 7, dt);
    now.spin = ease(now.spin, asleep ? 13 : held ? 44 : trick ? 38 : 26, 3, dt);
    now.lean = ease(now.lean, Math.max(-0.3, Math.min(0.3, s.vy * 0.0006)), 7, dt);

    // Hover: two slow waves that never line up, so it does not look looped.
    const calm = 1 - now.sleep * 0.45;
    drone.position.y = 0.09 + (Math.sin(t * 1.55) * 0.055 + Math.sin(t * 0.83 + 1) * 0.035) * calm - now.sleep * 0.16 + (pose.y ?? 0);
    drone.position.x = Math.sin(t * 0.62) * 0.035 + (pose.sx ?? 0);
    drone.rotation.set(
      0.03 + now.lean + Math.sin(t * 1.1) * 0.018 + (pose.x ?? 0),
      now.yaw * 0.35 + (pose.yaw ?? 0),
      // Held in the air it struggles a little; dizzy, it wobbles in circles.
      now.bank + Math.sin(t * 0.9 + 2) * 0.026 * calm + Math.sin(t * 21) * 0.035 * now.held + (dizzy ? Math.sin(t * 5) * 0.16 : 0) + (pose.z ?? 0)
    );
    head.rotation.set(now.pitch, now.yaw * 0.65, s.mood === 'thinking' ? Math.sin(t * 1.7) * 0.07 : 0);
    if (dizzy) head.rotation.y += Math.cos(t * 5) * 0.22;
    if (s.mood === 'talking') head.rotation.x += Math.sin(t * 9) * 0.022;
    // Projecting, the camera points straight down.
    now.project = ease(now.project, s.mood === 'project' ? 1 : 0, 5, dt);
    eyeball.rotation.set((now.pitch * 1.3 + 0.12) * (1 - now.project) + 1.35 * now.project, now.yaw * 0.9 * (1 - now.project), 0);

    for (const f of fans) {
      f.fan.rotation.set(0.42 + now.lean * 1.2, 0, f.side * -0.1 + now.bank * 0.8);
      f.prop.rotation.y -= f.side * now.spin * dt;
    }

    // Eyes: follow, blink, smile.
    const happy = !dizzy && !held && (s.mood === 'happy' || Boolean(pose.happy));
    const wide = held || Boolean(pose.wide);
    if (t > nextBlink) nextBlink = t + 2.2 + Math.random() * 3.6;
    const untilBlink = nextBlink - t;
    const lid = untilBlink < 0.16 ? Math.max(0.08, Math.abs(untilBlink - 0.08) / 0.08) : 1;
    face.position.set(now.yaw * 0.07, -now.pitch * 0.1, 0);
    eyes.forEach((e, i) => {
      e.open.visible = !happy && !dizzy;
      e.happy.visible = happy;
      e.dizzy.visible = dizzy;
      e.dizzy.rotation.z = -t * 9 * (i ? 1 : -1);
      const think = s.mood === 'thinking' ? 0.45 + 0.3 * Math.sin(t * 6 + i * 1.6) : 1;
      const openness = Math.min(lid, think, 1 - now.sleep * 0.93);
      e.open.scale.set(wide ? 1.3 : 1 + now.sleep * 0.35, wide ? 1.12 : openness, 0.12);
      e.halo.material.opacity = 0.42 * (happy || dizzy || wide ? 1 : openness) + 0.08;
    });
    mouth.visible = s.mood === 'talking' || happy || wide || dizzy;
    mouth.scale.set(s.mood === 'talking' ? 1 + Math.abs(Math.sin(t * 13)) * 1.6 : wide ? 0.45 : 1, s.mood === 'talking' ? 0.7 + Math.abs(Math.sin(t * 8.3)) * 0.8 : 1.1, 1);
    // The camera light comes on while it scans.
    scanLight.material.opacity = Math.max(now.project * (0.85 + Math.sin(t * 31) * 0.12), (pose.scan ?? 0) * 0.9);
    scanLight.scale.setScalar(0.7 + now.project * 0.75);
    tip.material.opacity = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(t * 2.4)), 6);

    renderer.render(scene, camera);
  }

  function setAccent(color) {
    const c = new Color(color);
    mat.accent.color.copy(c).offsetHSL(0, 0.05, -0.07); // paint is deeper than a lit screen colour
    tipMat.color.copy(c);
    tip.material.color.copy(c);
  }

  resize(width, height);
  setAccent(accent);
  /** Where the camera lens is on the canvas, as shares of its width and height. */
  function lensPosition() {
    const p = eyeball.localToWorld(new Vector3(0, 0, 0.16)).project(camera);
    return { x: (p.x + 1) / 2, y: (1 - p.y) / 2 };
  }

  return { frame, resize, setAccent, play, lensPosition, canvas: renderer.domElement };
}
