// Asfalto Salvaje — render 3D (Three.js): vista aérea en perspectiva.
// El mundo 2D de la simulación (x, y) se mapea a 3D como (x, altura, y).
import * as THREE from '/vendor/three/three.module.js';

const { ROAD, CURB, WALL, pointAt, spanAt, forkHalf, narrowHalf, bandShift, bandHalf, bandHit,
  RAMP_LEN, RAMP_H, LAND_LEN, FORK_TAPER, BRIDGE_FUNNEL, smooth01, zoneK, zoneRoad, zoneWall, ZONE_TAPER, elevAt } = window.Tracks;
const { F, VIEW_W, VIEW_H, VIEW_R, ITEMS, ANTIS } = window.Common;
const TAU = Math.PI * 2;
const TILT = 1.08;            // inclinación de la cámara sobre el piso (~62°)
const FOV = 42;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

let renderer, scene, camera, hemi, sun;
let cssW = 1, cssH = 1, dpr = 1, dRef = 4000;
let worldRoot = null;
let night = false;
const fogC = new THREE.Color(0x14121f);
const pv = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// ------------------------------------------------------------------ geometrías
const geoCache = new Map();
const shared = new Set();
function geo(spec) {
  const key = spec.join('|');
  if (geoCache.has(key)) return geoCache.get(key);
  const [k, a, b, c, d] = spec;
  let g;
  if (k === 'box') g = new THREE.BoxGeometry(a, b, c);
  else if (k === 'sph') g = new THREE.SphereGeometry(a, b || 12, c || 8);
  else if (k === 'cyl') g = new THREE.CylinderGeometry(a, b, c, d || 10);
  else if (k === 'cone') g = new THREE.ConeGeometry(a, b, c || 10, 1, true);
  else if (k === 'ico') g = new THREE.IcosahedronGeometry(a, b || 0);
  else if (k === 'dod') g = new THREE.DodecahedronGeometry(a);
  else if (k === 'circ') g = new THREE.CircleGeometry(a, b || 28).rotateX(-Math.PI / 2);
  else if (k === 'ring') g = new THREE.RingGeometry(a, b, c || 56).rotateX(-Math.PI / 2);
  else if (k === 'plane') g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  else g = new THREE.BoxGeometry(1, 1, 1);
  geoCache.set(key, g);
  shared.add(g);
  return g;
}
// Cartelito con el emoji del poder: se dibuja una vez por icono y se reusa.
const iconTexCache = new Map();
function iconTexture(icon, ring) {
  const key = icon + '|' + ring;
  if (iconTexCache.has(key)) return iconTexCache.get(key);
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = 'rgba(14,11,26,0.82)';
  c.beginPath();
  if (c.roundRect) c.roundRect(10, 10, 108, 108, 26); else c.rect(10, 10, 108, 108);
  c.fill();
  c.lineWidth = 7;
  c.strokeStyle = ring;
  c.stroke();
  c.font = '72px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",system-ui';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#ffffff';
  c.fillText(icon, 64, 70);
  const t = new THREE.CanvasTexture(cv);
  t.anisotropy = 4;
  iconTexCache.set(key, t);
  return t;
}
const ITEM_ICONS = Object.fromEntries(Object.entries(ITEMS).map(([k, v]) => [k, v.icon]));
const ANTI_ICONS = Object.fromEntries(Object.entries(ANTIS).map(([k, v]) => [k, v.icon]));

const lam = (o) => new THREE.MeshLambertMaterial(o);
const bas = (o) => new THREE.MeshBasicMaterial(o);
const mesh = (spec, mat) => new THREE.Mesh(geo(spec), mat);

function groundTexture(th) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = th.ground; c.fillRect(0, 0, 128, 128);
  let s = 99;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 90; i++) {
    c.fillStyle = th.dots[Math.floor(rnd() * th.dots.length)];
    c.beginPath(); c.arc(rnd() * 128, rnd() * 128, 2 + rnd() * 7, 0, TAU); c.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function crateTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 96;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 0, 96, 96);
  g.addColorStop(0, '#ffe066'); g.addColorStop(1, '#ff7a1a');
  c.fillStyle = g; c.fillRect(0, 0, 96, 96);
  c.strokeStyle = '#fff'; c.lineWidth = 7; c.strokeRect(4, 4, 88, 88);
  c.fillStyle = '#fff'; c.font = 'bold 70px "Rubik", system-ui, sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('?', 48, 54);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ cintas planas
// Colores CSS con alfa (rgba) -> color + opacidad
function cssCol(c) {
  const m = typeof c === 'string' && c.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const p = m[1].split(',').map((s) => parseFloat(s));
    return { color: new THREE.Color(`rgb(${p[0] | 0},${p[1] | 0},${p[2] | 0})`), opacity: p.length > 3 ? p[3] : 1 };
  }
  return { color: new THREE.Color(c || '#ffffff'), opacity: 1 };
}

// Agrega un quad plano (4 esquinas en el piso) con el giro correcto para que
// la cara mire hacia arriba.
// (una esquina puede traer su propia altura como tercer valor: los puentes)
function pushQuad(pos, idx, h, c0, c1, c2, c3) {
  const base = pos.length / 3;
  const up = (c1[1] - c0[1]) * (c2[0] - c0[0]) - (c1[0] - c0[0]) * (c2[1] - c0[1]);
  const q = up > 0 ? [c0, c1, c2, c3] : [c0, c3, c2, c1];
  for (const c of q) pos.push(c[0], h + (c[2] || 0), c[1]);
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function flatGeometry(pos, idx, colors) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(idx);
  return g;
}

// Tira de quads entre dos distancias laterales respecto de la línea central.
function ribbon(T, d0, d1, h, color, onAt) {
  const N = T.N, pos = [], idx = [];
  const E = T.elev;
  const px = (i, d) => [T.xs[i] - T.ty[i] * d, T.ys[i] + T.tx[i] * d, E ? E[i] : 0];
  for (let i = 0; i < N; i++) {
    if (onAt && !onAt(i)) continue;
    const j = (i + 1) % N;
    pushQuad(pos, idx, h, px(i, d0), px(i, d1), px(j, d1), px(j, d0));
  }
  const cc = cssCol(color);
  const m = new THREE.Mesh(flatGeometry(pos, idx), lam({
    color: cc.color, transparent: cc.opacity < 1, opacity: cc.opacity, depthWrite: cc.opacity >= 1,
  }));
  m.matrixAutoUpdate = false;
  return m;
}

// Cajas repetidas a lo largo de la pista (cordones y muros)
const eulS = new THREE.Euler();
function stripBoxes(T, dists, every, grow, hgt, depth, y, colors, basic, skip) {
  const N = T.N;
  const n = Math.ceil(N / every) * dists.length;
  const mat = basic ? bas({ color: 0xffffff }) : lam({ color: 0xffffff });
  const im = new THREE.InstancedMesh(geo(['box', 1, 1, 1]), mat, n);
  const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const col = new THREE.Color();
  let k = 0;
  for (let si = 0; si < dists.length; si++) {
    const d = dists[si];
    for (let i = 0; i < N; i += every) {
      if (skip && skip(i)) continue;
      const j = (i + every) % N;
      const ax = T.xs[i] - T.ty[i] * d, ay = T.ys[i] + T.tx[i] * d;
      const bx = T.xs[j] - T.ty[j] * d, by = T.ys[j] + T.tx[j] * d;
      const len = Math.hypot(bx - ax, by - ay) + grow;
      // en la subida de un puente la pared se inclina con la calle
      const ea = T.elev ? T.elev[i] : 0, eb = T.elev ? T.elev[j] : 0;
      eulS.set(0, -Math.atan2(by - ay, bx - ax), Math.atan2(eb - ea, len), 'YXZ');
      q.setFromEuler(eulS);
      v.set((ax + bx) / 2, y + (ea + eb) / 2, (ay + by) / 2);
      sc.set(len, hgt, depth);
      mx.compose(v, q, sc);
      im.setMatrixAt(k, mx);
      col.set(colors[(Math.floor(i / every) + si) % colors.length]);
      im.setColorAt(k, col);
      k++;
    }
  }
  im.count = k;
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  return im;
}

// ------------------------------------------------------------------ decorados
const MODELS = {
  tree: [{ g: ['cyl', 5, 7, 28, 7], c: 0x6b4a2a, y: 14 }, { g: ['sph', 30, 10, 8], c: 0x2f7d2c, y: 50, s: [1, 1.1, 1] }, { g: ['sph', 19, 8, 6], c: 0x3b9238, y: 70 }],
  bush: [{ g: ['sph', 17, 8, 6], c: 0x3c8a33, y: 12, s: [1.5, 0.9, 1.3] }],
  flowers: [{ g: ['sph', 9, 7, 5], c: 0xff6b9a, y: 5, s: [1.6, 0.4, 1.6] }],
  cactus: [{ g: ['cyl', 13, 15, 58, 10], c: 0x3f8f4a, y: 29 }, { g: ['sph', 13, 8, 6], c: 0x4a9c55, y: 58 }],
  rock: [{ g: ['dod', 26], c: 0x9a765a, y: 15, s: [1.1, 0.8, 1] }],
  skull: [{ g: ['sph', 15, 8, 6], c: 0xe8e2d0, y: 11 }],
  pine: [{ g: ['cyl', 6, 8, 22, 6], c: 0x5a4030, y: 11 }, { g: ['cone', 30, 80, 9], c: 0x2f5d46, y: 58 }],
  ice: [{ g: ['ico', 24, 0], c: 0xa9d8f2, y: 17, s: [1, 1.3, 1] }],
  snowman: [{ g: ['sph', 22, 10, 8], c: 0xfdfdff, y: 21 }, { g: ['sph', 14, 10, 8], c: 0xf0f6ff, y: 50 }],
  building: [{ g: ['box', 1, 1, 1], c: 0x120e22, y: 0.5, bld: 1 }, { g: ['box', 1.03, 0.07, 1.03], c: 0xff3fd2, y: 0.74, bld: 1, basic: 1 }],
  lamp: [{ g: ['cyl', 3, 4, 96, 6], c: 0x2a2440, y: 48 }, { g: ['sph', 10, 10, 8], c: 0xffe9a8, y: 100, basic: 1 }],
  palm: [{ g: ['cyl', 4, 6, 70, 6], c: 0x8a6a44, y: 35 }, { g: ['sph', 30, 10, 6], c: 0x3f9a4a, y: 72, s: [1.3, 0.35, 1.3] }, { g: ['sph', 12, 8, 6], c: 0x6b4a2a, y: 68 }],
};
const NEON = [0xff3fd2, 0x3ff0ff, 0xffe14d];
const TINT = [1, 0.9, 1.1];

function buildDecor(list, root) {
  const byType = new Map();
  for (const d of list) {
    if (!MODELS[d.type]) continue;
    if (!byType.has(d.type)) byType.set(d.type, []);
    byType.get(d.type).push(d);
  }
  const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const col = new THREE.Color();
  for (const [type, items] of byType) {
    for (const part of MODELS[type]) {
      const mat = part.basic ? bas({ color: 0xffffff }) : lam({ color: 0xffffff });
      const im = new THREE.InstancedMesh(geo(part.g), mat, items.length);
      items.forEach((d, i) => {
        const ps = part.s || [1, 1, 1];
        let y = part.y, s0 = d.s, s1 = d.s, s2 = d.s;
        if (part.bld) {
          const w = 90 * d.s + 44, h = 150 * d.s + 130;
          s0 = w; s1 = h; s2 = w; y = part.y * h;
        } else y *= d.s;
        q.setFromAxisAngle(UP, d.r);
        v.set(d.x, y, d.y);
        sc.set(s0 * ps[0], s1 * ps[1], s2 * ps[2]);
        mx.compose(v, q, sc);
        im.setMatrixAt(i, mx);
        if (part.bld && part.basic) col.set(NEON[d.c % 3]);
        else col.set(part.c).multiplyScalar(TINT[d.c % 3]);
        im.setColorAt(i, col);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      root.add(im);
    }
  }
}

// ------------------------------------------------------------- obstáculos
// Cada obstáculo es parte del lugar: el río sigue de largo por el paisaje y la
// ruta lo cruza por puentes, la rampa es lo que quedó del puente caído, la isla
// de la bifurcación tiene un granero arriba, las vallas son de una obra...

// Capas del piso, de abajo hacia arriba: pasto, orilla, cauce, fondo del cauce.
// Cada cauce de la pista va en su propio piso (bandLayer), así donde un cañón
// cruza un río uno queda limpio arriba del otro en vez de parpadear.
const Y_GROUND = -3;
let Y_BANK = -2.8, Y_FILL = -2.5, Y_DEEP = -2.2;
function bandLayer(k) { Y_BANK = -2.8 + 0.9 * k; Y_FILL = Y_BANK + 0.3; Y_DEEP = Y_BANK + 0.6; }

function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Punto de la pista en 3D: s a lo largo, lat al costado, h de altura
function tp(T, s, lat, h) {
  const p = pointAt(T, s);
  return [p.x + p.nx * lat, h, p.y + p.ny * lat];
}
// Una pieza ubicada en la pista y mirando para donde va la pista
function at(T, s, lat, h, extra) {
  const p = pointAt(T, s);
  return Object.assign({ x: p.x + p.nx * lat, y: h, z: p.y + p.ny * lat, ry: -Math.atan2(p.uy, p.ux) }, extra);
}

// Sólidos de caras planas con color por vértice
function Solid() {
  const pos = [], col = [];
  const c = new THREE.Color();
  const put = (p, color) => { pos.push(p[0], p[1], p[2]); c.set(color); col.push(c.r, c.g, c.b); };
  const S = {
    tri(a, b, d, color) { put(a, color); put(b, color); put(d, color); },
    quad(a, b, d, e, color) { S.tri(a, b, d, color); S.tri(a, d, e, color); },
    build(basic) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, (basic ? bas : lam)({ vertexColors: true, side: THREE.DoubleSide }));
      m.matrixAutoUpdate = false;
      return m;
    },
  };
  return S;
}

// Muchas copias de una misma pieza: [{ x, y, z, ry, rx, rz, sx, sy, sz, c }]
const eul = new THREE.Euler();
function inst(spec, list, basic, extra) {
  if (!list.length) return new THREE.Group();
  const mat = (basic ? bas : lam)(Object.assign({ color: 0xffffff }, extra || {}));
  const im = new THREE.InstancedMesh(geo(spec), mat, list.length);
  const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const col = new THREE.Color();
  list.forEach((o, i) => {
    eul.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ');
    q.setFromEuler(eul);
    v.set(o.x, o.y, o.z);
    sc.set(o.sx == null ? 1 : o.sx, o.sy == null ? 1 : o.sy, o.sz == null ? 1 : o.sz);
    mx.compose(v, q, sc);
    im.setMatrixAt(i, mx);
    col.set(o.c == null ? 0xffffff : o.c);
    im.setColorAt(i, col);
  });
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  return im;
}

// Baranda (o pared) que sigue la pista a una distancia que puede cambiar
function rail(T, sA, sB, latAt, h, thick, colors, list, step, y0) {
  step = step || 24;
  let prev = null, k = 0;
  for (let s = sA; s <= sB + 0.01; s += step) {
    const p = pointAt(T, s), lat = latAt(s);
    const x = p.x + p.nx * lat, z = p.y + p.ny * lat;
    if (prev) {
      const dx = x - prev[0], dz = z - prev[1], L = Math.hypot(dx, dz);
      list.push({ x: (x + prev[0]) / 2, y: (y0 || 0) + h / 2, z: (z + prev[1]) / 2, ry: -Math.atan2(dz, dx), sx: L + 2, sy: h, sz: thick, c: colors[k++ % colors.length] });
    }
    prev = [x, z];
  }
}

// Tira plana entre dos distancias laterales que pueden variar en cada muestra
function ribbonFn(T, f0, f1, h, color, onAt, basic) {
  const N = T.N, pos = [], idx = [];
  const px = (i, d) => [T.xs[i] - T.ty[i] * d, T.ys[i] + T.tx[i] * d];
  for (let i = 0; i < N; i++) {
    if (onAt && !onAt(i)) continue;
    const j = (i + 1) % N;
    const a0 = f0(i), a1 = f1(i), b0 = f0(j), b1 = f1(j);
    if (a1 - a0 < 0.5 && b1 - b0 < 0.5) continue;
    pushQuad(pos, idx, h, px(i, a0), px(i, a1), px(j, b1), px(j, b0));
  }
  const cc = cssCol(color);
  const m = new THREE.Mesh(flatGeometry(pos, idx), (basic ? bas : lam)({
    color: cc.color, transparent: cc.opacity < 1, opacity: cc.opacity, depthWrite: cc.opacity >= 1,
  }));
  m.matrixAutoUpdate = false;
  return m;
}

// ---- cauces: ríos, barrancos, lava, cañones. Siguen por el paisaje.
const JUMP_STYLE = {
  rio: { top: ['#9a6a36', '#86592b'], side: '#5b3b1c', bank: '#7a6440', fill: '#3d8fd6', deep: '#2468a8', rails: '#6b4a2a', pillars: '#6b4a2a' },
  barranco: { top: ['#b07a46', '#a06c3c'], side: '#7a4d28', bank: '#c08a56', fill: '#5a3820', deep: '#24140a', rocks: '#8a5a34' },
  lava: { top: ['#f2c230', '#2a2a2e'], side: '#4a4a52', bank: '#241816', fill: '#ff6a1a', deep: '#ffc04a', glow: true },
  grieta: { top: ['#f6fafd', '#e4eef5'], side: '#c2d7e6', bank: '#f7fbfe', fill: '#2a6d9e', deep: '#123a5c', floes: true },
  canal: { top: ['#3a3d48', '#353843'], side: '#7d808c', bank: '#8b8e9a', fill: '#2f7a9a', deep: '#174a60', rails: '#8b8e9a', pillars: '#6d707c', boxPillars: true },
};
const GAP_STYLE = {
  canon: { bank: '#b07040', fill: '#2a1a10', deep: '#0c0705', deck: '#8a5a30', deck2: '#7a4e28', post: '#5b3b1c', towers: true },
  fiordo: { bank: '#eef6fb', fill: '#2b6390', deep: '#163f63', deck: '#7a5533', deck2: '#6a4a2b', post: '#4a3220', pilings: true },
  abismo: { bank: '#4a3028', fill: '#0c0809', deep: '#000000', deck: '#5b5f66', deck2: '#4b4f56', post: '#f2c230', towers: true },
};
// Puentes comunes por donde la ruta cruza el cauce en otra parte de la vuelta
const DECK = { valle: '#a19a8c', duna: '#b39d80', hielo: '#a9b4bf', neon: '#3b3550', hardcore: '#4a4448', lago: '#a9b4bf' };

function bandStrip(b, uA, uB, y, color, basic) {
  const pos = [], idx = [];
  const P = (a, u) => [b.x + b.nx * a + b.ux * u, b.y + b.ny * a + b.uy * u];
  for (let a = -b.ext[0]; a < b.ext[1]; a += 50) {
    const e = Math.min(b.ext[1], a + 50);
    pushQuad(pos, idx, y, P(a, uA(a)), P(a, uB(a)), P(e, uB(e)), P(e, uA(e)));
  }
  const m = new THREE.Mesh(flatGeometry(pos, idx), (basic ? bas : lam)({ color: new THREE.Color(color) }));
  m.matrixAutoUpdate = false;
  return m;
}
function bandGroup(b, st, root) {
  const c = (a) => bandShift(b, a), h = (a) => bandHalf(b, a);
  root.add(bandStrip(b, (a) => c(a) - h(a) - 34, (a) => c(a) + h(a) + 34, Y_BANK, st.bank));
  root.add(bandStrip(b, (a) => c(a) - h(a), (a) => c(a) + h(a), Y_FILL, st.fill, st.glow));
  root.add(bandStrip(b, (a) => c(a) - h(a) * 0.45, (a) => c(a) + h(a) * 0.45, Y_DEEP, st.deep, st.glow));
}

// Rampa sólida entre s0 y s0+len: sube hacia el cauce (o baja del otro lado)
// (a y b: de qué costado a qué costado de la calle va la rampa)
function rampSolid(T, s0, len, up, st, S, a, b) {
  const n = 10;
  if (a == null) { a = -(ROAD + 8); b = ROAD + 8; }
  const hAt = (t) => RAMP_H * (up ? Math.pow(t, 1.6) : Math.pow(1 - t, 1.3));
  for (let k = 0; k < n; k++) {
    const ta = k / n, tb = (k + 1) / n;
    const sa = s0 + len * ta, sb = s0 + len * tb, ha = hAt(ta), hb = hAt(tb);
    S.quad(tp(T, sa, a, ha), tp(T, sa, b, ha), tp(T, sb, b, hb), tp(T, sb, a, hb), st.top[k % st.top.length]);
    S.quad(tp(T, sa, a, Y_FILL), tp(T, sa, a, ha), tp(T, sb, a, hb), tp(T, sb, a, Y_FILL), st.side);
    S.quad(tp(T, sa, b, Y_FILL), tp(T, sa, b, ha), tp(T, sb, b, hb), tp(T, sb, b, Y_FILL), st.side);
  }
  // la cara cortada que da al cauce
  const sEnd = up ? s0 + len : s0;
  S.quad(tp(T, sEnd, a, Y_FILL), tp(T, sEnd, b, Y_FILL), tp(T, sEnd, b, RAMP_H), tp(T, sEnd, a, RAMP_H), st.side);
}

