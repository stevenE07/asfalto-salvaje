// El piso: las capas pegadas a la calle y cómo se apoyan los efectos en el
// terreno (en toda su huella, sin quedar enterrados en una subida).

import * as THREE from '/vendor/three/three.module.js';
import { dyn } from '../render3d.js';
import { clamp } from './base.js';
import { TER, hT } from './terreno.js';

// ---- Efectos de piso, en general (no uno por uno)
// Todo lo que va apoyado en el suelo (discos y aros: el brillo de las cajas, las
// sombras redondas, los avisos, las marcas, el aceite, las ondas...) se dobla
// en la placa de video siguiendo el relieve: cada vértice sube o baja lo que
// sube o baja el suelo debajo de él respecto del centro. Así nada queda medio
// enterrado en una loma, un cordón, el terraplén o el borde de un viaducto.
// El suelo sale de una textura con la altura de cada punto de la grilla del
// terreno (con el tablero de los puentes), interpolada igual que hTerreno.
// Lo que está alto en el aire no se dobla, y nada queda por debajo del suelo.
export const PLANOS = new Set(['circ', 'ring']);
const PISO_U = {
  uPisoTex: { value: null }, uPisoO: { value: new THREE.Vector2() }, uPisoN: { value: new THREE.Vector2(2, 2) },
  uPisoCel: { value: 1 }, uPisoOn: { value: 0 },
};
const PISO_GLSL = `
uniform sampler2D uPisoTex; uniform vec2 uPisoO, uPisoN; uniform float uPisoCel, uPisoOn;
float pisoH(vec2 p) {
  vec2 f = clamp((p - uPisoO) / uPisoCel, vec2(0.0), uPisoN - 1.001);
  ivec2 i = ivec2(floor(f)); vec2 t = f - floor(f);
  float a = texelFetch(uPisoTex, i, 0).r, b = texelFetch(uPisoTex, i + ivec2(1, 0), 0).r;
  float c = texelFetch(uPisoTex, i + ivec2(0, 1), 0).r, d = texelFetch(uPisoTex, i + ivec2(1, 1), 0).r;
  return t.x + t.y <= 1.0 ? a + (b - a) * t.x + (c - a) * t.y : d + (c - d) * (1.0 - t.x) + (b - d) * (1.0 - t.y);
}`;
const PISO_VERT = `
if (uPisoOn > 0.5) {
  mat4 mP = modelMatrix;
  #ifdef USE_INSTANCING
  mP = modelMatrix * instanceMatrix;
  #endif
  vec4 wP = mP * vec4(transformed, 1.0), cP = mP * vec4(0.0, 0.0, 0.0, 1.0);
  float hc = pisoH(cP.xz), hv = pisoH(wP.xz);
  float kP = 1.0 - smoothstep(14.0, 48.0, cP.y - hc);
  wP.y += (hv - hc) * kP;
  wP.y = mix(wP.y, max(wP.y, hv + 0.9), kP);
  mvPosition = viewMatrix * wP;
  gl_Position = projectionMatrix * mvPosition;
}`;
export function pisoMat(mat) {
  if (!mat || mat.userData.piso) return mat;
  mat.userData.piso = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    Object.assign(sh.uniforms, PISO_U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + PISO_GLSL)
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + PISO_VERT);
  };
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = function () { return 'piso|' + (prevKey ? prevKey.call(this) : ''); };
  return mat;
}
// (los que después le ponen su propio shader, como el agua, lo vuelven a envolver)
export function repiso(mat) { if (mat && mat.userData.piso) { mat.userData.piso = false; pisoMat(mat); } }
// la textura del suelo, cada vez que cambia el terreno
export function pisoDesdeTerreno() {
  if (!TER) { PISO_U.uPisoOn.value = 0; return; }
  const { nx, nz, h, deck } = TER, d = new Float32Array(nx * nz);
  for (let v = 0; v < d.length; v++) d[v] = deck && deck[v] === deck[v] ? deck[v] : h[v];
  const tex = new THREE.DataTexture(d, nx, nz, THREE.RedFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  if (PISO_U.uPisoTex.value) PISO_U.uPisoTex.value.dispose();
  PISO_U.uPisoTex.value = tex;
  PISO_U.uPisoO.value.set(TER.x0, TER.z0); PISO_U.uPisoN.value.set(nx, nz); PISO_U.uPisoCel.value = TER.cell;
  PISO_U.uPisoOn.value = 1;
}

// ------------------------------------------------------------- obstáculos
// Cada obstáculo es parte del lugar: el río sigue de largo por el paisaje y la
// ruta lo cruza por puentes, la rampa es lo que quedó del puente caído, la isla
// de la bifurcación tiene un granero arriba, las vallas son de una obra...

// Capas del piso, de abajo hacia arriba: pasto, orilla, cauce, fondo del cauce.
// Cada cauce de la pista va en su propio piso (bandLayer), así donde un cañón
// cruza un río uno queda limpio arriba del otro en vez de parpadear.
export const Y_GROUND = -3;
export let Y_BANK = -2.8, Y_FILL = -2.5, Y_DEEP = -2.2;
export function bandLayer(k) { Y_BANK = -2.8 + 0.9 * k; Y_FILL = Y_BANK + 0.3; Y_DEEP = Y_BANK + 0.6; }
export let pieRampa = Y_FILL;

// Lo que va en el piso (charcos, minas, cajas, marcas, sombras) tiene que verse
// siempre entero, también en una subida, una loma o el borde de la calle:
//  1. se mide el piso en 9 puntos debajo de su huella (con su tamaño de verdad):
//     se inclina como el plano que forman y se levanta lo justo para que ningún
//     punto del piso quede por encima (en una loma o un pozo, el plano solo no alcanza);
//  2. se dibuja adelantado en profundidad, más que las capas del piso (calle,
//     banquina, líneas), que también van adelantadas para ganarle al terreno: si
//     no, en una pendiente esas capas tapan lo que está apenas arriba.
export const PISO_OFF = { polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -100 };
function adelantarPiso(o) {
  o.traverse((m) => { if (m.isMesh || m.isPoints) for (const mt of [].concat(m.material)) if (mt) Object.assign(mt, PISO_OFF); });
}
// radio de la huella (sin la escala): lo más lejos que llega algo del objeto, de costado
function radioHuella(o) {
  if (o.userData.r0 != null) return o.userData.r0;
  let r = 1;
  o.traverse((m) => {
    if (!m.isMesh || !m.geometry) return;
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    const bs = m.geometry.boundingSphere, sc = Math.max(Math.abs(m.scale.x), Math.abs(m.scale.z));
    const off = m === o ? 0 : Math.hypot(m.position.x, m.position.z);
    r = Math.max(r, off + bs.radius * sc);
  });
  return (o.userData.r0 = r);
}
const _MUESTRAS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
// el piso debajo de (x, z) para algo de radio r: altura en el centro (ya levantada
// lo necesario) y la pendiente (gx, gz) del plano que mejor lo apoya
function apoyoPiso(x, z, r) {
  const d = clamp(r, 18, 160), h0 = hT(x, z);
  const gx = (hT(x + d, z) - hT(x - d, z)) / (2 * d), gz = (hT(x, z + d) - hT(x, z - d)) / (2 * d);
  let lift = 0;
  for (const [mx, mz] of _MUESTRAS) {
    const dx = mx * d, dz = mz * d;
    lift = Math.max(lift, hT(x + dx, z + dz) - (h0 + gx * dx + gz * dz));
  }
  // (y un poquito más cuanto más empinado: el terreno de verdad son triángulos)
  return { h: h0 + lift + Math.min(6, (Math.abs(gx) + Math.abs(gz)) * 4), gx, gz };
}
function inclinarSegun(o, gx, gz) {
  if (Math.abs(gx) + Math.abs(gz) < 0.004) return;
  _nPiso.set(-gx, 1, -gz).normalize();
  _qPiso.setFromUnitVectors(_arriba, _nPiso);
  o.quaternion.premultiply(_qPiso);
}
// modo 'suma': la altura que trae es sobre el piso (se le suma el piso);
// modo 'plano': ya trae la altura del piso de otro punto (el centro de una
// explosión): se rehace con el piso de su propio lugar
export function Pool(factory, inclinar, modo) {
  const items = [];
  let used = 0;
  const piso = inclinar || modo === 'plano';
  return {
    get() {
      if (used >= items.length) { const o = factory(); if (piso) adelantarPiso(o); items.push(o); dyn.add(o); }
      const o = items[used++];
      o.visible = true;
      // (los que se inclinan con el piso arrancan derechos cada cuadro: el que
      // los usa les pone el giro y después alTerreno les suma la pendiente)
      if (inclinar) o.quaternion.identity();
      return o;
    },
    begin() { used = 0; },
    end() { for (let i = used; i < items.length; i++) items[i].visible = false; },
    alTerreno() {
      for (let i = 0; i < used; i++) {
        const o = items[i], x = o.position.x, z = o.position.z;
        if (!piso) { o.position.y += modo === 'plano' ? 0 : hT(x, z); continue; }
        const r = Math.min(220, radioHuella(o) * Math.max(Math.abs(o.scale.x), Math.abs(o.scale.z)));
        const A = apoyoPiso(x, z, r);
        if (modo === 'plano') o.position.y = A.h + clamp(o.position.y - hT(x, z), 0, 4);
        else o.position.y += A.h;
        if (inclinar) inclinarSegun(o, A.gx, A.gz);
      }
    },
  };
}
const _qPiso = new THREE.Quaternion();
// lo que va pegado al piso (marcas, aros, la onda): inclinado como la pendiente,
// para que en una subida no quede medio enterrado
export const _arriba = new THREE.Vector3(0, 1, 0), _nPiso = new THREE.Vector3();
function alPiso(o) {
  // (antes inclinaba la pieza entera como la pendiente; ahora los efectos de piso
  // se doblan solos punto por punto: ver pisoMat)
  o.quaternion.identity();
  return o;
}

// (las variables de este módulo que otros módulos cambian)
export function set_pieRampa(v) { return (pieRampa = v); }
