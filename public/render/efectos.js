// Los efectos: chispas, agua, polvo, rayos, explosiones y partículas.

import * as THREE from '/vendor/three/three.module.js';
import { _S, pFire, pSmoke } from '../render3d.js';
import { TAU, azar, bas, clamp, ease, eul, lam, mesh } from './base.js';
import { _cLuz, luzFx } from './luces.js';
import { DEB_MAX, P_MAX, _dm, _dq, _ds, _dv, debMesh, tmpCol } from './objetos.js';
import { Pool } from './piso.js';
import { TER, hT } from './terreno.js';
import { glowTexture, gradTexture } from './texturas.js';

// meteoritos: los que se vieron caer (para saber cuándo revientan) y sus cráteres
export const bombasVistas = new Map(), crateres = [];
export function spawnHumoCrater(c) {
  if (!_S || !_S.parts || _S.parts.length >= 1400) return;
  const a = Math.random() * TAU, d = Math.random() * c.r * 0.5;
  _S.parts.push({ k: 'smoke', x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d, z: (c.z || 0) + 6, vx: Math.cos(a) * 12, vy: Math.sin(a) * 12, vz: 40 + Math.random() * 40, dragZ: 0.4, life: 1.6, max: 1.6, size: 12 + Math.random() * 8, grow: 30, drag: 1.2, dust: '#2c2622' });
}