function buildJump(T, f, root, th) {
  const st = JUMP_STYLE[f.k] || JUMP_STYLE.rio;
  const rnd = rng(Math.round(f.s0));
  bandGroup(f.band, st, root);
  // el tramo exacto que falta de pista, del mismo color que el cauce
  root.add(ribbon(T, -(WALL + 10), WALL + 10, Y_FILL, st.fill, (i) => spanAt(T, T.cum[i], f) >= 0));
  const S = Solid();
  const tramos = f.ramps.map((r) => [Math.max(-(ROAD + 8), r.lat - r.hw), Math.min(ROAD + 8, r.lat + r.hw)]);
  for (const [a, b] of tramos) rampSolid(T, f.ramp.s0, f.ramp.len, true, st, S, a, b);
  if (f.pad) {
    // salto en diagonal: del otro lado sólo hay piso donde está el aterrizaje;
    // al costado sigue el agua. Una flecha pintada antes de la rampa lo avisa.
    const pa = Math.max(-(ROAD + 8), f.pad.lat - f.pad.hw), pb = Math.min(ROAD + 8, f.pad.lat + f.pad.hw);
    rampSolid(T, f.land.s0, f.land.len, false, st, S, pa, pb);
    const enPad = (i) => spanAt(T, T.cum[i], f.pad) >= 0;
    root.add(ribbonFn(T, () => -(WALL + 10), () => pa, Y_FILL, st.fill, enPad));
    root.add(ribbonFn(T, () => pb, () => WALL + 10, Y_FILL, st.fill, enPad));
    root.add(ribbonFn(T, () => pa, () => pb, 1.0, th.road, enPad));
    for (const lat of [pa, pb]) root.add(ribbonFn(T, () => lat - 4, () => lat + 4, 1.6, '#f2c230', enPad));
    // las flechas: del centro de la rampa hacia el aterrizaje
    const r0 = f.ramps[0], D = f.ramp.len + f.len + 110;
    const ang = Math.atan2(f.pad.lat - r0.lat, D);
    // flechas ">" pintadas: la punta apunta hacia el aterrizaje
    const fl = [], L = 44;
    for (let k = 0; k < 3; k++) {
      const s = f.ramp.s0 - 210 + k * 55, p = pointAt(T, s);
      const tx = p.x + p.nx * r0.lat, ty = p.y + p.ny * r0.lat;                    // la punta
      const dx = p.ux * Math.cos(ang) + p.nx * Math.sin(ang), dy = p.uy * Math.cos(ang) + p.ny * Math.sin(ang);
      for (const sg of [-1, 1]) {
        const b = Math.atan2(-dy, -dx) + sg * 0.6;                               // cada brazo, hacia atrás
        const bx = Math.cos(b), by = Math.sin(b);
        fl.push({ x: tx + bx * L / 2, y: 1.8, z: ty + by * L / 2, ry: -b, sx: L, sy: 0.6, sz: 10, c: 0xf2c230 });
      }
    }
    root.add(inst(['box', 1, 1, 1], fl, true));
  } else rampSolid(T, f.land.s0, f.land.len, false, st, S);
  root.add(S.build());
  const d = ROAD + 8;
  const hUp = (s) => RAMP_H * Math.pow(clamp((s - f.ramp.s0) / f.ramp.len, 0, 1), 1.6);
  const hDn = (s) => RAMP_H * Math.pow(1 - clamp((s - f.land.s0) / f.land.len, 0, 1), 1.3);
  // donde no hay rampa la calle se corta: borde rayado amarillo y negro
  const corte = [];
  for (let lat = -(ROAD + 6); lat < ROAD + 6; lat += 20) {
    const m = lat + 10;
    if (tramos.some(([a, b]) => m > a - 4 && m < b + 4)) continue;
    corte.push(at(T, f.s0 - 5, m, 3, { sx: 10, sy: 6, sz: 19, c: Math.floor(lat / 20) % 2 ? 0xf2c230 : 0x1a1a1a }));
  }
  root.add(inst(['box', 1, 1, 1], corte, true));
  if (st.rails) {
    // las barandas del puente que quedaron en pie (a los costados de cada rampa)
    const posts = [];
    const tramo = (sA, len, hf, bordes) => {
      for (let k = 0; k <= 4; k++) {
        const s = sA + (len * k) / 4, h = hf(s) + 16;
        for (const lat of bordes) posts.push(at(T, s, lat, h / 2, { sx: 5, sy: h, sz: 5, c: st.rails }));
      }
      for (let k = 0; k < 4; k++) {
        const sa = sA + (len * k) / 4, sb = sA + (len * (k + 1)) / 4;
        const ha = hf(sa) + 14, hb = hf(sb) + 14;
        const L = Math.hypot(len / 4, hb - ha);
        for (const lat of bordes) posts.push(at(T, (sa + sb) / 2, lat, (ha + hb) / 2, { sx: L, sy: 3, sz: 4, rz: Math.atan2(hb - ha, len / 4), c: st.rails }));
      }
    };
    for (const [a, b] of tramos) tramo(f.ramp.s0, f.ramp.len, hUp, [a - 3, b + 3]);
    tramo(f.land.s0, f.land.len, hDn, [-(d + 3), d + 3]);
    root.add(inst(['box', 1, 1, 1], posts));
  }
  if (st.pillars) {
    // los pilares del puente caído, cortados a ras del agua
    const list = [];
    for (const t of [0.34, 0.68]) {
      for (const sg of [-1, 1]) {
        const h = 10 + rnd() * 14;
        list.push(at(T, f.s0 + f.len * t, sg * (ROAD - 40), Y_FILL + h / 2, st.boxPillars
          ? { sx: 22, sy: h, sz: 30, c: st.pillars }
          : { sx: 13, sy: h, sz: 13, c: st.pillars }));
      }
    }
    root.add(inst(st.boxPillars ? ['box', 1, 1, 1] : ['cyl', 1, 1.15, 1, 8], list));
  }
  if (st.floes) {
    // témpanos flotando en la grieta
    const b = f.band, list = [];
    for (let k = 0; k < 26; k++) {
      const a = (rnd() * 2 - 1) * (WALL + 600), u = bandShift(b, a) + (rnd() * 2 - 1) * bandHalf(b, a) * 0.7;
      const r = 10 + rnd() * 22;
      list.push({ x: b.x + b.nx * a + b.ux * u, y: Y_FILL + 1.4, z: b.y + b.ny * a + b.uy * u, ry: rnd() * TAU, sx: r, sy: 1, sz: r * (0.6 + rnd() * 0.5), c: rnd() < 0.5 ? 0xf4fbff : 0xdcecf6 });
    }
    root.add(inst(['cyl', 1, 1, 3, 7], list));
  }
  if (st.rocks) {
    // piedras sueltas al borde del barranco
    const list = [];
    for (let k = 0; k < 10; k++) {
      const s = f.s0 + (rnd() < 0.5 ? -rnd() * 30 : f.len + rnd() * 30);
      const lat = (rnd() < 0.5 ? -1 : 1) * (d + 20 + rnd() * 60);
      list.push(at(T, s, lat, 6, { sx: 10 + rnd() * 10, sy: 7 + rnd() * 6, sz: 10 + rnd() * 10, ry: rnd() * TAU, c: st.rocks }));
    }
    root.add(inst(['dod', 1], list));
  }
}

function buildBridge(T, f, root, th) {
  const st = GAP_STYLE[f.k] || GAP_STYLE.canon;
  const inner = { s0: f.s0 + BRIDGE_FUNNEL, len: f.len - 2 * BRIDGE_FUNNEL };
  const dentro = (i) => spanAt(T, T.cum[i], inner) >= 0;
  bandGroup(f.band, st, root);
  root.add(ribbon(T, -(WALL + 10), WALL + 10, Y_FILL, st.fill, dentro));
  // el tablero: tablones de dos tonos y vigas en los bordes
  root.add(ribbon(T, -f.w, f.w, 1.0, st.deck, (i) => dentro(i) && i % 2 === 0));
  root.add(ribbon(T, -f.w, f.w, 1.0, st.deck2, (i) => dentro(i) && i % 2 === 1));
  root.add(ribbon(T, -f.w, -f.w + 6, 2.2, st.post, dentro));
  root.add(ribbon(T, f.w - 6, f.w, 2.2, st.post, dentro));
  // el costado del tablero, que cae hacia el vacío
  const S = Solid();
  for (let s = inner.s0; s < inner.s0 + inner.len - 0.1; s += 20) {
    const e = Math.min(inner.s0 + inner.len, s + 20);
    for (const sg of [-1, 1]) S.quad(tp(T, s, sg * f.w, 2.2), tp(T, e, sg * f.w, 2.2), tp(T, e, sg * f.w, Y_FILL), tp(T, s, sg * f.w, Y_FILL), st.post);
  }
  root.add(S.build());
  const list = [];
  if (st.towers) {
    // torres en las cabeceras: el puente cuelga entre ellas, sin barandas
    for (const s of [inner.s0, inner.s0 + inner.len]) {
      for (const sg of [-1, 1]) list.push(at(T, s, sg * (f.w + 10), 28, { sx: 12, sy: 56, sz: 12, c: st.post }));
    }
  }
  if (st.pilings) {
    // pilotes del muelle asomando del agua
    for (let s = inner.s0 + 30; s < inner.s0 + inner.len - 10; s += 70) {
      for (const sg of [-1, 1]) list.push(at(T, s, sg * (f.w + 12), Y_FILL + 6, { sx: 9, sy: 14, sz: 9, c: st.post }));
    }
  }
  root.add(inst(['box', 1, 1, 1], list));
  // el embudo de barandas que te mete en el puente
  const rails = [], lim0 = WALL - 15;
  const latF = (s) => {
    let d = s - f.s0; if (d < 0) d += T.L;
    const borde = Math.min(d, f.len - d);
    return f.w + 8 + (lim0 - f.w) * (1 - clamp(borde / BRIDGE_FUNNEL, 0, 1));
  };
  for (const [a, b] of [[f.s0, f.s0 + BRIDGE_FUNNEL], [f.s0 + f.len - BRIDGE_FUNNEL, f.s0 + f.len]]) {
    for (const sg of [-1, 1]) rail(T, a, b, (s) => sg * latF(s), 22, 8, [th.wallA, th.wallB], rails, 20);
  }
  root.add(inst(['box', 1, 1, 1], rails));
}

// ---- la isla de la bifurcación y lo que hay arriba
function forkLandmark(T, f, root, th) {
  const rnd = rng(Math.round(f.s0) + 7);
  // la isla puede estar corrida para un costado: todo se ubica respecto de su centro
  const atI = (T2, s, lat, h, extra) => at(T2, s, lat + f.off, h, extra);
  const centro = (s) => { const p = pointAt(T, s); return { x: p.x + p.nx * f.off, y: p.y + p.ny * f.off }; };
  const mid = f.s0 + f.len / 2, useful = f.len - 2 * f.taper;
  const B = 2 * f.w - 40;                 // ancho que entra arriba de la isla
  const decor = [];
  const ends = (type, n) => {             // cosas chicas en las puntas de la isla
    for (let k = 0; k < n; k++) {
      const d = f.taper * 0.55 + (k * 46) % (f.taper * 0.9);
      for (const s of [f.s0 + d, f.s0 + f.len - d]) {
        const p = centro(s);
        decor.push({ x: p.x, y: p.y, type, s: 0.55 + rnd() * 0.25, r: rnd() * TAU, c: k % 3 });
      }
    }
  };
  if (f.k === 'granero') {
    const A = Math.min(210, useful - 40), H = 44, roofH = 30;
    const parts = [
      atI(T, mid, 0, H / 2, { sx: A, sy: H, sz: B, c: 0xa8322b }),
      atI(T, mid, 0, H / 2, { sx: A + 2, sy: 6, sz: B + 2, c: 0xf2efe6 }),   // franja blanca
    ];
    root.add(inst(['box', 1, 1, 1], parts));
    root.add(inst(['cyl', 1, 1, 1, 3], [atI(T, mid, 0, H + roofH * 0.5, { sx: (B + 14) / 1.732, sy: A + 10, sz: roofH, rz: Math.PI / 2, rx: -Math.PI / 2, c: 0x5a2a22 })]));
    const bales = [];
    for (const sg of [-1, 1]) for (let k = 0; k < 2; k++) bales.push(atI(T, mid + sg * (A / 2 + 22 + k * 24), (k ? -1 : 1) * 14, 8, { sx: 11, sy: 16, sz: 11, rz: Math.PI / 2, c: 0xe0c060 }));
    root.add(inst(['cyl', 1, 1, 1, 10], bales));
    ends('tree', 1);
  } else if (f.k === 'meseta') {
    const list = [];
    for (const t of [-0.22, 0.2]) {
      const s = mid + t * useful;
      list.push(atI(T, s, 0, 34, { sx: useful * 0.24, sy: 68, sz: B * 0.55, ry: -Math.atan2(pointAt(T, s).uy, pointAt(T, s).ux) + 0.3, c: 0xb5653a }));
      list.push(atI(T, s, 0, 69, { sx: useful * 0.2, sy: 4, sz: B * 0.46, c: 0xd08850 }));
    }
    root.add(inst(['cyl', 1, 1, 1, 7], list));
    ends('cactus', 1);
  } else if (f.k === 'manzana') {
    const list = [], neon = [];
    const n = Math.max(2, Math.floor(useful / 120));
    for (let k = 0; k < n; k++) {
      const s = mid + (k - (n - 1) / 2) * (useful / n);
      const h = 55 + rnd() * 35, A = useful / n - 14;
      list.push(atI(T, s, 0, h / 2, { sx: A, sy: h, sz: B, c: 0x16122a }));
      // cornisas de neón en los bordes del techo
      for (const sg of [-1, 1]) neon.push(atI(T, s, sg * (B / 2 - 1), h + 1, { sx: A, sy: 3, sz: 3, c: NEON[k % 3] }));
      for (const sg of [-1, 1]) neon.push(atI(T, s + sg * (A / 2 - 1), 0, h + 1, { sx: 3, sy: 3, sz: B, c: NEON[k % 3] }));
    }
    root.add(inst(['box', 1, 1, 1], list));
    root.add(inst(['box', 1, 1, 1], neon, true));
    ends('lamp', 1);
  } else if (f.k === 'fundicion') {
    const A = Math.min(170, useful - 60);
    root.add(inst(['box', 1, 1, 1], [
      atI(T, mid, 0, 26, { sx: A, sy: 52, sz: B, c: 0x4a3a36 }),
      atI(T, mid, -B / 2 + 2, 53, { sx: A, sy: 4, sz: 4, c: 0xf2c230 }),   // bordes amarillos del techo
      atI(T, mid, B / 2 - 2, 53, { sx: A, sy: 4, sz: 4, c: 0xf2c230 }),
      atI(T, mid - A * 0.15, 0, 54, { sx: A * 0.4, sy: 3, sz: B * 0.5, c: 0x3a2c28 }),   // claraboya
    ]));
    root.add(inst(['box', 1, 1, 1], [
      atI(T, mid - A / 2 - 1, 0, 18, { sx: 4, sy: 22, sz: B * 0.5, c: 0xff7a1a }),
      atI(T, mid + A / 2 + 1, 0, 18, { sx: 4, sy: 22, sz: B * 0.5, c: 0xff7a1a }),
    ], true));
    root.add(inst(['cyl', 1, 1.2, 1, 10], [atI(T, mid + A * 0.25, 0, 52 + 40, { sx: 13, sy: 80, sz: 13, c: 0x2f2624 })]));
    const barrels = [];
    for (const sg of [-1, 1]) for (let k = 0; k < 3; k++) barrels.push(atI(T, mid + sg * (A / 2 + 20 + k * 18), (k - 1) * 14, 9, { sx: 8, sy: 18, sz: 8, c: k % 2 ? 0x8a3a1e : 0x6a5a48 }));
    root.add(inst(['cyl', 1, 1, 1, 10], barrels));
  } else if (f.k === 'fuente' || f.k === 'oasis') {
    // la rotonda de la plaza: una fuente con su pileta, o el ojo de agua del oasis
    const ra = useful * 0.42, rb = B * 0.42;
    const oasis = f.k === 'oasis';
    root.add(inst(['cyl', 1, 1, 1, 28], [atI(T, mid, 0, 5, { sx: ra + 14, sy: 10, sz: rb + 14, c: oasis ? 0xe2c48a : 0xb8b0a0 })]));
    root.add(inst(['cyl', 1, 1, 1, 28], [atI(T, mid, 0, 10.5, { sx: ra, sy: 1, sz: rb, c: oasis ? 0x3f9fd0 : 0x5ab0e8 })], true));
    if (!oasis) {
      root.add(inst(['cyl', 1, 1, 1, 10], [
        atI(T, mid, 0, 22, { sx: 14, sy: 24, sz: 14, c: 0xd8d0c0 }),        // la columna
        atI(T, mid, 0, 36, { sx: 26, sy: 4, sz: 26, c: 0xd8d0c0 }),         // el plato de arriba
      ]));
      root.add(inst(['sph', 1, 10, 8], [atI(T, mid, 0, 44, { sx: 9, sy: 12, sz: 9, c: 0xc9a227 })]));   // la estatua
    }
    // alrededor: árboles (o palmeras) sobre el pasto de la isla
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU, s = mid + Math.cos(a) * (ra + 40), lat = Math.sin(a) * (rb + 34);
      if (Math.abs(lat) > forkHalf(f, s - f.s0) - 26) continue;
      const p = centro(s);
      decor.push({ x: p.x + pointAt(T, s).nx * lat, y: p.y + pointAt(T, s).ny * lat, type: oasis ? 'palm' : 'tree', s: 0.55 + rnd() * 0.2, r: rnd() * TAU, c: k % 3 });
    }
    ends(oasis ? 'palm' : 'bush', 2);
  } else {
    // pinos: un bosquecito en la isla
    for (let d = f.taper * 0.6; d < f.len - f.taper * 0.6; d += 52) {
      const half = forkHalf(f, d);
      const p = centro(f.s0 + d);
      decor.push({ x: p.x, y: p.y, type: half > 40 ? 'pine' : 'ice', s: 0.45 + 0.45 * smooth01((half - 20) / 40), r: rnd() * TAU, c: Math.floor(rnd() * 3) });
    }
  }
  if (decor.length) buildDecor(decor, root);
}

// ---- desfiladero: rocas o paredes de edificios que se cierran sobre la calle
function buildNarrow(T, f, root, th) {
  const rnd = rng(Math.round(f.s0) + 13);
  const dAt = (i) => spanAt(T, T.cum[i], f);
  const half = (i) => { const d = dAt(i); return d < 0 ? WALL : narrowHalf(f, d); };
  const inSpan = (i) => dAt(i) >= 0 || dAt((i + 1) % T.N) >= 0;
  const list = [], neon = [];
  if (f.k === 'muro') {
    // un callejón: los edificios se comen la vereda
    const fill = '#221c3c';
    root.add(ribbonFn(T, (i) => half(i), () => WALL + 12, 1.6, fill, inSpan));
    root.add(ribbonFn(T, () => -(WALL + 12), (i) => -half(i), 1.6, fill, inSpan));
    let k = 0;
    for (let d = 20; d < f.len - 20; d += 64) {
      const hf = narrowHalf(f, d + 32);
      if (hf > WALL - 30) continue;
      const dep = WALL + 70 - hf, h = 42 + rnd() * 34;   // bajos: no pueden tapar los autos
      for (const sg of [-1, 1]) {
        list.push(at(T, f.s0 + d + 32, sg * (hf + dep / 2 + 4), h / 2, { sx: 60, sy: h, sz: dep, c: k % 2 ? 0x16122a : 0x1d1834 }));
        neon.push(at(T, f.s0 + d + 32, sg * (hf + 4), h * (0.4 + rnd() * 0.4), { sx: 46, sy: 4, sz: 3, c: NEON[(k + (sg > 0 ? 1 : 0)) % 3] }));
        k++;
      }
    }
    root.add(inst(['box', 1, 1, 1], list));
    root.add(inst(['box', 1, 1, 1], neon, true));
    return;
  }
  // rocas: el piso de piedra se mete en la calle y está lleno de peñascos
  const rock = th.night ? '#3a3448' : (th.ground === '#2e2024' ? '#3d2c28' : '#9a5a36');
  const rockD = new THREE.Color(rock).multiplyScalar(0.8).getHex();
  root.add(ribbonFn(T, (i) => half(i), () => WALL + 14, 2.2, rock, inSpan));
  root.add(ribbonFn(T, () => -(WALL + 14), (i) => -half(i), 2.2, rock, inSpan));
  for (let d = 10; d < f.len - 10; d += 30) {
    const hf = narrowHalf(f, d);
    if (hf > WALL - 20) continue;
    for (const sg of [-1, 1]) {
      const r = 16 + rnd() * 14;
      list.push(at(T, f.s0 + d, sg * (hf + r * 0.7), r * 0.6, { sx: r, sy: r * 0.9, sz: r, ry: rnd() * TAU, c: rnd() < 0.5 ? rock : rockD }));
      if (rnd() < 0.6) {
        const R = 26 + rnd() * 18;
        list.push(at(T, f.s0 + d + 12, sg * (hf + 40 + R * 0.5), R * 0.7, { sx: R, sy: R * 1.2, sz: R, ry: rnd() * TAU, c: rockD }));
      }
    }
  }
  root.add(inst(['dod', 1], list));
}

