// Lo básico del dibujo: medidas de la pista, materiales, geometrías con caché,
// cintas que siguen la calle, piezas instanciadas y utilidades.

import { pointAt } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import { PLANOS, pisoMat } from './piso.js';

export const TAU = Math.PI * 2;
export const TILT = 1.08;            // inclinación de la cámara sobre el piso (~62°)
export const FOV = 42;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const fogC = new THREE.Color(0x14121f);
export const pv = new THREE.Vector3();

// ------------------------------------------------------------------ geometrías
const geoCache = new Map();
export const shared = new Set();
export function geo(spec) {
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
else if (k === 'tetra') g = new THREE.TetrahedronGeometry(a);
  // (los discos y aros planos tienen anillos intermedios: así se doblan siguiendo el piso)
  else if (k === 'circ') g = new THREE.RingGeometry(0, a, b || 28, 6).rotateX(-Math.PI / 2);
  else if (k === 'ring') g = new THREE.RingGeometry(a, b, c || 56, 3).rotateX(-Math.PI / 2);
  else if (k === 'plane') g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  else if (k === 'torus') g = new THREE.TorusGeometry(a, b, c || 8, d || 24);
  else if (k === 'rbox') g = cajaRedonda(a, b, c, d);
  else if (k === 'cabina') g = cabinaGeo(a, b, c, d);
  else g = new THREE.BoxGeometry(1, 1, 1);
  geoCache.set(key, g);
  shared.add(g);
  return g;
}
// Caja con las esquinas redondeadas vista de arriba y los bordes biselados:
// los bordes agarran la luz y la pieza deja de parecer un ladrillo.
// (largo x, alto y, ancho z, radio de las esquinas), centrada
function cajaRedonda(w, h, d, r) {
  const s = new THREE.Shape(), x = w / 2 - r, z = d / 2 - r;
  s.moveTo(-x, -d / 2); s.lineTo(x, -d / 2); s.quadraticCurveTo(w / 2, -d / 2, w / 2, -z);
  s.lineTo(w / 2, z); s.quadraticCurveTo(w / 2, d / 2, x, d / 2);
  s.lineTo(-x, d / 2); s.quadraticCurveTo(-w / 2, d / 2, -w / 2, z);
  s.lineTo(-w / 2, -z); s.quadraticCurveTo(-w / 2, -d / 2, -x, -d / 2);
  const b = Math.min(2.5, h * 0.25);
  const g = new THREE.ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b * 0.8, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  g.center();
  return g;
}
// La cabina vista de costado: un trapecio (parabrisas inclinado adelante, luneta atrás)
function cabinaGeo(lAbajo, lArriba, h, d) {
  const s = new THREE.Shape();
  s.moveTo(-lAbajo / 2, 0); s.lineTo(lAbajo / 2, 0);
  s.lineTo(lAbajo / 2 - (lAbajo - lArriba) * 0.62, h); s.lineTo(-lAbajo / 2 + (lAbajo - lArriba) * 0.38, h);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d - 2, bevelEnabled: true, bevelThickness: 1, bevelSize: 1, bevelSegments: 1 });
  g.translate(0, 0, -(d - 2) / 2);
  return g;
}
// Une varias piezas (ya ubicadas) en una sola forma, para su sombra proyectada
export function unirFormas(objs, rel) {
  const pos = [], v = new THREE.Vector3(), inv = new THREE.Matrix4().copy(rel.matrixWorld).invert(), m = new THREE.Matrix4();
  for (const o of objs) {
    o.updateWorldMatrix(true, false);
    m.multiplyMatrices(inv, o.matrixWorld);
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry, p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); pos.push(v.x, v.y, v.z); }
    if (g !== o.geometry) g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return out;
}
export const lam = (o) => new THREE.MeshLambertMaterial(o);
export const bas = (o) => new THREE.MeshBasicMaterial(o);
export const mesh = (spec, mat) => new THREE.Mesh(geo(spec), PLANOS.has(spec[0]) ? pisoMat(mat) : mat);

