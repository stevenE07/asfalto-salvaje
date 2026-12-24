// El decorado: árboles, casas, faroles... instanciados, y que no se encimen.

import * as THREE from '/vendor/three/three.module.js';
import { pistaViva } from '../render3d.js';
import { night } from './ambiente.js';
import { TAU, bas, geo, inst, lam } from './base.js';
import { UP } from './constantes.js';
import { faroles, lampFx, luzDe, luzFuentes } from './luces.js';
import { ventanas } from './mundo.js';
import { TER } from './terreno.js';
import { glowTexture } from './texturas.js';

// ------------------------------------------------------------------ decorados
const MODELS = {
  tree: [{ g: ['cyl', 5, 7, 28, 7], c: 0x6b4a2a, y: 14 }, { g: ['sph', 30, 10, 8], c: 0x2f7d2c, y: 50, s: [1, 1.1, 1] }, { g: ['sph', 19, 8, 6], c: 0x3b9238, y: 70 }],
  bush: [{ g: ['sph', 17, 8, 6], c: 0x3c8a33, y: 12, s: [1.5, 0.9, 1.3] }],
  flowers: [{ g: ['sph', 9, 7, 5], c: 0xff6b9a, y: 5, s: [1.6, 0.4, 1.6] }],
  cactus: [{ g: ['cyl', 13, 15, 58, 10], c: 0x3f8f4a, y: 29 }, { g: ['sph', 13, 8, 6], c: 0x4a9c55, y: 58 }],
  rock: [{ g: ['dod', 26], c: 0x9a765a, y: 15, s: [1.1, 0.8, 1] }],
  skull: [{ g: ['sph', 15, 8, 6], c: 0xe8e2d0, y: 11 }],
  pine: [{ g: ['cyl', 6, 8, 22, 6], c: 0x5a4030, y: 11 }, { g: ['cone', 30, 80, 9], c: 0x2f5d46, y: 58 }],
  ice: [{ g: ['ico', 24, 0], c: 0xa9d8f2, y: 28, s: [1, 1.3, 1] }, { g: ['ico', 13, 0], c: 0xc4e6f8, y: 14, s: [1.2, 1.1, 1], dx: 20 }],
  snowman: [{ g: ['sph', 22, 10, 8], c: 0xfdfdff, y: 21 }, { g: ['sph', 14, 10, 8], c: 0xf0f6ff, y: 50 }],
  building: [{ g: ['box', 1, 1, 1], c: 0x4c4c60, y: 0.5, bld: 1, win: 1 }, { g: ['box', 1.03, 0.07, 1.03], c: 0xff3fd2, y: 0.74, bld: 1, basic: 1 }],
  lamp: [{ g: ['cyl', 3, 4, 96, 6], c: 0x55566a, y: 48 }, { g: ['sph', 10, 10, 8], c: 0xffe9a8, y: 100, basic: 1 }],
  palm: [{ g: ['cyl', 4, 6, 70, 6], c: 0x8a6a44, y: 35 }, { g: ['sph', 30, 10, 6], c: 0x3f9a4a, y: 72, s: [1.3, 0.35, 1.3] }, { g: ['sph', 12, 8, 6], c: 0x6b4a2a, y: 68 }],
  // casas de campo, cabañas, galpones y agujas de roca (para llenar los alrededores)
  house: [{ g: ['box', 56, 36, 44], c: 0xe6d8bc, y: 18 }, { g: ['cone', 42, 26, 4], c: 0xa8452e, y: 49, ry: Math.PI / 4, s: [1, 1, 0.82] },
    { g: ['box', 10, 18, 2], c: 0x5a3a24, y: 9, dz: 22.5 }, { g: ['box', 10, 9, 2], c: 0x9fc4dc, y: 21, dz: 22.5, dx: 16 }, { g: ['box', 7, 20, 7], c: 0x7a6a5a, y: 54, dx: 14 }],
  cabin: [{ g: ['box', 44, 30, 36], c: 0x7a5236, y: 15 }, { g: ['cone', 34, 24, 4], c: 0xf2f6fa, y: 42, ry: Math.PI / 4, s: [1, 1, 0.85] },
    { g: ['box', 9, 16, 2], c: 0x3e2a1a, y: 8, dz: 18.5 }, { g: ['box', 6, 16, 6], c: 0x6a625a, y: 50, dx: -12 }],
  galpon: [{ g: ['box', 120, 50, 80], c: 0x8a8c94, y: 25, win: 1 }, { g: ['box', 126, 6, 86], c: 0x5a6068, y: 53 },
    { g: ['box', 40, 34, 2], c: 0x3a3e46, y: 17, dz: 40.5 }, { g: ['cyl', 6, 7, 70, 8], c: 0x6e6a66, y: 35, dx: 48, dz: -26 }],
  spire: [{ g: ['cone', 22, 110, 7], c: 0x2e2628, y: 55 }, { g: ['dod', 18], c: 0x3a3032, y: 8 }],
};
export const NEON = [0xd27aa0, 0x72bcc6, 0xe9cf8e];   // (suaves: carteles iluminados, no tubos que encandilan)
const TINT = [1, 0.9, 1.1];

