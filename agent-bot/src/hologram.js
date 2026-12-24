/**
 * The full-screen hologram the drone projects from its camera: Prahlad's
 * face as a cloud of light, a number, then a globe with his projects in
 * orbit. Loaded only when a visitor starts the show.
 */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry, DoubleSide, Group, Mesh,
  MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Points, Raycaster, RingGeometry, Scene, ShaderMaterial,
  SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { createSound } from './hologram-sound.js';

const TAU = Math.PI * 2;
const DISTANCE = 14, FOV = 35;
const HEIGHT = 2 * DISTANCE * Math.tan((FOV * Math.PI) / 360); // world units from top to bottom of the screen
const FLOOR = -2.95;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { const p = clamp01(v); return p * p * (3 - 2 * p); };

function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true });
}
function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
/** Fills `count` slots from a list of [x, y, z, glow] dots, repeating with a little spread. */
function fill(dots, count, spread = 0.012) {
  const pos = new Float32Array(count * 3), glow = new Float32Array(count);
  for (let i = dots.length - 1; i > 0; i--) { // shuffle, so any subset is even
    const j = (Math.random() * (i + 1)) | 0;
    [dots[i], dots[j]] = [dots[j], dots[i]];
  }
  for (let i = 0; i < count; i++) {
    const d = dots[i % dots.length], again = i >= dots.length ? spread : 0;
    pos[i * 3] = d[0] + (Math.random() - 0.5) * again;
    pos[i * 3 + 1] = d[1] + (Math.random() - 0.5) * again;
    pos[i * 3 + 2] = d[2] + (Math.random() - 0.5) * again;
    glow[i] = d[3];
  }
  return { pos, glow };
}

// ---- Shapes the particles form ----------------------------------------------
function portraitDots(img, size) {
  const N = 240, g = canvas2d(N, N);
  g.drawImage(img, 0, 0, N, N);
  const { data } = g.getImageData(0, 0, N, N);
  const lum = new Float32Array(N * N), solid = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const [r, gr, b] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    lum[i] = (0.3 * r + 0.59 * gr + 0.11 * b) / 255;
    const backdrop = r > 200 && gr < 150 && b < 120 && r - gr > 85; // flat orange
    solid[i] = backdrop ? 0 : 1;
  }
  // Drop the white cut-out line around him: near-white dots close to the backdrop.
  const paper = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x;
    if (!solid[i] || lum[i] < 0.62) continue;
    for (let dy = -7; dy <= 7 && !paper.includes(i); dy += 1) for (let dx = -7; dx <= 7; dx += 1) {
      const q = (y + dy) * N + x + dx;
      if (x + dx >= 0 && x + dx < N && y + dy >= 0 && y + dy < N && !solid[q]) { paper.push(i); break; }
    }
  }
  paper.forEach((i) => { solid[i] = 0; });
  // Compare every dot with its neighbourhood, so eyes, brows and beard stay
  // readable although the photo is dark there.
  const around = (x, y, r) => {
    let sum = 0, n = 0;
    for (let dy = -r; dy <= r; dy += 3) for (let dx = -r; dx <= r; dx += 3) {
      const q = (y + dy) * N + x + dx;
      if (x + dx >= 0 && x + dx < N && y + dy >= 0 && y + dy < N && solid[q]) { sum += lum[q]; n += 1; }
    }
    return n ? sum / n : 0.5;
  };
  const dots = [];
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    const i = y * N + x;
    if (!solid[i]) continue;
    const mean = around(x, y, 27);
    const light = clamp01(0.42 + ((lum[i] - mean) / (0.16 + mean * 0.55)) * 0.62 + (lum[i] - 0.35) * 0.35);
    const rim = !(solid[i - 2] && solid[i + 2] && solid[i - 2 * N] && solid[i + 2 * N]) && y < N - 4 ? 0.55 : 0;
    const u = x / N - 0.5, v = 0.5 - y / N;
    // Relief: brighter skin stands forward, the outline falls away.
    const z = (lum[i] * 0.55 + 0.75 * (1 - Math.min(1, (u * u + v * v * 0.7) * 4))) * size * 0.2;
    dots.push([u * size, v * size, z, 0.03 + Math.pow(light, 1.9) * 1.15 + rim]);
  }
  return dots;
}