// ---- media calle cortada: troncos de la tala, un derrumbe, contenedores...
function arrowTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 64;
  const c = cv.getContext('2d');
  c.fillStyle = '#f2902a';
  if (c.roundRect) { c.beginPath(); c.roundRect(2, 2, 124, 60, 10); c.fill(); } else c.fillRect(2, 2, 124, 60);
  c.fillStyle = '#1a1a1a';
  for (let k = 0; k < 3; k++) {
    const x = 22 + k * 34;
    c.beginPath(); c.moveTo(x, 12); c.lineTo(x + 22, 32); c.lineTo(x, 52); c.lineTo(x + 10, 52); c.lineTo(x + 32, 32); c.lineTo(x + 10, 12); c.closePath(); c.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let arrowTex = null;

function buildBlocks(T, blocks, root, th) {
  const boxes = [], glow = [], cyls = [], dods = [], icos = [], cones = [], signs = [];
  for (const f of blocks) {
    const rnd = rng(Math.round(f.s0) + 3);
    const la = Math.max(f.la, -WALL), lb = Math.min(f.lb, WALL);
    const w = lb - la, cl = (la + lb) / 2, s = f.s0 + f.len / 2;
    if (f.k === 'troncos') {
      // troncos apilados de la tala, cruzados en la calle
      cyls.push(at(T, s, cl, 15, { sx: 15, sy: w, sz: 15, rx: Math.PI / 2, c: 0x6b4423 }));
      cyls.push(at(T, s + 4, cl + 20 * f.side, 36, { sx: 12, sy: w * 0.7, sz: 12, rx: Math.PI / 2, c: 0x7d5230 }));
      cyls.push(at(T, s, -f.side * (WALL + 30), 9, { sx: 18, sy: 18, sz: 18, c: 0x5a3a1e }));   // el tocón
    } else if (f.k === 'rocas') {
      // un derrumbe de la ladera
      for (let k = 0; k < 6; k++) {
        const r = 22 + rnd() * 16, lat = la + (w * (k + 0.5)) / 6;
        dods.push(at(T, s + (rnd() - 0.5) * 30, lat, r * 0.6, { sx: r, sy: r * 0.85, sz: r, ry: rnd() * TAU, c: rnd() < 0.5 ? 0x9a5a36 : 0x84502f }));
      }
    } else if (f.k === 'cabina') {
      // cabina del peaje: hormigón con techo de neón y ventanita (las de los bordes, muro)
      const borde = f.la < -1e3 || f.lb > 1e3;
      boxes.push(at(T, s, cl, borde ? 30 : 26, { sx: f.len, sy: borde ? 60 : 52, sz: Math.max(14, w), c: borde ? 0x2a2440 : 0x3a3448 }));
      if (!borde) {
        glow.push(at(T, s, cl, 55, { sx: f.len + 10, sy: 5, sz: Math.max(14, w) + 8, c: 0x3ff0ff }));   // el techito
        glow.push(at(T, s - f.len / 2 - 1, cl, 34, { sx: 2, sy: 12, sz: Math.max(10, w - 4), c: 0xffe9a8 }));
      }
    } else if (f.k === 'contenedores') {
      // contenedores que se cayeron de la grúa
      const cols = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a];
      const L1 = Math.min(170, w - 20);
      boxes.push(at(T, s, lb - L1 / 2 - 6 + (f.side > 0 ? w - L1 - 12 : 0), 18, { sx: f.len, sy: 36, sz: L1, c: cols[Math.floor(rnd() * 4)] }));
      boxes.push(at(T, s, f.side > 0 ? lb - (w - L1) / 2 + 6 : la + (w - L1) / 2 - 6, 14, { sx: f.len * 0.8, sy: 28, sz: Math.max(30, w - L1 - 20), c: cols[Math.floor(rnd() * 4)] }));
    } else if (f.k === 'obra') {
      // vallas de obra con conos y la flecha que manda para el otro lado
      const n = Math.ceil(w / 50);
      // (pintura reflectiva: se ven igual de noche)
      for (let k = 0; k < n; k++) glow.push(at(T, s, la + (w * (k + 0.5)) / n, 13, { sx: f.len, sy: 26, sz: w / n - 3, c: k % 2 ? 0xf5f5f5 : 0xf2701a }));
      for (let k = 0; k < 5; k++) cones.push(at(T, s - f.len / 2 - 14, la + (w * (k + 0.5)) / 5, 11, { c: 0xff7a1a }));
      signs.push({ p: at(T, s, f.side * (WALL - 40), 70), open: -f.side, nx: pointAt(T, s).nx, ny: pointAt(T, s).ny });
    } else if (f.k === 'chatarra') {
      // autos aplastados y cubiertas
      const cols = [0x7a3a22, 0x4a5a64, 0x6a5a3a, 0x5a2a2a];
      const n = Math.max(2, Math.round(w / 70));
      for (let k = 0; k < n; k++) {
        const lat = la + (w * (k + 0.5)) / n;
        boxes.push(at(T, s, lat, 12, { sx: f.len, sy: 24, sz: w / n - 6, ry: at(T, s, 0, 0).ry + (rnd() - 0.5) * 0.3, c: cols[k % 4] }));
        if (rnd() < 0.6) boxes.push(at(T, s, lat, 33, { sx: f.len * 0.8, sy: 18, sz: w / n - 14, ry: at(T, s, 0, 0).ry + (rnd() - 0.5) * 0.5, c: cols[(k + 1) % 4] }));
      }
      for (let k = 0; k < 3; k++) cyls.push(at(T, s - f.len / 2 - 10, la + rnd() * w, 4, { sx: 12, sy: 8, sz: 12, c: 0x1a1a1c }));
    } else {
      // bloques de hielo que se desprendieron
      for (let k = 0; k < 4; k++) {
        const r = 26 + rnd() * 10, lat = la + (w * (k + 0.5)) / 4;
        icos.push(at(T, s, lat, r * 0.7, { sx: r, sy: r * 1.1, sz: r, ry: rnd() * TAU, c: rnd() < 0.5 ? 0xa9d8f2 : 0xc8e8fa }));
      }
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  root.add(inst(['box', 1, 1, 1], glow, true));
  root.add(inst(['cyl', 1, 1, 1, 10], cyls));
  root.add(inst(['dod', 1], dods));
  root.add(inst(['ico', 1, 0], icos, false, { transparent: true, opacity: 0.88 }));
  root.add(inst(['cone', 7, 22, 8], cones, true));
  if (signs.length) {
    if (!arrowTex) arrowTex = arrowTexture();
    for (const sg of signs) {
      const m = new THREE.SpriteMaterial({ map: arrowTex, transparent: true });
      // la cámara nunca gira: la pantalla es (x, -z), así que la flecha apunta bien
      m.rotation = Math.atan2(-sg.ny * sg.open, sg.nx * sg.open);
      const sp = new THREE.Sprite(m);
      sp.scale.set(64, 32, 1);
      sp.position.set(sg.p.x, sg.p.y, sg.p.z);
      const pole = mesh(['box', 4, 56, 4], lam({ color: 0x555a60 }));
      pole.position.set(sg.p.x, 28, sg.p.z);
      root.add(sp, pole);
    }
  }
}

// ---- tramos con otro piso: manchas irregulares que tapan la calle
const SURF_STYLE = {
  barro: { c: '#5e4026', spot: 0x3a2614 },
  arena: { c: '#ddb478', spot: 0xc9985c },
  hielo: { c: 'rgba(214,236,247,0.88)', spot: 0xffffff },
  nieve: { c: '#f6f9fb', spot: 0xe4edf3 },
  aceite: { c: 'rgba(18,14,24,0.82)', spot: 0x241c38 },
};
function buildSurface(T, f, root, th) {
  const st = SURF_STYLE[f.k] || SURF_STYLE.barro;
  const rnd = rng(Math.round(f.s0) + 21);
  const wob = [];
  for (let k = 0; k < 64; k++) wob.push(rnd());
  const dAt = (i) => spanAt(T, T.cum[i], f);
  const edge = (i, sg) => {
    const d = dAt(i);
    if (d < 0) return 0;
    const base = (ROAD + CURB + 18) * smooth01(Math.min(d, f.len - d) / 160);
    return base * (0.86 + 0.14 * wob[(i * (sg > 0 ? 3 : 5)) % 64]);
  };
  const on = (i) => dAt(i) >= 0 || dAt((i + 1) % T.N) >= 0;
  root.add(ribbonFn(T, (i) => -edge(i, -1), (i) => edge(i, 1), 1.8, st.c, on));
  // charcos, ondas de arena, grietas, montoncitos de nieve
  const list = [];
  for (let k = 0; k < Math.floor(f.len / 90); k++) {
    const s = f.s0 + 60 + rnd() * (f.len - 120), lat = (rnd() * 2 - 1) * (ROAD - 20);
    const r = 10 + rnd() * 18;
    list.push(at(T, s, lat, 2.4, { sx: r * (f.k === 'arena' ? 2.4 : 1.3), sy: 1, sz: r * (f.k === 'arena' ? 0.35 : 1), ry: at(T, s, 0, 0).ry + (f.k === 'arena' ? 0 : rnd() * TAU), c: st.spot }));
  }
  if (f.k === 'nieve') {
    for (let s = f.s0 + 40; s < f.s0 + f.len - 40; s += 70) {
      for (const sg of [-1, 1]) list.push(at(T, s, sg * (ROAD + CURB + 10 + rnd() * 30), 6, { sx: 22 + rnd() * 16, sy: 9, sz: 18 + rnd() * 10, c: 0xffffff }));
    }
  }
  root.add(inst(f.k === 'nieve' ? ['sph', 1, 8, 6] : ['cyl', 1, 1, 1, 9], list, f.k === 'aceite', f.k === 'hielo' ? { transparent: true, opacity: 0.7 } : null));
}

// ---- pozos: cada tema tiene el suyo
const HOLE_STYLE = {
  barro: [['#5a3d22', 1.14], ['#3a2614', 1.0], ['#1e130a', 0.66]],
  arena: [['#c4945a', 1.25], ['#a87440', 1.0], ['#7a4e26', 0.7], ['#3a2410', 0.36]],
  hielo: [['#f2f8fc', 1.16], ['#163f63', 1.0], ['#0b2236', 0.62]],
  obra: [['#7d808c', 1.16], ['#0a0a0e', 1.0]],
  lava: [['#2a1a16', 1.2], ['#ff6a1a', 1.0, 1], ['#ffc04a', 0.52, 1]],
};
function buildHole(f, root) {
  const layers = HOLE_STYLE[f.k] || HOLE_STYLE.obra;
  layers.forEach(([c, k, glow], n) => {
    const m = mesh(['circ', Math.round(f.r * k), 30], (glow ? bas : lam)({ color: c }));
    m.position.set(f.x, 2.3 + n * 0.45, f.y);
    root.add(m);
  });
  const rnd = rng(Math.round(f.s) + 5), list = [];
  if (f.k === 'hielo') {
    for (let k = 0; k < 9; k++) {
      const a = rnd() * TAU, r = f.r * (1.02 + rnd() * 0.12), z = 6 + rnd() * 7;
      list.push({ x: f.x + Math.cos(a) * r, y: z * 0.5, z: f.y + Math.sin(a) * r, ry: rnd() * TAU, rx: rnd(), sx: z, sy: z * 1.3, sz: z, c: 0xe8f4fb });
    }
    root.add(inst(['ico', 1, 0], list));
  } else if (f.k === 'obra') {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU, r = f.r * 1.2;
      list.push({ x: f.x + Math.cos(a) * r, y: 11, z: f.y + Math.sin(a) * r, c: 0xff7a1a });
    }
    root.add(inst(['cone', 7, 22, 8], list, true));
  }
}

// ---- lugares: la ruta pasa a ser camino de tierra, calle de pueblo, patio
// de fábrica, túnel o costa. Cambia el piso, los bordes y lo que hay al lado.
const ZONE_LOOK = {
  tierra: {
    road: { valle: '#8a6a44', duna: '#c08850', hielo: '#e4ecf1', lago: '#e4ecf1', neon: '#3a3046', hardcore: '#5a3e30' },
    rut: { valle: '#6e5234', duna: '#a5713e', hielo: '#c9d7e0', lago: '#c9d7e0', neon: '#2c2436', hardcore: '#463024' },
  },
  pueblo: {
    road: { valle: ['#8d8478', '#7f776c'], duna: ['#c9a77a', '#b8966a'], hielo: ['#9aa3ab', '#8c959d'], lago: ['#9aa3ab', '#8c959d'], neon: ['#2c2638', '#252031'], hardcore: ['#4a4040', '#3f3636'] },
    walk: { neon: '#3a3448', hardcore: '#5a5050', duna: '#e2cfa8' },
    houses: {
      valle: [0xe8d8b0, 0xd98c5f, 0xf2efe6, 0xa8c8d8], duna: [0xd9b07a, 0xc98a5a, 0xe8c890],
      hielo: [0xc84a3a, 0x3a6aa8, 0xe8c040, 0xf2f2f2], lago: [0xc84a3a, 0x3a6aa8, 0xe8c040, 0xf2f2f2],
      neon: [0x1d1834, 0x241e40], hardcore: [0x5a4a44, 0x4a3a36],
    },
    roof: { valle: 0x8a3a2a, hielo: 0x2a2f38, lago: 0x2a2f38, hardcore: 0x2a2224 },   // sin techo a dos aguas: terraza
  },
  fabrica: { floor: { hardcore: '#5a5254', neon: '#34303e' }, def: '#7d8088' },
  tunel: { floor: '#2e2f36', wall: 0x6a6d75 },
  costa: {
    sand: { hielo: '#dfe8ee', lago: '#dfe8ee' }, water: { hielo: '#24608f', lago: '#1f5a86' }, deep: { hielo: '#143c5e', lago: '#123a5c' },
  },
};

// ¿Ese lugar del paisaje está lejos de las otras partes de la vuelta? (así una
// casa o un árbol no aparece arriba de otro tramo de la pista)
function libre(T, x, y, sPropio, clear) {
  for (let i = 0; i < T.N; i += 2) {
    let ds = Math.abs(T.cum[i] - sPropio); ds = Math.min(ds, T.L - ds);
    if (ds < 500) continue;
    const c = clear + (T.wmax ? T.wmax[i] - WALL : 0);   // las plazas llegan más lejos
    if ((x - T.xs[i]) ** 2 + (y - T.ys[i]) ** 2 < c * c) return false;
  }
  return true;
}

function buildZone(T, f, root, th) {
  const tk = T.themeKey, rnd = rng(Math.round(f.s0) + 31);
  const dAt = (i) => spanAt(T, T.cum[i], f);
  const inSpan = (i) => dAt(i) >= 0 || dAt((i + 1) % T.N) >= 0;
  const dd = (i) => { const d = dAt(i); return d < 0 ? (dAt((i + 1) % T.N) >= 0 ? 0 : f.len) : d; };
  // cada costado tiene su ancho: -1 izquierda (lat < 0), 1 derecha
  const rdL = (i) => zoneRoad(f, dd(i), -1), rdR = (i) => zoneRoad(f, dd(i), 1);
  const wlL = (i) => zoneWall(f, dd(i), -1), wlR = (i) => zoneWall(f, dd(i), 1);
  const kk = (i) => zoneK(f, dd(i));
  const fuerte = (i) => inSpan(i) && kk(i) > 0.5;
  const boxes = [], glow = [], cyls = [], decor = [], prisms = [], sphs = [];
  const sOf = (d) => f.s0 + d;
  const W = (d, sg) => zoneWall(f, d, sg), R = (d, sg) => zoneRoad(f, d, sg);
  // recorre el tramo de a "paso" dentro de la parte del lugar que ya pesa kMin
  const walk = (paso, kMin, fn) => { for (let d = paso / 2; d < f.len; d += paso) if (zoneK(f, d) >= kMin) fn(sOf(d), d); };
  const piso = (color, h) => root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, h, color, inSpan));
  const calle = (color, h, onAt) => root.add(ribbonFn(T, (i) => -rdL(i), (i) => rdR(i), h, color, onAt || inSpan));
  const veredas = (color) => {
    root.add(ribbonFn(T, (i) => rdR(i), (i) => wlR(i) + 4, 3.0, color, inSpan));
    root.add(ribbonFn(T, (i) => -wlL(i) - 4, (i) => -rdL(i), 3.0, color, inSpan));
    root.add(ribbonFn(T, (i) => rdR(i), (i) => rdR(i) + 4, 3.3, '#9a958c', inSpan));
    root.add(ribbonFn(T, (i) => -rdL(i) - 4, (i) => -rdL(i), 3.3, '#9a958c', inSpan));
  };
  // casas pegadas al borde, con techo a dos aguas o terraza con ventanas
  const casas = (kMin) => {
    const L = ZONE_LOOK.pueblo, pal = L.houses[tk] || L.houses.valle, roof = L.roof[tk];
    for (const sg of [-1, 1]) {
      let d = 30 + rnd() * 30;
      while (d < f.len - 40) {
        const A = 70 + rnd() * 40, dm = d + A / 2;
        if (zoneK(f, dm) > kMin) {
          const w = W(dm, sg), dep = 70 + rnd() * 30, h = 34 + rnd() * 22;
          const p = pointAt(T, sOf(dm)), lat = sg * (w + 6 + dep / 2);
          if (libre(T, p.x + p.nx * lat, p.y + p.ny * lat, sOf(dm), WALL + 30 + dep / 2)) {
            const c = pal[Math.floor(rnd() * pal.length)];
            boxes.push(at(T, sOf(dm), lat, h / 2, { sx: A, sy: h, sz: dep, c }));
            if (roof != null) prisms.push(at(T, sOf(dm), lat, h + 11, { sx: (dep + 8) / 1.732, sy: A + 6, sz: 22, rz: Math.PI / 2, rx: -Math.PI / 2, c: roof }));
            else glow.push(at(T, sOf(dm), sg * (w + 5), h * 0.6, { sx: A * 0.7, sy: 5, sz: 2, c: tk === 'neon' ? NEON[Math.floor(rnd() * 3)] : 0xffd27a }));
          }
        }
        d += A + 8 + rnd() * 18;
      }
    }
  };
  const faroles = (paso, kMin) => walk(paso, kMin, (s, d) => {
    for (const sg of [-1, 1]) { const p = pointAt(T, s + sg * 40), r = R(d, sg) + 16; decor.push({ x: p.x + p.nx * sg * r, y: p.y + p.ny * sg * r, type: 'lamp', s: 0.8, r: 0, c: 0 }); }
  });
  const contenedores = (paso, kMin) => {
    const cont = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a, 0x8a8f98];
    walk(paso, kMin, (s, d) => {
      for (const sg of [-1, 1]) {
        const w = W(d, sg), p = pointAt(T, s), lat = sg * (w + 34);
        if (!libre(T, p.x + p.nx * lat, p.y + p.ny * lat, s, WALL + 40)) continue;
        const pisos = 1 + Math.floor(rnd() * 2);
        for (let k = 0; k < pisos; k++) boxes.push(at(T, s, lat, 16 + k * 32, { sx: 118, sy: 30, sz: 46, c: cont[Math.floor(rnd() * cont.length)] }));
        boxes.push(at(T, s + 62, sg * (w + 8), 9, { sx: 7, sy: 18, sz: 7, c: 0xf2c230 }));   // bolardo
      }
    });
  };
  const helado = tk === 'hielo' || tk === 'lago';

  if (f.k === 'tierra') {
    const L = ZONE_LOOK.tierra;
    piso(th.runoff, 0.7);
    calle(L.road[tk] || L.road.valle, 1.2);
    for (const c of [-48, 48]) root.add(ribbonFn(T, (i) => c - 7 * kk(i), (i) => c + 7 * kk(i), 1.35, L.rut[tk] || L.rut.valle, inSpan));
    // alambrado de madera
    const wood = tk === 'neon' ? 0x4a3a5a : 0x8a6a44;
    walk(44, 0.05, (s, d) => { for (const sg of [-1, 1]) boxes.push(at(T, s, sg * (W(d, sg) + 4), 13, { sx: 6, sy: 26, sz: 6, c: wood })); });
    for (const sg of [-1, 1]) for (const y0 of [9, 19]) {
      rail(T, f.s0 + 6, f.s0 + f.len - 6, (s) => sg * (W(s - f.s0, sg) + 4), 3, 3, [wood], boxes, 22, y0);
    }
    // el monte pegado al alambrado
    const tipos = th.decor.filter((t) => t !== 'building');
    walk(46, 0.4, (s, d) => {
      for (const sg of [-1, 1]) {
        if (rnd() < 0.25) continue;
        const p = pointAt(T, s), lat = sg * (W(d, sg) + 34 + rnd() * 110);
        const x = p.x + p.nx * lat, y = p.y + p.ny * lat;
        if (!libre(T, x, y, s, WALL + 50)) continue;
        decor.push({ x, y, type: tipos[Math.floor(rnd() * tipos.length)] || 'tree', s: 0.7 + rnd() * 0.5, r: rnd() * TAU, c: Math.floor(rnd() * 3) });
      }
    });
  } else if (f.k === 'pueblo' || f.k === 'plaza') {
    // el pueblo es una calle con veredas; la plaza es lo mismo pero se abre:
    // adoquines de lado a lado, faroles y árboles en el borde, casas alrededor
    const L = ZONE_LOOK.pueblo, cols = L.road[tk] || L.road.valle;
    piso(th.runoff, 0.7);
    calle(cols[0], 1.2, (i) => inSpan(i) && i % 2 === 0);
    calle(cols[1], 1.2, (i) => inSpan(i) && i % 2 === 1);
    veredas(L.walk[tk] || '#c8c2b8');
    casas(0.7);
    faroles(f.k === 'plaza' ? 110 : 150, 0.7);
    if (f.k === 'plaza') {
      // canteros con árboles (palmeras en el desierto) sobre la vereda
      const tipo = tk === 'duna' ? 'palm' : tk === 'neon' ? 'lamp' : helado ? 'pine' : 'tree';
      walk(90, 0.85, (s, d) => {
        for (const sg of [-1, 1]) {
          const p = pointAt(T, s + 45), r = (R(d, sg) + W(d, sg)) / 2 + 2;
          decor.push({ x: p.x + p.nx * sg * r, y: p.y + p.ny * sg * r, type: tipo, s: 0.6, r: rnd() * TAU, c: Math.floor(rnd() * 3) });
        }
      });
    }
  } else if (f.k === 'fabrica') {
    piso(ZONE_LOOK.fabrica.floor[tk] || ZONE_LOOK.fabrica.def, 1.2);
    // líneas amarillas pintadas en el piso
    for (const c of [-95, 95]) root.add(ribbonFn(T, () => c - 3, () => c + 3, 1.5, '#e0b028', (i) => fuerte(i) && Math.floor(i / 2) % 2 === 0));
    contenedores(130, 0.6);
    walk(160, 0.7, (s, d) => cyls.push(at(T, s + rnd() * 60, -R(d, -1) + rnd() * (R(d, -1) + R(d, 1)), 1.6, { sx: 14 + rnd() * 18, sy: 0.4, sz: 10 + rnd() * 14, ry: rnd() * TAU, c: 0x3a3a40 })));
  } else if (f.k === 'explanada') {
    // un patio enorme: hielo nevado en el lago, hormigón con grilla pintada en el puerto
    if (tk === 'lago') {
      piso(tk === 'lago' ? '#e9f2f7' : '#dfe9ef', 1.2);
      // grietas en el hielo
      walk(70, 0.6, (s, d) => cyls.push(at(T, s, -R(d, -1) + rnd() * (R(d, -1) + R(d, 1)), 1.5, { sx: 40 + rnd() * 60, sy: 0.3, sz: 2, ry: rnd() * TAU, c: 0xa9c6d8 })));
      // bancos de nieve en el borde
      walk(42, 0.3, (s, d) => { for (const sg of [-1, 1]) sphs.push(at(T, s, sg * (W(d, sg) + 16), 4, { sx: 26 + rnd() * 10, sy: 12 + rnd() * 6, sz: 20, c: 0xf6fafc })); });
    } else {
      piso(ZONE_LOOK.fabrica.floor[tk] || ZONE_LOOK.fabrica.def, 1.2);
      for (let c = -360; c <= 360; c += 120) root.add(ribbonFn(T, () => c - 3, () => c + 3, 1.5, '#e0b028', (i) => fuerte(i) && Math.abs(c) < Math.min(rdL(i), rdR(i)) && Math.floor(i / 2) % 2 === 0));
      contenedores(130, 0.6);
    }
  } else if (f.k === 'tunel') {
    const L = ZONE_LOOK.tunel;
    piso(L.floor, 1.2);
    root.add(ribbonFn(T, () => -3, () => 3, 1.5, '#e0b028', (i) => inSpan(i) && Math.floor(i / 3) % 2 === 0));
    // paredes de hormigón (también el embudo de la entrada)
    for (const sg of [-1, 1]) rail(T, f.s0, f.s0 + f.len, (s) => sg * (W(s - f.s0, sg) + 10), 62, 20, [L.wall], boxes, 20);
    // vigas del techo y luces: abierto para que se vean los autos
    walk(110, 0.95, (s, d) => {
      const wl = W(d, -1), wr = W(d, 1);
      boxes.push(at(T, s, (wr - wl) / 2, 74, { sx: 12, sy: 8, sz: wl + wr + 40, c: 0x55585f }));
      for (const sg of [-1, 1]) glow.push(at(T, s, sg * (W(d, sg) - 1), 44, { sx: 14, sy: 4, sz: 3, c: 0xffb347 }));
    });
    // los portales
    for (const d of [f.taper, f.len - f.taper]) {
      const wl = W(d, -1), wr = W(d, 1), mid = (wr - wl) / 2, ancho = wl + wr + 40;
      boxes.push(at(T, sOf(d), mid, 80, { sx: 34, sy: 26, sz: ancho + 30, c: 0x5a5d65 }));
      for (let k = 0; k < 6; k++) glow.push(at(T, sOf(d), mid - ancho / 2 + (k + 0.5) * ancho / 6, 93.5, { sx: 35, sy: 1, sz: ancho / 12, c: k % 2 ? 0x1a1a1a : 0xf2c230 }));
    }
  } else if (f.k === 'costa') {
    const L = ZONE_LOOK.costa, sg = f.side;
    const sand = L.sand[tk] || '#e8d29a', water = L.water[tk] || '#3d8fd6', deep = L.deep[tk] || '#2468a8';
    // tierra firme de un lado, arena hasta el agua del otro
    const lo = (i) => (sg > 0 ? -wlL(i) - 12 : -f.edge * kk(i) - (WALL + 10) * (1 - kk(i)));
    const hi = (i) => (sg > 0 ? f.edge * kk(i) + (WALL + 10) * (1 - kk(i)) : wlR(i) + 12);
    root.add(ribbonFn(T, lo, hi, 0.7, sand, inSpan));
    calle(helado ? '#c7d6e0' : '#d8b878', 1.2);
    // el mar, con espuma (o hielo) en la orilla
    const mar0 = () => f.edge, mar1 = () => WALL + 440;
    const flip = (fn0, fn1) => (sg > 0 ? [fn0, fn1] : [(i) => -fn1(i), (i) => -fn0(i)]);
    const [w0, w1] = flip(mar0, mar1);
    root.add(ribbonFn(T, w0, w1, 0.9, water, fuerte));
    const [d0, d1] = flip(() => f.edge + 120, mar1);
    root.add(ribbonFn(T, d0, d1, 1.0, deep, fuerte));
    const [e0, e1] = flip(() => f.edge - 4, () => f.edge + 10);
    root.add(ribbonFn(T, e0, e1, 1.1, '#f4fbff', fuerte));
    // del lado de tierra: médanos o bancos de nieve, y témpanos en el agua
    walk(40, 0.3, (s, d) => sphs.push(at(T, s, -sg * (W(d, -sg) + 18), 4, { sx: 24 + rnd() * 10, sy: 10 + rnd() * 6, sz: 18, c: helado ? 0xf4f8fb : 0xe2c48a })));
    walk(70, 0.8, (s) => { const r = 10 + rnd() * 20; cyls.push(at(T, s, sg * (f.edge + 60 + rnd() * 300), 1.8, { sx: r, sy: 2, sz: r * 0.7, ry: rnd() * TAU, c: helado ? 0xf4fbff : 0xffffff })); });
  }
  // en la entrada y la salida, donde todavía no hay casas ni contenedores, la
  // pared común sigue (cerrándose o abriéndose) hasta empalmar con el lugar
  if (f.k === 'pueblo' || f.k === 'fabrica' || f.k === 'costa' || f.k === 'plaza' || f.k === 'explanada') {
    for (const sg of [-1, 1]) {
      const hasta = f.taper * (f.k === 'costa' && sg === f.side ? 0.5 : 0.8);
      for (const [a, b] of [[0, hasta], [f.len - hasta, f.len]]) {
        rail(T, f.s0 + a, f.s0 + b, (s) => sg * (W(s - f.s0, sg) + 8), 40, 14, [th.wallA, th.wallB], boxes, 22);
      }
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  root.add(inst(['box', 1, 1, 1], glow, true));
  root.add(inst(['cyl', 1, 1, 1, 9], cyls));
  root.add(inst(['cyl', 1, 1, 1, 3], prisms));
  root.add(inst(['sph', 1, 8, 6], sphs));
  if (decor.length) buildDecor(decor, root);
}

// ---- el puente donde la pista pasa por arriba de sí misma: costados que bajan
// hasta el piso (un terraplén) salvo justo encima de la otra calle, donde queda
// sólo el espesor del tablero, y pilares a los costados de la calle de abajo.
function buildOverpass(T, root, th) {
  const N = T.N, E = T.elev;
  // ¿esta muestra del puente tiene la otra calle abajo?
  const encima = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (E[i] < 20) continue;
    for (let j = 0; j < N; j++) {
      if (!T.under[j]) continue;
      if ((T.xs[i] - T.xs[j]) ** 2 + (T.ys[i] - T.ys[j]) ** 2 < (WALL + 30) ** 2) { encima[i] = 1; break; }
    }
  }
  const S = Solid(), lado = '#8d8f99', tierra = new THREE.Color(th.runoff).multiplyScalar(0.75).getStyle();
  const W2 = WALL + 10;
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    if (E[i] < 0.5 && E[j] < 0.5) continue;
    for (const sg of [-1, 1]) {
      const a = [T.xs[i] - T.ty[i] * sg * W2, T.ys[i] + T.tx[i] * sg * W2];
      const b = [T.xs[j] - T.ty[j] * sg * W2, T.ys[j] + T.tx[j] * sg * W2];
      const ya = E[i] + 0.4, yb = E[j] + 0.4;
      const fa = encima[i] ? ya - 12 : Y_GROUND, fb = encima[j] ? yb - 12 : Y_GROUND;
      S.quad([a[0], fa, a[1]], [b[0], fb, b[1]], [b[0], yb, b[1]], [a[0], ya, a[1]], encima[i] ? lado : tierra);
    }
  }
  root.add(S.build());
  // pilares: donde el puente deja de estar encima de la calle de abajo
  const pil = [];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    if (encima[i] === encima[j] || E[i] < 20) continue;
    const k = encima[i] ? j : i;
    for (const sg of [-1, 1]) {
      for (const lat of [sg * (WALL - 30), sg * 60]) {
        pil.push({ x: T.xs[k] - T.ty[k] * lat, y: E[k] / 2 - 2, z: T.ys[k] + T.tx[k] * lat, ry: -Math.atan2(T.ty[k], T.tx[k]), sx: 26, sy: E[k] + 2, sz: 26, c: 0x9a9ca6 });
      }
    }
  }
  root.add(inst(['box', 1, 1, 1], pil));
}

