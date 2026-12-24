// El ambiente de cada tema y bioma: cielo, niebla, noche.

import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import { hemi, renderer, scene, sun } from '../render3d.js';
import { fogC } from './base.js';
import { nocheK, set_nocheK } from './luces.js';
import { TER, nearT } from './terreno.js';

export let night = false;

export let camH = 0;
// el cielo y la luz cambian de a poco según el bioma donde está la cámara
export const atmos = { key: null, fog: new THREE.Color(), hc: new THREE.Color(), hg: new THREE.Color(), sc: new THREE.Color(), hi: 2.1, si: 1.7 };
// la noche: cielo azul marino, luna fría que hace sombra y un cielo que todavía
// ilumina (antes era casi negro y no se distinguía nada)
const NOCHE = { fog: 0x252d4c, hc: 0xa4b6ec, hg: 0x312f4a, hi: 1.2, si: 1.05, sc: 0xb4c4ff };
// (nocheMapa: un mapa de noche es de noche en todos sus biomas, aunque el bioma
// sea de día: si no, al cruzar de uno a otro se hacía de día y de noche de golpe)
function themeLook(th, nocheMapa) {
  const nt = !!th.night || !!nocheMapa, g = new THREE.Color(th.ground);
  return {
    night: nt, fog: nt ? new THREE.Color(NOCHE.fog) : g.clone().lerp(new THREE.Color(0xffffff), 0.3),
    hc: new THREE.Color(nt ? NOCHE.hc : 0xcfdcff), hg: nt ? new THREE.Color(NOCHE.hg) : g.clone().multiplyScalar(0.55),
    hi: nt ? NOCHE.hi : 1.15, si: nt ? NOCHE.si : 3.0, sc: new THREE.Color(nt ? NOCHE.sc : 0xffe6c4),
  };
}
export function biomeAtmos(x, z) {
  const T = TER.T;
  if (!T.biome) return;
  const i = nearT(x, z);
  if (i < 0) return;
  const key = T.biomeKeys[T.biome[i]];
  if (!Tracks.THEMES[key]) return;      // (un tramo sin bioma conocido: se queda como estaba)
  if (key !== atmos.key) { atmos.key = key; atmos.look = themeLook(Tracks.THEMES[key], T.theme && T.theme.night); }
  const L = atmos.look, k = 0.025;
  fogC.lerp(L.fog, k); scene.fog.color.copy(fogC); renderer.setClearColor(fogC);
  hemi.color.lerp(L.hc, k); hemi.groundColor.lerp(L.hg, k); sun.color.lerp(L.sc, k);
  hemi.intensity += (L.hi - hemi.intensity) * k; sun.intensity += (L.si - sun.intensity) * k;
  night = L.night;
}
export function applyTheme(th) {
  night = !!th.night;
  const g = new THREE.Color(th.ground);
  if (night) fogC.set(NOCHE.fog); else fogC.copy(g).lerp(new THREE.Color(0xffffff), 0.3);
  scene.fog.color.copy(fogC);
  renderer.setClearColor(fogC);
  hemi.color.set(night ? NOCHE.hc : 0xcfdcff);
  hemi.groundColor.set(night ? NOCHE.hg : g.multiplyScalar(0.55).getHex());
  hemi.intensity = night ? NOCHE.hi : 1.15;
  sun.intensity = night ? NOCHE.si : 3.0;
  sun.color.set(night ? NOCHE.sc : 0xffe6c4);
  set_nocheK(night ? 1 : 0);
}

// (las variables de este módulo que otros módulos cambian)
export function set_camH(v) { return (camH = v); }