// ------------------------------------------------------------------ cintas planas
// Colores CSS con alfa (rgba) -> color + opacidad
export function cssCol(c) {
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
export let capaK = 1;      // en los mapas con terreno, las capas de piso van más separadas
export function pushQuad(pos, idx, h, c0, c1, c2, c3) {
  if (h > 0) h *= capaK;
  const base = pos.length / 3;
  const up = (c1[1] - c0[1]) * (c2[0] - c0[0]) - (c1[0] - c0[0]) * (c2[1] - c0[1]);
  const q = up > 0 ? [c0, c1, c2, c3] : [c0, c3, c2, c1];
  for (const c of q) pos.push(c[0], h + (c[2] || 0), c[1]);
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

export function flatGeometry(pos, idx, colors) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(idx);
  g.userData.plano = true;
  return g;
}

// Tira de quads entre dos distancias laterales respecto de la línea central.
export function ribbon(T, d0, d1, h, color, onAt) {
  const N = T.N, pos = [], idx = [];
  const E = T.elev;
  const px = (i, d) => [T.xs[i] - T.ty[i] * d, T.ys[i] + T.tx[i] * d, E ? E[i] : 0];
  // (con terreno, en tiras de 60 de ancho: el piso no es plano de costado a costado)
  const n = T.terreno ? Math.max(1, Math.ceil(Math.abs(d1 - d0) / 60)) : 1;
  for (let i = 0; i < N; i++) {
    if (onAt && !onAt(i)) continue;
    const j = (i + 1) % N;
    for (let k = 0; k < n; k++) {
      const e0 = d0 + ((d1 - d0) * k) / n, e1 = d0 + ((d1 - d0) * (k + 1)) / n;
      pushQuad(pos, idx, h, px(i, e0), px(i, e1), px(j, e1), px(j, e0));
    }
  }
  const cc = cssCol(color);
  const m = new THREE.Mesh(flatGeometry(pos, idx), lam({
    color: cc.color, transparent: cc.opacity < 1, opacity: cc.opacity, depthWrite: cc.opacity >= 1,
    // las capas planas del piso (calle de cada bioma, piso de las zonas, veredas,
    // líneas) casi se tocan: cada una se dibuja encima de las más bajas según su
    // altura, así nunca se pisan entre sí (sin bordes dentados donde se cruzan)
    polygonOffset: true, polygonOffsetFactor: -Math.min(6, h), polygonOffsetUnits: -Math.round(h * 6),
  }));
  m.matrixAutoUpdate = false;
  return m;
}

// Una tira del piso con colores por vértice: colorDe(i) es el color de la muestra
// i; cada vértice toma el promedio de las muestras de alrededor (MEZCLA_N para
// cada lado), corrido un poco según dónde está de costado (una onda): así el
// cambio de una calle a otra es progresivo y con el borde irregular.
const MEZCLA_N = 18;
export function ribbonMezcla(T, d0, d1, h, colorDe, onAt) {
  const N = T.N, E = T.elev, pos = [], idx = [], col = [];
  const base = new Float32Array(N * 3), c = new THREE.Color();
  for (let i = 0; i < N; i++) { c.set(colorDe(i)); base[i * 3] = c.r; base[i * 3 + 1] = c.g; base[i * 3 + 2] = c.b; }
  // promedio móvil (circular) de las muestras
  const suave = new Float32Array(N * 3), W = MEZCLA_N, cnt = 2 * W + 1;
  for (let ch = 0; ch < 3; ch++) {
    let acc = 0;
    for (let k = -W; k <= W; k++) acc += base[(((k % N) + N) % N) * 3 + ch];
    for (let i = 0; i < N; i++) {
      suave[i * 3 + ch] = acc / cnt;
      acc += base[((i + W + 1) % N) * 3 + ch] - base[(((i - W) % N + N) % N) * 3 + ch];
    }
  }
  const onda = (i, d) => Math.round(Math.sin(d / 47 + i * 0.21) * 4 + Math.sin(d / 23 - i * 0.37) * 2);
  const colEn = (i, d) => { const k = ((((i + onda(i, d)) % N) + N) % N) * 3; col.push(suave[k], suave[k + 1], suave[k + 2]); };
  const px = (i, d) => [T.xs[i] - T.ty[i] * d, T.ys[i] + T.tx[i] * d, E ? E[i] : 0];
  const n = Math.max(1, Math.ceil(Math.abs(d1 - d0) / 30));
  for (let i = 0; i < N; i++) {
    if (onAt && !onAt(i)) continue;
    const j = (i + 1) % N;
    for (let k = 0; k < n; k++) {
      const e0 = d0 + ((d1 - d0) * k) / n, e1 = d0 + ((d1 - d0) * (k + 1)) / n;
      pushQuad(pos, idx, h, px(i, e0), px(i, e1), px(j, e1), px(j, e0));
      colEn(i, e0); colEn(i, e1); colEn(j, e1); colEn(j, e0);
    }
  }
  const m = new THREE.Mesh(flatGeometry(pos, idx, col), lam({
    vertexColors: true, polygonOffset: true, polygonOffsetFactor: -Math.min(6, h), polygonOffsetUnits: -Math.round(h * 6),
  }));
  m.matrixAutoUpdate = false;
  return m;
}
// Cajas repetidas a lo largo de la pista (cordones y muros)
const eulS = new THREE.Euler();
export function stripBoxes(T, dists, every, grow, hgt, depth, y, colors, basic, skip) {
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

export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Punto de la pista en 3D: s a lo largo, lat al costado, h de altura
export function tp(T, s, lat, h) {
  const p = pointAt(T, s);
  return [p.x + p.nx * lat, h, p.y + p.ny * lat];
}
// Una pieza ubicada en la pista y mirando para donde va la pista
export function at(T, s, lat, h, extra) {
  const p = pointAt(T, s);
  return Object.assign({ x: p.x + p.nx * lat, y: h, z: p.y + p.ny * lat, ry: -Math.atan2(p.uy, p.ux) }, extra);
}

// Sólidos de caras planas con color por vértice
export function Solid() {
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
export const eul = new THREE.Euler();
export function inst(spec, list, basic, extra) {
  if (!list.length) return new THREE.Group();
  const mat0 = (basic ? bas : lam)(Object.assign({ color: 0xffffff }, extra || {}));
  const mat = PLANOS.has(spec[0]) ? pisoMat(mat0) : mat0;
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
export function rail(T, sA, sB, latAt, h, thick, colors, list, step, y0) {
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
export function ribbonFn(T, f0, f1, h, color, onAt, basic) {
  const N = T.N, pos = [], idx = [];
  const px = (i, d) => [T.xs[i] - T.ty[i] * d, T.ys[i] + T.tx[i] * d];
  for (let i = 0; i < N; i++) {
    if (onAt && !onAt(i)) continue;
    const j = (i + 1) % N;
    const a0 = f0(i), a1 = f1(i), b0 = f0(j), b1 = f1(j);
    if (a1 - a0 < 0.5 && b1 - b0 < 0.5) continue;
    const n = T.terreno ? Math.max(1, Math.ceil(Math.max(a1 - a0, b1 - b0) / 60)) : 1;
    for (let k = 0; k < n; k++) {
      const u0 = k / n, u1 = (k + 1) / n;
      pushQuad(pos, idx, h, px(i, a0 + (a1 - a0) * u0), px(i, a0 + (a1 - a0) * u1), px(j, b0 + (b1 - b0) * u1), px(j, b0 + (b1 - b0) * u0));
    }
  }
  const cc = cssCol(color);
  const m = new THREE.Mesh(flatGeometry(pos, idx), (basic ? bas : lam)({
    color: cc.color, transparent: cc.opacity < 1, opacity: cc.opacity, depthWrite: cc.opacity >= 1,
    // las capas planas del piso (calle de cada bioma, piso de las zonas, veredas,
    // líneas) casi se tocan: cada una se dibuja encima de las más bajas según su
    // altura, así nunca se pisan entre sí (sin bordes dentados donde se cruzan)
    polygonOffset: true, polygonOffsetFactor: -Math.min(6, h), polygonOffsetUnits: -Math.round(h * 6),
  }));
  m.matrixAutoUpdate = false;
  return m;
}

export function disposeTree(obj) {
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
export const ease = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
export const azar = (seed, j, k) => { const v = Math.sin(seed * 12.9898 + j * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); };

// (las variables de este módulo que otros módulos cambian)
export function set_capaK(v) { return (capaK = v); }