// ---- cosas sueltas en los lugares abiertos, del tamaño con el que chocan
function buildPosts(posts, root) {
  const boxes = [], cyls = [], dods = [], icos = [], decor = [];
  const cont = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a, 0x8a8f98];
  for (const f of posts) {
    const rnd = rng(Math.round(f.s) + 11), r = f.r;
    if (f.k === 'pila') {
      // pila de contenedores: entra en el círculo con el que choca
      const ry = rnd() * TAU, pisos = 2 + Math.floor(rnd() * 2);
      for (let k = 0; k < pisos; k++) boxes.push({ x: f.x, y: 15 + k * 30, z: f.y, ry: ry + (rnd() - 0.5) * 0.3, sx: r * 1.85, sy: 28, sz: r * 0.95, c: cont[Math.floor(rnd() * cont.length)] });
    } else if (f.k === 'bolardo' || f.k === 'farol') {
      cyls.push({ x: f.x, y: 14, z: f.y, sx: r, sy: 28, sz: r, c: 0xf2c230 });
    } else if (f.k === 'roca') {
      dods.push({ x: f.x, y: r * 0.55, z: f.y, ry: rnd() * TAU, sx: r * 1.05, sy: r * 0.8, sz: r * 1.05, c: 0x8a6a52 });
    } else if (f.k === 'hielo') {
      icos.push({ x: f.x, y: r * 0.6, z: f.y, ry: rnd() * TAU, rx: rnd() * 0.4, sx: r * 1.05, sy: r * 1.25, sz: r * 1.05, c: 0xa9d8f2 });
    } else {
      decor.push({ x: f.x, y: f.y, type: f.k === 'palmera' ? 'palm' : 'tree', s: r / 26, r: rnd() * TAU, c: 0 });
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  root.add(inst(['cyl', 1, 1, 1, 12], cyls));
  root.add(inst(['dod', 1], dods));
  root.add(inst(['ico', 1, 0], icos, false, { transparent: true, opacity: 0.9 }));
  if (decor.length) buildDecor(decor, root);
}

// Cuánto pesa algún lugar en cada muestra (0 ruta común, 1 adentro del lugar)
function zoneWeights(T) {
  const k = new Float32Array(T.N), en = new Uint8Array(T.N);
  for (const f of T.feats || []) {
    if (f.t !== 'zone') continue;
    for (let i = 0; i < T.N; i++) {
      const d = spanAt(T, T.cum[i], f);
      if (d < 0) continue;
      en[i] = 1;
      k[i] = Math.max(k[i], zoneK(f, d));
    }
  }
  return { k, en };
}

// ---------------------------------------------------------------- todo junto
function buildHazards(T, root, th) {
  let capa = 0;
  for (const f of T.feats) {
    if (f.band) bandLayer(capa++);
    if (f.t === 'hole') buildHole(f, root);
    else if (f.t === 'water') buildJump(T, f, root, th);
    else if (f.t === 'bridge') buildBridge(T, f, root, th);
    else if (f.t === 'fork') {
      root.add(islandMesh(T, f, th.curbA || '#d8333a', 4.6));
      root.add(islandMesh(T, f, th.ground, 5.4, 9));
      forkLandmark(T, f, root, th);
    } else if (f.t === 'narrow') buildNarrow(T, f, root, th);
    else if (f.t === 'surface') buildSurface(T, f, root, th);
    else if (f.t === 'zone') buildZone(T, f, root, th);
  }
  buildBlocks(T, T.feats.filter((f) => f.t === 'block'), root, th);
  buildPosts(T.feats.filter((f) => f.t === 'post'), root);
  // lomas: un lomo redondeado de lado a lado (tierra, lomo de burro rayado o nieve)
  const lomas = Solid();
  for (const f of T.feats) {
    if (f.t !== 'loma') continue;
    const n = 6, d = ROAD + 8;
    const top = f.k === 'nieve' ? ['#f6fafc', '#e8f0f5'] : f.k === 'burro' ? ['#f2c230', '#1e1e22'] : ['#d8ab70', '#c99a5e'];
    const side = f.k === 'nieve' ? '#d8e6ee' : f.k === 'burro' ? '#6a6a70' : '#b58650';
    const hAt = (t) => 14 * Math.sin(Math.PI * t);
    for (let k = 0; k < n; k++) {
      const sa = f.s0 + (f.len * k) / n, sb = f.s0 + (f.len * (k + 1)) / n, ha = hAt(k / n) + 1, hb = hAt((k + 1) / n) + 1;
      // el lomo de burro va rayado de costado; los otros, en franjas a lo largo
      if (f.k === 'burro') {
        for (let j = 0; j < 8; j++) {
          const a = -d + (2 * d * j) / 8, b = -d + (2 * d * (j + 1)) / 8;
          lomas.quad(tp(T, sa, a, ha), tp(T, sa, b, ha), tp(T, sb, b, hb), tp(T, sb, a, hb), top[j % 2]);
        }
      } else lomas.quad(tp(T, sa, -d, ha), tp(T, sa, d, ha), tp(T, sb, d, hb), tp(T, sb, -d, hb), top[k % 2]);
      for (const sg of [-1, 1]) lomas.quad(tp(T, sa, sg * d, 0), tp(T, sa, sg * d, ha), tp(T, sb, sg * d, hb), tp(T, sb, sg * d, 0), side);
    }
  }
  root.add(lomas.build());
  // franjas turbo: flechas de neón pintadas en la calle
  for (const f of T.feats) {
    if (f.t !== 'pad') continue;
    const dentro = (i) => spanAt(T, T.cum[i], f) >= 0;
    root.add(ribbon(T, -(ROAD - 20), ROAD - 20, 1.7, 'rgba(63,240,255,0.35)', dentro));
    const fl = [];
    for (let k = 0; k < 3; k++) {
      for (const lat of [-90, 0, 90]) {
        const s = f.s0 + 12 + k * 22;
        // una flecha hecha de dos palitos en V
        for (const sg of [-1, 1]) fl.push(at(T, s - 8, lat + sg * 10, 1.9 + (T.elev ? elevAt(T, s) : 0), { sx: 26, sy: 0.6, sz: 6, ry: at(T, s, 0, 0).ry + sg * 0.7, c: 0x3ff0ff }));
      }
    }
    root.add(inst(['box', 1, 1, 1], fl, true));
  }
}

// Dónde falta la calle (el cauce o el cañón) y dónde la ruta pasa por arriba
// de un cauce de otra parte de la vuelta (ahí va un puente común).
function trackCuts(T) {
  const gap = new Uint8Array(T.N), deck = new Uint8Array(T.N);
  for (const f of T.feats || []) {
    if (f.t !== 'water' && f.t !== 'bridge') continue;
    const hueco = f.t === 'water' ? f : { s0: f.s0 + BRIDGE_FUNNEL, len: f.len - 2 * BRIDGE_FUNNEL };
    const propio = { s0: f.s0 - 700, len: f.len + 1400 };
    for (let i = 0; i < T.N; i++) {
      if (spanAt(T, T.cum[i], hueco) >= 0 || (f.pad && spanAt(T, T.cum[i], f.pad) >= 0)) gap[i] = 1;
      else if (spanAt(T, T.cum[i], propio) < 0 && bandHit(f.band, T.xs[i], T.ys[i], WALL * 0.5)) deck[i] = 1;
    }
  }
  return { gap, deck };
}

// La isla de la bifurcación: nace y muere en punta, así que se dibuja tajada
// por tajada con el mismo ancho que usa la simulación.
function islandMesh(T, f, color, h, inset) {
  const pos = [], idx = [], N = T.N, flaco = inset || 0;
  const px = (k, d) => [T.xs[k] - T.ty[k] * d, T.ys[k] + T.tx[k] * d];
  for (let i = 0; i < N; i++) {
    const d0 = spanAt(T, T.cum[i], f);
    if (d0 < 0) continue;
    const j = (i + 1) % N;
    let d1 = spanAt(T, T.cum[j], f);
    if (d1 < 0) d1 = f.len;
    const w0 = Math.max(0.5, forkHalf(f, d0) - flaco), w1 = Math.max(0.5, forkHalf(f, d1) - flaco);
    const o = f.off || 0;   // la isla puede estar corrida para un costado
    pushQuad(pos, idx, h, px(i, o - w0), px(i, o + w0), px(j, o + w1), px(j, o - w1));
  }
  const m = new THREE.Mesh(flatGeometry(pos, idx), lam({ color: cssCol(color).color, side: THREE.DoubleSide }));
  m.matrixAutoUpdate = false;
  return m;
}

// ------------------------------------------------------------------ escena estática
function buildTrackScene(T, decor) {
  const root = new THREE.Group();
  const th = T.theme, b = T.bounds, pad = 3000;
  const gw = b.maxX - b.minX + pad * 2, gh = b.maxY - b.minY + pad * 2;
  const tex = groundTexture(th);
  tex.repeat.set(gw / 340, gh / 340);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), lam({ map: tex }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((b.minX + b.maxX) / 2, Y_GROUND, (b.minY + b.maxY) / 2);
  root.add(ground);

  // donde pasa el cauce no hay calle; donde la ruta cruza el cauce en otra
  // parte de la vuelta, la banquina se vuelve un puente común
  const { gap, deck } = trackCuts(T);
  // en los otros lugares (pueblo, túnel...) la ruta común se apaga de a poco
  const Z = zoneWeights(T);
  const hay = (i) => !gap[i] && Z.k[i] < 0.5;
  const ruta = (i) => !gap[i] && Z.k[i] < 0.15;
  const sinMuro = (i) => {
    for (let k = 0; k < 3; k++) { const j = (i + k) % T.N; if (gap[j] || Z.en[j]) return true; }
    return false;
  };
  // arriba de un puente la banquina es el tablero de hormigón
  const alto = (i) => T.elev && (T.elev[i] > 8 || T.elev[(i + 1) % T.N] > 8);
  root.add(ribbon(T, -(WALL + 10), WALL + 10, 0.4, th.runoff, (i) => hay(i) && !deck[i] && !alto(i)));
  if (deck.some((v) => v) || T.ups.length) root.add(ribbon(T, -(WALL + 10), WALL + 10, 0.4, DECK[T.themeKey] || '#9a9ca6', (i) => hay(i) && (deck[i] || alto(i))));
  if (T.ups.length) buildOverpass(T, root, th);
  root.add(ribbon(T, -(ROAD + CURB), ROAD + CURB, 1.0, th.road, hay));
  root.add(ribbon(T, -(ROAD - 14), -(ROAD - 10), 1.5, th.edge || '#ffffff', ruta));
  root.add(ribbon(T, ROAD - 14, ROAD - 10, 1.5, th.edge || '#ffffff', ruta));
  root.add(ribbon(T, -3, 3, 1.5, th.line || '#ffffff', (i) => ruta(i) && Math.floor(i / 3) % 2 === 0));
  root.add(stripBoxes(T, [-(ROAD + CURB / 2), ROAD + CURB / 2], 1, 1, 4, CURB, 2, [th.curbA || '#d8333a', th.curbB || '#f5f5f5'], false, (i) => !ruta(i)));
  root.add(stripBoxes(T, [-(WALL + 8), WALL + 8], 3, 2, 58, 16, 29, [th.wallA, th.wallB], !!th.night, sinMuro));

  // línea de largada
  const i0 = T.startIdx;
  const ux = T.tx[i0], uy = T.ty[i0], nx = -uy, ny = ux;
  const sq = (ROAD * 2) / 12, pos = [], col = [], idx = [];
  const c = new THREE.Color();
  const wp = (lx, ly) => [T.xs[i0] + ux * lx + nx * ly, T.ys[i0] + uy * lx + ny * ly];
  for (let r = 0; r < 2; r++) for (let k = 0; k < 12; k++) {
    const x0 = -sq + r * sq, y0 = -ROAD + k * sq;
    pushQuad(pos, idx, 1.6, wp(x0, y0), wp(x0 + sq, y0), wp(x0 + sq, y0 + sq), wp(x0, y0 + sq));
    c.set((r + k) % 2 ? 0x15161a : 0xfafafa);
    for (let q = 0; q < 4; q++) col.push(c.r, c.g, c.b);
  }
  root.add(new THREE.Mesh(flatGeometry(pos, idx, col), lam({ vertexColors: true })));

  if (T.feats && T.feats.length) buildHazards(T, root, th);
  trackRefs = { movers: buildMovers(T, root, th) };
  if (decor) buildDecor(decor, root);
  return root;
}

// Lo que cambia en la cancha mientras se juega (plataforma, piso pintado)
let gameRefs = {};
// Lo que se mueve en las pistas (tren, pistones, barreras, rocas, autoelevadores, hielo)
let trackRefs = { movers: [] };

function buildMovers(T, root, th) {
  const TR = window.Tracks, list = [];
  for (const f of T.feats || []) {
    if (f.t === 'tren') {
      // las vías cruzan la calle y siguen por el campo; carteles y barreras a los costados
      const s = f.s0 + f.len / 2, p = pointAt(T, s);
      const ry = -Math.atan2(p.ny, p.nx);                       // a lo largo de las vías
      const riel = lam({ color: 0x6a6a72 }), dur = lam({ color: 0x5a3a22 });
      for (const off of [-22, 22]) {
        const m = mesh(['box', f.ancho * 2 + 400, 4, 5], riel);
        m.position.set(p.x + p.ux * off, 4, p.y + p.uy * off); m.rotation.y = ry; root.add(m);
      }
      const durm = [];
      for (let a = -f.ancho - 200; a <= f.ancho + 200; a += 40) durm.push({ x: p.x + p.nx * a, y: 1.5, z: p.y + p.ny * a, ry, sx: 12, sy: 3, sz: 70, c: 0x5a3a22 });
      root.add(inst(['box', 1, 1, 1], durm));
      const tren = new THREE.Group();
      const colores = [0xc0392b, 0x2a5a8a, 0x2a5a8a, 0x3f8f4a, 0x2a5a8a];
      for (let k = 0; k < 5; k++) {
        const vag = mesh(['box', 190, k === 0 ? 70 : 60, 62], lam({ color: colores[k] }));
        vag.position.set(-f.largo / 2 + 100 + k * 200, k === 0 ? 35 : 30, 0);
        tren.add(vag);
        const techo = mesh(['box', 190, 6, 66], lam({ color: 0x2a2a30 }));
        techo.position.set(vag.position.x, k === 0 ? 73 : 63, 0); tren.add(techo);
      }
      const chim = mesh(['cyl', 10, 12, 30, 8], lam({ color: 0x1a1a1e }));
      chim.position.set(-f.largo / 2 + 60, 85, 0); tren.add(chim);
      tren.rotation.y = ry;
      root.add(tren);
      // barreras y luces a los dos lados de la calle (antes de las vías)
      const barreras = [], luces = [];
      for (const sg of [-1, 1]) {
        const lado = sg < 0 ? f.s0 - 30 : f.s0 + f.len + 30;
        const q = pointAt(T, lado);
        const postX = q.x + q.nx * sg * -(ROAD + 30), postY = q.y + q.ny * sg * -(ROAD + 30);
        const poste = mesh(['box', 8, 60, 8], lam({ color: 0xdddddd })); poste.position.set(postX, 30, postY); root.add(poste);
        const luz = mesh(['sph', 7, 8, 6], bas({ color: 0x441010 })); luz.position.set(postX, 64, postY); root.add(luz);
        luces.push(luz);
        const brazo = new THREE.Group();
        const palo = new THREE.Group();
        for (let k = 0; k < 8; k++) { const b = mesh(['box', 40, 6, 6], bas({ color: k % 2 ? 0xffffff : 0xe03a3a })); b.position.x = 20 + k * 40; palo.add(b); }
        brazo.add(palo);
        brazo.position.set(postX, 40, postY);
        brazo.rotation.y = -Math.atan2(q.ny * sg, q.nx * sg);       // apunta hacia la calle
        root.add(brazo);
        barreras.push(palo);
      }
      list.push({ f, kind: 'tren', tren, p, barreras, luces });
    } else if (f.t === 'piston') {
      const la = Math.max(f.la, -WALL), lb = Math.min(f.lb, WALL), s = f.s0 + f.len / 2;
      const w = lb - la, cl = (la + lb) / 2;
      // la base en el piso, rayada, y el pistón que sube
      root.add(inst(['box', 1, 1, 1], [at(T, s, cl, 1.6, { sx: f.len + 16, sy: 2, sz: w + 10, c: 0x2a2a30 })]));
      const rayas = [];
      for (let k = 0; k < 6; k++) rayas.push(at(T, s - f.len / 2 - 10, la + (w * (k + 0.5)) / 6, 2.5, { sx: 10, sy: 2, sz: w / 6 - 4, c: k % 2 ? 0x1a1a1a : 0xf2c230 }));
      root.add(inst(['box', 1, 1, 1], rayas, true));
      const o = new THREE.Group();
      const cuerpo = mesh(['box', f.len, 1, w], lam({ color: 0x6a6d75 }));
      const tapa = mesh(['box', f.len + 4, 6, w + 4], lam({ color: 0xf2c230 }));
      o.add(cuerpo, tapa);
      const q = at(T, s, cl, 0);
      o.position.set(q.x, 0, q.z); o.rotation.y = q.ry;
      root.add(o);
      list.push({ f, kind: 'piston', cuerpo, tapa });
    } else if (f.t === 'barrera') {
      const s = f.s0 + f.len / 2, w = f.lb - f.la;
      const q = at(T, s, f.la, 0);
      const o = new THREE.Group();
      const palo = new THREE.Group();
      const n = Math.max(2, Math.round(w / 16));
      for (let k = 0; k < n; k++) { const b = mesh(['box', 12, 9, w / n], bas({ color: k % 2 ? 0xffffff : 0xe03a3a })); b.position.z = (w / n) * (k + 0.5); palo.add(b); }
      o.add(palo);
      const luz = mesh(['sph', 5, 8, 6], bas({ color: 0x30ff60 })); luz.position.y = 20; o.add(luz);
      o.position.set(q.x, 26, q.z); o.rotation.y = q.ry;
      root.add(o);
      list.push({ f, kind: 'barrera', palo, luz });
    } else if (f.t === 'roca') {
      const o = mesh(['dod', f.r], lam({ color: 0x8a5a36 }));
      root.add(o);
      list.push({ f, kind: 'roca', o, p: pointAt(T, f.s) });
    } else if (f.t === 'grua') {
      const o = new THREE.Group();
      const cuerpo = mesh(['box', 60, 26, 44], lam({ color: 0xf2c230 })); cuerpo.position.y = 18;
      const cabina = mesh(['box', 26, 22, 36], lam({ color: 0x2a2a30 })); cabina.position.set(-8, 42, 0);
      const mastil = mesh(['box', 6, 70, 34], lam({ color: 0x3a3a40 })); mastil.position.set(34, 35, 0);
      const carga = mesh(['box', 40, 26, 50], lam({ color: 0xb5452f })); carga.position.set(56, 22, 0);
      o.add(cuerpo, cabina, mastil, carga);
      root.add(o);
      list.push({ f, kind: 'grua', o, p: pointAt(T, f.s) });
    } else if (f.t === 'hielofino') {
      const o = new THREE.Group();
      const raja = new THREE.Group();
      for (let k = 0; k < 6; k++) { const r = mesh(['box', f.r * 1.3, 0.5, 3], bas({ color: 0x7aa8c8 })); r.rotation.y = (k / 6) * Math.PI + 0.3; r.position.y = 2.2; raja.add(r); }
      const agua = mesh(['circ', f.r, 30], bas({ color: 0x163f63 }));
      agua.position.y = 2.4;
      const borde = mesh(['ring', f.r, f.r + 10, 30], bas({ color: 0xe8f4fb }));
      borde.position.y = 2.6;
      o.add(raja, agua, borde);
      o.position.set(f.x, 0, f.y);
      root.add(o);
      list.push({ f, kind: 'hielofino', raja, agua, borde });
    }
  }
  return list;
}

function updateMovers(t, time) {
  const TR = window.Tracks;
  for (const m of trackRefs.movers) {
    const f = m.f;
    if (m.kind === 'tren') {
      const tr = TR.trenAt(f, t);
      m.tren.visible = tr.active;
      m.tren.position.set(m.p.x + m.p.nx * tr.x, 0, m.p.y + m.p.ny * tr.x);
      // barreras: bajan cuando viene el tren; luces que titilan
      const baja = tr.warn ? 1 : 0;
      for (const b of m.barreras) b.rotation.z += ((baja ? 0 : 1.35) - b.rotation.z) * 0.15;
      for (const l of m.luces) l.material.color.set(tr.warn && Math.floor(time * 4) % 2 === 0 ? 0xff2a2a : 0x441010);
    } else if (m.kind === 'piston') {
      const h = 4 + TR.pistonAt(f, t) * 44;
      m.cuerpo.scale.y = h; m.cuerpo.position.y = h / 2;
      m.tapa.position.y = h + 3;
    } else if (m.kind === 'barrera') {
      const k = TR.barreraAt(f, t);
      m.palo.rotation.x = (1 - k) * -1.35;           // levantada cuando está abierta
      m.luz.material.color.set(k > 0.5 ? 0xff2a2a : 0x30ff60);
    } else if (m.kind === 'roca') {
      const rc = TR.rocaAt(f, t);
      m.o.visible = rc.active;
      m.o.position.set(m.p.x + m.p.nx * rc.lat, f.r * 0.85, m.p.y + m.p.ny * rc.lat);
      m.o.rotation.set(rc.lat / f.r, 0, rc.lat / (f.r * 1.7));
    } else if (m.kind === 'grua') {
      const gr = TR.gruaAt(f, t);
      m.o.position.set(m.p.x + m.p.nx * gr.lat, 0, m.p.y + m.p.ny * gr.lat);
      // mira para donde va (de costado a la calle)
      m.o.rotation.y = -Math.atan2(m.p.ny * Math.sign(gr.v || 1), m.p.nx * Math.sign(gr.v || 1));
    } else if (m.kind === 'hielofino') {
      const k = TR.hieloAt(f, t);
      m.raja.visible = k > 0;
      m.raja.children.forEach((r) => r.material.color.set(k === 0.5 && Math.floor(time * 6) % 2 ? 0xffffff : 0x7aa8c8));
      m.agua.visible = k >= 1; m.borde.visible = k >= 1;
    }
  }
}

function buildArenaScene(A) {
  const root = new THREE.Group();
  const th = A.theme;
  gameRefs = {};
  if (A.game === 'sumo') return buildSumoScene(A, root);
  const tex = groundTexture(th);
  tex.repeat.set(A.w / 300, A.h / 300);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(A.w, A.h), lam({ map: tex }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(A.w / 2, 0, A.h / 2);
  root.add(floor);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(A.w + 9000, A.h + 9000), lam({ color: A.game === 'futbol' ? 0x2a6a30 : 0x191a1e }));  outer.rotation.x = -Math.PI / 2;
  outer.position.set(A.w / 2, -8, A.h / 2);
  root.add(outer);

  const wallMat = lam({ color: 0x2a2c31 }), topMat = lam({ color: th.wallA });
  // paredes: en la cancha de fútbol, las de los costados tienen la boca del arco
  const walls = [[A.w / 2, -24, A.w + 96, 48], [A.w / 2, A.h + 24, A.w + 96, 48]];
  if (A.goal) {
    const seg = (A.h - A.goal) / 2 + 48;
    for (const x of [-24, A.w + 24]) { walls.push([x, seg / 2 - 48, 48, seg]); walls.push([x, A.h + 48 - seg / 2, 48, seg]); }
  } else walls.push([-24, A.h / 2, 48, A.h + 96], [A.w + 24, A.h / 2, 48, A.h + 96]);
  for (const [x, z, w, d] of walls) {
    const m = mesh(['box', w, 86, d], wallMat);
    m.position.set(x, 43, z); root.add(m);
    const t = mesh(['box', w + 6, 10, d + 6], topMat);
    t.position.set(x, 90, z); root.add(t);
  }
  if (A.game === 'futbol') buildPitch(A, root);
  if (A.game === 'pintura') buildPaintLayer(A, root);
  if (A.game === 'refugio') buildCaldera(A, root);
  if (A.game === 'corona') {
    // las almenas del castillo arriba de las paredes
    for (let x = 40; x < A.w; x += 120) for (const z of [-24, A.h + 24]) { const m = mesh(['box', 50, 24, 50], lam({ color: 0x9a8f7a })); m.position.set(x, 104, z); root.add(m); }
  }
  const tk = A.themeKey;
  const pMat = lam({ color: tk === 'castillo' ? 0x8a8270 : tk === 'hardcore' ? 0x2a1c1c : 0x24262b }), rimMat = lam({ color: th.wallA });
  for (const k of A.circles) {
    const m = mesh(['cyl', k.r, k.r, 74, 24], pMat);
    m.position.set(k.x, 37, k.y); root.add(m);
    const r = mesh(['cyl', k.r + 4, k.r + 4, 9, 24], rimMat);
    r.position.set(k.x, 76, k.y); root.add(r);
  }
  const cols = tk === 'castillo' ? [0x8a8270, 0x7d7564, 0x948c7a] : [0xb5452f, 0x2f6db5, 0x3f8f4a];
  A.rects.forEach((q, i) => {
    const m = mesh(['box', q.w, 58, q.h], lam({ color: cols[i % 3] }));
    m.position.set(q.x + q.w / 2, 29, q.y + q.h / 2);
    root.add(m);
  });
  dressArena(A, root);
  return root;
}

// ---- los alrededores de cada arena: como en las pistas, cada lugar cuenta
// algo. Lo de afuera va pasando las paredes (no se choca); adentro, sólo cosas
// pintadas en el piso o pegadas a las paredes, para que no engañen.
function stripeTexture(a, b) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.fillStyle = b; c.fillRect(0, 0, 64, 64);
  c.fillStyle = a;
  for (let i = -64; i < 128; i += 32) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 16, 0); c.lineTo(i + 16 - 64, 64); c.lineTo(i - 64, 64); c.fill(); }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function dressArena(A, root) {
  const rnd = rng(A.w * 7 + A.h * 13 + A.name.length * 101);
  const tk = A.themeKey, W = A.w, H = A.h;
  const add = (o) => { root.add(o); return o; };
  // algo pintado en el piso (adentro o afuera)
  const decal = (spec, color, op, x, z, ry, sx, sz, y) => {
    const m = mesh(spec, bas({ color, transparent: op < 1, opacity: op, depthWrite: false }));
    m.position.set(x, y == null ? 0.4 : y, z); m.rotation.y = ry || 0; m.scale.set(sx || 1, 1, sz || 1);
    return add(m);
  };
  // un punto afuera de las paredes, entre d0 y d1 de distancia, sin pisar lo ya puesto
  const usados = [];
  const afuera = (d0, d1, r, lados) => {
    for (let n = 0; n < 30; n++) {
      const lado = lados ? lados[Math.floor(rnd() * lados.length)] : Math.floor(rnd() * 4);
      const d = 48 + d0 + rnd() * (d1 - d0);
      let x, z;
      if (lado === 0) { x = -300 + rnd() * (W + 600); z = -d; }
      else if (lado === 1) { x = -300 + rnd() * (W + 600); z = H + d; }
      else if (lado === 2) { x = -d; z = -300 + rnd() * (H + 600); }
      else { x = W + d; z = -300 + rnd() * (H + 600); }
      if (usados.some((u) => Math.hypot(u[0] - x, u[1] - z) < u[2] + r)) continue;
      usados.push([x, z, r]);
      return [x, z];
    }
    return null;
  };
  // paneles pegados a la cara de adentro de las paredes
  const paneles = (cada, ancho, alto, y, colores, lados = [0, 1, 2, 3]) => {
    const L = [];
    for (const lado of lados) {
      const largo = lado < 2 ? W : H;
      for (let s = cada / 2, i = 0; s < largo; s += cada, i++) {
        if (A.goal && lado >= 2 && Math.abs(s - H / 2) < A.goal / 2 + ancho) continue;   // la boca del arco
        const c = colores[i % colores.length];
        if (lado === 0) L.push({ x: s, y, z: 1.5, sx: ancho, sy: alto, sz: 3, c });
        if (lado === 1) L.push({ x: s, y, z: H - 1.5, sx: ancho, sy: alto, sz: 3, c });
        if (lado === 2) L.push({ x: 1.5, y, z: s, sx: 3, sy: alto, sz: ancho, c });
        if (lado === 3) L.push({ x: W - 1.5, y, z: s, sx: 3, sy: alto, sz: ancho, c });
      }
    }
    add(inst(['box', 1, 1, 1], L));
  };
  // franja a rayas al pie de las paredes
  const franjaPeligro = (a, b, ancho) => {
    for (const [x, z, w, d] of [[W / 2, ancho / 2, W, ancho], [W / 2, H - ancho / 2, W, ancho], [ancho / 2, H / 2, ancho, H], [W - ancho / 2, H / 2, ancho, H]]) {
      const t = stripeTexture(a, b);
      t.repeat.set(Math.max(w, d) / 64, 1);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), bas({ map: t, transparent: true, opacity: 0.85, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      if (d > w) m.rotation.z = Math.PI / 2;
      m.scale.set(Math.max(w, d), ancho, 1);
      m.position.set(x, 0.5, z);
      add(m);
    }
  };
  // torres de luz en las esquinas
  const torresLuz = (alto, color) => {
    const L = [], P = [], F = [];
    for (const [x, z] of [[-110, -110], [W + 110, -110], [-110, H + 110], [W + 110, H + 110]]) {
      usados.push([x, z, 90]);
      L.push({ x, y: alto / 2, z, sx: 1, sy: alto, sz: 1, c: 0x3a3c44 });
      const ry = Math.atan2(x - W / 2, z - H / 2);
      P.push({ x, y: alto, z, ry, sx: 120, sy: 60, sz: 14, c: 0x2a2c33 });
      F.push({ x: x - Math.sin(ry) * 8, y: alto, z: z - Math.cos(ry) * 8, ry, sx: 108, sy: 48, sz: 4, c: color });
    }
    add(inst(['cyl', 9, 13, 1, 8], L));
    add(inst(['box', 1, 1, 1], P));
    add(inst(['box', 1, 1, 1], F, true));
  };
  const decor = [];
  const sembrar = (n, tipos, d0, d1, s0, s1) => {
    for (let i = 0; i < n; i++) {
      const p = afuera(d0, d1, 40 * s1);
      if (!p) continue;
      decor.push({ x: p[0], y: p[1], type: tipos[Math.floor(rnd() * tipos.length)], s: s0 + rnd() * (s1 - s0), r: rnd() * TAU, c: Math.floor(rnd() * 3) });
    }
  };

  if (tk === 'fabrica') {
    // un galpón / chatarrería: contenedores apilados, tambores, cubiertas, autos hechos pelota
    franjaPeligro('#f2c230', '#1d1e22', 36);
    paneles(150, 110, 34, 40, ['#f2c230', '#26282c']);
    for (let i = 0; i < 26; i++) decal(['circ', 1, 18], 0x15161a, 0.28 + rnd() * 0.2, 80 + rnd() * (W - 160), 80 + rnd() * (H - 160), rnd() * TAU, 30 + rnd() * 60, 18 + rnd() * 40);
    // las líneas de los boxes del galpón
    for (let x = 300; x < W - 200; x += 300) { decal(['box', 6, 0.5, 160], 0xf2f2f2, 0.35, x, 60 + 80); decal(['box', 6, 0.5, 160], 0xf2f2f2, 0.35, x, H - 140); }
    if (A.game === 'papa') {
      // una diana pintada en el medio, chamuscada de tanto bombazo
      decal(['ring', 230, 250, 64], 0xd93a3a, 0.5, W / 2, H / 2);
      decal(['ring', 330, 342, 64], 0xf2c230, 0.45, W / 2, H / 2);
      for (let i = 0; i < 9; i++) decal(['circ', 1, 14], 0x0d0d0f, 0.35, 150 + rnd() * (W - 300), 150 + rnd() * (H - 300), 0, 40 + rnd() * 70, 40 + rnd() * 70, 0.6);
    }
    torresLuz(260, 0xfff1c2);
    const cont = [], acan = [], tamb = [], tapas = [], cub = [], autos = [];
    const CC = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xe07a1f, 0x8a8f99];
    for (let i = 0; i < 16; i++) {
      const p = afuera(40, 420, 150); if (!p) continue;
      const ry = rnd() < 0.5 ? 0 : Math.PI / 2, pisos = 1 + Math.floor(rnd() * 3), c = CC[Math.floor(rnd() * CC.length)];
      for (let k = 0; k < pisos; k++) {
        const cc = k ? CC[Math.floor(rnd() * CC.length)] : c, r2 = ry + (rnd() - 0.5) * 0.15;
        cont.push({ x: p[0], y: 45 + k * 90, z: p[1], ry: r2, sx: 240, sy: 88, sz: 96, c: cc });
        // las costillas de la chapa
        for (let j = -5; j <= 5; j++) acan.push({ x: p[0] + Math.cos(r2) * j * 20, y: 45 + k * 90, z: p[1] - Math.sin(r2) * j * 20, ry: r2, sx: 6, sy: 84, sz: 100, c: new THREE.Color(cc).multiplyScalar(0.8).getHex() });
      }
    }
    for (let i = 0; i < 14; i++) {
      const p = afuera(30, 380, 70); if (!p) continue;
      const n = 2 + Math.floor(rnd() * 4), c = [0xc0392b, 0x2f6db5, 0x3f8f4a, 0xd8a21f][Math.floor(rnd() * 4)];
      for (let k = 0; k < n; k++) {
        const x = p[0] + (rnd() - 0.5) * 80, z = p[1] + (rnd() - 0.5) * 80;
        tamb.push({ x, y: 24, z, c }); tapas.push({ x, y: 48.5, z, c: 0x2a2c31 });
      }
    }
    for (let i = 0; i < 12; i++) {
      const p = afuera(30, 380, 40); if (!p) continue;
      const n = 2 + Math.floor(rnd() * 4);
      for (let k = 0; k < n; k++) cub.push({ x: p[0] + (rnd() - 0.5) * 4, y: 6 + k * 12, z: p[1] + (rnd() - 0.5) * 4, c: 0x1c1c20 });
    }
    for (let i = 0; i < 10; i++) {
      const p = afuera(50, 450, 70); if (!p) continue;
      autos.push({ x: p[0], y: 16 + rnd() * 6, z: p[1], ry: rnd() * TAU, rz: (rnd() - 0.5) * 0.4, rx: (rnd() - 0.5) * 0.3, sx: 88, sy: 30, sz: 48, c: CC[Math.floor(rnd() * CC.length)] });
    }
    add(inst(['box', 1, 1, 1], cont)); add(inst(['box', 1, 1, 1], acan)); add(inst(['box', 1, 1, 1], autos));
    add(inst(['cyl', 20, 20, 48, 12], tamb)); add(inst(['cyl', 20.5, 20.5, 2, 12], tapas));
    add(inst(['cyl', 28, 28, 12, 14], cub));
    sembrar(14, ['rock', 'bush'], 300, 900, 0.7, 1.2);
  }

  if (tk === 'cancha') {
    // el estadio: pasto cortado a franjas, carteles de publicidad, tribunas llenas y torres de luz
    const n = 14;
    for (let i = 0; i < n; i += 2) decal(['box', W / n, 0.5, H], 0xffffff, 0.06, (i + 0.5) * (W / n), H / 2, 0, 1, 1, 0.3);
    paneles(160, 140, 34, 40, ['#ffffff', '#2f6db5', '#d93a3a', '#f2c230'], [0, 1]);
    torresLuz(340, 0xfff6d8);
    const grada = [], gente = [], caras = [];
    const T = window.Common.TEAMS, GC = [new THREE.Color(T[0].hex).getHex(), new THREE.Color(T[1].hex).getHex(), 0xf5f5f5, 0xf2c230, 0x22252b];
    for (const lado of [0, 1]) {
      for (let f = 0; f < 6; f++) {
        const d = 48 + 30 + f * 46, z = lado ? H + d : -d, y = 14 + f * 26;
        grada.push({ x: W / 2, y: y / 2, z, sx: W + 80, sy: y, sz: 46, c: f % 2 ? 0x8d929c : 0x9ca1ab });
        for (let x = 30; x < W; x += 30) {
          if (rnd() < 0.12) continue;
          const xx = x + (rnd() - 0.5) * 8, mitad = xx < W / 2 ? 0 : 1;
          const c = rnd() < 0.7 ? GC[mitad] : GC[2 + Math.floor(rnd() * 3)];
          gente.push({ x: xx, y: y + 12, z: z + (lado ? 4 : -4), sx: 16, sy: 20, sz: 12, c });
          caras.push({ x: xx, y: y + 27, z: z + (lado ? 4 : -4), c: [0xf1c7a0, 0xc8956a, 0x8d5a3b][Math.floor(rnd() * 3)] });
        }
      }
      // el techo de la tribuna
      grada.push({ x: W / 2, y: 260, z: lado ? H + 380 : -380, sx: W + 120, sy: 10, sz: 200, c: 0xd8dbe0 });
    }
    for (const lado of [0, 1]) for (let x = 0; x <= W; x += W / 6) grada.push({ x, y: 130, z: lado ? H + 470 : -470, sx: 14, sy: 260, sz: 14, c: 0x6a6e78 });
    add(inst(['box', 1, 1, 1], grada)); add(inst(['box', 1, 1, 1], gente)); add(inst(['sph', 7, 6, 5], caras));
    // detrás de los arcos: banderines y árboles
    for (const x of [-140, W + 140]) for (let z = 80; z < H; z += 200) {
      if (Math.abs(z - H / 2) < A.goal / 2 + 80) continue;
      usados.push([x, z, 60]);
    }
    sembrar(24, ['tree', 'bush', 'tree'], 560, 1000, 0.8, 1.3);   // (más allá de las tribunas)
    // bandera de cada equipo flameando en los costados (la animación la da el viento)
    const banderas = [];
    for (const [x, t] of [[-90, 0], [W + 90, 1]]) for (const z of [H / 2 - A.goal / 2 - 160, H / 2 + A.goal / 2 + 160]) {
      banderas.push({ x, y: 80, z, sx: 1, sy: 160, sz: 1, c: 0xdddddd, poste: 1 });
      banderas.push({ x, y: 145, z: z + 40, sx: 4, sy: 50, sz: 80, c: GC[t] });
    }
    add(inst(['box', 1, 1, 1], banderas.map((b) => (b.poste ? Object.assign({}, b, { sx: 6, sz: 6 }) : b))));
  }

  if (tk === 'lienzo') {
    // un taller de pintura gigante: baldes, pinceles, lápices y manchas de todos los colores
    const PAL = [0xff4d6d, 0x3fa7ff, 0xffd23f, 0x4fd16b, 0xb06bff, 0xff8a3d];
    torresLuz(240, 0xffffff);
    paneles(120, 90, 40, 40, PAL.map((c) => '#' + c.toString(16).padStart(6, '0')));
    for (let i = 0; i < 40; i++) {
      const p = afuera(0, 700, 30); if (!p) continue;
      decal(['circ', 1, 14], PAL[Math.floor(rnd() * PAL.length)], 0.9, p[0], p[1], rnd() * TAU, 20 + rnd() * 70, 20 + rnd() * 50, -7);
    }
    const baldes = [], pintura = [], asas = [], lapiz = [], punta = [], mina = [];
    for (let i = 0; i < 12; i++) {
      const p = afuera(40, 500, 90); if (!p) continue;
      const c = PAL[i % PAL.length], tumbado = rnd() < 0.3;
      if (tumbado) {
        const ry = rnd() * TAU;
        baldes.push({ x: p[0], y: 50, z: p[1], rz: Math.PI / 2, ry, c: 0xe8e8ee });
        // la pintura derramada
        decal(['circ', 1, 20], c, 1, p[0] + Math.cos(ry) * 90, p[1] - Math.sin(ry) * 90, rnd() * TAU, 110, 70, -6.5);
      } else {
        baldes.push({ x: p[0], y: 45, z: p[1], c: 0xe8e8ee });
        pintura.push({ x: p[0], y: 90.5, z: p[1], c });
        asas.push({ x: p[0], y: 100, z: p[1], rx: Math.PI / 2, ry: rnd() * TAU, c: 0x8a8f99 });
      }
    }
    for (let i = 0; i < 8; i++) {
      const p = afuera(60, 500, 180); if (!p) continue;
      const ry = rnd() * TAU, c = PAL[i % PAL.length];
      lapiz.push({ x: p[0], y: 16, z: p[1], ry, rz: Math.PI / 2, sy: 300, c });
      punta.push({ x: p[0] + Math.cos(ry) * 180, y: 16, z: p[1] - Math.sin(ry) * 180, ry, rz: -Math.PI / 2, c: 0xf0d2a0 });
      mina.push({ x: p[0] + Math.cos(ry) * 205, y: 16, z: p[1] - Math.sin(ry) * 205, ry, rz: -Math.PI / 2, c });
    }
    add(inst(['cyl', 55, 45, 90, 16], baldes)); add(inst(['cyl', 52, 52, 1, 16], pintura, true));
    add(inst(['ring', 40, 44, 20], asas, true, { side: THREE.DoubleSide }));
    add(inst(['cyl', 16, 16, 1, 6], lapiz)); add(inst(['cyl', 0.1, 16, 60, 6], punta)); add(inst(['cyl', 0.1, 5, 12, 6], mina));
  }

  if (tk === 'castillo') {
    // el castillo: foso con agua, torres en las esquinas con banderas, estandartes y alfombra al trono
    const foso = new THREE.Mesh(new THREE.PlaneGeometry(W + 640, H + 640), bas({ color: 0x2c6a8f }));
    foso.rotation.x = -Math.PI / 2; foso.position.set(W / 2, -6, H / 2); add(foso);
    const orilla = new THREE.Mesh(new THREE.PlaneGeometry(W + 200, H + 200), lam({ color: 0x7d826d }));
    orilla.rotation.x = -Math.PI / 2; orilla.position.set(W / 2, -5, H / 2); add(orilla);
    const pasto = [];
    for (const [x, z, w, d] of [[W / 2, -900, W + 4000, 1160], [W / 2, H + 900, W + 4000, 1160], [-900, H / 2, 1160, H + 4000], [W + 900, H / 2, 1160, H + 4000]]) pasto.push({ x, y: -4.5, z, sx: w, sy: 1, sz: d, c: 0x4f8a3e });
    add(inst(['box', 1, 1, 1], pasto));
    // el puente levadizo
    add(inst(['box', 1, 1, 1], [{ x: W / 2, y: -3, z: H + 210, sx: 180, sy: 8, sz: 240, c: 0x7a5636 }, { x: W / 2, y: -3, z: -210, sx: 180, sy: 8, sz: 240, c: 0x7a5636 }]));
    const torre = [], almena = [], techo = [], mastil = [], bandera = [];
    for (const [x, z] of [[-150, -150], [W + 150, -150], [-150, H + 150], [W + 150, H + 150]]) {
      torre.push({ x, y: 80, z, c: 0x9a8f7a });
      for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU; almena.push({ x: x + Math.cos(a) * 78, y: 172, z: z + Math.sin(a) * 100, ry: -a, c: 0x9a8f7a }); }
      techo.push({ x, y: 240, z, c: 0x5a4a6a });
      mastil.push({ x, y: 330, z, sx: 4, sy: 70, sz: 4, c: 0x444444 });
      bandera.push({ x: x + 30, y: 350, z, sx: 60, sy: 34, sz: 2, c: 0xc9a227 });
    }
    add(inst(['cyl', 88, 96, 160, 20], torre)); add(inst(['box', 28, 24, 28], almena));
    add(inst(['cone', 104, 120, 20], techo, false, { side: THREE.DoubleSide }));
    add(inst(['box', 1, 1, 1], mastil)); add(inst(['box', 1, 1, 1], bandera, true));
    // estandartes violetas con una franja dorada, colgados de las paredes
    paneles(240, 70, 70, 50, ['#5a4a6a']);
    paneles(240, 70, 8, 22, ['#c9a227']);
    // la alfombra roja hasta el trono del medio y las baldosas
    for (const [x, z, w, d] of [[W / 4, H / 2, W / 2 - 180, 90], [W * 0.75, H / 2, W / 2 - 180, 90], [W / 2, H / 4, 90, H / 2 - 180], [W / 2, H * 0.75, 90, H / 2 - 180]]) {
      decal(['box', w, 0.5, d], 0x9a2230, 0.55, x, z, 0, 1, 1, 0.5);
      decal(['box', w + (w > d ? 0 : 14), 0.5, d + (w > d ? 14 : 0)], 0xc9a227, 0.35, x, z, 0, 1, 1, 0.45);
    }
    const lin = [];
    for (let x = 100; x < W; x += 100) lin.push(x, 0.35, 0, x, 0.35, H);
    for (let z = 100; z < H; z += 100) lin.push(0, 0.35, z, W, 0.35, z);
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(lin, 3));
    add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x6f7462, transparent: true, opacity: 0.6 })));
    // el trono: el pilar del medio con techo en punta
    for (const k of A.circles) add(inst(['cone', k.r + 14, 90, 20], [{ x: k.x, y: 125, z: k.y, c: 0x5a4a6a }], false, { side: THREE.DoubleSide }));
    for (let i = 0; i < 30; i++) { const p = afuera(380, 1100, 50); if (p) decor.push({ x: p[0], y: p[1], type: rnd() < 0.7 ? 'pine' : 'tree', s: 0.9 + rnd() * 0.6, r: rnd() * TAU, c: Math.floor(rnd() * 3) }); }
  }

  if (tk === 'hardcore') {
    // el cráter: roca negra alrededor, ríos de lava afuera, calaveras y columnas de humo
    franjaPeligro('#f2c230', '#1d1517', 30);
    paneles(200, 120, 20, 70, ['#e05a1f', '#1d1517']);
    const rocas = [];
    for (let i = 0; i < 70; i++) {
      const p = afuera(20, 700, 70); if (!p) continue;
      const s = 1.2 + rnd() * 3;
      rocas.push({ x: p[0], y: 10 * s, z: p[1], ry: rnd() * TAU, rx: rnd(), sx: 30 * s, sy: 22 * s * (0.8 + rnd()), sz: 30 * s, c: [0x2b2023, 0x3a2a2a, 0x1e1618][Math.floor(rnd() * 3)] });
    }
    add(inst(['dod', 1], rocas));
    // ríos de lava que bajan del cráter
    const rios = [];
    for (let k = 0; k < 10; k++) {
      let p = afuera(10, 60, 10); if (!p) continue;
      let [x, z] = p, a = Math.atan2(z - H / 2, x - W / 2);
      for (let i = 0; i < 7; i++) {
        const len = 70 + rnd() * 90, nx = x + Math.cos(a) * len, nz = z + Math.sin(a) * len;
        rios.push({ x: (x + nx) / 2, y: -6.5, z: (z + nz) / 2, ry: -a, sx: len + 10, sy: 1, sz: 18 + rnd() * 16 - i * 2, c: i % 2 ? 0xff6a1a : 0xff8a2a });
        x = nx; z = nz; a += (rnd() - 0.5) * 0.9;
      }
    }
    add(inst(['box', 1, 1, 1], rios, true));
    sembrar(18, ['skull', 'rock', 'skull'], 30, 500, 0.8, 1.4);
  }

  if (decor.length) buildDecor(decor, root);
}