function textDots(lines, width) {
  const L = lines.length === 1 ? 420 : 200, W = 900, H = L * lines.length, g = canvas2d(W, H);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  const family = getComputedStyle(document.documentElement).getPropertyValue('--display') || 'sans-serif';
  lines.forEach((line, i) => {
    let px = L * 1.12;
    do { px -= 4; g.font = `700 ${px}px ${family}`; } while (g.measureText(line).width > W * 0.96);
    g.fillText(line, W / 2, L * (i + 0.53));
  });
  const { data } = g.getImageData(0, 0, W, H), dots = [], on = (x, y) => data[(y * W + x) * 4 + 3] > 120;
  for (let y = 4; y < H - 4; y += 4) for (let x = 4; x < W - 4; x += 4) {
    if (!on(x, y)) continue;
    const rim = !(on(x - 4, y) && on(x + 4, y) && on(x, y - 4) && on(x, y + 4));
    const px = (x / W - 0.5) * width, py = ((H / 2 - y) / W) * width;
    dots.push([px, py, (Math.random() - 0.5) * 0.5, rim ? 0.9 : 0.24]);
    if (rim) dots.push([px, py, 0.3, 0.95], [px, py, -0.3, 0.4]);
  }
  return dots;
}

const onGlobe = (lat, lon, r) => {
  const a = (lat * Math.PI) / 180, o = ((lon - 77) * Math.PI) / 180; // India faces the viewer at rest
  return new Vector3(Math.cos(a) * Math.sin(o) * r, Math.sin(a) * r, Math.cos(a) * Math.cos(o) * r);
};
function globeDots(land, r) {
  const dots = [], rows = land.rows.length, cols = land.rows[0].length;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (land.rows[y][x] !== '1') continue;
    const lat = land.top - ((y + 0.5) / rows) * (land.top - land.bottom);
    const copies = Math.max(1, Math.round(6 * Math.cos((lat * Math.PI) / 180)));
    for (let k = 0; k < copies; k++) {
      const p = onGlobe(lat + (Math.random() - 0.5) * ((land.top - land.bottom) / rows), -180 + ((x + Math.random()) / cols) * 360, r);
      dots.push([p.x, p.y, p.z, 0.62 + Math.random() * 0.25]);
    }
  }
  const line = (lat, lon) => { const p = onGlobe(lat, lon, r * 0.995); dots.push([p.x, p.y, p.z, 0.2]); };
  for (let lat = -60; lat <= 60; lat += 30) for (let o = 0; o < 360; o += 1.6) line(lat, o);
  for (let lon = 0; lon < 360; lon += 30) for (let a = -84; a <= 84; a += 1.6) line(a, lon);
  for (let i = 0; i < 1400; i++) { // a thin outer ring
    const a = Math.random() * TAU, q = r * (1.32 + Math.random() * 0.05);
    dots.push([Math.cos(a) * q, Math.sin(a) * q * 0.2, Math.sin(a) * q, 0.4]);
  }
  return dots;
}

