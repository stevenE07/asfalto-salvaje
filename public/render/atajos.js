// Cómo se ven los atajos (rampas en la banquina, caminos de tierra) y los
// puentes que pasan por encima de la pista.

import { CURB, RAMP_H, ROAD, WALL, pointAt, smooth01, spanAt } from '/shared/tracks.js';
import Tracks from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import { Solid, clamp, flatGeometry, inst, lam, pushQuad, ribbon, tp } from './base.js';
import { Y_GROUND } from './piso.js';

// ---- el puente donde la pista pasa por arriba de sí misma: costados que bajan
// hasta el piso (un terraplén) salvo justo encima de la otra calle, donde queda
// sólo el espesor del tablero, y pilares a los costados de la calle de abajo.
// El puente sobre la pista, desde esta altura, no tiene baranda (igual que en la
// simulación): el borde del tablero queda abierto y rayado
const PUENTE_ABIERTO = 20;
export const puenteAbierto = (T, i) => !!T.elev && T.elev[i] > PUENTE_ABIERTO && T.elev[(i + 1) % T.N] > PUENTE_ABIERTO;
function bordePuente(T, root) {
  for (const sg of [-1, 1]) {
    const a = sg > 0 ? WALL - 4 : -(WALL + 10), b = sg > 0 ? WALL + 10 : -(WALL - 4);
    root.add(ribbon(T, a, b, 1.7, '#f2c230', (i) => puenteAbierto(T, i) && Math.floor(i / 2) % 2 === 0));
    root.add(ribbon(T, a, b, 1.7, '#1c1c20', (i) => puenteAbierto(T, i) && Math.floor(i / 2) % 2 === 1));
  }
}
// ---- atajos (los busca solos tracks.js, buildAtajos): el hueco en la baranda con
// sus carteles, la rampa (en el salto) o el camino de tierra con sus postes. El
// terreno se hunde debajo del vuelo y se empareja en el camino (atajoSuelo), y
// lo que haya quedado en el medio se saca (despejarAtajos).
const ATAJO_TIERRA = { valle: '#8a6a44', duna: '#b48c5c', hielo: '#d9e2e8', lago: '#c9d3da', neon: '#6c6874', hardcore: '#5a463c' };
export const atajosDe = (T) => (T.feats || []).filter((f) => f.t === 'atajo');
export function atajoHueco(T, s, sg) {
  for (const f of T._atajos || []) {
    if (f.sg === sg && spanAt(T, s, f) >= 0) return true;
    if (f.modo === 'camino' && f.sgB === sg && spanAt(T, s, { s0: f.s0B, len: f.len }) >= 0) return true;
  }
  return false;
}
export function atajoSuelo(T, x, z, h, dm) {
  const TR = Tracks;
  for (const f of T._atajos) {
    const dx = f.px - f.lx, dy = f.py - f.ly, D = Math.hypot(dx, dy), ux = dx / D, uy = dy / D;
    const rx = x - f.lx, rz = z - f.ly, u = rx * ux + rz * uy, w = Math.abs(-rx * uy + rz * ux);
    if (u < -80 || u > D + 80) continue;
    if (f.modo === 'camino') {
      const W2 = TR.CAMINO_W + 150;
      if (w > W2 || dm < WALL + 10) continue;
      const k = smooth01((W2 - w) / 150) * smooth01((dm - WALL - 10) / 60);
      h += (f.hi + (f.hj - f.hi) * clamp(u / D, 0, 1) - 1 - h) * k;
    } else {
      if (w > 320) continue;
      // (debajo del vuelo a la velocidad justa, con margen para el que va más bajo)
      const yT = f.hi + TR.atajoZ(f, clamp(u, 0, D) / TR.ATAJO_V) - 120;
      const k = smooth01((320 - w) / 130) * smooth01((dm - WALL - 40) / 120);
      if (h > yT) h -= (h - yT) * k;
    }
  }
  return h;
}
export function buildAtajosVista(T, root) {
  const lista = T._atajos;
  if (!lista.length) return;
  const TR = Tracks, S = Solid(), cajas = [];
  const keyAt = (s) => (T.biome ? TR.biomeAt(T, s) : T.themeKey);
  // cartel amarillo con una flecha negra que apunta para el hueco
  const cartel = (s, lat, sg) => {
    const p = pointAt(T, s), x = p.x + p.nx * lat, z = p.y + p.ny * lat, ry = -Math.atan2(p.uy, p.ux);
    cajas.push({ x, y: 34, z, sx: 6, sy: 68, sz: 6, c: 0x5a5e66 });
    cajas.push({ x, y: 72, z, ry, sx: 6, sy: 34, sz: 58, c: 0xf2c230 });
    const fx = x - p.ux * 3.4, fz = z - p.uy * 3.4, nx = p.nx * sg, nz = p.ny * sg;
    for (const o of [-14, 2]) {
      S.tri([fx + nx * (o + 16), 72, fz + nz * (o + 16)], [fx + nx * o, 84, fz + nz * o], [fx + nx * o, 60, fz + nz * o], '#17181c');
      S.tri([fx + nx * (o + 16), 72, fz + nz * (o + 16)], [fx + nx * o, 60, fz + nz * o], [fx + nx * o, 84, fz + nz * o], '#17181c');
    }
  };
  for (const f of lista) {
    const sg = f.sg, a = ROAD + CURB;
    if (f.modo === 'salto') {
      // la rampa: de la banquina sube hasta el labio, que da al vacío
      const n = Math.ceil((f.len - 20) / 30);
      for (let k = 0; k < n; k++) {
        const s0 = f.s0 + 10 + ((f.len - 20) * k) / n, s1 = f.s0 + 10 + ((f.len - 20) * (k + 1)) / n;
        S.quad(tp(T, s0, sg * a, 0.8), tp(T, s0, sg * (WALL - 16), Tracks.ATAJO_RAMPA * 0.86), tp(T, s1, sg * (WALL - 16), Tracks.ATAJO_RAMPA * 0.86), tp(T, s1, sg * a, 0.8), k % 2 ? '#74747c' : '#7e7e86');
        S.quad(tp(T, s0, sg * (WALL - 16), RAMP_H * 0.86), tp(T, s0, sg * WALL, RAMP_H), tp(T, s1, sg * WALL, RAMP_H), tp(T, s1, sg * (WALL - 16), RAMP_H * 0.86), k % 2 ? '#f2c230' : '#1c1c20');
        S.quad(tp(T, s0, sg * WALL, RAMP_H), tp(T, s0, sg * WALL, -150), tp(T, s1, sg * WALL, -150), tp(T, s1, sg * WALL, RAMP_H), '#55555c');
      }
      for (const s of [f.s0 + 10, f.s0 + f.len - 10]) {
        S.quad(tp(T, s, sg * a, 0), tp(T, s, sg * WALL, 0), tp(T, s, sg * WALL, RAMP_H), tp(T, s, sg * a, 0.8), '#5e5e66');
        S.quad(tp(T, s, sg * WALL, 0), tp(T, s, sg * WALL, -150), tp(T, s, sg * WALL, RAMP_H), tp(T, s, sg * WALL, RAMP_H), '#55555c');
      }
      cartel(f.s0 - 30, sg * (WALL + 12), sg);
      cartel(f.s0 + f.len + 30, sg * (WALL + 12), sg);
    } else {
      // el camino de tierra, con dos huellas y postes a los costados
      const tierra = ATAJO_TIERRA[keyAt(f.s0)] || ATAJO_TIERRA.valle;
      const dx = f.px - f.lx, dy = f.py - f.ly, D = Math.hypot(dx, dy), ux = dx / D, uy = dy / D, qx = -uy, qy = ux;
      const capas = [[-TR.CAMINO_W, TR.CAMINO_W, 1.2, tierra], [-62, -40, 1.5, null], [40, 62, 1.5, null]];
      // (las bocas: un poco de tierra también sobre la banquina, hasta el asfalto)
      const u0 = -(WALL - a) - 10, u1 = D + (WALL - a) + 10;
      for (const [w0, w1, h, col] of capas) {
        const pos = [], idx = [];
        const n = Math.ceil((u1 - u0) / 30);
        for (let k = 0; k < n; k++) {
          const ua = u0 + ((u1 - u0) * k) / n, ub = u0 + ((u1 - u0) * (k + 1)) / n;
          const P = (u, w) => [f.lx + ux * u + qx * w, f.ly + uy * u + qy * w];
          pushQuad(pos, idx, h, P(ua, w0), P(ua, w1), P(ub, w1), P(ub, w0));
        }
        const c = new THREE.Color(col || tierra);
        if (!col) c.multiplyScalar(0.78);
        const m = new THREE.Mesh(flatGeometry(pos, idx), lam({ color: c, polygonOffset: true, polygonOffsetFactor: -Math.min(6, h + 2), polygonOffsetUnits: -Math.round((h + 2) * 6) }));
        m.matrixAutoUpdate = false; m.userData.atajo = true;
        root.add(m);
      }
      const nieve = /hielo|lago/.test(keyAt(f.s0));
      for (let u = 60; u < D - 40; u += 90) {
        for (const w of [-(TR.CAMINO_W + 8), TR.CAMINO_W + 8]) {
          const x = f.lx + ux * u + qx * w, z = f.ly + uy * u + qy * w;
          cajas.push({ x, y: 13, z, sx: 6, sy: 26, sz: 6, c: nieve ? 0xff7a1a : 0x7a5a3a });
          if (!nieve) cajas.push({ x, y: 27, z, sx: 6.6, sy: 4, sz: 6.6, c: 0xf2f2ea });
        }
      }
      cartel(f.s0 - 30, sg * (WALL + 12), sg);
      cartel(f.s0 + f.len + 30, sg * (WALL + 12), sg);
    }
  }
  const sol = S.build(); sol.userData.atajo = true;
  root.add(sol);
  const im = inst(['box', 1, 1, 1], cajas); im.userData.atajo = true;
  root.add(im);
}
// Lo que haya quedado en el camino de un atajo (árboles, casas, rocas del relleno o
// del mundo) se saca; lo que está al lado de la calle (paredes, faroles) se queda
export function despejarAtajos(T, root) {
  const lista = T._atajos;
  if (!lista.length) return;
  const TR = Tracks;
  const segs = lista.map((f) => { const dx = f.px - f.lx, dy = f.py - f.ly, D = Math.hypot(dx, dy); return { f, D, ux: dx / D, uy: dy / D, W: f.modo === 'camino' ? TR.CAMINO_W + 40 : 190 }; });
  const enMedio = (x, z) => {
    for (const g of segs) {
      const rx = x - g.f.lx, rz = z - g.f.ly, u = rx * g.ux + rz * g.uy;
      if (u < -30 || u > g.D + 30) continue;
      if (Math.abs(-rx * g.uy + rz * g.ux) < g.W) return true;
    }
    return false;
  };
  const lejosCalle = (x, z) => { for (let i = 0; i < T.N; i += 2) if ((T.xs[i] - x) ** 2 + (T.ys[i] - z) ** 2 < (WALL + 25) ** 2) return false; return true; };
  const m4 = new THREE.Matrix4(), w = new THREE.Matrix4(), cero = new THREE.Matrix4().makeScale(0, 0, 0);
  root.updateMatrixWorld(true);
  const vp = new THREE.Vector3();
  root.traverse((o) => {
    if (o.userData.atajo) return;
    // una pieza suelta (un farol, un banco, un cartel) ubicada con su posición
    if (!o.isInstancedMesh) {
      if ((o.isMesh || o.isGroup) && o.parent && (o.position.x !== 0 || o.position.z !== 0)) {
        o.getWorldPosition(vp);
        if (enMedio(vp.x, vp.z) && lejosCalle(vp.x, vp.z)) o.visible = false;
      }
      return;
    }
    let tocado = false;
    for (let k = 0; k < o.count; k++) {
      o.getMatrixAt(k, m4); w.multiplyMatrices(o.matrixWorld, m4);
      const e = w.elements;
      if (!enMedio(e[12], e[14]) || !lejosCalle(e[12], e[14])) continue;
      o.setMatrixAt(k, cero); tocado = true;
    }
    if (tocado) { o.instanceMatrix.needsUpdate = true; o.computeBoundingSphere(); }
  });
}
export function buildOverpass(T, root, th) {
  bordePuente(T, root);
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