// ---- alrededor del sumo: pilares de piedra con braseros y rocas en la lava
function dressSumo(A, root) {
  const rnd = rng(4242), cx = A.w / 2, cz = A.h / 2, R0 = A.round;
  const pil = [], fuego = [], rocas = [], brillo = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + Math.PI / 8, r = R0 + 240;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    pil.push({ x, y: 40, z, c: 0x5a4a3c });
    fuego.push({ x, y: 128, z, c: 0xffa030 });
    brillo.push({ x, y: -38.5, z, sx: 90, sz: 90, c: 0xff8a2a });
  }
  for (let i = 0; i < 46; i++) {
    const a = rnd() * TAU, r = R0 + 380 + rnd() * 1400, s = 1 + rnd() * 3.5;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    rocas.push({ x, y: -40 + 8 * s, z, ry: rnd() * TAU, sx: 30 * s, sy: 20 * s, sz: 30 * s, c: [0x2b2023, 0x3a2a2a, 0x1e1618][Math.floor(rnd() * 3)] });
    brillo.push({ x, y: -38.5, z, sx: 50 * s, sz: 50 * s, c: 0xff6a1a });
  }
  root.add(inst(['cyl', 34, 42, 160, 10], pil));
  root.add(inst(['cyl', 44, 30, 18, 10], pil.map((p) => Object.assign({}, p, { y: 118, c: 0x2a2224 }))));
  root.add(inst(['sph', 22, 8, 6], fuego, true));
  root.add(inst(['dod', 1], rocas));
  root.add(inst(['circ', 1, 20], brillo, true, { transparent: true, opacity: 0.45, depthWrite: false }));
}

