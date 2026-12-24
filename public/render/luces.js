// Luces y sombras: el sol, las luces de noche (faroles, explosiones), las
// sombras y los uniformes compartidos por todos los materiales.

import { ROAD, pointAt } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import { camera, carObjs, renderer, sun, worldRoot } from '../render3d.js';
import { camH, night } from './ambiente.js';
import { pisoManejable } from './autos.js';
import { at } from './base.js';
import { SOMBRA_CEL, UP } from './constantes.js';
import { pisoMat } from './piso.js';
import { bloomPass } from './post.js';
import { TER, hT } from './terreno.js';

// luz: sombras del sol, faroles que iluminan de verdad (las luces se reparten
// entre los faroles más cercanos a la cámara) y de noche, los faros de los autos
export const SUN_DIR = new THREE.Vector3(-0.72, 0.85, -0.48).normalize();
export const SOMBRA = SOMBRA_CEL ? 2048 : 4096;
// (el mapa de sombras cubre el mapa entero: en los mapas grandes, más resolución)
const SOMBRA_MAX = SOMBRA_CEL ? 4096 : 6144;
export const MARGEN_DECOR = 2600;   // hasta dónde, más allá del recorrido, hay cosas (y sombras)
// ---- Luz de noche y detalle de superficie, para todo lo que recibe luz
// Se cambian los shaders base de Three (Lambert y Standard) una sola vez, así
// vale para cada material del juego sin tocarlos de a uno:
//  - luces: hasta LUZ_K fuentes cercanas a la vista (faroles, carteles de neón,
//    faros de los autos, explosiones) iluminan el piso y las paredes con su
//    color, con caída suave y según hacia dónde mira cada cara.
//  - detalle: cada superficie tiene grano y manchas según dónde está en el mundo
//    (varias escalas; en las paredes, vetas), así nada es un color plano.
// (los arreglos de vectores se comparten entre todos los materiales: se cambian
// los vectores en el lugar, nunca se reemplazan)
const LUZ_K = SOMBRA_CEL ? 16 : 40;
export const LUZ_P = Array.from({ length: LUZ_K }, () => new THREE.Vector4(0, -9999, 0, 0));
const LUZ_C = Array.from({ length: LUZ_K }, () => new THREE.Vector4());
// la zona: (centro x, centro z, radio, cuánto se oscurece afuera) y (color, brillo de la línea)
export const ZONA_P = new THREE.Vector4(0, 0, 1e9, 0), ZONA_C = new THREE.Vector4(1, 0.24, 0.24, 0);
// (three.js clona los vectores de cada material al compilarlo: lo que se comparte de
// verdad entre todos es un Float32Array plano, que no clona. Cada cuadro se copian
// los vectores ahí: sin esto, las luces y la zona sólo llegaban a algunos materiales)
const LUZ_PF = new Float32Array(LUZ_K * 4), LUZ_CF = new Float32Array(LUZ_K * 4), ZONA_F = new Float32Array(8);
export function subirUniformes() {
  for (let i = 0; i < LUZ_K; i++) { LUZ_P[i].toArray(LUZ_PF, i * 4); LUZ_C[i].toArray(LUZ_CF, i * 4); }
  ZONA_P.toArray(ZONA_F, 0); ZONA_C.toArray(ZONA_F, 4);
}
(() => {
  const DECL_V = '#include <common>\nvarying vec3 vWPd; varying vec3 vWNd;';
  const VERT = `#include <project_vertex>
#ifdef USE_INSTANCING
  vWPd = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
  vWNd = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
#else
  vWPd = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vWNd = normalize(mat3(modelMatrix) * objectNormal);
#endif`;
  const DECL_F = `#include <common>
varying vec3 vWPd; varying vec3 vWNd;
uniform vec4 uLuzP[${LUZ_K}]; uniform vec4 uLuzC[${LUZ_K}];
uniform vec4 uZonaV[2];   // (en arreglo: así los materiales comparten los mismos vectores)
float hashD(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnD(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hashD(i), hashD(i + vec2(1.0, 0.0)), f.x), mix(hashD(i + vec2(0.0, 1.0)), hashD(i + vec2(1.0, 1.0)), f.x), f.y); }
float detalleSup(vec3 p, vec3 n) {
  float hz = smoothstep(0.55, 0.85, abs(n.y));
  vec2 q = mix(vec2(abs(n.x) > abs(n.z) ? p.z : p.x, p.y), p.xz, hz);
  float g = (vnD(q / 5.0) - 0.5) * 0.2 + (vnD(q / 23.0) - 0.5) * 0.24 + (vnD(q / 110.0) - 0.5) * 0.3;
  // manchas más oscuras (tierra húmeda, aceite, pasto pisado) y grano fino
  float manchas = -0.16 * smoothstep(0.58, 0.8, vnD(q / 48.0 + 17.0)) * hz;
  float grano = (hashD(floor(q / 1.8)) - 0.5) * 0.14 * hz;
  float vetas = (1.0 - hz) * ((vnD(vec2(q.x / 70.0, q.y / 4.5)) - 0.5) * 0.22 + (hashD(floor(vec2(q.x / 9.0, q.y / 3.0))) - 0.5) * 0.08);
  return clamp(1.0 + g + manchas + grano + vetas, 0.55, 1.4);
}
vec3 luzNoche(vec3 p, vec3 n) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < ${LUZ_K}; i++) {
    vec4 L = uLuzP[i];
    if (L.w <= 0.0) continue;
    vec3 d = L.xyz - p; float dist = length(d);
    if (dist >= L.w) continue;
    float a = 1.0 - dist / L.w; a *= a;
    float cara = max(dot(n, d / max(dist, 0.001)), 0.0) * 0.8 + 0.2;
    acc += uLuzC[i].rgb * a * cara;
  }
  return acc;
}`;
  const DET = '#include <color_fragment>\n  diffuseColor.rgb *= detalleSup(vWPd, normalize(vWNd));';
  // la zona de eliminación se pinta en el sombreador de todo: el borde es una
  // línea de luz que se apoya en lo que toque (terreno, calle, casas, autos,
  // rocas) y afuera todo se oscurece. Así se "moldea" a cualquier cosa.
  const ZONA = `
  if (uZonaV[0].z < 1.0e8) {
    float dZ = length(vWPd.xz - uZonaV[0].xy) - uZonaV[0].z;
    float lineaZ = exp(-abs(dZ) / 8.0) + 0.4 * exp(-abs(dZ) / 45.0);
    outgoingLight = outgoingLight * mix(1.0, 1.0 - uZonaV[0].w, smoothstep(0.0, 50.0, dZ)) + uZonaV[1].rgb * lineaZ * uZonaV[1].w;
  }`;
  const LUZ = '  outgoingLight += diffuseColor.rgb * luzNoche(vWPd, normalize(vWNd));' + ZONA + '\n#include <opaque_fragment>';
  for (const [k, conDetalle] of [['lambert', true], ['standard', false]]) {
    const L = THREE.ShaderLib[k];
    L.uniforms.uLuzP = { value: LUZ_PF };
    L.uniforms.uLuzC = { value: LUZ_CF };
    L.uniforms.uZonaV = { value: ZONA_F };
    L.vertexShader = L.vertexShader.replace('#include <common>', DECL_V).replace('#include <project_vertex>', VERT);
    let f = L.fragmentShader.replace('#include <common>', DECL_F).replace('#include <opaque_fragment>', LUZ);
    if (conDetalle) f = f.replace('#include <color_fragment>', DET);
    L.fragmentShader = f;
  }
})();
// las fuentes de luz fijas del mapa (se juntan al armar la escena) y las que se
// mueven en este cuadro (autos, explosiones)
export let luzFuentes = [], luzGrupos = [], luzFx = [];
export const _cLuz = new THREE.Color();
export function luzDe(lista, k = 1) {
  for (const o of lista) {
    _cLuz.set(o.c == null ? 0xffffff : o.c);
    const m = Math.max(_cLuz.r, _cLuz.g, _cLuz.b);
    if (m < 0.45) continue;
    const tam = Math.max(o.sx || 1, o.sy || 1, o.sz || 1);
    luzFuentes.push({ x: o.x, z: o.z, h: o.y || 0, r: Math.max(130, Math.min(300, 90 + tam * 2.5)), c: [_cLuz.r * k, _cLuz.g * k, _cLuz.b * k] });
  }
}
// muchas fuentes juntas (una fila de ventanas, un tubo de neón partido) se
// vuelven una sola, en una grilla
export function agruparLuces(T) {
  const G = 170, m = new Map();
  for (const f of luzFuentes) {
    const key = Math.round(f.x / G) + ',' + Math.round(f.z / G);
    let g = m.get(key);
    if (!g) { g = { x: 0, z: 0, h: 0, n: 0, r: 0, c: [0, 0, 0] }; m.set(key, g); }
    g.x += f.x; g.z += f.z; g.h += f.h; g.n++; g.r = Math.max(g.r, f.r);
    g.c[0] += f.c[0]; g.c[1] += f.c[1]; g.c[2] += f.c[2];
  }
  luzGrupos = [];
  for (const g of m.values()) {
    const x = g.x / g.n, z = g.z / g.n, k = 1 / Math.sqrt(g.n);    // (más fuentes: más luz, pero no sumadas a lo bruto)
    luzGrupos.push({ x, z, y: hT(x, z) + g.h / g.n, r: g.r + Math.min(80, g.n * 6), c: [g.c[0] * k, g.c[1] * k, g.c[2] * k] });
  }
  luzFuentes = [];
  // en un mapa de noche ningún tramo queda a oscuras: donde no hay ninguna luz
  // cerca, luz de calle (sodio, tibia) a los costados
  if (T && T.theme && T.theme.night && T.cum) {
    for (let s = T.cum[T.startIdx] || 0, k = 0; k < Math.floor(T.L / 520); k++, s += 520) {
      const p = at(T, s, (k % 2 ? 1 : -1) * (ROAD + 40), 0);
      if (luzGrupos.some((g) => (g.x - p.x) ** 2 + (g.z - p.z) ** 2 < 420 * 420)) continue;
      luzGrupos.push({ x: p.x, z: p.z, y: hT(p.x, p.z) + 120, r: 460, c: [1.7, 1.1, 0.55] });
    }
  }
}
const _fwdLuz = new THREE.Vector3();
export let luzCerca = [];
function ponerLuces(cx, cz, buscar) {
  let n = 0;
  // (ninguna luz queda abajo del piso: si no, ilumina las cosas desde abajo y
  // el piso, que la tiene de espaldas, queda oscuro: "la luz se mete bajo el piso")
  const put = (x, y, z, r, cr, cg, cb, piso) => {
    if (n >= LUZ_K) return;
    LUZ_P[n].set(x, Math.max(y, (piso != null ? piso : hT(x, z)) + 18), z, r); LUZ_C[n].set(cr, cg, cb, 0); n++;
  };
  // las explosiones (también de día, más suaves)
  const kFx = Math.max(0.45, nocheK);
  for (const l of luzFx) put(l.x, l.y, l.z, l.r, l.c[0] * kFx, l.c[1] * kFx, l.c[2] * kFx);
  if (nocheK > 0.02) {
    // los faros de cada auto: un charco de luz adelante y un poco de rojo atrás
    for (const g of carObjs.values()) {
      if (!g.visible) continue;
      _fwdLuz.set(1, 0, 0).applyQuaternion(g.quaternion);
      const k = nocheK, sg = g.userData.segHaz;
      const fx = g.position.x + _fwdLuz.x * 95, fz = g.position.z + _fwdLuz.z * 95;
      const bx = g.position.x - _fwdLuz.x * 34, bz = g.position.z - _fwdLuz.z * 34;
      put(fx, g.position.y + 24, fz, 210, 1.15 * k, 1.0 * k, 0.78 * k, pisoManejable(fx, fz, sg).h);
      put(bx, g.position.y + 14, bz, 70, 0.5 * k, 0.05 * k, 0.04 * k, pisoManejable(bx, bz, sg).h);
    }
    // las fijas más cercanas al centro de la vista
    // (cuáles son las fijas más cercanas se busca cada tanto, no en cada cuadro)
    if (buscar && luzGrupos.length) {
      const libresB = LUZ_K - Math.min(LUZ_K, luzFx.length + 2 * carObjs.size);
      const cerca = [];
      for (const g of luzGrupos) {
        const dd = (g.x - cx) ** 2 + (g.z - cz) ** 2;
        if (dd > 2600 * 2600) continue;
        if (cerca.length < libresB) { cerca.push([dd, g]); if (cerca.length === libresB) cerca.sort((a, b) => a[0] - b[0]); }
        else if (libresB > 0 && dd < cerca[libresB - 1][0]) { cerca[libresB - 1] = [dd, g]; cerca.sort((a, b) => a[0] - b[0]); }
      }
      luzCerca = cerca.map((q) => q[1]);
    }
    const k = nocheK * 1.5;
    for (const g of luzCerca) { if (n >= LUZ_K) break; put(g.x, g.y, g.z, g.r, g.c[0] * k, g.c[1] * k, g.c[2] * k); }
  }
  for (let i = n; i < LUZ_K; i++) LUZ_P[i].w = 0;
}     // (se calcula pocas veces: puede ser más fina)
export const N_LUCES = 0;   // (las luces de los faroles ahora son las del shader: ver luzNoche)
export let luces = [], faroles = [], lucesT = 0, nocheK = 0, lampFx = [], sombraExt = 0, sombraU = 0, sombraV = 0, sombraSucia = true;
// Sombra proyectada de lo que se mueve: una copia aplastada contra el piso en la
// dirección del sol. Las piezas que se superponen no se oscurecen dos veces
// (la segunda no pasa la prueba de profundidad: están en el mismo plano).
// (el esténcil marca lo ya sombreado: dos piezas, o dos autos, no suman oscuridad)
const SOMBRA_MAT = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -100,
  stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
