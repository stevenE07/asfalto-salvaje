// La zona de eliminación (el círculo) y el encuadre de la cámara.

import { VIEW_R } from '/shared/common.js';
import * as THREE from '/vendor/three/three.module.js';
import { camera, safeRing, zoneGroup } from '../render3d.js';
import { TAU, TILT, bas, pv } from './base.js';
import { ZONA_C, ZONA_P } from './luces.js';
import { hT } from './terreno.js';
import { cortinaTex } from './texturas.js';

// ------------------------------------------------------------------ zona de eliminación
// La zona viva es un círculo: afuera se oscurece todo y el borde se marca en rojo.
export function makeZone() {
  // (el borde y lo de afuera oscuro los pinta el sombreador de cada material
  // —ZONA_P / ZONA_C—: así se apoyan en todo lo que toquen. Acá queda la cortina)
  const g = new THREE.Group();
  // la cortina: una pared baja de luz sobre el borde, apoyada en el terreno. Es
  // luz: no tira sombra ni la recibe
  const NZ = 128, pos = new Float32Array((NZ + 1) * 2 * 3), uv = new Float32Array((NZ + 1) * 2 * 2), idx = [];
  for (let k = 0; k <= NZ; k++) {
    uv.set([k / NZ * 24, 0, k / NZ * 24, 1], k * 4);
    if (k < NZ) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const gPared = new THREE.BufferGeometry();
  gPared.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  gPared.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  gPared.setIndex(idx);
  const pared = new THREE.Mesh(gPared, bas({ color: 0xff3c3c, map: cortinaTex(), transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  pared.frustumCulled = false;
  g.add(pared);
  g.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  g.userData = { pared, NZ };
  return g;
}

export function updateZone(S, time) {
  const W = S.world;
  const on = !!(W && !W.arena && W.camX != null);
  zoneGroup.visible = on;
  if (!on) { ZONA_P.z = 1e9; return; }
  const sk = W.phase === 'race' ? W.shrink : 1;
  const R = VIEW_R * sk, cx = W.camX, cz = W.camY;
  const u = zoneGroup.userData;
  // (en todos los materiales: la línea del borde y la sombra de afuera)
  ZONA_P.set(cx, cz, R, sk < 1 ? 0.62 : 0.5);
  if (sk < 1) ZONA_C.set(1, 0.24, 0.24, 0.55 + 0.35 * Math.sin(time * 10)); else ZONA_C.set(0.7, 0.85, 1, 0.22);
  // la cortina, vértice por vértice sobre el terreno
  const H = sk < 1 ? 46 + 8 * Math.sin(time * 6) : 30;
  const P = u.pared.geometry.attributes.position;
  for (let k = 0; k <= u.NZ; k++) {
    const a = (k / u.NZ) * TAU, x = cx + Math.cos(a) * R, z = cz + Math.sin(a) * R, h = hT(x, z);
    P.setXYZ(k * 2, x, h + 1, z); P.setXYZ(k * 2 + 1, x, h + H, z);
  }
  P.needsUpdate = true;
  u.pared.material.color.set(sk < 1 ? 0xff3c3c : 0x9fd0ff);
  u.pared.material.opacity = sk < 1 ? 0.75 : 0.35;
  u.pared.material.map.offset.x = time * 0.15;
}

export function updateSafe(S, time) {
  const W = S.world;
  const on = !!(W && W.arena && W.sdOn && W.safeR > 0 && W.safeR < 2600);
  safeRing.visible = on;
  if (!on) return;
  safeRing.position.set(W.map.w / 2, 3.2, W.map.h / 2);
  safeRing.scale.set(W.safeR, 1, W.safeR);
  safeRing.material.opacity = 0.2 + 0.08 * Math.sin(time * 6);
}

// ------------------------------------------------------------------ cámara
export function fitDistance(hw, hh) {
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