export function buildDecor(list, root) {
  const byType = new Map();
  for (const d of list) {
    if (!MODELS[d.type]) continue;
    if (!byType.has(d.type)) byType.set(d.type, []);
    byType.get(d.type).push(d);
  }
  const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const col = new THREE.Color();
  for (const [type, items] of byType) {
    // el pie y el alto de este tipo (para apoyarlo bien en una pendiente)
    let pieR = 10, alto = 20;
    for (const part of MODELS[type]) {
      const g = geo(part.g); if (!g.boundingBox) g.computeBoundingBox();
      const ps = part.s || [1, 1, 1], bb = g.boundingBox;
      pieR = Math.max(pieR, Math.max(bb.max.x * ps[0], bb.max.z * ps[2]) + Math.hypot(part.dx || 0, part.dz || 0));
      alto = Math.max(alto, part.y + bb.max.y * ps[1]);
    }
    const pie = new Float32Array(items.length * 2);
    items.forEach((d, i) => {
      if (MODELS[type][0].bld) { pie[i * 2] = (90 * d.s + 44) * 0.5; pie[i * 2 + 1] = 150 * d.s + 130; }
      else { pie[i * 2] = pieR * d.s; pie[i * 2 + 1] = alto * d.s; }
    });
    for (const part of MODELS[type]) {
      const mat = part.basic ? bas({ color: 0xffffff }) : lam({ color: 0xffffff });
      if (part.win) ventanas(mat, night);          // (edificios y galpones: con ventanas, algunas prendidas)
      const im = new THREE.InstancedMesh(geo(part.g), mat, items.length);
      items.forEach((d, i) => {
        const ps = part.s || [1, 1, 1];
        let y = part.y, s0 = d.s, s1 = d.s, s2 = d.s;
        if (part.bld) {
          const w = 90 * d.s + 44, h = 150 * d.s + 130;
          s0 = w; s1 = h; s2 = w; y = part.y * h;
        } else y *= d.s;
        q.setFromAxisAngle(UP, d.r + (part.ry || 0));
        const ox = (part.dx || 0) * d.s, oz = (part.dz || 0) * d.s;
        v.set(d.x + Math.cos(d.r) * ox + Math.sin(d.r) * oz, y, d.y - Math.sin(d.r) * ox + Math.cos(d.r) * oz);
        sc.set(s0 * ps[0], s1 * ps[1], s2 * ps[2]);
        mx.compose(v, q, sc);
        im.setMatrixAt(i, mx);
        if (part.bld && part.basic) { col.set(NEON[d.c % 3]); luzDe([{ x: d.x, z: d.y, y: y, sx: s0 * 0.6, c: col.getHex() }], 0.8); }
        else col.set(part.c).multiplyScalar(TINT[d.c % 3]);
        im.setColorAt(i, col);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.userData.pie = pie;
      im.userData.pieXZ = Float32Array.from(items.flatMap((d) => [d.x, d.y]));
      im.userData.decor = type;            // (para sinSolapes: qué es y qué piezas van juntas)
      root.add(im);
    }
  }
  // los faroles: un charco de luz en el piso y un halo en la lamparita
  const lamps = byType.get('lamp');
  if (lamps) {
    const tex = glowTexture();
    const halos = [];
    // el charco de luz no es un disco plano: es una malla con anillos cuyos
    // vértices se apoyan uno por uno en el piso (applyTerrain), y va por encima
    // de la vereda. Un disco plano de 190 de radio quedaba cortado por el cordón,
    // la vereda o cualquier pendiente.
    const NS = 20, RINGS = [0.3, 0.6, 1], pos = [], uv = [], idx = [];
    for (const d of lamps) {
      faroles.push(d.x, d.y, d.s);
      luzFuentes.push({ x: d.x, z: d.y, h: 98 * d.s, r: 330 * d.s, c: [1.0, 0.72, 0.4] });
      halos.push({ x: d.x, y: 100 * d.s, z: d.y, sx: 17 * d.s, sy: 17 * d.s, sz: 17 * d.s, c: 0xffd890 });
      const R = 190 * d.s, v0 = pos.length / 3;
      pos.push(d.x, 3.4, d.y); uv.push(0.5, 0.5);
      for (const r of RINGS) for (let k = 0; k < NS; k++) {
        const a = (k / NS) * TAU, cx = Math.cos(a) * r, cz = Math.sin(a) * r;
        pos.push(d.x + cx * R, 3.4, d.y + cz * R); uv.push(0.5 + cx * 0.5, 0.5 + cz * 0.5);
      }
      for (let k = 0; k < NS; k++) idx.push(v0, v0 + 1 + ((k + 1) % NS), v0 + 1 + k);
      for (let j = 0; j < RINGS.length - 1; j++) for (let k = 0; k < NS; k++) {
        const a = v0 + 1 + j * NS + k, b = v0 + 1 + j * NS + ((k + 1) % NS), c = a + NS, e = b + NS;
        idx.push(a, b, c, b, e, c);
      }
    }
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: tex, opacity: 0.1 };
    const gc = new THREE.BufferGeometry();
    gc.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    gc.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    gc.setIndex(idx);
    const a = new THREE.Mesh(gc, bas(Object.assign({ color: 0xffc060, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 }, add)));
    a.geometry.userData.plano = true;
    const b = inst(['sph', 1, 10, 8], halos, true, Object.assign({}, add, { map: null, opacity: 0.2 }));
    a.renderOrder = 1;
    lampFx.push(a.material, b.material);
    root.add(a, b);
  }
}

// ---- Nada metido adentro de otra cosa (genérico, para todos los mapas)
// Después de armar el mapa entero se juntan todos los sólidos: el decorado
// (casas, edificios, faroles, árboles, rocas...) y lo fijo (las piezas de los
// lugares, paredes, galpones, la fuente...). Cada cosa de decorado que se mete
// adentro de otra se saca. Así no hace falta acomodar cada caso a mano: venga de
// donde venga, si dos cosas se cruzan, queda la más importante.
//  - lo fijo nunca se saca (es parte del lugar, y muchas veces se choca)
//  - entre decorados: primero los faroles (tienen su luz), después lo construido
//    (más grande primero), después el resto. La vegetación se puede tocar entre sí
//    (un bosque), pero no meterse en una casa, un farol o una pieza.
//  - se mira también la altura: lo que pasa por arriba (un puente, una viga, un
//    cartel) no choca con lo de abajo.
const BLANDO = new Set(['tree', 'bush', 'flowers', 'pine', 'palm', 'cactus']);
const CONSTRUIDO = new Set(['building', 'house', 'cabin', 'galpon', 'spire']);
export function sinSolapes(root) {
  const C = 120, grid = new Map(), key = (i, j) => i * 73856093 ^ j * 19349663;
  const meter = (s) => {
    const i0 = Math.floor((s.x - s.R) / C), i1 = Math.floor((s.x + s.R) / C), j0 = Math.floor((s.z - s.R) / C), j1 = Math.floor((s.z + s.R) / C);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); }
  };
  const vecinos = (x, z, R, fn) => {
    const i0 = Math.floor((x - R) / C), i1 = Math.floor((x + R) / C), j0 = Math.floor((z - R) / C), j1 = Math.floor((z + R) / C);
    const vistos = new Set();
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const L = grid.get(key(i, j)); if (!L) continue;
      for (const s of L) { if (vistos.has(s)) continue; vistos.add(s); if (fn(s)) return true; }
    }
    return false;
  };
  // ¿el círculo (x, z, r) toca al sólido s? (s: caja girada o círculo)
  const toca = (x, z, r, s) => {
    if (s.caja) {
      const dx = x - s.x, dz = z - s.z, u = dx * s.ux + dz * s.uz, v = dx * s.vx + dz * s.vz;
      const qu = Math.max(-s.hu, Math.min(s.hu, u)), qv = Math.max(-s.hv, Math.min(s.hv, v));
      return (u - qu) ** 2 + (v - qv) ** 2 < r * r;
    }
    return (x - s.x) ** 2 + (z - s.z) ** 2 < (r + s.r) ** 2;
  };
  const enAltura = (a0, a1, s) => a1 > s.y0 + 2 && a0 < s.y1 - 2;
  const m4 = new THREE.Matrix4(), w = new THREE.Matrix4(), cero = new THREE.Matrix4().makeScale(0, 0, 0);
  root.updateMatrixWorld(true);
  // 1. lo fijo: cada instancia de lo que no es decorado, y las mallas sueltas chicas
  const decor = new Map();          // pie (compartido por las piezas de un tipo) -> { tipo, mallas, pie, xz }
  root.traverse((o) => {
    if (!o.isMesh || !o.visible || o.userData.vivo || o.userData.esSombra || o.userData.atajo) return;
    const m = o.material;
    if (!m || m.transparent || m.depthWrite === false || m.blending === THREE.AdditiveBlending) return;
    if (o.userData.decor) {
      const pie = o.userData.pie;
      if (!decor.has(pie)) decor.set(pie, { tipo: o.userData.decor, mallas: [], pie, xz: o.userData.pieXZ, y0: [], y1: [] });
      decor.get(pie).mallas.push(o);
      return;
    }
    const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox;
    const una = (e) => {
      const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
      const hu = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x)) * sx, hv = Math.max(Math.abs(bb.min.z), Math.abs(bb.max.z)) * sz;
      const H = (bb.max.y - bb.min.y) * sy;
      if (H < 6 || hu < 2 || hv < 2 || Math.max(hu, hv) > 700) return;     // (chato, un hilo, o algo enorme como un cerro)
      const ux = e[0] / sx, uz = e[2] / sx, vx = e[8] / sz, vz = e[10] / sz;
      const s = { caja: true, x: e[12], z: e[14], ux, uz, vx, vz, hu, hv, R: Math.hypot(hu, hv), y0: e[13] + bb.min.y * sy, y1: e[13] + bb.max.y * sy, fijo: true };
      meter(s);
    };
    if (o.isInstancedMesh) {
      for (let k = 0; k < o.count; k++) { o.getMatrixAt(k, m4); w.multiplyMatrices(o.matrixWorld, m4); una(w.elements); }
    } else {
      // (sólo las piezas ubicadas con su posición y escala: las mallas armadas
      // directo en el mundo son pisos, cintas e islas que siguen el terreno)
      const e = o.matrixWorld.elements;
      if (e[12] === 0 && e[13] === 0 && e[14] === 0 && e[0] === 1 && e[5] === 1 && e[10] === 1) return;
      const r = g.boundingSphere || (g.computeBoundingSphere(), g.boundingSphere);
      if (r.radius * o.matrixWorld.getMaxScaleOnAxis() > 700) return;      // (las mallas grandes de calles, paredes y terreno)
      una(e);
    }
  });
  // (la vía del tren es fija: ningún decorado se planta encima)
  for (const f of (pistaViva && pistaViva.mundo) || []) {
    if (f.t !== 'terraplen') continue;
    const dx = f.bx - f.ax, dz = f.by - f.ay, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
    meter({ caja: true, x: (f.ax + f.bx) / 2, z: (f.ay + f.by) / 2, ux, uz, vx: -uz, vz: ux, hu: L / 2, hv: f.w + 20, R: L / 2 + f.w, y0: -1e5, y1: 1e5 });
  }
  // 2. el decorado: cada cosa (todas sus piezas juntas), en orden de importancia
  const cosas = [];
  for (const D of decor.values()) {
    const n = D.xz.length / 2;
    for (let k = 0; k < n; k++) {
      let y0 = Infinity, y1 = -Infinity;
      for (const o of D.mallas) {
        o.getMatrixAt(k, m4); w.multiplyMatrices(o.matrixWorld, m4); const e = w.elements;
        const bb = o.geometry.boundingBox || (o.geometry.computeBoundingBox(), o.geometry.boundingBox), sy = Math.hypot(e[4], e[5], e[6]);
        if (sy < 1e-6) continue;                                            // (ya sacado)
        y0 = Math.min(y0, e[13] + bb.min.y * sy); y1 = Math.max(y1, e[13] + bb.max.y * sy);
      }
      if (!(y1 > y0)) continue;
      const bld = CONSTRUIDO.has(D.tipo), blando = BLANDO.has(D.tipo);
      // (el radio con el que choca: los edificios son cajas giradas, se cubren las
      // esquinas; la vegetación, sólo el centro de la copa)
      const r = D.pie[k * 2] * (D.tipo === 'building' ? 1.15 : bld ? 0.9 : blando ? 0.5 : 0.8);
      const prio = D.tipo === 'lamp' ? 3 : bld ? 2 : blando ? 0 : 1;
      cosas.push({ D, k, x: D.xz[k * 2], z: D.xz[k * 2 + 1], r, y0, y1, prio, blando, lamp: D.tipo === 'lamp' });
    }
  }
  cosas.sort((a, b) => b.prio - a.prio || b.r - a.r);
  let sacados = 0;
  for (const c of cosas) {
    const choca = vecinos(c.x, c.z, c.r + 2, (s) => {
      if (!enAltura(c.y0, c.y1, s)) return false;
      if (c.blando && s.blando) return false;                // (un bosque: las copas se tocan)
      return toca(c.x, c.z, c.r, s);
    });
    // (los faroles no se sacan: tienen su luz y su charco; los demás se corren a ellos)
    if (choca && !c.lamp) {
      for (const o of c.D.mallas) o.setMatrixAt(c.k, cero);
      for (const o of c.D.mallas) o.instanceMatrix.needsUpdate = true;
      sacados++;
      continue;
    }
    const s = { x: c.x, z: c.z, r: c.r, R: c.r, y0: c.y0, y1: c.y1, blando: c.blando };
    meter(s);
  }
  for (const D of decor.values()) for (const o of D.mallas) o.computeBoundingSphere();
  return sacados;
}