const _mS = new THREE.Matrix4();
export function matSombra(h) {
  const a = SUN_DIR.x / SUN_DIR.y, b = SUN_DIR.z / SUN_DIR.y;
  return _mS.set(1, -a, 0, a * h, 0, 0, 0, h, 0, -b, 1, b * h, 0, 0, 0, 1);
}
// la sombra sobre un piso inclinado: el plano que pasa por (x0, h, z0) con
// pendientes gx (en x) y gz (en z)
export function matSombraP(h, gx, gz, x0, z0) {
  const Sx = SUN_DIR.x, Sy = SUN_DIR.y, Sz = SUN_DIR.z, D = Sy - gx * Sx - gz * Sz;
  const hp = h - gx * x0 - gz * z0;
  return _mS.set(
    1 + Sx * gx / D, -Sx / D, Sx * gz / D, Sx * hp / D,
    Sy * gx / D, 1 - Sy / D, Sy * gz / D, Sy * hp / D,
    Sz * gx / D, -Sz / D, 1 + Sz * gz / D, Sz * hp / D,
    0, 0, 0, 1);
}
export function sombraDe(geom) {
  pisoMat(SOMBRA_MAT);
  const m = new THREE.Mesh(geom, SOMBRA_MAT);
  m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.frustumCulled = false;
  m.userData.esSombra = true;
  return m;
}