// ---- la caldera del volcán: grietas en el piso que brillan cada vez más
// mientras corre la cuenta, y la capa de lava que sube cuando revienta.
function lavaTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#b8280a'; g.fillRect(0, 0, 256, 256);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) {
    const x = rnd() * 256, y = rnd() * 256, r = 10 + rnd() * 34;
    // se dibuja también del otro lado, para que la textura se repita sin cortes
    for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, i % 3 ? 'rgba(255,150,30,0.9)' : 'rgba(255,235,120,0.95)');
      gr.addColorStop(1, 'rgba(255,90,20,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x + ox, y + oy, r, 0, Math.PI * 2); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function buildCaldera(A, root) {
  let s = 99;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  // grietas: tramos finitos que zigzaguean por el piso
  const grietas = bas({ color: 0xff6a1a, transparent: true, opacity: 0.2, depthWrite: false });
  for (let k = 0; k < 26; k++) {
    let x = rnd() * A.w, y = rnd() * A.h, a = rnd() * Math.PI * 2;
    const n = 3 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const len = 50 + rnd() * 90, nx = x + Math.cos(a) * len, ny = y + Math.sin(a) * len;
      if (nx < 30 || ny < 30 || nx > A.w - 30 || ny > A.h - 30) break;   // que no se salga de la caldera
      const m = mesh(['box', len, 1, 5 + rnd() * 6], grietas);
      m.position.set((x + nx) / 2, 0.8, (y + ny) / 2); m.rotation.y = -a;
      root.add(m);
      x = nx; y = ny; a += (rnd() - 0.5) * 1.4;
    }
  }
  // la lava: arranca escondida abajo del piso y sube cuando revienta
  const tex = lavaTexture();
  tex.repeat.set(A.w / 380, A.h / 380);
  const lava = new THREE.Mesh(new THREE.PlaneGeometry(A.w, A.h), bas({ map: tex, transparent: true, opacity: 0, depthWrite: false }));
  lava.rotation.x = -Math.PI / 2;
  lava.position.set(A.w / 2, -4, A.h / 2);
  lava.visible = false;
  root.add(lava);
  gameRefs.lava = { mesh: lava, tex, grietas, k: 0, last: 0 };
}

// ---- la cancha: líneas blancas y los dos arcos con su red
function buildPitch(A, root) {
  const line = bas({ color: 0xffffff, transparent: true, opacity: 0.8 });
  const L = (x, z, w, d) => { const m = mesh(['box', w, 1, d], line); m.position.set(x, 1, z); root.add(m); };
  L(A.w / 2, A.h / 2, 8, A.h);                                     // mitad de cancha
  const c = mesh(['ring', 190, 198, 64], line); c.position.set(A.w / 2, 1, A.h / 2); root.add(c);
  const p = mesh(['circ', 10, 16], line); p.position.set(A.w / 2, 1.2, A.h / 2); root.add(p);
  for (const [x0, sg] of [[0, 1], [A.w, -1]]) {
    // área grande
    const aw = 330, ah = A.goal + 320;
    L(x0 + sg * aw, A.h / 2, 8, ah);
    L(x0 + sg * aw / 2, A.h / 2 - ah / 2, aw, 8);
    L(x0 + sg * aw / 2, A.h / 2 + ah / 2, aw, 8);
  }
  // los arcos: palos, travesaño y red, del color de cada equipo
  const T = window.Common.TEAMS;
  for (const [x0, sg, team] of [[0, -1, 0], [A.w, 1, 1]]) {
    const col = new THREE.Color(T[team].hex).getHex();
    const post = lam({ color: 0xffffff }), net = bas({ color: col, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    const fondo = x0 + sg * 140;
    for (const z of [A.h / 2 - A.goal / 2, A.h / 2 + A.goal / 2]) {
      const m = mesh(['box', 12, 70, 12], post); m.position.set(x0, 35, z); root.add(m);
      const lado = mesh(['box', 140, 60, 4], net); lado.position.set(x0 + sg * 70, 30, z); root.add(lado);
    }
    const trav = mesh(['box', 12, 12, A.goal + 12], post); trav.position.set(x0, 70, A.h / 2); root.add(trav);
    const back = mesh(['box', 4, 60, A.goal], net); back.position.set(fondo, 30, A.h / 2); root.add(back);
    const piso = mesh(['box', 140, 1, A.goal], bas({ color: col, transparent: true, opacity: 0.25 })); piso.position.set(x0 + sg * 70, 0.5, A.h / 2); root.add(piso);
  }
}

// ---- el piso pintable: una textura de una baldosa por pixel
function buildPaintLayer(A, root) {
  const PC = window.Common.PAINT_CELL;
  const pw = Math.ceil(A.w / PC), ph = Math.ceil(A.h / PC);
  const data = new Uint8Array(pw * ph * 4);
  const tex = new THREE.DataTexture(data, pw, ph, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(pw * PC, ph * PC), bas({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set((pw * PC) / 2, 1.5, (ph * PC) / 2);
  root.add(m);
  // grilla suave para que se lean las baldosas (sólo adentro de la cancha)
  const pts = [];
  for (let i = 0; i <= pw; i++) { const x = Math.min(i * PC, A.w); pts.push(x, 0.8, 0, x, 0.8, A.h); }
  for (let j = 0; j <= ph; j++) { const z = Math.min(j * PC, A.h); pts.push(0, 0.8, z, A.w, 0.8, z); }
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  root.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0xcfc8b8, transparent: true, opacity: 0.5 })));
  gameRefs.paint = { tex, data, pw, ph, last: '' };
}

// ---- el sumo: una plataforma redonda sobre lava, sin paredes
function buildSumoScene(A, root) {
  const cx = A.w / 2, cz = A.h / 2;
  const lava = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000), bas({ color: 0x8a1e08 }));
  lava.rotation.x = -Math.PI / 2; lava.position.set(cx, -40, cz); root.add(lava);
  const brillo = mesh(['circ', 1, 64], bas({ color: 0xff6a1a, transparent: true, opacity: 0.55 }));
  brillo.scale.set(A.round * 1.5, 1, A.round * 1.5); brillo.position.set(cx, -39, cz); root.add(brillo);
  // la plataforma es un cilindro que se escala al radio que va quedando
  const plat = new THREE.Group();
  const cuerpo = mesh(['cyl', 1, 1, 1, 64], lam({ color: 0x6a5a48 }));
  cuerpo.scale.set(1, 40, 1); cuerpo.position.y = -20;
  const tope = mesh(['circ', 1, 64], lam({ color: 0xb9a27a }));
  tope.position.y = 0.5;
  const aro = mesh(['ring', 0.95, 1, 64], bas({ color: 0xe05a1f }));
  aro.position.y = 1.2;
  const dentro = mesh(['ring', 0.28, 0.3, 48], bas({ color: 0x8a6a48 }));
  dentro.position.y = 1;
  plat.add(cuerpo, tope, aro, dentro);
  plat.position.set(cx, 0, cz);
  plat.scale.set(A.round, 1, A.round);
  root.add(plat);
  gameRefs.plat = plat;
  dressSumo(A, root);
  return root;
}