// ---- Project panels ------------------------------------------------------------
function panelTexture(project, icon) {
  const g = canvas2d(560, 190);
  const family = getComputedStyle(document.documentElement).getPropertyValue('--body') || 'sans-serif';
  const box = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  box(4, 4, 552, 182, 22);
  g.fillStyle = 'rgba(16,86,120,.62)';
  g.fill();
  g.strokeStyle = 'rgba(150,240,255,.95)';
  g.lineWidth = 3;
  g.stroke();
  let left = 34;
  if (icon) {
    g.save();
    box(28, 38, 114, 114, 24);
    g.clip();
    g.drawImage(icon, 28, 38, 114, 114);
    g.fillStyle = 'rgba(40,190,230,.22)';
    g.fillRect(28, 38, 114, 114);
    g.restore();
    left = 164;
  }
  const fit = (text, size, weight, max) => {
    do { g.font = `${weight} ${size}px ${family}`; size -= 1; } while (g.measureText(text).width > max && size > 21);
  };
  g.textBaseline = 'middle';
  g.fillStyle = '#eaffff';
  fit(project.name, 46, 800, 560 - left - 26);
  g.fillText(project.name, left, 78);
  g.fillStyle = 'rgba(168,238,255,.95)';
  fit(project.line, 25, 600, 560 - left - 26);
  let line = project.line;
  const room = 560 - left - 26;
  if (g.measureText(line).width > room) {
    while (g.measureText(line + '…').width > room) line = line.slice(0, -1);
    line = line.trimEnd() + '…';
  }
  g.fillText(line, left, 124);
  g.globalCompositeOperation = 'destination-out'; // scan lines
  g.fillStyle = 'rgba(0,0,0,.16)';
  for (let y = 0; y < 190; y += 5) g.fillRect(0, y, 560, 2);
  const t = new CanvasTexture(g.canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const POINT_VERTEX = `
attribute vec3 to; attribute float glow; attribute float glowTo; attribute float seed;
uniform float uMix, uTime, uSize, uBirth, uGlitch, uBack; uniform vec3 uSource;
varying float vGlow; varying float vSeed;
void main() {
  float m = smoothstep(0., 1., clamp(uMix * 1.7 - seed * .7, 0., 1.));
  vec3 p = mix(position, to, m);
  float loose = sin(m * 3.14159);                    // swirl while changing shape
  float a = seed * 40. + uTime * 1.5;
  p += loose * vec3(cos(a) * 1.3, sin(a * 1.3) * .9, sin(a) * 1.6);
  float b = smoothstep(0., 1., clamp(uBirth * 1.6 - seed * .6, 0., 1.)); // pours out of the lens
  p = mix(uSource + vec3(sin(seed * 90.), 0., cos(seed * 70.)) * .05, p, b);
  p += .012 * vec3(sin(uTime * 2. + seed * 50.), cos(uTime * 1.7 + seed * 80.), 0.);
  vec4 w = modelMatrix * vec4(p, 1.);
  float band = step(.93, sin(w.y * 7. + uTime * 23.)) * uGlitch; // a strip slips sideways now and then
  w.x += band * .35 * sin(uTime * 90.);
  vec4 v = viewMatrix * w;
  gl_Position = projectionMatrix * v;
  float g = mix(glow, glowTo, m);
  vGlow = g * (.55 + .45 * b) * (.86 + .14 * sin(w.y * 34. - uTime * 7.)) + loose * .25;
  vGlow *= mix(1., .1 + .9 * smoothstep(-.7, .9, w.z), uBack); // the far side of the globe fades
  vSeed = seed;
  gl_PointSize = uSize * (.7 + g * .6) * (14. / -v.z);
}`;
const POINT_FRAGMENT = `
uniform float uAlpha, uTime; uniform vec3 uColor, uHot;
varying float vGlow; varying float vSeed;
void main() {
  float d = length(gl_PointCoord - .5);
  float s = smoothstep(.5, .06, d);
  float twinkle = .85 + .15 * sin(uTime * 9. + vSeed * 300.);
  gl_FragColor = vec4(mix(uColor, uHot, clamp(vGlow * vGlow * .75, 0., 1.)), s * vGlow * twinkle * uAlpha);
}`;
const BEAM_VERTEX = 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 v = modelViewMatrix * vec4(position,1.); vN = normalize(normalMatrix * normal); vV = normalize(-v.xyz); gl_Position = projectionMatrix * v; }';
const BEAM_FRAGMENT = `
uniform float uTime, uAlpha; uniform vec3 uColor; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main() {
  float side = pow(abs(dot(vN, vV)), 1.4);
  float rays = .72 + .28 * sin(vUv.x * 150. + sin(uTime * .7) * 6.) * sin(vUv.x * 47. - uTime * .9);
  float bands = .88 + .12 * sin(vUv.y * 90. + uTime * 6.);
  float fall = mix(.12, 1., pow(vUv.y, 1.7));
  gl_FragColor = vec4(uColor, side * rays * bands * fall * uAlpha * (.96 + .04 * sin(uTime * 41.)));
}`;

/**
 * @param canvas  full-screen canvas
 * @param o.lens  () => {x, y}: where the drone's camera is, in page pixels
 * @param o.photo, o.projects [{name, line, icon, url}], o.land {rows, top, bottom}, o.count {text, caption}
 * @param o.onScene (name) called when the picture changes
 * @param o.audio   AudioContext for the sounds, or null for a silent show
 * @param o.muted   true to begin with the sound off
 */
export async function createHologram(canvas, o) {
  const sound = o.audio ? createSound(o.audio) : null;
  if (o.muted) sound?.mute(true);
  const small = innerWidth < 720;
  const COUNT = small ? 15000 : 34000;
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: !small, powerPreference: 'high-performance' });
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 60);
  camera.position.z = DISTANCE;

  const [photo, ...icons] = await Promise.all([o.photo, ...o.projects.map((p) => p.icon)].map((src) => (src ? loadImage(src) : null)));
  if (document.fonts) await document.fonts.ready;

  // Everything is scaled to the narrower side, so phones get the whole picture.
  const wide = () => HEIGHT * (innerWidth / innerHeight);
  const S = Math.min(1, wide() / 8.2);
  const shapes = {
    face: photo ? fill(portraitDots(photo, 5.7 * Math.max(0.68, S)), COUNT) : fill(textDots(['PRAHLAD', 'SINGH'], 7.6 * S), COUNT),
    number: fill(textDots([o.count.text], 7.4 * S), COUNT),
    globe: fill(globeDots(o.land, 2.05 * Math.max(0.72, S)), COUNT, 0.03),
  };

  const geo = new BufferGeometry();
  const seed = new Float32Array(COUNT).map(() => Math.random());
  geo.setAttribute('position', new BufferAttribute(shapes.face.pos.slice(), 3));
  geo.setAttribute('to', new BufferAttribute(shapes.face.pos.slice(), 3));
  geo.setAttribute('glow', new BufferAttribute(shapes.face.glow.slice(), 1));
  geo.setAttribute('glowTo', new BufferAttribute(shapes.face.glow.slice(), 1));
  geo.setAttribute('seed', new BufferAttribute(seed, 1));
  const uniforms = {
    uMix: { value: 1 }, uTime: { value: 0 }, uSize: { value: 1 }, uBirth: { value: 0 }, uGlitch: { value: 0 }, uAlpha: { value: 1 }, uBack: { value: 0 },
    uSource: { value: new Vector3() }, uColor: { value: new Color(0x19b8ee) }, uHot: { value: new Color(0xd8fbff) },
  };
  const cloud = new Points(geo, new ShaderMaterial({
    uniforms, vertexShader: POINT_VERTEX, fragmentShader: POINT_FRAGMENT, transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending,
  }));
  cloud.frustumCulled = false;
  const holder = new Group();
  holder.position.y = -0.4;
  holder.add(cloud);
  scene.add(holder);

  // ---- Beam and projector rings ---------------------------------------------
  const beamUniforms = { uTime: uniforms.uTime, uAlpha: { value: 0 }, uColor: { value: new Color(0x35cfff) } };
  const beam = new Mesh(new ConeGeometry(1, 1, 72, 1, true).translate(0, -0.5, 0), new ShaderMaterial({
    uniforms: beamUniforms, vertexShader: BEAM_VERTEX, fragmentShader: BEAM_FRAGMENT, transparent: true, depthWrite: false, depthTest: false, side: DoubleSide, blending: AdditiveBlending,
  }));
  scene.add(beam);
  const floor = new Group();
  floor.position.y = FLOOR;
  floor.rotation.x = -Math.PI / 2 + 0.03;
  scene.add(floor);
  const rings = [[1.0, 0.012, 0], [1.08, 0.05, 1], [0.78, 0.01, 0], [0.5, 0.02, 1]].map(([r, w, dashed]) => {
    const ring = new Group();
    const mat = new MeshBasicMaterial({ color: 0x5fe3ff, transparent: true, opacity: 0, depthTest: false, side: DoubleSide, blending: AdditiveBlending });
    const parts = dashed ? 18 : 1;
    for (let i = 0; i < parts; i++) ring.add(new Mesh(new RingGeometry(r - w, r, dashed ? 8 : 120, 1, (i / parts) * TAU, (TAU / parts) * (dashed ? 0.55 : 1)), mat));
    floor.add(ring);
    return { ring, mat, dashed };
  });
  const FLOOR_R = Math.min(3.5, wide() * 0.42);
  floor.scale.setScalar(FLOOR_R);

  // ---- Panels ------------------------------------------------------------------
  const ORBIT = Math.min(4.7, wide() * 0.33), PANEL = small ? 1.75 : 2.35;
  const panels = o.projects.map((p, i) => {
    const mat = new MeshBasicMaterial({ map: panelTexture(p, icons[i]), transparent: true, opacity: 0, depthTest: false, depthWrite: false, side: DoubleSide });
    const mesh = new Mesh(new PlaneGeometry(PANEL, PANEL * (190 / 560)), mat);
    mesh.userData = p;
    scene.add(mesh);
    return { mesh, mat, grow: 1 };
  });

  // Where he lives: a pulse on the globe.
  const home = new Group(), at = onGlobe(28.46, 77.03, 2.05 * Math.max(0.72, S));
  home.position.copy(at);
  home.lookAt(at.clone().multiplyScalar(2));
  const pin = new MeshBasicMaterial({ color: 0xffb38a, transparent: true, opacity: 0, depthTest: false, side: DoubleSide, blending: AdditiveBlending });
  const pulse = new Mesh(new RingGeometry(0.06, 0.078, 40), pin), dot = new Mesh(new RingGeometry(0, 0.045, 24), pin);
  home.add(pulse, dot);
  cloud.add(home);

  // ---- Story -------------------------------------------------------------------
  const STORY = [['face', 0], ['number', 7.6], ['globe', 11.6]];
  let current = 0, t = 0, morphAt = -10, closing = 0, orbitTurn = 0, hovered = null, clickable = false, unfolded = false;
  const mouse = new Vector2(-9, -9), look = new Vector2(), ray = new Raycaster();

  function morph(name) {
    const { array: from } = geo.attributes.position, { array: to } = geo.attributes.to;
    from.set(to);
    geo.attributes.glow.array.set(geo.attributes.glowTo.array);
    to.set(shapes[name].pos);
    geo.attributes.glowTo.array.set(shapes[name].glow);
    for (const key of ['position', 'to', 'glow', 'glowTo']) geo.attributes[key].needsUpdate = true;
    morphAt = t;
  }
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, small ? 2 : 1.75);
    renderer.setPixelRatio(dpr);
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    uniforms.uSize.value = (innerHeight / 800) * dpr * (small ? 4.3 : 3.5);
  }
  resize();
  const toWorld = (p) => new Vector3((p.x / innerWidth - 0.5) * wide(), (0.5 - p.y / innerHeight) * HEIGHT, 0);

  function frame(dt) {
    if (!t) sound?.start();
    t += dt;
    const gone = closing ? clamp01((t - closing) / 0.9) : 0;
    const live = smooth(t / 1.1) * (1 - smooth(gone));
    if (!closing && STORY[current + 1] && t > STORY[current + 1][1]) {
      current += 1;
      morph(STORY[current][0]);
      sound?.scene(STORY[current][0]);
      o.onScene?.(STORY[current][0]);
    }
    const scenePart = STORY[current][0];
    uniforms.uTime.value = t;
    uniforms.uMix.value = clamp01((t - morphAt) / 1.9);
    uniforms.uBirth.value = closing ? 1 - gone : clamp01((t - 0.7) / 2.2);
    const slip = Math.sin(t * 1.9) * Math.sin(t * 3.7) > 0.72 ? 1 : 0;
    if (slip && !uniforms.uGlitch.value && !closing) sound?.glitch();
    uniforms.uGlitch.value = slip;
    uniforms.uBack.value += ((scenePart === 'globe' ? 1 : 0) - uniforms.uBack.value) * (1 - Math.exp(-2.5 * dt));
    uniforms.uAlpha.value = (scenePart === 'face' ? 0.95 : scenePart === 'globe' ? 0.72 : 0.6) * (Math.random() > 0.985 ? 0.7 : 1);

    // Beam from the lens to the rings on the floor.
    const lens = toWorld(o.lens());
    const reach = lens.y - FLOOR;
    beam.position.copy(lens);
    beam.lookAt(lens.x, lens.y, 10);
    beam.rotation.z = Math.atan2(lens.x, reach) * -1;
    beam.scale.set(FLOOR_R * live, Math.hypot(reach, lens.x) * (0.2 + 0.8 * smooth(t / 0.9)), FLOOR_R * 0.3 * live);
    beamUniforms.uAlpha.value = 0.3 * live;
    rings.forEach((r, i) => { r.mat.opacity = live * (r.dashed ? 0.5 : 0.85); r.ring.rotation.z = t * (i % 2 ? 0.35 : -0.22); });

    // The picture leans with the mouse and turns by itself.
    look.lerp(mouse.x < -5 ? new Vector2(0, 0) : mouse, 1 - Math.exp(-4 * dt));
    const since = t - STORY[current][1];
    cloud.rotation.y = scenePart === 'globe' ? (since < 2.5 ? 0 : (since - 2.5) * 0.2) : Math.sin(t * 0.75) * 0.42 + look.x * 0.35;
    cloud.rotation.x = scenePart === 'globe' ? 0.32 : -look.y * 0.18;
    cloud.updateMatrixWorld();
    uniforms.uSource.value.copy(cloud.worldToLocal(lens.clone()));
    pin.opacity = scenePart === 'globe' ? smooth((since - 1.8) / 0.8) * (1 - gone) * (cloud.localToWorld(home.position.clone()).z > 0 ? 1 : 0.08) : 0;
    pulse.scale.setScalar(1 + ((t * 0.9) % 1) * 2.4);

    // Projects in orbit; the one under the mouse stops the ring.
    const show = scenePart === 'globe' ? smooth((since - 1.7) / 1.4) * (1 - gone) : 0;
    if (show > 0 && !unfolded && !closing) { unfolded = true; sound?.panels(panels.length); }
    clickable = show > 0.8;
    const before = hovered;
    hovered = show > 0.8 && mouse.x > -5 ? under() : null;
    if (hovered && hovered !== before && !closing) sound?.hover();
    canvas.style.cursor = hovered ? 'pointer' : '';
    orbitTurn += dt * (hovered ? 0 : 0.24);
    panels.forEach((p, i) => {
      const a = (i / panels.length) * TAU + orbitTurn + (1 - show) * 1.5, depth = Math.sin(a);
      p.mesh.position.set(Math.cos(a) * ORBIT * (0.3 + 0.7 * show), holder.position.y - depth * (small ? 1.9 : 1.25) + Math.sin(t * 1.2 + i * 2) * 0.05, depth * 2.2);
      p.grow += ((p.mesh === hovered ? 1.18 : 1) - p.grow) * (1 - Math.exp(-10 * dt));
      p.mesh.scale.setScalar(p.grow * (small ? 0.78 : 1) * (0.82 + depth * 0.2) * (0.4 + 0.6 * show));
      p.mesh.renderOrder = 10 + depth * 5;
      p.mat.opacity = show * (depth > 0 ? 0.96 : 0.35 + (depth + 1) * 0.6 * 0.6);
    });
    renderer.render(scene, camera);
    return gone < 1;
  }

  function under() {
    ray.setFromCamera(mouse, camera);
    const near = panels.filter((p) => p.mesh.position.z > -0.4).map((p) => p.mesh);
    const hits = ray.intersectObjects(near).sort((a, b) => b.object.position.z - a.object.position.z);
    return hits.length ? hits[0].object : null;
  }

  return {
    frame,
    resize,
    close() { if (!closing) { closing = t; sound?.stop(); } },
    mute(quiet) { sound?.mute(quiet); },
    point(x, y) { mouse.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2); },
    leave() { mouse.set(-9, -9); },
    /** The project at a point on screen. A tap has no hover before it, so look now. */
    picked(x, y) {
      if (!clickable || closing) return null;
      const keep = mouse.clone();
      mouse.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2);
      const hit = under();
      mouse.copy(keep);
      if (hit) sound?.pick();
      return hit ? hit.userData : null;
    },
    dispose() {
      scene.traverse((n) => { n.geometry?.dispose(); if (n.material) { n.material.map?.dispose(); n.material.dispose(); } });
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