// El sol sigue a la cámara con su caja de sombras; de noche se prenden los faroles
// La caja de sombras cubre todo lo que se ve (no sólo el círculo): así no hay
// un borde donde aparecen y desaparecen. Para que no tiemblen, el tamaño cambia
// a saltos (no con cada cambio de zoom) y el centro se mueve de a un píxel del
// mapa de sombras, medido en los ejes de la luz.
const LX = new THREE.Vector3().crossVectors(UP, SUN_DIR).normalize();
const LY = new THREE.Vector3().crossVectors(SUN_DIR, LX);
const _ray = new THREE.Vector3(), _c = new THREE.Vector3(), _esq = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
// Las sombras de todo lo que no se mueve se calculan UNA vez, al cargar el mapa,
// para el mapa entero (y lo que lo rodea): nunca más se recalculan, así nada
// aparece ni desaparece al moverse la cámara. Lo que se mueve (autos, trenes,
// grúas, rocas...) tira una sombra proyectada aparte, cada cuadro.
const _bS = new THREE.Box3(), _vS = new THREE.Vector3();
export function sombraDelMapa(desc) {
  // la zona: el recorrido (o la arena) más un margen para lo de alrededor
  const T = desc.map;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  if (desc.kind !== 'arena' && T.cum) {
    for (let i = 0; i < T.N; i += 4) { const p = pointAt(T, T.cum[i]); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.y); z1 = Math.max(z1, p.y); }
  } else {
    _bS.setFromObject(worldRoot);
    x0 = Math.max(-6000, _bS.min.x); x1 = Math.min(6000, _bS.max.x); z0 = Math.max(-6000, _bS.min.z); z1 = Math.min(6000, _bS.max.z);
  }
  const M = MARGEN_DECOR + 400;
  x0 -= M; x1 += M; z0 -= M; z1 += M;
  let y0 = -400, y1 = 900;
  if (TER) for (let k = 0; k < TER.h.length; k += 7) { y0 = Math.min(y0, TER.h[k]); y1 = Math.max(y1, TER.h[k] + 700); }
  // las esquinas de esa caja, vistas desde el sol
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
    _vS.set(x, y, z);
    const u = _vS.dot(LX), v = _vS.dot(LY), w = _vS.dot(SUN_DIR);
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); w0 = Math.min(w0, w); w1 = Math.max(w1, w);
  }
  const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2, hu = (u1 - u0) / 2, hv = (v1 - v0) / 2;
  // resolución: unos 3 de mundo por punto, sin pasarse de lo que aguanta la placa
  const maxTex = Math.min(SOMBRA_MAX, renderer.capabilities.maxTextureSize || 4096);
  const tam = Math.max(2048, Math.min(maxTex, Math.ceil(Math.max(hu, hv) * 2 / 3 / 1024) * 1024));
  if (sun.shadow.mapSize.x !== tam) {
    sun.shadow.mapSize.set(tam, tam);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  const cam = sun.shadow.camera;
  cam.left = -hu; cam.right = hu; cam.top = hv; cam.bottom = -hv;
  cam.near = 50; cam.far = (w1 - w0) + 100;
  cam.updateProjectionMatrix();
  sun.target.position.set(0, 0, 0).addScaledVector(LX, uc).addScaledVector(LY, vc).addScaledVector(SUN_DIR, w0);
  sun.target.updateMatrixWorld();
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, (w1 - w0) + 50);
  sun.updateMatrixWorld();
  // (la sombra es más gruesa que antes: un poco más de corrimiento para que las
  // caras al sol no se manchen solas)
  const texel = Math.max(hu, hv) * 2 / tam;
  sun.shadow.normalBias = Math.max(1.5, texel * 0.9);
  sun.shadow.bias = -0.0002;
  sombraSucia = true;
}
export function actualizarLuz(cx, cz, d) {
  camera.updateMatrixWorld();
  // las cuatro esquinas de la pantalla, sobre el piso
  _c.set(0, 0, 0);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy], k) => {
    _ray.set(sx, sy, 0.5).unproject(camera).sub(camera.position).normalize();
    const t = _ray.y < -0.05 ? Math.min((camera.position.y - camH) / -_ray.y, d * 4) : d * 4;
    _esq[k].copy(camera.position).addScaledVector(_ray, t);
    _c.add(_esq[k]);
  });
  _c.multiplyScalar(0.25);
  let hx = 0, hy = 0;
  for (const p of _esq) {
    _ray.subVectors(p, _c);
    hx = Math.max(hx, Math.abs(_ray.dot(LX)));
    hy = Math.max(hy, Math.abs(_ray.dot(LY)));
  }
  // noche (se mezcla al pasar de un bioma a otro)
  nocheK += ((night ? 1 : 0) - nocheK) * 0.05;
  if (bloomPass) { bloomPass.enabled = nocheK > 0.05; bloomPass.strength = 0.16 * nocheK; }
  for (let k = 0; k < lampFx.length; k += 2) { lampFx[k].opacity = 0.12 * nocheK; lampFx[k + 1].opacity = 0.32 * nocheK; }
  ponerLuces(cx, cz, --lucesT <= 0 && (lucesT = 10));
}