// ------------------------------------------------------------------ explosiones y ondas en 3D
// Cada explosión (S.fx3d) es: un destello que ilumina alrededor, una bola de
// fuego que se infla, otra más grande naranja, humo oscuro que sube en bocanadas
// con luz y sombra, la onda expansiva (un aro en el piso y una pared de aire que
// se abre) y la mancha quemada que queda un rato en el piso.
let fxPools = null, flashLuces = [];
export function prepararFx() {
  const add = (o) => Object.assign({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }, o);
  const pared = gradTexture();
  fxPools = {
    // (fuego opaco, no aditivo: sobre un piso claro lo aditivo se lava a blanco)
    nucleo: Pool(() => { const m = mesh(['ico', 1, 2], bas({ color: 0xffe27a, transparent: true, depthWrite: false })); m.renderOrder = 2; return m; }),
    bola: Pool(() => { const m = mesh(['ico', 1, 2], bas({ color: 0xff7a1a, transparent: true, depthWrite: false })); m.renderOrder = 1; return m; }),
    humo: Pool(() => mesh(['ico', 1, 1], lam({ color: 0x4a4440, transparent: true, depthWrite: false }))),
    aro: Pool(() => mesh(['ring', 0.8, 1, 64], bas(add({ color: 0xffd9a0, side: THREE.DoubleSide }))), false, 'plano'),
    pared: Pool(() => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 48, 1, true), bas(add({ color: 0xfff0d0, map: pared, side: THREE.DoubleSide })));
      return m;
    }),
    quemado: Pool(() => mesh(['circ', 1, 28], bas({ color: 0x14100e, transparent: true, depthWrite: false, map: glowTexture() })), false, 'plano'),
    // para los poderes: luz que brilla (bolas, chispas), columnas de luz, marcas
    // brillantes en el piso y gotas/vapor con volumen
    brillo: Pool(() => mesh(['ico', 1, 2], bas(add({ color: 0xffffff })))),
    haz: Pool(() => new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32, 1, true), bas(add({ color: 0xffffff, map: pared, side: THREE.DoubleSide })))),
    marca: Pool(() => mesh(['circ', 1, 28], bas(add({ color: 0xffffff, map: glowTexture() }))), false, 'plano'),
    anillo: Pool(() => mesh(['ring', 0.86, 1, 48], bas(add({ color: 0xffffff, side: THREE.DoubleSide }))), false, 'plano'),
    gota: Pool(() => mesh(['ico', 1, 1], lam({ color: 0xffffff, transparent: true, depthWrite: false }))),
    // chispas alargadas (se estiran en la dirección en que vuelan), astillas
    // que giran, y tramos de rayo
    raya: Pool(() => mesh(['box', 1, 1, 1], bas(add({ color: 0xffffff })))),
    astilla: Pool(() => mesh(['tetra', 1], lam({ color: 0x3a3430, flatShading: true }))),
    rayo: Pool(() => mesh(['box', 1, 1, 1], bas(add({ color: 0xffffff })))),
  };
  // (las luces de las explosiones van por luzNoche, sin focos de Three)
}
let nLuz = 0;
function fxLuz(x, y, z, int, color) {
  if (luzFx.length >= 10) return;
  _cLuz.setHex(color);
  const k = int * 0.32;
  luzFx.push({ x, y, z, r: 650, c: [_cLuz.r * k, _cLuz.g * k, _cLuz.b * k] });
}
const FX_COL = {
  turbo: 0xff8a1a, missile: 0xff4a3a, mine: 0xff3a3a, oil: 0xffb347, shield: 0x5fe8ff, barrier: 0xff4d4d,
  smoke: 0xc8c8d0, chain: 0xd6dde6, magnet: 0xb98cff, bumper: 0xff5ca7, hielo: 0x9adcff, grapple: 0xffd34d, anti: 0x9a5cf6,
  pick: 0xffd34d, apick: 0xb98cff, block: 0x7ff3ff, boing: 0xff5ca7,
};
// ---- teletransporte (intercambio): columna de luz que baja, anillos que giran
// y se cierran, chispas que suben, una marca en el piso y un arco de luz que
// une los dos lugares
function fxTele(e, t, g, time) {
  const C1 = 0xb98cff, C2 = 0x3ff0ff;
  if (t < 0.35) fxLuz(e.x, g + 80, e.y, 7 * (1 - t / 0.35), C1);
  if (t < 0.7) {
    const k = t / 0.7, h = 340;
    const o = fxPools.haz.get();
    o.position.set(e.x, g + h / 2, e.y);
    o.scale.set(38 * (1 - ease(k)) + 4, h, 38 * (1 - ease(k)) + 4);
    o.material.color.setHex(k < 0.3 ? 0xffffff : C1); o.material.opacity = 0.9 * (1 - k);
    const n = fxPools.haz.get();
    n.position.set(e.x, g + 70, e.y); n.scale.set(60 * (1 - k) + 8, 140, 60 * (1 - k) + 8);
    n.material.color.setHex(C2); n.material.opacity = 0.5 * (1 - k);
  }
  // motas que se arremolinan hacia el centro y rayitos que saltan al piso
  fxEspiral(e, t, g, 26, C1, { dur: 0.75, r: 75, alto: 200, cierra: true, giro: 12, tam: 5 });
  if (t < 0.35) for (let j = 0; j < 3; j++) {
    const an = e.seed + j * 2.1 + Math.floor(t * 20);
    fxRayo(e.x, g + 120, e.y, e.x + Math.cos(an) * 60, g + 2, e.y + Math.sin(an) * 60, j % 2 ? C1 : C2, e.seed + j, t, 2.2);
  }
  // núcleo que se encoge (se va) y brilla
  if (t < 0.4) {
    const k = t / 0.4, o = fxPools.brillo.get();
    o.position.set(e.x, g + 26, e.y); o.scale.setScalar(34 * (1 - k) + 2);
    o.material.color.setHex(0xffffff); o.material.opacity = 1 - k;
  }
  // el arco de luz entre los dos lugares (sólo lo dibuja uno de los dos)
  if (e.x2 != null && t < 0.6) {
    const k = t / 0.6, N = 22, g2 = hT(e.x2, e.y2), D = Math.hypot(e.x2 - e.x, e.y2 - e.y);
    for (let j = 0; j <= N; j++) {
      const u = j / N, o = fxPools.brillo.get();
      const ar = Math.sin(u * Math.PI) * Math.min(260, 40 + D * 0.35);
      o.position.set(e.x + (e.x2 - e.x) * u, g + (g2 - g) * u + 26 + ar, e.y + (e.y2 - e.y) * u);
      const pulso = 0.5 + 0.5 * Math.sin(u * 18 - time * 30);
      o.scale.setScalar((5 + 4 * pulso) * (1 - k * 0.7));
      o.material.color.setHex(pulso > 0.6 ? 0xffffff : (j % 2 ? C1 : C2)); o.material.opacity = 0.9 * (1 - k);
    }
  }
}
// ---- usar un poder (o agarrar una caja, o parar algo con el escudo): un
// estallido de luz del color del poder, un aro que se abre y una marca
function fxChispa(e, t, g, time) {
  const C = FX_COL[e.k2] || 0xffffff, big = e.big ? 1.4 : 1;
  if (t < 0.25) fxLuz(e.x, g + 60, e.y, 4 * big * (1 - t / 0.25), C);
  if (t < 0.22) {
    const k = t / 0.22, o = fxPools.brillo.get();
    o.position.set(e.x, g + 22, e.y); o.scale.setScalar(36 * big * (0.4 + 0.6 * ease(k)));
    o.material.color.setHex(k < 0.4 ? 0xffffff : C); o.material.opacity = 0.9 * (1 - k);
  }
  fxChispas(e, t, g, Math.round(18 * big), C, { vida: 0.55, vel: 380 * big, sube: 0.9, h: 22 });
  fxEspiral(e, t, g, 12, C, { dur: 0.6, r: 40 * big, alto: 90, giro: 10, tam: 3.5 });
  if (e.big) fxAstillas(e, t, g, 8, 0xc89a3a, { vel: 220, vida: 1.1, tam: 6 });
}
// ---- un chorro de agua (o lava) al caer: columna de gotas con volumen y aro
function fxAgua(e, t, g, time) {
  const lava = e.k2 === 'lava', C = lava ? 0xff8a2a : 0xd8f2ff;
  if (lava && t < 0.4) fxLuz(e.x, g + 50, e.y, 5 * (1 - t / 0.4), 0xff7a1a);
  if (t < 1.1) {
    const k = t / 1.1;
    for (let j = 0; j < 10; j++) {
      const an = e.seed + j * 0.63, sp = 50 + (j % 4) * 28, vz = 520 + (j % 3) * 160;
      const z = vz * t - 0.5 * 1500 * t * t;
      if (z < -10) continue;
      const o = lava ? fxPools.brillo.get() : fxPools.gota.get();
      o.position.set(e.x + Math.cos(an) * sp * t, g + Math.max(4, z), e.y + Math.sin(an) * sp * t);
      o.scale.setScalar((9 + (j % 3) * 4) * (1 - k * 0.5));
      o.material.color.setHex(C); o.material.opacity = 0.9 * (1 - k * k);
    }
  }
  // la corona: gotas chicas que salen bajas en redondo y caen
  if (t < 0.7) {
    const k = t / 0.7;
    for (let j = 0; j < 16; j++) {
      const an = e.seed + j * (TAU / 16), sp = 150 + 40 * azar(e.seed, j, 9), z = 220 * t - 0.5 * 1300 * t * t;
      if (z < -4) continue;
      const o = lava ? fxPools.brillo.get() : fxPools.gota.get();
      o.position.set(e.x + Math.cos(an) * (16 + sp * t), g + 3 + Math.max(0, z), e.y + Math.sin(an) * (16 + sp * t));
      o.scale.setScalar(5 * (1 - k * 0.6));
      o.material.color.setHex(lava ? 0xffb03a : 0xffffff); o.material.opacity = 0.9 * (1 - k);
    }
  }
}
// ---- vapor del géiser y columna de fuego de la lava: bocanadas que suben
function fxColumna(e, t, g, time) {
  const fuego = e.k2 === 'fuego', dur = fuego ? 1.4 : 1.8;
  if (t >= dur) return;
  const k = t / dur;
  if (fuego) fxLuz(e.x, g + 90, e.y, 6 * (1 - k), 0xff6a1a);
  for (let j = 0; j < 9; j++) {
    const kk = (k * 1.6 + j / 9) % 1, an = e.seed + j * 2.4;
    const o = fuego ? fxPools.brillo.get() : fxPools.gota.get();
    o.position.set(e.x + Math.cos(an) * 18 * kk, g + 10 + kk * (fuego ? 220 : 300), e.y + Math.sin(an) * 18 * kk);
    o.scale.setScalar((fuego ? 26 : 30) * (0.5 + kk) * (1 - k * 0.3));
    if (fuego) o.material.color.setHSL(0.12 - 0.1 * kk, 1, 0.6 - 0.25 * kk);
    else o.material.color.setHex(0xf4f8fb);
    o.material.opacity = (fuego ? 0.9 : 0.7) * (1 - kk) * (1 - k * k);
  }
}
// ---- polvo al aterrizar o al chocar: bocanadas bajas que se abren en redondo
function fxPolvo(e, t, g, time) {
  if (t >= 0.9) return;
  const k = t / 0.9, n = e.big ? 10 : 7;
  for (let j = 0; j < n; j++) {
    const an = e.seed + (j / n) * TAU, r = 14 + 70 * ease(k) * (e.big ? 1.4 : 1);
    const o = fxPools.humo.get();
    o.position.set(e.x + Math.cos(an) * r, g + 6 + 14 * k, e.y + Math.sin(an) * r);
    o.scale.setScalar((10 + 16 * ease(k)) * (e.big ? 1.3 : 1));
    o.material.color.setHex(e.c || 0xb8a888); o.material.opacity = 0.65 * (1 - k);
    o.rotation.set(an, k, 0);
  }
}
const _X1 = new THREE.Vector3(1, 0, 0), _vFx = new THREE.Vector3();
// chispas: salen disparadas, caen con gravedad y se estiran según su velocidad;
// del blanco pasan al color y se apagan
function fxChispas(e, t, g, n, C, o) {
  const vida = o.vida || 0.6, vel = o.vel || 420, sube = o.sube == null ? 0.6 : o.sube, grav = o.grav == null ? 900 : o.grav;
  for (let j = 0; j < n; j++) {
    const v0 = azar(e.seed, j, 1), tv = vida * (0.55 + 0.45 * v0);
    if (t >= tv) continue;
    const an = e.seed * 3 + j * 2.399 + azar(e.seed, j, 2) * 0.6, sp = vel * (0.45 + 0.55 * azar(e.seed, j, 3));
    const vy = sp * sube * (0.3 + azar(e.seed, j, 4)), dr = Math.exp(-2.2 * t);
    const vh = sp * dr, x = e.x + Math.cos(an) * sp * (1 - dr) / 2.2, z = e.y + Math.sin(an) * sp * (1 - dr) / 2.2;
    const y = g + (o.h || 14) + vy * t - 0.5 * grav * t * t;
    if (y < g + 1) continue;
    _vFx.set(Math.cos(an) * vh, vy - grav * t, Math.sin(an) * vh);
    const rapidez = _vFx.length();
    const p = fxPools.raya.get(), k = t / tv;
    p.position.set(x, y, z);
    p.quaternion.setFromUnitVectors(_X1, _vFx.multiplyScalar(1 / Math.max(rapidez, 1)));
    const ancho = (o.ancho || 2.4) * (1 - k * 0.5);
    p.scale.set(Math.max(ancho * 2, rapidez * 0.045), ancho, ancho);
    p.material.color.setHex(k < 0.25 ? 0xffffff : C); p.material.opacity = 1 - k * k;
  }
}
// astillas: pedazos que vuelan girando, rebotan una vez y quedan un rato
function fxAstillas(e, t, g, n, C, o) {
  const vel = o.vel || 300, vida = o.vida || 1.6;
  if (t >= vida) return;
  for (let j = 0; j < n; j++) {
    const an = e.seed * 5 + j * 2.399, sp = vel * (0.4 + 0.6 * azar(e.seed, j, 5));
    const vy = 260 + 320 * azar(e.seed, j, 6), G = 1400, tAire = 2 * vy / G;
    let x, y, z, tt = Math.min(t, tAire);
    x = e.x + Math.cos(an) * sp * tt; z = e.y + Math.sin(an) * sp * tt;
    y = g + 6 + vy * tt - 0.5 * G * tt * tt;
    if (t > tAire) {     // el rebote, más chico
      const t2 = Math.min(t - tAire, tAire * 0.35);
      x += Math.cos(an) * sp * 0.4 * t2; z += Math.sin(an) * sp * 0.4 * t2;
      y = g + 4 + vy * 0.35 * t2 - 0.5 * G * t2 * t2;
    }
    const a = fxPools.astilla.get(), giro = t < tAire * 1.35 ? t : tAire * 1.35;
    a.position.set(x, Math.max(g + 3, y), z);
    a.rotation.set(giro * (6 + j), giro * (4 + j * 0.7), j);
    a.scale.setScalar((o.tam || 7) * (0.5 + azar(e.seed, j, 7)) * (t > vida - 0.3 ? (vida - t) / 0.3 : 1));
    a.material.color.setHex(C);
  }
}
// un rayo quebrado entre dos puntos (cambia de forma cada pocos cuadros)
function fxRayo(x1, y1, z1, x2, y2, z2, C, seed, tiempo, grosor) {
  const N = 7, sem = seed + Math.floor(tiempo * 24);
  let px = x1, py = y1, pz = z1;
  const L = Math.hypot(x2 - x1, y2 - y1, z2 - z1), amp = L * 0.12;
  for (let j = 1; j <= N; j++) {
    const u = j / N, f = j === N ? 0 : 1;
    const nx = x1 + (x2 - x1) * u + (azar(sem, j, 1) - 0.5) * amp * f;
    const ny = y1 + (y2 - y1) * u + (azar(sem, j, 2) - 0.5) * amp * f;
    const nz = z1 + (z2 - z1) * u + (azar(sem, j, 3) - 0.5) * amp * f;
    _vFx.set(nx - px, ny - py, nz - pz);
    const l = _vFx.length();
    const r = fxPools.rayo.get();
    r.position.set((px + nx) / 2, (py + ny) / 2, (pz + nz) / 2);
    r.quaternion.setFromUnitVectors(_X1, _vFx.multiplyScalar(1 / Math.max(l, 0.01)));
    r.scale.set(l, grosor, grosor);
    r.material.color.setHex(j % 2 ? 0xffffff : C); r.material.opacity = 0.95;
    px = nx; py = ny; pz = nz;
  }
}
// motas que giran en espiral (suben o bajan)
function fxEspiral(e, t, g, n, C, o) {
  const dur = o.dur || 0.8;
  if (t >= dur) return;
  const k = t / dur;
  for (let j = 0; j < n; j++) {
    const u = j / n, an = u * TAU * 2 + t * (o.giro || 9) + e.seed;
    const r = (o.r || 50) * (o.cierra ? 1 - ease(k) * 0.85 : 0.3 + 0.7 * ease(k)) * (0.7 + 0.3 * Math.sin(j * 1.7));
    const y = g + 6 + (o.alto || 160) * ((u + k * 1.2) % 1);
    const b = fxPools.brillo.get();
    b.position.set(e.x + Math.cos(an) * r, y, e.y + Math.sin(an) * r);
    b.scale.setScalar((o.tam || 4) * (1 - k * 0.6) * (0.6 + 0.4 * Math.sin(j * 2.3 + t * 20)));
    b.material.color.setHex(j % 3 ? C : 0xffffff); b.material.opacity = 0.95 * (1 - k * k);
  }
}
export function updateFx3d(S, time) {
  if (!fxPools) return;
  for (const k in fxPools) fxPools[k].begin();
  const L = S.fx3d || [];
  nLuz = 0; luzFx.length = 0;
  for (let i = L.length - 1; i >= 0; i--) {
    const e = L[i], t = e.t, R = e.big ? 85 : 52, g = hT(e.x, e.y) + (e.z || 0);
    if (e.k === 'tele') { fxTele(e, t, g, time); continue; }
    if (e.k === 'chispa') { fxChispa(e, t, g, time); continue; }
    if (e.k === 'agua') { fxAgua(e, t, g, time); continue; }
    if (e.k === 'columna') { fxColumna(e, t, g, time); continue; }
    if (e.k === 'polvo') { fxPolvo(e, t, g, time); continue; }
    // el destello: ilumina el piso, los autos y las casas de alrededor
    if (t < 0.3) fxLuz(e.x, g + 60, e.y, (e.big ? 9 : 5) * (1 - t / 0.3), 0xffb060);
    if (t < 0.32) {
      const k = t / 0.32, o = fxPools.nucleo.get();
      o.position.set(e.x, g + R * 0.45, e.y);
      o.scale.setScalar(R * (0.35 + 0.75 * ease(k)));
      o.material.opacity = 1 - k * k;
      o.material.color.setHSL(0.14 - 0.06 * k, 1, 0.7 - 0.15 * k);
      o.rotation.set(time * 3, time * 2, 0);
    }
    if (t < 0.55) {
      const k = t / 0.55, o = fxPools.bola.get();
      o.position.set(e.x, g + R * 0.5 + k * R * 0.5, e.y);
      o.scale.setScalar(R * (0.5 + 0.9 * ease(k)));
      o.material.opacity = 0.85 * (1 - k);
      o.material.color.setHSL(0.07 - 0.05 * k, 1, 0.55 - 0.15 * k);
      o.rotation.set(-time * 2, time, 0);
    }
    // humo: bocanadas que suben y se abren (con luz del sol: tienen volumen)
    const nh = e.big ? 5 : 3;
    if (t > 0.08 && t < 2.4) {
      const k = (t - 0.08) / 2.32;
      for (let j = 0; j < nh; j++) {
        const o = fxPools.humo.get(), an = e.seed + j * 2.1, rr = R * (0.25 + 0.5 * ease(Math.min(1, k * 2))) * (j ? 1 : 0.2);
        o.position.set(e.x + Math.cos(an) * rr, g + R * 0.6 + k * (e.big ? 260 : 170) * (0.8 + 0.1 * j), e.y + Math.sin(an) * rr);
        o.scale.setScalar(R * (0.4 + 0.9 * ease(k)) * (1 - 0.12 * j));
        o.material.opacity = 0.75 * (1 - k) * Math.min(1, (t - 0.08) * 8);
        o.material.color.setHex(0x4a4440);
        o.rotation.set(an, k * 2 + an, 0);
      }
    }
    // chispas y pedazos que vuelan (en lugar de la onda de aro)
    fxChispas(e, t, g, e.big ? 30 : 18, 0xff8a2a, { vida: 0.8, vel: e.big ? 620 : 460, sube: 0.8, h: R * 0.4, ancho: 3 });
    fxAstillas(e, t, g, e.big ? 12 : 7, 0x2a2420, { vel: e.big ? 330 : 240, vida: 2.2, tam: e.big ? 9 : 7 });
    // la tierra quemada: manchas irregulares, no un círculo
    if (t < 7) {
      const op = 0.6 * (t < 0.2 ? t / 0.2 : 1 - Math.max(0, t - 4) / 3);
      for (let j = 0; j < 5; j++) {
        const an = e.seed * 7 + j * 2.4, d = j ? R * (0.35 + 0.4 * azar(e.seed, j, 11)) : 0;
        const o = fxPools.quemado.get(), rr = R * (j ? 0.45 + 0.35 * azar(e.seed, j, 12) : 0.9);
        o.position.set(e.x + Math.cos(an) * d, g + 2.4 + j * 0.15, e.y + Math.sin(an) * d);
        o.scale.set(rr * (1 + 0.5 * azar(e.seed, j, 13)), 1, rr);
        o.rotation.set(0, an, 0);
        o.material.opacity = op;
      }
    }
  }
  for (const k in fxPools) fxPools[k].end();
  if (TER) for (const k of ['quemado', 'marca', 'anillo', 'aro']) if (fxPools[k]) fxPools[k].alTerreno();
}

