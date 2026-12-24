// Texturas dibujadas en un canvas: íconos, piso, cajas, brillos, flechas.

import { ANTIS, ITEMS } from '/shared/common.js';
import * as THREE from '/vendor/three/three.module.js';
import { TAU } from './base.js';

// Cartelito con el emoji del poder: se dibuja una vez por icono y se reusa.
const iconTexCache = new Map();
export function iconTexture(icon, ring) {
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
export const ITEM_ICONS = Object.fromEntries(Object.entries(ITEMS).map(([k, v]) => [k, v.icon]));
export const ANTI_ICONS = Object.fromEntries(Object.entries(ANTIS).map(([k, v]) => [k, v.icon]));

export function groundTexture(th) {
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

export function crateTexture() {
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
let _glow = null;
export function glowTexture() {
  if (_glow) return _glow;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const gr = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gr; c.fillRect(0, 0, 128, 128);
  _glow = new THREE.CanvasTexture(cv);
  return _glow;
}
// el haz de los faros: un abanico que se abre hacia adelante
let _haz = null;
export function hazTexture() {
  if (_haz) return _haz;
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 64;
  const c = cv.getContext('2d');
  const gr = c.createLinearGradient(0, 0, 128, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gr;
  c.beginPath(); c.moveTo(0, 26); c.lineTo(128, 0); c.lineTo(128, 64); c.lineTo(0, 38); c.closePath(); c.fill();
  _haz = new THREE.CanvasTexture(cv);
  return _haz;
}

// ---- media calle cortada: troncos de la tala, un derrumbe, contenedores...
export function arrowTexture() {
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
export let arrowTex = null;

// ---- los alrededores de cada arena: como en las pistas, cada lugar cuenta
// algo. Lo de afuera va pasando las paredes (no se choca); adentro, sólo cosas
// pintadas en el piso o pegadas a las paredes, para que no engañen.
export function stripeTexture(a, b) {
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

// ---- la caldera del volcán: grietas en el piso que brillan cada vez más
// mientras corre la cuenta, y la capa de lava que sube cuando revienta.
export function lavaTexture() {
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
export function gradTexture() {
  const cv = document.createElement('canvas');
  cv.width = 4; cv.height = 64;
  const c = cv.getContext('2d');
  const gr = c.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,1)');
  c.fillStyle = gr; c.fillRect(0, 0, 4, 64);
  return new THREE.CanvasTexture(cv);
}// (la cortina: se desvanece hacia arriba, con vetas verticales que corren)
export function cortinaTex() {
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
  const c = cv.getContext('2d');
  for (let x = 0; x < 64; x++) {
    const veta = 0.55 + 0.45 * Math.abs(Math.sin(x * 0.4) * Math.sin(x * 0.13 + 1));
    const gr = c.createLinearGradient(0, 64, 0, 0);
    gr.addColorStop(0, `rgba(255,255,255,${veta})`); gr.addColorStop(0.15, `rgba(255,255,255,${veta * 0.7})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gr; c.fillRect(x, 0, 1, 64);
  }
  const t = new THREE.CanvasTexture(cv); t.wrapS = THREE.RepeatWrapping; return t;
}

// (las variables de este módulo que otros módulos cambian)
export function set_arrowTex(v) { return (arrowTex = v); }