// El piso se oscurece al pie de lo que está apoyado (bosques, casas, rocas):
// sin esto, todo parece flotar sobre una alfombra pareja.
export function oscurecerAlPie(root) {
  const { x0, z0, cell, nx, nz, mesh: piso } = TER;
  const col = piso.geometry.attributes.color, osc = new Float32Array(nx * nz);
  const m4 = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const marca = (x, y, z, r) => {
    if (r < 8 || r > 420 || y - hT(x, z) > r * 1.2 + 20) return;
    const R = r * 1.5 + 30;
    const i0 = Math.max(0, Math.floor((x - R - x0) / cell)), i1 = Math.min(nx - 1, Math.ceil((x + R - x0) / cell));
    const j0 = Math.max(0, Math.floor((z - R - z0) / cell)), j1 = Math.min(nz - 1, Math.ceil((z + R - z0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dd = Math.hypot(x0 + i * cell - x, z0 + j * cell - z);
      if (dd < R) osc[j * nx + i] += (1 - dd / R) * Math.min(1, r / 60) * 0.35;
    }
  };
  root.traverse((o) => {
    if (!o.isMesh || !o.castShadow || o === piso) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    const r0 = o.geometry.boundingSphere.radius;
    if (o.isInstancedMesh) {
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, m4); m4.decompose(p, q, s);
        marca(p.x, p.y - s.y * r0, p.z, r0 * Math.max(s.x, s.z));
      }
    } else {
      o.updateWorldMatrix(true, false);
      const bs = o.geometry.boundingSphere;
      if (o.geometry.userData.plano) return;
      p.copy(bs.center).applyMatrix4(o.matrixWorld);
      const ws = o.matrixWorld.getMaxScaleOnAxis() * bs.radius;
      marca(p.x, p.y - ws, p.z, ws);
    }
  });
  for (let k = 0; k < osc.length; k++) {
    if (!osc[k]) continue;
    const f = 1 - Math.min(0.5, osc[k]);
    col.setXYZ(k, col.getX(k) * f, col.getY(k) * f, col.getZ(k) * f);
  }
  col.needsUpdate = true;
}

// (las variables de este módulo que otros módulos cambian)
export function set_nocheK(v) { return (nocheK = v); }
export function set_faroles(v) { return (faroles = v); }
export function set_lampFx(v) { return (lampFx = v); }
export function set_lucesT(v) { return (lucesT = v); }
export function set_luzFuentes(v) { return (luzFuentes = v); }
export function set_luzGrupos(v) { return (luzGrupos = v); }
export function set_luzCerca(v) { return (luzCerca = v); }
export function set_sombraSucia(v) { return (sombraSucia = v); }