function disposeTree(obj) {
  obj.traverse((o) => {
    if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose();
    if (o.material) {
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  });
}

function applyTheme(th) {
  night = !!th.night;
  const g = new THREE.Color(th.ground);
  if (night) fogC.set(0x0b0916); else fogC.copy(g).lerp(new THREE.Color(0xffffff), 0.3);
  scene.fog.color.copy(fogC);
  renderer.setClearColor(fogC);
  hemi.color.set(night ? 0x8899dd : 0xffffff);
  hemi.groundColor.set(night ? 0x14112a : g.getHex());
  hemi.intensity = night ? 1.1 : 2.1;
  sun.intensity = night ? 0.5 : 1.7;
  sun.color.set(night ? 0x9fb0ff : 0xfff3df);
}

// ------------------------------------------------------------------ objetos dinámicos
let dyn, carsGroup, zoneGroup, safeRing, skidMesh, skidGeo;
let pFire, pSmoke, crateTex;
const carObjs = new Map();
const pools = {};

function Pool(factory) {
  const items = [];
  let used = 0;
  return {
    get() {
      if (used >= items.length) { const o = factory(); items.push(o); dyn.add(o); }
      const o = items[used++];
      o.visible = true;
      return o;
    },
    begin() { used = 0; },
    end() { for (let i = used; i < items.length; i++) items[i].visible = false; },
  };
}

function makeCar() {
  const g = new THREE.Group();
  const body = lam({ color: 0xffffff }), dark = lam({ color: 0x24262c });
  const u = {};
  u.shadow = mesh(['circ', 28], bas({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false }));
  u.shadow.position.y = 0.9;
  u.body = mesh(['box', 48, 13, 26], body);
  u.body.position.y = 12;
  u.nose = mesh(['box', 8, 8, 22], body);
  u.nose.position.set(23, 8.5, 0);
  u.stripe = mesh(['box', 40, 1.5, 6], bas({ color: 0xffffff }));
  u.stripe.position.y = 19;
  u.cabin = mesh(['box', 20, 12, 20], lam({ color: 0x1c2633 }));
  u.cabin.position.set(-2, 24, 0);
  u.glass = mesh(['box', 3, 8, 17], lam({ color: 0x9fd0ff, transparent: true, opacity: 0.65 }));
  u.glass.position.set(8.6, 24, 0);
  u.spoiler = mesh(['box', 5, 10, 27], dark);
  u.spoiler.position.set(-24, 23, 0);
  const tire = lam({ color: 0x16171a });
  u.wheels = [];
  for (const [x, z] of [[15, 13], [15, -13], [-15, 13], [-15, -13]]) {
    const w = new THREE.Group();
    const m = mesh(['cyl', 8, 8, 9, 12], tire);
    m.rotation.x = Math.PI / 2;
    w.add(m);
    w.position.set(x, 8, z);
    g.add(w);
    u.wheels.push(w);
  }
  u.head = bas({ color: 0xfff6c4 });
  u.brakeMat = bas({ color: 0x5a1010 });
  for (const z of [8, -8]) {
    const h = mesh(['box', 2.5, 4, 6], u.head);
    h.position.set(24.6, 13.5, z);
    g.add(h);
    const b = mesh(['box', 2.5, 4, 6], u.brakeMat);
    b.position.set(-25.6, 13.5, z);
    g.add(b);
  }
  u.flame = mesh(['cone', 8, 26, 10], bas({ color: 0xffa02a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  u.flame.rotation.z = Math.PI / 2;
  u.flame.position.set(-39, 11, 0);
  u.shield = mesh(['sph', 36, 18, 12], bas({ color: 0x78f0ff, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
  u.shield.position.y = 16;
  u.warn = mesh(['ring', 32, 40], bas({ color: 0xff3232, transparent: true, opacity: 0.8, depthWrite: false }));
  u.warn.position.y = 2.4;
  // imán: anillos violetas que se cierran hacia el auto; rebote: aura rosa que late
  u.magnet = new THREE.Group();
  for (let k = 0; k < 3; k++) { const r = mesh(['ring', 0.92, 1, 48], bas({ color: 0xb98cff, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide })); r.position.y = 3 + k; u.magnet.add(r); }
  u.bumper = mesh(['sph', 34, 14, 10], bas({ color: 0xff5ca7, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false }));
  u.bumper.position.y = 14;
  g.add(u.magnet, u.bumper);
  // aro del equipo (fútbol) y la bomba de la papa caliente
  u.team = mesh(['ring', 30, 37], bas({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
  u.team.position.y = 2.2;
  u.potato = new THREE.Group();
  const pb = mesh(['sph', 14, 12, 9], lam({ color: 0x1a1a1e }));
  const pm = mesh(['cyl', 2, 2, 12, 6], lam({ color: 0xc9a227 })); pm.position.y = 14;
  const pf = mesh(['sph', 5, 8, 6], bas({ color: 0xffb03a })); pf.position.y = 22;
  u.potato.add(pb, pm, pf);
  u.potato.position.y = 70;
  u.potatoFire = pf;
  u.crown = makeCrown(2.1);
  u.crown.position.y = 60;
  g.add(u.team, u.potato, u.crown);
  u.mine = mesh(['ring', 38, 45], bas({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }));
  u.mine.position.y = 2.6;
  u.spin = new THREE.Group();
  const starMat = bas({ color: 0xffe14d });
  for (let i = 0; i < 3; i++) {
    const s = mesh(['sph', 5, 8, 6], starMat);
    s.position.set(Math.cos((i * TAU) / 3) * 30, 0, Math.sin((i * TAU) / 3) * 30);
    u.spin.add(s);
  }
  u.spin.position.y = 44;
  // carteles flotantes: el poder a la izquierda, el anti-poder a la derecha
  u.badges = new THREE.Group();
  u.badges.position.y = 118;
  u.bItem = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
  u.bAnti = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
  for (const b of [u.bItem, u.bAnti]) { b.scale.set(34, 34, 1); b.visible = false; b.renderOrder = 6; u.badges.add(b); }
  for (const k of ['shadow', 'body', 'nose', 'stripe', 'cabin', 'glass', 'spoiler', 'flame', 'shield', 'warn', 'mine', 'spin', 'badges']) g.add(u[k]);
  g.userData = u;
  return g;
}

// El icono tiene que mirar siempre al mismo lado aunque el auto gire.
function setBadge(sprite, icon, ring) {
  if (!icon) { sprite.visible = false; return; }
  const tex = iconTexture(icon, ring);
  if (sprite.material.map !== tex) { sprite.material.map = tex; sprite.material.needsUpdate = true; }
  sprite.visible = true;
}

function updateCar(g, c, time, isMe) {
  const u = g.userData;
  const alto = c.z || 0;
  g.position.set(c.x, alto, c.y);
  // la sombra se queda en el piso en un salto; arriba de un puente el piso es el puente
  const vuelo = c.f & F.AIR ? alto : 0;
  u.shadow.position.y = 0.9 - vuelo;
  const ks = 1 / (1 + vuelo / 70);
  u.shadow.scale.set(ks, 1, ks);
  u.shadow.material.opacity = 0.26 * ks;
  g.rotation.y = -c.a;
  g.visible = true;
  const flash = (c.f & F.FLASH) && Math.floor(time * 20) % 2 === 0;
  u.body.material.color.set(flash ? '#ffffff' : c.color.hex);
  u.spoiler.material.color.set(c.color.dark);
  const st = -c.steer * 0.5;
  u.wheels[0].rotation.y = st; u.wheels[1].rotation.y = st;
  u.brakeMat.color.set(c.f & F.BRAKE ? '#ff2a2a' : '#5a1010');
  const turbo = !!(c.f & F.TURBO);
  u.flame.visible = turbo;
  if (turbo) {
    const k = 0.8 + Math.random() * 0.5;
    u.flame.scale.set(k, 1 + Math.random() * 0.4, k);
  }
  const sh = !!(c.f & F.SHIELD);
  u.shield.visible = sh;
  if (sh) {
    const a = c.f & F.SHIELD_LOW ? 0.16 + 0.18 * Math.sin(time * 30) : 0.3;
    u.shield.material.opacity = a;
    const k = 1 + Math.sin(time * 8) * 0.04;
    u.shield.scale.set(k, k, k);
  }
  u.magnet.visible = !!(c.f & F.MAGNET);
  if (u.magnet.visible) u.magnet.children.forEach((r, k) => {
    const f = 1 - ((time * 1.2 + k / 3) % 1);            // se cierran hacia el auto
    const R = 60 + f * 560;
    r.scale.set(R, 1, R); r.material.opacity = 0.65 * (1 - f) + 0.05;
  });
  u.bumper.visible = !!(c.f & F.BUMPER);
  if (u.bumper.visible) { const k = 1 + 0.18 * Math.abs(Math.sin(time * 9)); u.bumper.scale.set(k * 1.15, k * 0.8, k * 1.15); }
  u.warn.visible = !!(c.f & F.WARN);
  if (u.warn.visible) u.warn.material.opacity = 0.45 + 0.45 * Math.sin(time * 18);
  u.spin.visible = !!(c.f & F.SPIN);
  if (u.spin.visible) u.spin.rotation.y = time * 6;
  u.mine.visible = isMe;
  u.team.visible = c.team != null;
  if (c.team != null) u.team.material.color.set(window.Common.TEAMS[c.team].hex);
  u.crown.visible = !!c.crown;
  if (c.crown) { u.crown.rotation.y = c.a + time * 1.2; u.crown.position.y = 60 + Math.sin(time * 4) * 3; }
  u.potato.visible = !!c.potato;
  if (c.potato) {
    u.potato.rotation.y = c.a;                  // no gira con el auto
    // late con cada tic-tac: se infla y la mecha se prende en rojo
    const lat = c.potLatido || 0, k = 1 + 0.35 * lat;
    u.potato.scale.set(k, k, k);
    u.potatoFire.material.color.setHex(lat > 0.3 ? 0xff3020 : 0xffb03a);
    u.potatoFire.scale.setScalar(1 + lat);
  }
  if (isMe) {
    const k = 1 + Math.sin(time * 5) * 0.05;
    u.mine.scale.set(k, 1, k);
  }
  // carteles del poder y del anti-poder
  const ic = c.item === 'roll' ? '❓' : (ITEM_ICONS[c.item] || null);
  const ac = ANTI_ICONS[c.anti] || null;
  setBadge(u.bItem, ic, '#ffd23f');
  setBadge(u.bAnti, ac, '#9a5cf6');
  const both = ic && ac;
  u.bItem.position.x = both ? -19 : 0;
  u.bAnti.position.x = both ? 19 : 0;
  u.badges.visible = !!(ic || ac);
  if (u.badges.visible) {
    u.badges.rotation.y = c.a;                 // cancela el giro del auto
    u.badges.position.y = 118 + Math.sin(time * 3 + c.x * 0.01) * 4;
    const k = c.item === 'roll' ? 1 + Math.sin(time * 18) * 0.12 : 1;
    u.bItem.scale.set(34 * k, 34 * k, 1);
  }
  // aviso de los efectos encima: el auto tiembla un toque si lo embarraron
  if (c.f & F.CHOKE) u.flame.visible = false;
}

function makeCrate() {
  const g = new THREE.Group();
  const box = mesh(['box', 32, 32, 32], lam({ map: crateTex }));
  box.position.y = 26;
  const glow = mesh(['circ', 34], bas({ color: 0xffc828, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.position.y = 1.2;
  g.add(box, glow);
  g.userData = { box };
  return g;
}

function makeAntiCrate() {
  const g = new THREE.Group();
  const ball = mesh(['ico', 20, 0], lam({ color: 0x2a1448 }));
  ball.position.y = 26;
  const edge = mesh(['ico', 21.5, 0], bas({ color: 0xb98cff, wireframe: true, transparent: true, opacity: 0.85 }));
  edge.position.y = 26;
  const glow = mesh(['circ', 32], bas({ color: 0x9a5cf6, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.position.y = 1.2;
  g.add(ball, edge, glow);
  g.userData = { ball, edge };
  return g;
}

function makeHook() {
  const g = new THREE.Group();
  const rope = mesh(['box', 1, 2.5, 2.5], bas({ color: 0xd8c08a }));
  const claw = mesh(['cyl', 1, 7, 9, 6], lam({ color: 0xbfc4cc }));
  claw.rotation.z = -Math.PI / 2;
  g.add(rope, claw);
  g.position.y = 17;
  g.userData = { rope, claw };
  return g;
}

function makeMine() {
  const g = new THREE.Group();
  const ball = mesh(['sph', 13, 12, 8], lam({ color: 0x3a3a40 }));
  ball.position.y = 10;
  const spikeMat = lam({ color: 0x2a2a2e });
  for (let i = 0; i < 6; i++) {
    const s = mesh(['cyl', 2, 3, 16, 5], spikeMat);
    const a = (i / 6) * TAU;
    s.position.set(Math.cos(a) * 14, 10, Math.sin(a) * 14);
    s.rotation.z = Math.PI / 2;
    s.rotation.y = -a;
    g.add(s);
  }
  const led = mesh(['sph', 5, 10, 7], bas({ color: 0xff3030 }));
  led.position.y = 24;
  g.add(ball, led);
  g.userData = { led };
  return g;
}

function makeOil() {
  const m = mesh(['circ', 1, 20], bas({ color: 0x0d0d10, transparent: true, opacity: 0.9, depthWrite: false }));
  m.position.y = 0.8;
  return m;
}

function makeMissile() {
  const g = new THREE.Group();
  const body = mesh(['cyl', 5, 5, 26, 10], lam({ color: 0xeeeeee }));
  body.rotation.z = Math.PI / 2;
  const tip = mesh(['cone', 5, 12, 10], lam({ color: 0xe8383d }));
  tip.rotation.z = -Math.PI / 2;
  tip.position.x = 18;
  const fire = mesh(['cone', 5, 20, 8], bas({ color: 0xffa02a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  fire.rotation.z = Math.PI / 2;
  fire.position.x = -22;
  g.add(body, tip, fire);
  g.position.y = 14;
  g.userData = { fire };
  return g;
}

// La barrera: una fila de vallas de obra naranjas y blancas, cruzada a la calle
function makeBarrier() {
  const g = new THREE.Group();
  const n = 6, L = 190 / n;
  for (let k = 0; k < n; k++) {
    const m = mesh(['box', L - 3, 26, 24], bas({ color: k % 2 ? 0xf5f5f5 : 0xf2701a }));
    m.position.set(-95 + L * (k + 0.5), 13, 0);
    g.add(m);
  }
  const luz = mesh(['sph', 5, 8, 6], bas({ color: 0xffd23f }));
  luz.position.set(0, 30, 0);
  g.add(luz);
  g.userData = { luz };
  return g;
}

// La nube de humo: varias bolas grises que se inflan y se mueven despacio
function makeSmoke() {
  const g = new THREE.Group();
  const mat = lam({ color: 0xb4b6bc, transparent: true, opacity: 0.85, depthWrite: false });
  const bolas = [];
  for (let k = 0; k < 7; k++) {
    const m = mesh(['sph', 1, 12, 9], mat);
    g.add(m); bolas.push(m);
  }
  g.userData = { mat, bolas };
  return g;
}

// La corona dorada (arriba del auto que la tiene, o tirada en el piso)
function makeCrown(s) {
  const g = new THREE.Group();
  const oro = lam({ color: 0xffc82e });
  const aro = mesh(['cyl', 15 * s, 13 * s, 10 * s, 12], oro);
  g.add(aro);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU;
    const p = mesh(['cone', 4 * s, 12 * s, 6], oro);
    p.position.set(Math.cos(a) * 12 * s, 10 * s, Math.sin(a) * 12 * s);
    g.add(p);
    const joya = mesh(['sph', 2.6 * s, 6, 5], bas({ color: k % 2 ? 0xe03a3a : 0x3a7ae0 }));
    joya.position.set(Math.cos(a) * 14.5 * s, 0, Math.sin(a) * 14.5 * s);
    g.add(joya);
  }
  return g;
}
let crownObj = null;

let REF_TUBO = null;
// Un refugio: una plataforma de piedra que sube del piso del volcán, con un
// borde de color (verde, y rojo en los últimos segundos) y un anillo blanco
// que se cierra con el tiempo. Cuando sube la lava se levanta una baranda.
function makeRefugio() {
  const g = new THREE.Group();
  const piedra = mesh(['circ', 1, 48], lam({ color: 0x6a5a50 }));
  piedra.position.y = 3.6;
  const labio = mesh(['ring', 0.96, 1.05, 64], lam({ color: 0x2e2622 }));
  labio.position.y = 3.7;
  const disco = mesh(['circ', 1, 48], bas({ color: 0x5dff9a, transparent: true, opacity: 0.18, depthWrite: false }));
  disco.position.y = 3.9;
  const borde = mesh(['ring', 0.9, 0.97, 64], bas({ color: 0x5dff9a, transparent: true, opacity: 0.95, depthWrite: false }));
  borde.position.y = 4.1;
  // el anillo de adentro se va cerrando con el tiempo que queda
  const reloj = mesh(['ring', 0.8, 0.86, 64], bas({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false }));
  reloj.position.y = 4.2;
  const tubo = REF_TUBO || (REF_TUBO = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true));
  // la baranda: una pared que brilla alrededor, sólo mientras hay lava
  const baranda = new THREE.Mesh(tubo, bas({ color: 0xffb030, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
  baranda.position.y = 13; baranda.scale.y = 18;
  const tope = mesh(['ring', 0.93, 1.04, 64], bas({ color: 0xfff0b0, side: THREE.DoubleSide }));
  tope.position.y = 22;
  const luz = new THREE.Mesh(tubo, bas({ color: 0x5dff9a, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }));
  luz.position.y = 90; luz.scale.y = 180;
  g.add(piedra, labio, disco, borde, reloj, baranda, tope, luz);
  g.userData = { piedra, disco, borde, reloj, baranda, tope, luz };
  return g;
}
const tmpRef = new THREE.Color(), REF_OK = new THREE.Color(0x5dff9a), REF_MAL = new THREE.Color(0xff3a3a);

// La pelota gigante del fútbol: blanca con parches, rueda con su sombra
let ballObj = null;
function makeBall() {
  const g = new THREE.Group();
  const sombra = mesh(['circ', 46, 24], bas({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
  sombra.position.y = 0.8;
  const bola = new THREE.Group();
  bola.add(mesh(['ico', 46, 1], lam({ color: 0xffffff })));
  const parche = lam({ color: 0x1a1a1e });
  for (let k = 0; k < 6; k++) {
    const p = mesh(['dod', 14], parche);
    const a = (k / 6) * TAU;
    p.position.set(Math.cos(a) * 38, (k % 2 ? 18 : -18), Math.sin(a) * 38);
    bola.add(p);
  }
  const top = mesh(['dod', 14], parche); top.position.y = 40; bola.add(top);
  bola.position.y = 46;
  g.add(sombra, bola);
  g.userData = { bola, px: 0, pz: 0 };
  return g;
}
// El aviso de un chorro de vapor del sumo: un círculo rojo que late, con un
// disco naranja que crece desde el medio hasta que sale el chorro
function makeGeiser() {
  const g = new THREE.Group();
  const fondo = mesh(['circ', 1, 40], bas({ color: 0xff3a1a, transparent: true, opacity: 0.18, depthWrite: false }));
  fondo.position.y = 2.2;
  const lleno = mesh(['circ', 1, 40], bas({ color: 0xffa040, transparent: true, opacity: 0.45, depthWrite: false }));
  lleno.position.y = 2.4;
  const borde = mesh(['ring', 0.92, 1, 48], bas({ color: 0xff3a1a, transparent: true, opacity: 0.9, depthWrite: false }));
  borde.position.y = 2.6;
  g.add(fondo, lleno, borde);
  g.userData = { lleno, borde };
  return g;
}

// La bomba de lava: un anillo en el piso que avisa y la bola de fuego que cae
function makeBomb() {
  const g = new THREE.Group();
  const aviso = mesh(['ring', 0.82, 1, 40], bas({ color: 0xff3a1a, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
  aviso.position.y = 3;
  const fondo = mesh(['circ', 1, 32], bas({ color: 0xff5a1a, transparent: true, opacity: 0.18, depthWrite: false }));
  fondo.position.y = 2.6;
  const bola = mesh(['sph', 16, 12, 9], bas({ color: 0xff8a2a }));
  g.add(aviso, fondo, bola);
  g.userData = { aviso, fondo, bola };
  return g;
}

function makeWave() {
  const m = mesh(['ring', 0.88, 1, 64], bas({ color: 0xa0dcff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  m.position.y = 10;
  return m;
}

// ------------------------------------------------------------------ partículas
const P_MAX = 1600;
function makePoints(blending) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P_MAX * 3), 3));
  g.setAttribute('pcolor', new THREE.BufferAttribute(new Float32Array(P_MAX * 3), 3));
  g.setAttribute('psize', new THREE.BufferAttribute(new Float32Array(P_MAX), 1));
  g.setAttribute('palpha', new THREE.BufferAttribute(new Float32Array(P_MAX), 1));
  g.setDrawRange(0, 0);
  const m = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 600 } },
    vertexShader: [
      'attribute vec3 pcolor;',
      'attribute float psize;',
      'attribute float palpha;',
      'uniform float uScale;',
      'varying vec3 vC;',
      'varying float vA;',
      'void main() {',
      '  vC = pcolor; vA = palpha;',
      '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
      '  gl_PointSize = clamp(psize * uScale / max(1.0, -mv.z), 1.0, 500.0);',
      '  gl_Position = projectionMatrix * mv;',
      '}',
    ].join('\n'),
    fragmentShader: [
      'varying vec3 vC;',
      'varying float vA;',
      'void main() {',
      '  vec2 d = gl_PointCoord - vec2(0.5);',
      '  float r = length(d);',
      '  if (r > 0.5) discard;',
      '  gl_FragColor = vec4(vC, vA * smoothstep(0.5, 0.18, r));',
      '}',
    ].join('\n'),
    transparent: true, depthWrite: false, blending,
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}

const tmpCol = new THREE.Color();
function updateParticles(S) {
  const sets = [
    { p: pFire, n: 0, kinds: { fire: 1, spark: 1, ring: 1 } },
    { p: pSmoke, n: 0, kinds: { smoke: 1, debris: 1, confetti: 1 } },
  ];
  for (const s of sets) { s.pos = s.p.geometry.attributes.position.array; s.col = s.p.geometry.attributes.pcolor.array; s.sz = s.p.geometry.attributes.psize.array; s.al = s.p.geometry.attributes.palpha.array; }
  for (const q of S.parts) {
    const set = sets[0].kinds[q.k] ? sets[0] : sets[1].kinds[q.k] ? sets[1] : null;
    if (!set || set.n >= P_MAX) continue;
    const a = clamp(q.life / q.max, 0, 1);
    let size = q.size * 2, alpha = a, h = 14;
    if (q.k === 'fire') { const t = 1 - a; tmpCol.set(t < 0.3 ? '#fff5b4' : t < 0.6 ? '#ffa028' : '#c83c14'); size = q.size * (1 + a); h = 18; }
    else if (q.k === 'spark') { tmpCol.set(q.color || '#ffd75a'); size = Math.max(5, q.size * 2.5); h = 16; }
    else if (q.k === 'ring') { tmpCol.set('#ffe6a0'); size = (q.size * (1 - a) + 10) * 2; alpha = a * 0.7; h = 12; }
    else if (q.k === 'smoke') { tmpCol.set(q.dust || (q.light ? '#dcdcdc' : '#3c3c3c')); alpha = a * (q.dust ? 0.55 : q.light ? 0.35 : 0.5); h = 20; }
    else { tmpCol.set(q.color || '#ffffff'); alpha = Math.min(1, a * 2); h = q.k === 'confetti' ? 60 : 16; }
    const i = set.n++;
    set.pos[i * 3] = q.x; set.pos[i * 3 + 1] = h; set.pos[i * 3 + 2] = q.y;
    set.col[i * 3] = tmpCol.r; set.col[i * 3 + 1] = tmpCol.g; set.col[i * 3 + 2] = tmpCol.b;
    set.sz[i] = size; set.al[i] = alpha;
  }
  for (const s of sets) {
    s.p.geometry.setDrawRange(0, s.n);
    s.p.geometry.attributes.position.needsUpdate = true;
    s.p.geometry.attributes.pcolor.needsUpdate = true;
    s.p.geometry.attributes.psize.needsUpdate = true;
    s.p.geometry.attributes.palpha.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ marcas de goma
const SKID_MAX = 1000;
function makeSkids() {
  skidGeo = new THREE.BufferGeometry();
  skidGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SKID_MAX * 4 * 3), 3));
  const nrm = new Float32Array(SKID_MAX * 4 * 3);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  skidGeo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  const idx = new Uint16Array(SKID_MAX * 6);
  for (let i = 0; i < SKID_MAX; i++) {
    const b = i * 4;
    idx.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6);
  }
  skidGeo.setIndex(new THREE.BufferAttribute(idx, 1));
  skidGeo.setDrawRange(0, 0);
  skidMesh = new THREE.Mesh(skidGeo, bas({ color: 0x14121a, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }));
  skidMesh.frustumCulled = false;
  return skidMesh;
}

function updateSkids(S) {
  const arr = S.skids, pos = skidGeo.attributes.position.array;
  const n = Math.min(arr.length, SKID_MAX);
  const w = 4;
  for (let i = 0; i < n; i++) {
    const s = arr[arr.length - n + i];
    const dx = s[2] - s[0], dy = s[3] - s[1];
    const l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * w, ny = (dx / l) * w;
    const b = i * 12;
    pos[b] = s[0] + nx; pos[b + 1] = 1.2; pos[b + 2] = s[1] + ny;
    pos[b + 3] = s[0] - nx; pos[b + 4] = 1.2; pos[b + 5] = s[1] - ny;
    pos[b + 6] = s[2] - nx; pos[b + 7] = 1.2; pos[b + 8] = s[3] - ny;
    pos[b + 9] = s[2] + nx; pos[b + 10] = 1.2; pos[b + 11] = s[3] + ny;
  }
  skidGeo.attributes.position.needsUpdate = true;
  skidGeo.setDrawRange(0, n * 6);
  skidMesh.material.color.set(night ? 0x2a0a26 : 0x14121a);
}

// ------------------------------------------------------------------ zona de eliminación
// La zona viva es un círculo: afuera se oscurece todo y el borde se marca en rojo.
function makeZone() {
  const g = new THREE.Group();
  const dark = bas({ color: 0x0a0814, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  const afuera = mesh(['ring', 1, 42, 96], dark);   // radio interior 1: se escala al radio real
  afuera.position.y = 3;
  afuera.renderOrder = 2;
  const line = bas({ color: 0xff3c3c, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  const borde = mesh(['ring', 1, 1.014, 96], line);
  borde.position.y = 4;
  borde.renderOrder = 3;
  g.add(afuera, borde);
  g.userData = { dark, line, afuera, borde };
  return g;
}

function updateZone(S, time) {
  const W = S.world;
  const on = !!(W && !W.arena && W.camX != null);
  zoneGroup.visible = on;
  if (!on) return;
  const sk = W.phase === 'race' ? W.shrink : 1;
  const R = VIEW_R * sk, cx = W.camX, cz = W.camY;
  const u = zoneGroup.userData;
  u.dark.color.set(sk < 1 ? 0x2a0006 : 0x0a0814);
  u.dark.opacity = sk < 1 ? 0.58 : 0.5;
  u.afuera.position.set(cx, 3, cz);
  u.afuera.scale.set(R, 1, R);
  u.line.color.set(sk < 1 ? 0xff3c3c : 0xffffff);
  u.line.opacity = sk < 1 ? 0.55 + 0.4 * Math.sin(time * 10) : 0.22;
  u.borde.position.set(cx, 4, cz);
  const gordo = sk < 1 ? 1.022 : 1.011;
  u.borde.scale.set(R, 1, R);
  u.borde.geometry = geo(['ring', 1, gordo, 96]);
}

function updateSafe(S, time) {
  const W = S.world;
  const on = !!(W && W.arena && W.sdOn && W.safeR > 0 && W.safeR < 2600);
  safeRing.visible = on;
  if (!on) return;
  safeRing.position.set(W.map.w / 2, 3.2, W.map.h / 2);
  safeRing.scale.set(W.safeR, 1, W.safeR);
  safeRing.material.opacity = 0.2 + 0.08 * Math.sin(time * 6);
}

// ------------------------------------------------------------------ cámara
function fitDistance(hw, hh) {
  const c = camera.clone();
  c.aspect = camera.aspect;
  let lo = 200, hi = 80000;
  for (let i = 0; i < 34; i++) {
    const d = (lo + hi) / 2;
    c.position.set(0, d * Math.sin(TILT), d * Math.cos(TILT));
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld(true);
    c.updateProjectionMatrix();
    let ok = true;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      pv.set(sx * hw, 0, sz * hh).project(c);
      if (Math.abs(pv.x) > 0.985 || Math.abs(pv.y) > 0.985) { ok = false; break; }
    }
    if (ok) hi = d; else lo = d;
  }
  return hi;
}

// ------------------------------------------------------------------ API
const R3D = {
  ready: false,

  init(canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: (window.devicePixelRatio || 1) < 1.6, powerPreference: 'high-performance' });
    renderer.setClearColor(fogC);
    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(fogC.getHex(), 2000, 9000);
    camera = new THREE.PerspectiveCamera(FOV, 1, 40, 60000);
    hemi = new THREE.HemisphereLight(0xffffff, 0x4f9b40, 2.1);
    sun = new THREE.DirectionalLight(0xfff3df, 1.7);
    sun.position.set(-700, 1500, -500);
    scene.add(hemi, sun);
    dyn = new THREE.Group();
    scene.add(dyn);
    crateTex = crateTexture();
    carsGroup = new THREE.Group();
    dyn.add(carsGroup);
    pools.crate = Pool(makeCrate);
    pools.acrate = Pool(makeAntiCrate);
    pools.hook = Pool(makeHook);
    pools.mine = Pool(makeMine);
    pools.oil = Pool(makeOil);
    pools.missile = Pool(makeMissile);
    pools.wave = Pool(makeWave);
    pools.barrier = Pool(makeBarrier);
    pools.smoke = Pool(makeSmoke);
    pools.bomb = Pool(makeBomb);
    pools.geiser = Pool(makeGeiser);
    ballObj = makeBall();
    ballObj.visible = false;
    dyn.add(ballObj);
    pools.refugio = Pool(makeRefugio);
    crownObj = makeCrown(1.6); crownObj.visible = false; dyn.add(crownObj);
    pFire = makePoints(THREE.AdditiveBlending);
    pSmoke = makePoints(THREE.NormalBlending);
    dyn.add(pFire, pSmoke);
    dyn.add(makeSkids());
    zoneGroup = makeZone();
    dyn.add(zoneGroup);
    safeRing = mesh(['ring', 1, 42, 72], bas({ color: 0xff2a2a, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide }));
    safeRing.visible = false;
    dyn.add(safeRing);
    this.ready = true;
  },

  resize(w, h, ratio) {
    cssW = Math.max(1, w); cssH = Math.max(1, h); dpr = ratio;
    renderer.setPixelRatio(ratio);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH;
    camera.updateProjectionMatrix();
    const base = Math.min(cssW / VIEW_W, cssH / VIEW_H);
    dRef = fitDistance((cssW / base) / 2, (cssH / base) / 2);
    const uScale = (cssH * ratio) / (2 * Math.tan((FOV * Math.PI) / 360));
    pFire.material.uniforms.uScale.value = uScale;
    pSmoke.material.uniforms.uScale.value = uScale;
  },

  // desc: { key, kind:'track'|'arena', map, decor }
  setScene(desc) {
    if (worldRoot) { scene.remove(worldRoot); disposeTree(worldRoot); worldRoot = null; }
    for (const g of carObjs.values()) { carsGroup.remove(g); disposeTree(g); }
    carObjs.clear();
    trackRefs = { movers: [] };
    if (!desc) return;
    applyTheme(desc.map.theme);
    worldRoot = desc.kind === 'arena' ? buildArenaScene(desc.map) : buildTrackScene(desc.map, desc.decor);
    scene.add(worldRoot);
  },

  frame(S, time) {
    const zoom = (S.cam && S.cam.zoom) || 1;
    const d = dRef * zoom;
    const sh = S.shake * 14;
    const cx = S.cam.x + (Math.random() - 0.5) * sh, cz = S.cam.y + (Math.random() - 0.5) * sh;
    camera.position.set(cx, d * Math.sin(TILT), cz + d * Math.cos(TILT));
    camera.lookAt(cx, 0, cz);
    scene.fog.near = d * 1.05;
    scene.fog.far = d * 3.0;

    // autos
    const seen = new Set();
    for (const c of S.cars.values()) {
      if (!c.alive) continue;
      seen.add(c.id);
      let g = carObjs.get(c.id);
      if (!g) { g = makeCar(); carObjs.set(c.id, g); carsGroup.add(g); }
      updateCar(g, c, time, c.id === S.me.id);
    }
    for (const [id, g] of carObjs) if (!seen.has(id)) g.visible = false;

    const W = S.world;
    for (const k in pools) pools[k].begin();
    if (W) {
      for (const b of W.boxes) {
        if (!b.active) continue;
        const o = pools.crate.get();
        o.position.set(b.x, 0, b.y);
        const bob = Math.sin(time * 4 + b.ph);
        o.userData.box.position.y = 28 + bob * 6;
        o.userData.box.rotation.y = time * 1.4 + b.ph;
        o.userData.box.rotation.x = 0.3;
      }
      for (const b of W.abox) {
        if (!b.active) continue;
        const o = pools.acrate.get();
        o.position.set(b.x, 0, b.y);
        const bob = Math.sin(time * 3.4 + b.ph);
        o.userData.ball.position.y = o.userData.edge.position.y = 28 + bob * 7;
        o.userData.ball.rotation.y = o.userData.edge.rotation.y = -time * 1.1 + b.ph;
        o.userData.edge.rotation.x = time * 0.7;
      }
      for (const hk of S.hooks) {
        const o = pools.hook.get();
        const dx = hk.b.x - hk.a.x, dz = hk.b.y - hk.a.y;
        const len = Math.hypot(dx, dz) || 1;
        o.position.set((hk.a.x + hk.b.x) / 2, 17, (hk.a.y + hk.b.y) / 2);
        o.rotation.y = -Math.atan2(dz, dx);
        o.userData.rope.scale.x = len;
        o.userData.claw.position.x = len / 2 - 4;
        // la cadena es gris y gruesa, sin garra; el gancho, soga clara con garra
        o.userData.claw.visible = !hk.chain;
        o.userData.rope.material.color.set(hk.chain ? 0x9aa0aa : 0xd8c08a);
        o.userData.rope.scale.y = o.userData.rope.scale.z = hk.chain ? 2.4 : 1;
        o.position.y = 17 + ((hk.a.z || 0) + (hk.b.z || 0)) / 2;
      }
      for (const m of S.mines) {
        const o = pools.mine.get();
        o.position.set(m.x, m.z || 0, m.y);
        o.userData.led.material.color.set(Math.sin(time * (m.fast ? 20 : 8) + m.id) > 0 ? '#ff3030' : '#661010');
      }
      for (const o2 of S.oils) {
        const o = pools.oil.get();
        o.position.set(o2.x, 0.8 + (o2.z || 0), o2.y);
        o.scale.set(o2.r, 1, o2.r);
        o.material.opacity = Math.min(1, o2.life) * 0.9;
      }
      for (const m of S.missiles) {
        const o = pools.missile.get();
        o.position.set(m.x, 14 + (m.z || 0), m.y);
        o.rotation.y = -m.a;
        const k = 0.7 + Math.random() * 0.6;
        o.userData.fire.scale.set(k, k, k);
      }
      for (const b of S.barriers || []) {
        const o = pools.barrier.get();
        o.position.set(b.x, b.z || 0, b.y);
        o.rotation.y = -b.a;
        // titila cuando está por desaparecer
        o.visible = b.life > 1.2 || Math.floor(time * 10) % 2 === 0;
        o.userData.luz.material.color.set(Math.sin(time * 9 + b.id) > 0 ? 0xffd23f : 0x6a4a00);
      }
      for (const s of S.smokes || []) {
        const o = pools.smoke.get();
        o.position.set(s.x, s.z || 0, s.y);
        const k = Math.min(1, s.life / 1.5 + 0.4);         // se disipa al final
        o.userData.mat.opacity = 0.85 * Math.min(1, s.life / 1.2);
        o.userData.bolas.forEach((m, i) => {
          const a = i * 0.9 + time * 0.35 * (i % 2 ? 1 : -1);
          const r = i === 0 ? 0 : 70;
          m.position.set(Math.cos(a) * r * k, 30 + (i % 3) * 14, Math.sin(a) * r * k);
          const sc = (i === 0 ? 85 : 60) * k * (1 + 0.06 * Math.sin(time * 2 + i));
          m.scale.set(sc, sc * 0.75, sc);
        });
      }
      // ---- lo que se mueve en la pista, según el tiempo de carrera
      if (trackRefs.movers.length) updateMovers(W.phase === 'intro' ? 0 : W.rt || 0, time);
      // ---- minijuegos
      const gs = S.gs;
      // sumo: los chorros de vapor que avisan (el disco de adentro crece hasta llenar el círculo)
      for (const [gx, gy, gr, falta] of (gs && gs.gy) || []) {
        const o = pools.geiser.get(), u = o.userData;
        o.position.set(gx, 0, gy);
        o.scale.set(gr, 1, gr);
        const k = 1 - falta;
        u.lleno.scale.set(Math.max(0.02, k), 1, Math.max(0.02, k));
        u.borde.material.opacity = 0.55 + 0.45 * Math.sin(time * (10 + 14 * k));
      }
      ballObj.visible = !!S.ball;
      if (S.ball) {
        const u = ballObj.userData;
        const dx = S.ball.x - u.px, dz = S.ball.y - u.pz, d = Math.hypot(dx, dz);
        // que ruede: gira sobre el eje perpendicular a por donde va
        if (d > 0.01 && d < 300) u.bola.rotateOnWorldAxis(new THREE.Vector3(dz / d, 0, -dx / d), d / 46);
        u.px = S.ball.x; u.pz = S.ball.y;
        ballObj.position.set(S.ball.x, 0, S.ball.y);
      }
      if (gameRefs.plat && gs && gs.r) gameRefs.plat.scale.set(gs.r, 1, gs.r);
      // refugios: el color va de verde a rojo y el anillo blanco se cierra
      if (gs && gs.rf) {
        const [est, dec, T, , , hayLava] = gs.rf, frac = est === 1 && T ? clamp(dec / 10 / T, 0, 1) : 0;
        // la plataforma sube del piso en medio segundo
        const sube = est === 1 && T ? clamp((T - dec / 10) / 0.5, 0, 1) : 1;
        for (const [zx, zy, zr0] of gs.rf[4]) {
          const o = pools.refugio.get(), u = o.userData, zr = zr0 * (0.3 + 0.7 * sube);
          o.position.set(zx, 0, zy);
          o.scale.set(zr, 1, zr);
          u.luz.scale.y = 180; u.baranda.scale.y = 18;
          // con lava no hay baranda: el borde brilla al rojo, porque se está desarmando
          const conLava = est === 2 && hayLava;
          u.baranda.visible = conLava && dec > 40; u.tope.visible = conLava;
          if (u.baranda.visible) u.baranda.material.opacity = 0.32 + 0.12 * Math.sin(time * 6);
          if (conLava) u.tope.material.color.setHex(Math.sin(time * 14) > 0 ? 0xff5a1a : 0xffb030);
          u.luz.visible = est === 1;
          // verde mientras hay tiempo; en los últimos 3 segundos se pone rojo y late
          const urge = est === 1 && dec <= 30;
          tmpRef.copy(urge ? REF_MAL : REF_OK);
          u.disco.material.color.copy(tmpRef); u.borde.material.color.copy(tmpRef); u.luz.material.color.copy(tmpRef);
          u.borde.material.opacity = urge ? 0.55 + 0.45 * Math.sin(time * 18) : 0.95;
          u.disco.material.opacity = est === 2 ? 0.25 : 0.16 + (urge ? 0.1 * Math.sin(time * 18) : 0);
          u.luz.material.opacity = est === 2 ? 0.05 : 0.1 + 0.05 * Math.sin(time * 4);
          u.reloj.visible = est === 1;
          const rr = Math.max(0.02, frac);                         // (relativo: el grupo ya tiene el radio)
          u.reloj.scale.set(rr, 1, rr);
        }
      }
      // la caldera: las grietas brillan más a medida que se acaba la cuenta,
      // y cuando revienta la lava sube rápido (y baja enseguida al terminar)
      if (gameRefs.lava) {
        const L = gameRefs.lava, rf = gs && gs.rf;
        const dtl = L.last ? clamp(time - L.last, 0, 0.1) : 0; L.last = time;
        const hay = rf && rf[0] === 2 && rf[5] ? 1 : 0;
        L.k += (hay - L.k) * Math.min(1, dtl * (hay ? 6 : 3.5));
        L.mesh.visible = L.k > 0.01;
        L.mesh.material.opacity = Math.min(1, L.k * 1.2);
        L.mesh.position.y = -4 + 7 * L.k;                 // (las plataformas quedan apenas más arriba)
        L.tex.offset.set(time * 0.02, time * 0.013);
        const apuro = rf && rf[0] === 1 && rf[2] ? 1 - rf[1] / 10 / rf[2] : 0;
        // (abajo de la lava no se ven)
        L.grietas.opacity = (0.15 + 0.8 * apuro * apuro) * (0.85 + 0.15 * Math.sin(time * (6 + 10 * apuro))) * (1 - L.k);
      }
      // la corona tirada en el piso
      crownObj.visible = !!(gs && gs.cr);
      if (gs && gs.cr) { crownObj.position.set(gs.cr[0], 22 + Math.sin(time * 3) * 5, gs.cr[1]); crownObj.rotation.y = time * 1.5; }
      if (gameRefs.paint && gs && gs.pg && gs.pg !== gameRefs.paint.last) {
        const P = gameRefs.paint, order = W.carOrder || [];
        for (let i = 0; i < gs.pg.length; i++) {
          const v = gs.pg.charCodeAt(i) - 48;
          const x = i % P.pw, y = Math.floor(i / P.pw);
          const k = ((P.ph - 1 - y) * P.pw + x) * 4;          // la textura tiene el origen abajo
          if (!v) { P.data[k + 3] = 0; continue; }
          const car = S.cars.get(order[v - 1]);
          tmpCol.set(car ? car.color.hex : '#888888');
          P.data[k] = tmpCol.r * 255; P.data[k + 1] = tmpCol.g * 255; P.data[k + 2] = tmpCol.b * 255; P.data[k + 3] = 200;
        }
        P.tex.needsUpdate = true; P.last = gs.pg;
      }
      for (const b of S.bombs || []) {
        const o = pools.bomb.get();
        o.position.set(b.x, b.z || 0, b.y);
        const u = o.userData, f = clamp(1 - b.t / 1.4, 0, 1);    // 0 recién avisada, 1 cae
        u.aviso.scale.set(b.r, 1, b.r);
        u.fondo.scale.set(b.r * f, 1, b.r * f);
        u.aviso.material.opacity = 0.5 + 0.45 * Math.sin(time * (10 + f * 20));
        u.bola.position.y = 20 + (1 - f) * 900;                  // la bola viene del cielo
        u.bola.visible = f > 0.15;
      }
      for (const w of S.waves) {
        const o = pools.wave.get();
        o.position.set(w.x, 10, w.y);
        o.scale.set(w.r, 1, w.r);
        o.material.opacity = clamp(w.life / 0.45, 0, 1) * 0.8;
      }
    }
    for (const k in pools) pools[k].end();
    // en la pantalla de inicio (pista de fondo) también se mueven
    if (!W && trackRefs.movers.length) updateMovers(time, time);

    updateParticles(S);
    updateSkids(S);
    updateZone(S, time);
    updateSafe(S, time);
    renderer.render(scene, camera);
  },

  // mundo 2D -> pantalla (px CSS). Devuelve [x, y, visible]
  project(x, y, h) {
    pv.set(x, h || 0, y).project(camera);
    return [(pv.x * 0.5 + 0.5) * cssW, (-pv.y * 0.5 + 0.5) * cssH, pv.z < 1];
  },

  // px CSS por unidad de mundo cerca de ese punto
  scaleAt(x, y) {
    const a = this.project(x, y, 0), b = this.project(x, y, 120);
    return Math.abs(a[1] - b[1]) / 120;
  },
};

window.R3D = R3D;
window.dispatchEvent(new Event('r3d-ready'));