// Partir lo grande en parcelas: cada tipo de cosa (todos los pinos, todos los
// faroles) era una sola pieza que abarcaba el mapa entero, y por eso se dibujaba
// siempre entera. En parcelas, lo que queda fuera de la pantalla (o de la caja
// de sombras) se saltea.
const PARCELA = 2400;
export function trocear(root) {
  const grandes = [];
  root.traverse((o) => {
    if (!o.isInstancedMesh || o.count <= 40 || o.userData.vivo) return;   // (lo que se mueve no se parte)
    o.computeBoundingSphere();
    if (o.boundingSphere.radius > PARCELA) grandes.push(o);
  });
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  for (const o of grandes) {
    const grupos = new Map();
    for (let k = 0; k < o.count; k++) {
      o.getMatrixAt(k, m4);
      const e = m4.elements, key = Math.floor(e[12] / PARCELA) + ',' + Math.floor(e[14] / PARCELA);
      if (!grupos.has(key)) grupos.set(key, []);
      grupos.get(key).push(k);
    }
    const g = new THREE.Group();
    g.position.copy(o.position); g.quaternion.copy(o.quaternion); g.scale.copy(o.scale);
    for (const ids of grupos.values()) {
      const im = new THREE.InstancedMesh(o.geometry, o.material, ids.length);
      ids.forEach((k, j) => {
        o.getMatrixAt(k, m4); im.setMatrixAt(j, m4);
        if (o.instanceColor) { o.getColorAt(k, col); im.setColorAt(j, col); }
      });
      im.castShadow = o.castShadow; im.receiveShadow = o.receiveShadow; im.renderOrder = o.renderOrder;
      im.computeBoundingSphere();
      g.add(im);
    }
    o.parent.add(g); o.parent.remove(o);
    o.dispose();
  }
}
// El terreno también: un pedazo por parcela (comparten los vértices)
export function trocearTerreno() {
  const m = TER && TER.mesh;
  if (!m || !m.parent) return;
  const { nx, nz } = TER, g0 = m.geometry, pos = g0.attributes.position, C = 32;
  const g = new THREE.Group(), box = new THREE.Box3(), v = new THREE.Vector3();
  for (let j0 = 0; j0 < nz - 1; j0 += C) {
    for (let i0 = 0; i0 < nx - 1; i0 += C) {
      const j1 = Math.min(nz - 1, j0 + C), i1 = Math.min(nx - 1, i0 + C), idx = [];
      box.makeEmpty();
      for (let iz = j0; iz < j1; iz++) {
        for (let ix = i0; ix < i1; ix++) {
          const a = iz * nx + ix, b = a + 1, c = a + nx, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      for (let iz = j0; iz <= j1; iz++) for (let ix = i0; ix <= i1; ix++) box.expandByPoint(v.fromBufferAttribute(pos, iz * nx + ix));
      const gg = new THREE.BufferGeometry();
      for (const name in g0.attributes) gg.setAttribute(name, g0.attributes[name]);
      gg.setIndex(idx);
      gg.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      gg.boundingBox = box.clone();
      const mm = new THREE.Mesh(gg, m.material);
      mm.matrixAutoUpdate = false; mm.matrix.copy(m.matrix);
      mm.castShadow = m.castShadow; mm.receiveShadow = m.receiveShadow;
      g.add(mm);
    }
  }
  m.parent.add(g); m.parent.remove(m);
}