export function updateParticles(S) {
  const sets = [
    { p: pFire, n: 0, kinds: { fire: 1, spark: 1, ring: 1 } },
    { p: pSmoke, n: 0, kinds: { smoke: 1, confetti: 1 } },
  ];
  for (const s of sets) { s.pos = s.p.geometry.attributes.position.array; s.col = s.p.geometry.attributes.pcolor.array; s.sz = s.p.geometry.attributes.psize.array; s.al = s.p.geometry.attributes.palpha.array; }
  // los escombros son pedazos de verdad: cubitos que vuelan, giran y rebotan
  let nd = 0;
  for (const q of S.parts) {
    if (q.k !== 'debris' || nd >= DEB_MAX) continue;
    const a = clamp(q.life / q.max, 0, 1), s = q.size * 1.4 * Math.min(1, a * 3);
    _dq.setFromEuler(eul.set(q.rot || 0, (q.rot || 0) * 0.7, (q.rot || 0) * 0.4));
    _dv.set(q.x, (q.z != null ? q.z : 10) + s / 2 + hT(q.x, q.y), q.y);
    _ds.set(s, s * 0.7, s);
    _dm.compose(_dv, _dq, _ds);
    debMesh.setMatrixAt(nd, _dm);
    tmpCol.set(q.color && q.color.hex ? q.color.hex : q.color || '#4a4048');
    if (q.k2 === 'brasa') tmpCol.set('#3a2a24');
    debMesh.setColorAt(nd, tmpCol);
    nd++;
  }
  debMesh.count = nd;
  debMesh.instanceMatrix.needsUpdate = true;
  if (debMesh.instanceColor) debMesh.instanceColor.needsUpdate = true;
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
    if (q.z != null) h = q.z;
    set.pos[i * 3] = q.x; set.pos[i * 3 + 1] = h + hT(q.x, q.y); set.pos[i * 3 + 2] = q.y;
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
