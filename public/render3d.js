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
// luz: sombras del sol, faroles que iluminan de verdad (las luces se reparten
// entre los faroles más cercanos a la cámara) y de noche, los faros de los autos
const SUN_DIR = new THREE.Vector3(-0.72, 0.85, -0.48).normalize();
const SOMBRA_CEL = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const SOMBRA = SOMBRA_CEL ? 2048 : 4096;
// (el mapa de sombras cubre el mapa entero: en los mapas grandes, más resolución)
const SOMBRA_MAX = SOMBRA_CEL ? 4096 : 6144;
const MARGEN_DECOR = 2600;   // hasta dónde, más allá del recorrido, hay cosas (y sombras)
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
const LUZ_P = Array.from({ length: LUZ_K }, () => new THREE.Vector4(0, -9999, 0, 0));
const LUZ_C = Array.from({ length: LUZ_K }, () => new THREE.Vector4());
// la zona: (centro x, centro z, radio, cuánto se oscurece afuera) y (color, brillo de la línea)
const ZONA_P = new THREE.Vector4(0, 0, 1e9, 0), ZONA_C = new THREE.Vector4(1, 0.24, 0.24, 0);
// (three.js clona los vectores de cada material al compilarlo: lo que se comparte de
// verdad entre todos es un Float32Array plano, que no clona. Cada cuadro se copian
// los vectores ahí: sin esto, las luces y la zona sólo llegaban a algunos materiales)
const LUZ_PF = new Float32Array(LUZ_K * 4), LUZ_CF = new Float32Array(LUZ_K * 4), ZONA_F = new Float32Array(8);
function subirUniformes() {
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
let luzFuentes = [], luzGrupos = [], luzFx = [];
const _cLuz = new THREE.Color();
function luzDe(lista, k = 1) {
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
function agruparLuces(T) {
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
let luzCerca = [];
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
const N_LUCES = 0;   // (las luces de los faroles ahora son las del shader: ver luzNoche)
let luces = [], faroles = [], lucesT = 0, nocheK = 0, lampFx = [], sombraExt = 0, sombraU = 0, sombraV = 0, sombraSucia = true;
// Sombra proyectada de lo que se mueve: una copia aplastada contra el piso en la
// dirección del sol. Las piezas que se superponen no se oscurecen dos veces
// (la segunda no pasa la prueba de profundidad: están en el mismo plano).
// (el esténcil marca lo ya sombreado: dos piezas, o dos autos, no suman oscuridad)
const SOMBRA_MAT = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -100,
  stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
const _mS = new THREE.Matrix4();
function matSombra(h) {
  const a = SUN_DIR.x / SUN_DIR.y, b = SUN_DIR.z / SUN_DIR.y;
  return _mS.set(1, -a, 0, a * h, 0, 0, 0, h, 0, -b, 1, b * h, 0, 0, 0, 1);
}
// la sombra sobre un piso inclinado: el plano que pasa por (x0, h, z0) con
// pendientes gx (en x) y gz (en z)
function matSombraP(h, gx, gz, x0, z0) {
  const Sx = SUN_DIR.x, Sy = SUN_DIR.y, Sz = SUN_DIR.z, D = Sy - gx * Sx - gz * Sz;
  const hp = h - gx * x0 - gz * z0;
  return _mS.set(
    1 + Sx * gx / D, -Sx / D, Sx * gz / D, Sx * hp / D,
    Sy * gx / D, 1 - Sy / D, Sy * gz / D, Sy * hp / D,
    Sz * gx / D, -Sz / D, 1 + Sz * gz / D, Sz * hp / D,
    0, 0, 0, 1);
}
function sombraDe(geom) {
  pisoMat(SOMBRA_MAT);
  const m = new THREE.Mesh(geom, SOMBRA_MAT);
  m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.frustumCulled = false;
  m.userData.esSombra = true;
  return m;
}
// Sombreado de rincones (oclusión ambiental): oscurece donde las cosas se
// juntan (el pie de una casa, entre los árboles, el borde de una roca). Es lo
// que más saca la sensación de plano. Sólo en compu: en el celular pesa mucho.
const CON_AO = !SOMBRA_CEL && !/[?&]ao=0/.test(location.search);
let composer = null, aoPass = null, bloomPass = null;
// Retoque final de la imagen: un poco más de color y contraste, y los bordes
// de la pantalla apenas más oscuros (lleva la vista al centro)
const RETOQUE = {
  uniforms: { tDiffuse: { value: null }, uVig: { value: 0.3 }, uSat: { value: 1.12 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: [
    'uniform sampler2D tDiffuse; uniform float uVig, uSat; varying vec2 vUv;',
    'void main() {',
    '  vec4 c = texture2D(tDiffuse, vUv);',
    '  float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));',
    '  c.rgb = mix(vec3(l), c.rgb, uSat);',
    '  c.rgb = (c.rgb - 0.5) * 1.06 + 0.5;',
    '  vec2 d = (vUv - 0.5) * vec2(1.25, 1.0);',
    '  c.rgb *= 1.0 - uVig * smoothstep(0.42, 1.0, length(d) * 1.35);',
    '  gl_FragColor = c;',
    '}',
  ].join('\n'),
};
async function prepararAO() {
  if (!CON_AO) return;
  try {
    const [{ EffectComposer }, { RenderPass }, { GTAOPass }, { OutputPass }, { UnrealBloomPass }, { ShaderPass }] = await Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/GTAOPass.js'),
      import('three/addons/postprocessing/OutputPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'),
      import('three/addons/postprocessing/ShaderPass.js'),
    ]);
    // lo transparente (el círculo, los halos, los carteles) no cuenta para los rincones
    class AO extends GTAOPass {
      _overrideVisibility() {
        const cache = this._visibilityCache;
        this.scene.traverse((o) => {
          if (!o.visible) return;
          const m = o.material;
          if (o.isPoints || o.isLine || o.isSprite || (m && (m.transparent || m.depthTest === false || m.blending === THREE.AdditiveBlending))) { o.visible = false; cache.push(o); }
        });
      }
    }
    const c = new EffectComposer(renderer, new THREE.WebGLRenderTarget(cssW, cssH, { type: THREE.HalfFloatType, stencilBuffer: true }));
    c.addPass(new RenderPass(scene, camera));
    const ao = new AO(scene, camera, 512, 512);
    ao.output = GTAOPass.OUTPUT.Default;
    ao.blendIntensity = 1.0;
    ao.updateGtaoMaterial({ radius: 70, distanceExponent: 1.4, thickness: 12, scale: 1.3, samples: 16, distanceFallOff: 1 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    c.addPass(ao);
    // de noche, lo que brilla (neones, faroles, faros, fuego) se derrama en un resplandor
    const bl = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.35, 0.82);
    bl.enabled = false;
    c.addPass(bl);
    c.addPass(new OutputPass());
    c.addPass(new ShaderPass(RETOQUE));
    composer = c; aoPass = ao; bloomPass = bl;
    composer.setPixelRatio(Math.min(dpr, 1.5));
    composer.setSize(cssW, cssH);
  } catch (e) {
    console.warn('sin sombreado de rincones:', e);
    composer = null;
  }
}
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
function unirFormas(objs, rel) {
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
// Reflejos para la pintura y los vidrios de los autos: un cielo con el sol,
// el horizonte claro y el piso, ya filtrado para cada rugosidad.
let envAutos = null;
function prepararReflejos() {
  const es = new THREE.Scene();
  const sg = new THREE.SphereGeometry(100, 32, 16), col = [], p = sg.attributes.position, c = new THREE.Color();
  const cielo = new THREE.Color(0x8fb6ff), hor = new THREE.Color(0xf4f1ea), piso = new THREE.Color(0x5d564c);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 100;
    if (y > 0) c.copy(hor).lerp(cielo, Math.pow(y, 0.6)); else c.copy(hor).lerp(piso, Math.min(1, -y * 4));
    col.push(c.r, c.g, c.b);
  }
  sg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  es.add(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sol = new THREE.Mesh(new THREE.SphereGeometry(9, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.85).multiplyScalar(14) }));
  sol.position.copy(SUN_DIR).multiplyScalar(80);
  es.add(sol);
  // unas luces de cielo más claras a los costados (dan forma a los reflejos)
  for (const [x, z] of [[60, 50], [-50, 60]]) {
    const l = new THREE.Mesh(new THREE.PlaneGeometry(50, 18), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.3), side: THREE.DoubleSide }));
    l.position.set(x, 35, z); l.lookAt(0, 0, 0); es.add(l);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  envAutos = pm.fromScene(es, 0.02).texture;
  pm.dispose();
  sg.dispose();
}
const pintura = (o) => new THREE.MeshStandardMaterial(Object.assign({ envMap: envAutos, envMapIntensity: 1 }, o));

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

// ---- Efectos de piso, en general (no uno por uno)
// Todo lo que va apoyado en el suelo (discos y aros: el brillo de las cajas, las
// sombras redondas, los avisos, las marcas, el aceite, las ondas...) se dobla
// en la placa de video siguiendo el relieve: cada vértice sube o baja lo que
// sube o baja el suelo debajo de él respecto del centro. Así nada queda medio
// enterrado en una loma, un cordón, el terraplén o el borde de un viaducto.
// El suelo sale de una textura con la altura de cada punto de la grilla del
// terreno (con el tablero de los puentes), interpolada igual que hTerreno.
// Lo que está alto en el aire no se dobla, y nada queda por debajo del suelo.
const PLANOS = new Set(['circ', 'ring']);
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
function pisoMat(mat) {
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
function repiso(mat) { if (mat && mat.userData.piso) { mat.userData.piso = false; pisoMat(mat); } }
// la textura del suelo, cada vez que cambia el terreno
function pisoDesdeTerreno() {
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
const lam = (o) => new THREE.MeshLambertMaterial(o);
const bas = (o) => new THREE.MeshBasicMaterial(o);
const mesh = (spec, mat) => new THREE.Mesh(geo(spec), PLANOS.has(spec[0]) ? pisoMat(mat) : mat);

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
let capaK = 1;      // en los mapas con terreno, las capas de piso van más separadas
function pushQuad(pos, idx, h, c0, c1, c2, c3) {
  if (h > 0) h *= capaK;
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
  g.userData.plano = true;
  return g;
}

// Tira de quads entre dos distancias laterales respecto de la línea central.
function ribbon(T, d0, d1, h, color, onAt) {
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
function ribbonMezcla(T, d0, d1, h, colorDe, onAt) {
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
const NEON = [0xd27aa0, 0x72bcc6, 0xe9cf8e];   // (suaves: carteles iluminados, no tubos que encandilan)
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
let _glow = null;
function glowTexture() {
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
function hazTexture() {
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

// ---- cauces: ríos, barrancos, lava, cañones. Siguen por el paisaje.
const JUMP_STYLE = {
  rio: { agua: true, top: ['#9a6a36', '#86592b'], side: '#5b3b1c', bank: '#7a6440', fill: '#3d8fd6', deep: '#2468a8', rails: '#6b4a2a', pillars: '#6b4a2a' },
  barranco: { top: ['#b07a46', '#a06c3c'], side: '#7a4d28', bank: '#c08a56', fill: '#7a5230', deep: '#5a3a20', rocks: '#8a5a34' },
  lava: { top: ['#f2c230', '#2a2a2e'], side: '#4a4a52', bank: '#241816', fill: '#ff6a1a', deep: '#ffc04a', glow: true },
  grieta: { agua: true, top: ['#f6fafd', '#e4eef5'], side: '#c2d7e6', bank: '#f7fbfe', fill: '#2a6d9e', deep: '#123a5c', floes: true },
  canal: { agua: true, top: ['#3a3d48', '#353843'], side: '#7d808c', bank: '#8b8e9a', fill: '#2f7a9a', deep: '#174a60', rails: '#8b8e9a', pillars: '#6d707c', boxPillars: true },
  // de techo a techo (o el tramo que le falta al viaducto): sin fondo pintado,
  // abajo se ve el pasillo de verdad; la rampa es de chapa
  techo: { top: ['#8a8d96', '#7c7f88'], side: '#5a5d66', bank: '#3a3c42', fill: '#1a1b20', deep: '#101114', sinFondo: true },
};
const GAP_STYLE = {
  canon: { bank: '#b07040', fill: '#6a4428', deep: '#8a6040', deck: '#8a5a30', deck2: '#7a4e28', post: '#5b3b1c', towers: true },
  fiordo: { agua: true, bank: '#eef6fb', fill: '#2b6390', deep: '#163f63', deck: '#7a5533', deck2: '#6a4a2b', post: '#4a3220', pilings: true },
  abismo: { bank: '#4a3028', fill: '#3a3440', deep: '#5c5868', deck: '#5b5f66', deck2: '#4b4f56', post: '#f2c230', towers: true },
  colgante: { agua: true, bank: '#a0683c', fill: '#3d8fd6', deep: '#2468a8', deck: '#8a5a30', deck2: '#7a4e28', post: '#5b3b1c', towers: true },
};
// Puentes comunes por donde la ruta cruza el cauce en otra parte de la vuelta
const DECK = { valle: '#a19a8c', duna: '#b39d80', hielo: '#a9b4bf', neon: '#5a5a6c', hardcore: '#4a4448', lago: '#a9b4bf' };

function bandStrip(b, uA, uB, y, color, basic) {
  const pos = [], idx = [];
  const P = (a, u) => [b.x + b.nx * a + b.ux * u, b.y + b.ny * a + b.uy * u];
  // (con relieve, también en tiras a lo ancho: el cauce está hundido en el
  // terreno y la franja tiene que bajar con él, no quedar tendida de borde a borde)
  const nU = capaK > 1 ? 6 : 1;
  for (let a = -b.ext[0]; a < b.ext[1]; a += 50) {
    const e = Math.min(b.ext[1], a + 50);
    const a0 = uA(a), a1 = uB(a), e0 = uA(e), e1 = uB(e);
    for (let k = 0; k < nU; k++) {
      const u0 = k / nU, u1 = (k + 1) / nU;
      pushQuad(pos, idx, y, P(a, a0 + (a1 - a0) * u0), P(a, a0 + (a1 - a0) * u1), P(e, e0 + (e1 - e0) * u1), P(e, e0 + (e1 - e0) * u0));
    }
  }
  // (cada capa gana la pelea de profundidad sobre la de abajo y sobre el terreno)
  const capa = y === Y_BANK ? 1 : y === Y_FILL ? 2 : 3;
  const m = new THREE.Mesh(flatGeometry(pos, idx), (basic ? bas : lam)({ color: new THREE.Color(color), polygonOffset: true, polygonOffsetFactor: -capa, polygonOffsetUnits: -4 * capa }));
  m.matrixAutoUpdate = false;
  return m;
}
function bandGroup(b, st, root) {
  const c = (a) => bandShift(b, a), h = (a) => bandHalf(b, a);
  root.add(bandStrip(b, (a) => c(a) - h(a) - 34, (a) => c(a) + h(a) + 34, Y_BANK, st.bank));
  const fill = bandStrip(b, (a) => c(a) - h(a), (a) => c(a) + h(a), Y_FILL, st.fill, st.glow);
  const deep = bandStrip(b, (a) => c(a) - h(a) * 0.45, (a) => c(a) + h(a) * 0.45, Y_DEEP, st.deep, st.glow);
  if (st.agua || st.glow) { liquido(fill.material, st.glow ? 'lava' : 'agua'); liquido(deep.material, st.glow ? 'lava' : 'agua'); }
  root.add(fill, deep);
}

// Agua y lava que se mueven: ondas que corren, brillitos del sol en el agua, y
// en la lava, vetas que laten y se desplazan. (Se hace en el sombreador: sin costo de CPU.)
const LIQ_T = { value: 0 }, LIQ_NOCHE = { value: 0 };
function liquido(mat, tipo) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = LIQ_T;
    sh.uniforms.uNoche = LIQ_NOCHE;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWp;\nvarying vec3 vWp3;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWp3 = (modelMatrix * vec4(transformed, 1.0)).xyz; vWp = vWp3.xz;');
    const ondas = tipo === 'lava'
      ? [
        'float n1 = sin(vWp.x * 0.021 + uT * 0.9) * sin(vWp.y * 0.018 - uT * 0.7);',
        'float n2 = sin((vWp.x - vWp.y) * 0.047 + uT * 1.6) * 0.5 + sin(vWp.x * 0.09 - uT * 2.1) * 0.25;',
        'float v = n1 + n2;',
        'diffuseColor.rgb *= 0.75 + 0.35 * v;',
        'diffuseColor.rgb += vec3(1.0, 0.75, 0.3) * smoothstep(0.8, 1.4, v) * 0.6;',
      ]
      : [
        // oleaje: varias ondas que cruzan en direcciones distintas, con su pendiente
        // (de ahí sale la normal de la superficie, para el reflejo)
        'float h = 0.0; vec2 gr = vec2(0.0);',
        'ola(vec2(0.8, 0.6), 0.035, 1.3, 1.0, h, gr);',
        'ola(vec2(-0.5, 0.86), 0.052, 1.7, 0.7, h, gr);',
        'ola(vec2(0.2, -0.98), 0.09, 2.4, 0.45, h, gr);',
        'ola(vec2(-0.93, -0.3), 0.14, 3.1, 0.3, h, gr);',
        'ola(vec2(0.6, -0.8), 0.17, 3.7, 0.12, h, gr);',
        'vec3 nAg = normalize(vec3(-gr.x * 3.2, 1.0, -gr.y * 3.2));',
        'vec3 vAg = normalize(cameraPosition - vWp3);',
        'float fres = pow(1.0 - max(dot(nAg, vAg), 0.0), 3.0);',
        // valles más hondos y crestas más claras; de lejos (rasante) refleja el cielo
        'diffuseColor.rgb *= 0.86 + 0.09 * h;',
        'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.78, 0.92) * (1.0 - 0.7 * uNoche), clamp(fres * 0.55, 0.0, 0.4));',
        'float n2 = sin((vWp.x + vWp.y) * 0.013 + uT * 0.7);',
        'diffuseColor.rgb *= 0.95 + 0.07 * n2;',
        // el sol en el agua: la reflexión de la luz en cada ola (lo que se ve como destellos)
        'vec3 rAg = reflect(-normalize(vec3(-0.72, 0.85, -0.48)), nAg);',
        'float aguaSol = pow(max(dot(rAg, vAg), 0.0), 140.0) * 1.1 + pow(max(dot(rAg, vAg), 0.0), 10.0) * 0.07;',
        'aguaSol *= 1.0 - uNoche;',
      ];
    const olaFn = tipo === 'lava' ? '' : [
      'void ola(vec2 d, float k, float w, float a, inout float h, inout vec2 g) {',
      '  float ph = dot(d, vWp) * k + uT * w;',
      '  h += a * sin(ph); g += a * k * cos(ph) * d;',
      '}',
    ].join('\n');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWp;\nvarying vec3 vWp3;\nuniform float uT;\nuniform float uNoche;\n' + olaFn)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + ondas.join('\n'));
    if (tipo !== 'lava') sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight += vec3(1.0, 0.97, 0.88) * aguaSol;\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'liq2-' + tipo;
  repiso(mat);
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
    S.quad(tp(T, sa, a, pieRampa), tp(T, sa, a, ha), tp(T, sb, a, hb), tp(T, sb, a, pieRampa), st.side);
    S.quad(tp(T, sa, b, pieRampa), tp(T, sa, b, ha), tp(T, sb, b, hb), tp(T, sb, b, pieRampa), st.side);
  }
  // la cara cortada que da al cauce
  const sEnd = up ? s0 + len : s0;
  S.quad(tp(T, sEnd, a, pieRampa), tp(T, sEnd, b, pieRampa), tp(T, sEnd, b, RAMP_H), tp(T, sEnd, a, RAMP_H), st.side);
}
let pieRampa = Y_FILL;   // (hasta dónde bajan los costados de una rampa: con relieve, hasta el cauce)

function buildJump(T, f, root, th) {
  const st = JUMP_STYLE[f.k] || JUMP_STYLE.rio;
  const rnd = rng(Math.round(f.s0));
  // (con relieve no hay franja pintada: abajo está el cauce de verdad, hondo,
  // que sigue por el paisaje; las rampas bajan hasta él)
  pieRampa = T.relieve ? -150 : Y_FILL;
  if (f.band && !T.relieve) bandGroup(f.band, st, root);
  // el tramo exacto que falta de pista, del mismo color que el cauce
  if (!st.sinFondo && !T.relieve) { const corte = ribbon(T, -(WALL + 10), WALL + 10, Y_FILL, st.fill, (i) => spanAt(T, T.cum[i], f) >= 0); if (st.agua || st.glow) liquido(corte.material, st.glow ? 'lava' : 'agua'); root.add(corte); }
  const S = Solid();
  const tramos = f.ramps.map((r) => [Math.max(-(ROAD + 8), r.lat - r.hw), Math.min(ROAD + 8, r.lat + r.hw)]);
  for (const [a, b] of tramos) rampSolid(T, f.ramp.s0, f.ramp.len, true, st, S, a, b);
  if (f.pad) {
    // salto en diagonal: del otro lado sólo hay piso donde está el aterrizaje;
    // al costado sigue el agua. Una flecha pintada antes de la rampa lo avisa.
    const pa = Math.max(-(ROAD + 8), f.pad.lat - f.pad.hw), pb = Math.min(ROAD + 8, f.pad.lat + f.pad.hw);   // (la bajada: el ancho del aterrizaje)
    rampSolid(T, f.land.s0, f.land.len, false, st, S, pa, pb);
    // al costado, el agua entra como una ensenada: la orilla se abre en curva
    // (Tracks.padBorde: la misma forma con la que la simulación te tira al agua)
    const enPad = (i) => spanAt(T, T.cum[i], f.pad) >= 0;
    const borde = (i) => window.Tracks.padBorde(f.pad, Math.max(0, spanAt(T, T.cum[i], f.pad)));
    const lo = (i) => Math.max(-(ROAD + 8), borde(i)[0]), hi = (i) => Math.min(ROAD + 8, borde(i)[1]);
    const W2 = WALL + 10, hay = (fn) => (i) => enPad(i) && fn(i);
    // (del lado de afuera la ensenada también se cierra en curva, no contra una recta)
    const fuera = (i) => { const t = clamp(spanAt(T, T.cum[i], f.pad) / f.pad.len, 0, 1); return W2 + 70 * (1 - smooth01(t)); };
    const conAgua = [];
    // la orilla (tierra mojada) y el agua, de cada lado mientras quede agua
    // (con relieve, el agua es la del cauce, abajo: acá sólo el borde del aterrizaje, con su pared)
    if (T.relieve) {
      const Sp = Solid(), n = 16;
      for (let k = 0; k < n; k++) {
        const da = (f.pad.len * k) / n, db = (f.pad.len * (k + 1)) / n, sa = f.pad.s0 + da, sb = f.pad.s0 + db;
        const ba = window.Tracks.padBorde(f.pad, da), bb = window.Tracks.padBorde(f.pad, db);
        if (ba[0] > -W2 + 2) Sp.quad(tp(T, sa, ba[0], pieRampa), tp(T, sa, ba[0], 1), tp(T, sb, bb[0], 1), tp(T, sb, bb[0], pieRampa), st.side);
        if (ba[1] < W2 - 2) Sp.quad(tp(T, sb, bb[1], pieRampa), tp(T, sb, bb[1], 1), tp(T, sa, ba[1], 1), tp(T, sa, ba[1], pieRampa), st.side);
      }
      root.add(Sp.build());
    } else {
    root.add(ribbonFn(T, (i) => -fuera(i) - 30, (i) => borde(i)[0] + 16, Y_BANK, st.bank, hay((i) => borde(i)[0] > -W2 + 2)));
    root.add(ribbonFn(T, (i) => borde(i)[1] - 16, (i) => fuera(i) + 30, Y_BANK, st.bank, hay((i) => borde(i)[1] < W2 - 2)));
    conAgua.push(ribbonFn(T, (i) => -fuera(i), (i) => borde(i)[0], Y_FILL, st.fill, hay((i) => borde(i)[0] > -W2 + 2)));
    conAgua.push(ribbonFn(T, (i) => borde(i)[1], fuera, Y_FILL, st.fill, hay((i) => borde(i)[1] < W2 - 2)));
    for (const m of conAgua) { if (st.agua || st.glow) liquido(m.material, st.glow ? 'lava' : 'agua'); root.add(m); }
    }
    root.add(ribbonFn(T, lo, hi, 1.0, th.road, enPad));
    // (cuando la tierra firme ya pasa el asfalto: la banquina hasta la orilla)
    root.add(ribbonFn(T, (i) => borde(i)[0], () => -(ROAD + 8), 0.8, st.bank, hay((i) => borde(i)[0] < -(ROAD + 10))));
    root.add(ribbonFn(T, () => ROAD + 8, (i) => borde(i)[1], 0.8, st.bank, hay((i) => borde(i)[1] > ROAD + 10)));
    root.add(ribbonFn(T, (i) => lo(i) - 4, (i) => lo(i) + 4, 1.6, '#f2c230', hay((i) => lo(i) > -(ROAD + 6))));
    root.add(ribbonFn(T, (i) => hi(i) - 4, (i) => hi(i) + 4, 1.6, '#f2c230', hay((i) => hi(i) < ROAD + 6)));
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
  if (st.floes && f.band) {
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
  // (con relieve, alrededor está el terreno de verdad: abajo del tramo angosto,
  // hundido, el agua o el vacío; el terreno ahí se hunde todavía más)
  const yFondo = T.relieve ? -30 : Y_FILL;
  if (!T.relieve) {
    bandGroup(f.band, st, root);
    root.add(ribbon(T, -(WALL + 10), WALL + 10, Y_FILL, st.fill, dentro));
  }
  // el tablero: tablones de dos tonos y vigas en los bordes
  root.add(ribbon(T, -f.w, f.w, 1.0, st.deck, (i) => dentro(i) && i % 2 === 0));
  root.add(ribbon(T, -f.w, f.w, 1.0, st.deck2, (i) => dentro(i) && i % 2 === 1));
  root.add(ribbon(T, -f.w, -f.w + 6, 2.2, st.post, dentro));
  root.add(ribbon(T, f.w - 6, f.w, 2.2, st.post, dentro));
  // el costado del tablero, que cae hacia el vacío
  const S = Solid();
  for (let s = inner.s0; s < inner.s0 + inner.len - 0.1; s += 20) {
    const e = Math.min(inner.s0 + inner.len, s + 20);
    for (const sg of [-1, 1]) S.quad(tp(T, s, sg * f.w, 2.2), tp(T, e, sg * f.w, 2.2), tp(T, e, sg * f.w, yFondo), tp(T, s, sg * f.w, yFondo), st.post);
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
    let ra = useful * 0.42, rb = B * 0.42;
    const oasis = f.k === 'oasis';
    // la pileta es una elipse recta: en una curva, que entre entera en la isla
    // (se achica hasta que todo su borde quede adentro, con margen)
    const pc = centro(mid), pm = pointAt(T, mid), TRk = window.Tracks;
    const bordeOK = () => {
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * TAU, u = Math.cos(a) * (ra + 14), v = Math.sin(a) * (rb + 14);
        const x = pc.x + pm.ux * u + pm.nx * v, y = pc.y + pm.uy * u + pm.ny * v;
        const pr = TRk.projectGlobal(T, x, y), d = spanAt(T, pr.s, f);
        if (d < 0 || Math.abs(pr.lat - f.off) > forkHalf(f, d) - 12) return false;
      }
      return true;
    };
    for (let n = 0; n < 12 && !bordeOK(); n++) { ra *= 0.9; rb *= 0.93; }
    // y a nivel: el agua no se inclina. Si la isla está en pendiente, el borde de
    // piedra sale del piso del lado de abajo (en vez de enterrarse del de arriba).
    // (el terreno se arma después: applyTerrain la nivela con estos puntos de apoyo)
    const pts = [[pc.x, pc.y]];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU, u = Math.cos(a) * (ra + 14), v = Math.sin(a) * (rb + 14);
      pts.push([pc.x + pm.ux * u + pm.nx * v, pc.y + pm.uy * u + pm.ny * v]);
    }
    const fuente = new THREE.Group();
    fuente.position.set(pc.x, 0, pc.y);
    fuente.rotation.y = -Math.atan2(pm.uy, pm.ux);
    fuente.userData.nivelar = pts;
    const top = 11.4;                     // (el borde, sobre el punto más alto del piso)
    const borde = new THREE.Mesh(geo(['cyl', 1, 1, 1, 40]), lam({ color: oasis ? 0xe2c48a : 0xb8b0a0 }));
    borde.scale.set(ra + 14, top + 2, rb + 14); borde.position.y = (top - 2) / 2;
    borde.userData.alPiso = top;          // (se estira hasta el punto más bajo)
    // (no es un disco "de piso": ése se apoyaría en la pendiente; el agua va horizontal)
    const agua = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), lam({ color: oasis ? 0x3f9fd0 : 0x4a9ad6 }));
    liquido(agua.material, 'agua');
    agua.position.y = top + 0.4; agua.scale.set(ra, 1, rb);
    fuente.add(borde, agua);
    if (!oasis) {
      const piedra = lam({ color: 0xd8d0c0 });
      const col = new THREE.Mesh(geo(['cyl', 1, 1, 1, 10]), piedra); col.scale.set(14, 24, 14); col.position.y = top + 12;
      const plato = new THREE.Mesh(geo(['cyl', 1, 1, 1, 10]), piedra); plato.scale.set(26, 4, 26); plato.position.y = top + 26;
      const estatua = new THREE.Mesh(geo(['sph', 1, 10, 8]), lam({ color: 0xc9a227 })); estatua.scale.set(9, 12, 9); estatua.position.y = top + 34;
      fuente.add(col, plato, estatua);
    }
    root.add(fuente);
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
      // (donde la isla se angosta, hielo chico que entre en la isla, sin meterse en la calle)
      if (half < 24) continue;
      decor.push({ x: p.x, y: p.y, type: half > 40 ? 'pine' : 'ice', s: Math.min(0.45 + 0.45 * smooth01((half - 20) / 40), (half - 8) / 36), r: rnd() * TAU, c: Math.floor(rnd() * 3) });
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
  const rock = th.night ? '#5a5468' : (th.ground === '#2e2024' ? '#3d2c28' : '#9a5a36');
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

// dónde está la pared en s, del lado sg (la misma regla que la simulación: la
// común, o la del lugar si hay uno; si hay varios, el último)
function paredEn(T, s, sg) {
  const p = pointAt(T, s);
  let lim = T.wmax ? T.wmax[p.seg] : WALL;
  for (const f of T.feats || []) if (f.t === 'zone') { const d = spanAt(T, s, f); if (d >= 0) lim = zoneWall(f, d, sg); }
  return lim;
}
function buildBlocks(T, blocks, root, th) {
  const boxes = [], glow = [], cyls = [], dods = [], icos = [], cones = [], signs = [];
  for (const f of blocks) {
    const rnd = rng(Math.round(f.s0) + 3);
    // (hasta la pared de verdad: en un lugar ancho, más allá de la común; si no,
    // entre el bloque dibujado y la pared quedaba aire que te ataja)
    const sm = f.s0 + f.len / 2;
    const la = Math.max(f.la, -paredEn(T, sm, -1)), lb = Math.min(f.lb, paredEn(T, sm, 1));
    const w = lb - la, cl = (la + lb) / 2, s = f.s0 + f.len / 2;
    if (f.k === 'troncos') {
      // troncos apilados de la tala, cruzados en la calle
      cyls.push(at(T, s, cl, 15, { sx: 15, sy: w, sz: 15, rx: Math.PI / 2, c: 0x6b4423 }));
      cyls.push(at(T, s + 4, cl + 20 * f.side, 36, { sx: 12, sy: w * 0.7, sz: 12, rx: Math.PI / 2, c: 0x7d5230 }));
      cyls.push(at(T, s, -f.side * (WALL + 30), 9, { sx: 18, sy: 18, sz: 18, c: 0x5a3a1e }));   // el tocón
    } else if (f.k === 'rocas') {
      // un derrumbe de la ladera: dos filas de piedras encimadas que llenan todo
      // el bloque con el que se choca (sin huecos de aire)
      // (de borde a borde: la de la punta no se pasa al carril libre)
      const n = Math.ceil((w - 48) / 30) + 1;
      for (const fila of [-1, 1]) for (let k = 0; k < n; k++) {
        const r = 34 + rnd() * 4, lat = la + 24 + ((w - 48) * k) / Math.max(1, n - 1);
        dods.push(at(T, s + fila * f.len / 4 + (rnd() - 0.5) * 6, lat, r * 0.5, { sx: r, sy: r * (0.7 + rnd() * 0.2), sz: r, ry: rnd() * TAU, c: rnd() < 0.5 ? 0x9a5a36 : 0x84502f }));
      }
    } else if (f.k === 'cabina') {
      // cabina del peaje: hormigón con techo de neón y ventanita (las de los bordes, muro)
      const borde = f.la < -1e3 || f.lb > 1e3;
      boxes.push(at(T, s, cl, borde ? 30 : 26, { sx: f.len, sy: borde ? 60 : 52, sz: Math.max(14, w), c: borde ? 0x2a2440 : 0x3a3448 }));
      if (!borde) {
        glow.push(at(T, s, cl, 55, { sx: f.len + 10, sy: 5, sz: Math.max(14, w) + 8, c: NEON[1] }));   // el techito
        glow.push(at(T, s - f.len / 2 - 1, cl, 34, { sx: 2, sy: 12, sz: Math.max(10, w - 4), c: 0xffe9a8 }));
      }
    } else if (f.k === 'contenedores') {
      // contenedores que se cayeron de la grúa
      const cols = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a];
      const L1 = Math.min(170, w - 20);
      // (el grande, contra la punta del bloque que da al medio de la calle: ahí es donde se choca)
      boxes.push(at(T, s, f.side > 0 ? la + L1 / 2 + 6 : lb - L1 / 2 - 6, 18, { sx: f.len, sy: 36, sz: L1, c: cols[Math.floor(rnd() * 4)] }));
      boxes.push(at(T, s, f.side > 0 ? lb - (w - L1) / 2 + 6 : la + (w - L1) / 2 - 6, 14, { sx: f.len, sy: 28, sz: Math.max(30, w - L1 - 20), c: cols[Math.floor(rnd() * 4)] }));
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
        // (encimados, sin huecos entre uno y otro: todo el bloque se choca)
        boxes.push(at(T, s, lat, 12, { sx: f.len, sy: 24, sz: w / n + 6, ry: at(T, s, 0, 0).ry + (rnd() - 0.5) * 0.1, c: cols[k % 4] }));
        if (rnd() < 0.6) boxes.push(at(T, s, lat, 33, { sx: f.len * 0.8, sy: 18, sz: w / n - 14, ry: at(T, s, 0, 0).ry + (rnd() - 0.5) * 0.5, c: cols[(k + 1) % 4] }));
      }
      for (let k = 0; k < 3; k++) cyls.push(at(T, s - f.len / 2 - 10, la + rnd() * w, 4, { sx: 12, sy: 8, sz: 12, c: 0x1a1a1c }));
    } else {
      // bloques de hielo que se desprendieron
      // (encimados, de punta a punta del bloque con el que se choca)
      const n = Math.ceil((w - 60) / 28) + 1;
      for (let k = 0; k < n; k++) {
        const r = 40 + rnd() * 4, lat = la + 30 + ((w - 60) * k) / Math.max(1, n - 1);
        // (apoyados en el piso, no enterrados: un bloque grande y esquirlas al pie)
        icos.push(at(T, s, lat, r * 0.6, { sx: r, sy: r * 0.75, sz: r, ry: rnd() * TAU, c: rnd() < 0.5 ? 0xa9d8f2 : 0xc8e8fa }));
        // (las esquirlas, adelante y atrás: de costado se pasarían al carril libre)
        for (let j = 0; j < 2; j++) { const rr = r * (0.3 + rnd() * 0.1); icos.push(at(T, s + (j ? 1 : -1) * (f.len / 2 - rr * 0.6), lat + (rnd() - 0.5) * 20, rr * 0.9, { sx: rr, sy: rr * 1.3, sz: rr, ry: rnd() * TAU, c: 0xdcf0fb })); }
      }
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  luzDe(glow); root.add(inst(['box', 1, 1, 1], glow, true));
  root.add(inst(['cyl', 1, 1, 1, 10], cyls));
  root.add(inst(['dod', 1], dods));
  root.add(inst(['ico', 1, 0], icos, false, { flatShading: true }));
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
  obra: [['#7d808c', 1.16], ['#3e3c44', 1.0], ['#5e5a62', 0.62]],
  lava: [['#2a1a16', 1.2], ['#ff6a1a', 1.0, 1], ['#ffc04a', 0.52, 1]],
};
function buildHole(f, root) {
  const layers = HOLE_STYLE[f.k] || HOLE_STYLE.obra;
  layers.forEach(([c, k, glow], n) => {
    const m = mesh(['circ', Math.round(f.r * k), 30], (glow ? bas : lam)({ color: c }));
    if (glow) liquido(m.material, 'lava');
    else if (f.k === 'hielo' && n > 0) liquido(m.material, 'agua');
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
    road: { valle: '#8a6a44', duna: '#c08850', hielo: '#e4ecf1', lago: '#e4ecf1', neon: '#4e4a5a', hardcore: '#5a3e30' },
    rut: { valle: '#6e5234', duna: '#a5713e', hielo: '#c9d7e0', lago: '#c9d7e0', neon: '#3e3a4a', hardcore: '#463024' },
  },
  pueblo: {
    road: { valle: ['#8d8478', '#7f776c'], duna: ['#c9a77a', '#b8966a'], hielo: ['#9aa3ab', '#8c959d'], lago: ['#9aa3ab', '#8c959d'], neon: ['#4a4a58', '#42424f'], hardcore: ['#4a4040', '#3f3636'] },
    walk: { neon: '#5c5c6a', hardcore: '#5a5050', duna: '#e2cfa8' },
    houses: {
      valle: [0xe8d8b0, 0xd98c5f, 0xf2efe6, 0xa8c8d8], duna: [0xd9b07a, 0xc98a5a, 0xe8c890],
      hielo: [0xc84a3a, 0x3a6aa8, 0xe8c040, 0xf2f2f2], lago: [0xc84a3a, 0x3a6aa8, 0xe8c040, 0xf2f2f2],
      neon: [0x3a3d50, 0x43465a], hardcore: [0x5a4a44, 0x4a3a36],
    },
    roof: { valle: 0x8a3a2a, hielo: 0xe9eef3, lago: 0xe9eef3, hardcore: 0x2a2224 },   // sin techo a dos aguas: terraza
  },
  fabrica: { floor: { hardcore: '#5a5254', neon: '#4c4a56' }, def: '#7d8088' },
  tunel: { floor: '#2e2f36', wall: 0x6a6d75 },
  // la cornisa: lo que hay abajo del precipicio en cada lugar
  cornisa: {
    abismo: { valle: '#33503a', duna: '#6a4428', hielo: '#4a6a84', lago: '#4a6a84', neon: '#363a50', hardcore: '#ff5a1a' },
    roca: { valle: '#6e6a5e', duna: '#a4653a', hielo: '#9fb1bf', lago: '#9fb1bf', neon: '#55566a', hardcore: '#3a2a2a' },
  },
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

// ---- los lugares de los mapas mega: cada uno se ve como lo que es, y sus
// bordes son sus cosas (los puestos de la feria, las vidrieras, las pilas de
// contenedores, las paredes de la fábrica), no una pared de autódromo
const ZONAS_LUGAR = {
  playa(c) {
    const { T, f, root, tk, rnd, W, kk, fuerte, inSpan, walk, boxes, glow, cyls, prisms, wlL, wlR } = c, sg = f.side || 1;
    // la arena, del murito de la rambla hasta el agua; la arena mojada en la orilla
    const tierra = (i) => (sg > 0 ? wlL(i) : wlR(i));
    const orilla = (i) => f.edge * kk(i) + (WALL + 10) * (1 - kk(i));
    const lado = (lo, hi) => (sg > 0 ? [lo, hi] : [(i) => -hi(i), (i) => -lo(i)]);
    const [a0, a1] = lado((i) => -tierra(i) - 14, orilla);
    root.add(ribbonFn(T, a0, a1, 1.2, '#e8d4a0', inSpan));
    const [m0, m1] = lado((i) => orilla(i) - 60, orilla);
    root.add(ribbonFn(T, m0, m1, 1.3, '#c8ae7a', fuerte));
    // el mar, con la espuma de la orilla
    const [w0, w1] = lado((i) => orilla(i), () => WALL + 560);
    const mar = ribbonFn(T, w0, w1, 1.0, '#2f7fbf', fuerte); liquido(mar.material, 'agua'); root.add(mar);
    const [d0, d1] = lado((i) => orilla(i) + 150, () => WALL + 560);
    const hondo = ribbonFn(T, d0, d1, 1.1, '#1f5f9a', fuerte); liquido(hondo.material, 'agua'); root.add(hondo);
    const [e0, e1] = lado((i) => orilla(i) - 2, (i) => orilla(i) + 12);
    root.add(ribbonFn(T, e0, e1, 1.4, '#f4fbff', fuerte));
    // la rambla: el murito, las palmeras y los faroles del otro lado
    rail(T, f.s0 + f.taper * 0.6, f.s0 + f.len - f.taper * 0.6, (s) => -sg * (W(s - f.s0, -sg) + 6), 14, 10, [0xd8ccb0, 0xc8bca0], boxes, 24);
    walk(110, 0.5, (s, d) => { const q = at(T, s, -sg * (W(d, -sg) + 40), 0); c.decor.push({ x: q.x, y: q.z, type: 'palm', s: 0.9 + rnd() * 0.4, r: rnd() * TAU, c: 0 }); });
    // toallas y lonas tiradas en la arena (planas: se pasa por arriba), y los puestos de guardavidas
    const col = [0xd8333a, 0x2f6db5, 0xf2c230, 0x3f8f4a, 0xe86aa0, 0xffffff];
    walk(70, 0.6, (s) => { if (rnd() < 0.5) glow.push(at(T, s, sg * (-150 + rnd() * 400), 1.6, { sx: 20, sy: 0.4, sz: 34, ry: rnd() * TAU, c: col[Math.floor(rnd() * col.length)] })); });
    walk(700, 0.8, (s) => {
      const lat = sg * (f.edge - 40);
      for (const [ox, oz] of [[-10, -10], [10, -10], [-10, 10], [10, 10]]) boxes.push(at(T, s + ox, lat + oz, 22, { sx: 3, sy: 44, sz: 3, c: 0xffffff }));
      boxes.push(at(T, s, lat, 50, { sx: 30, sy: 16, sz: 30, c: 0xd8333a }));
      prisms.push(at(T, s, lat, 64, { sx: 20, sy: 34, sz: 12, rz: Math.PI / 2, rx: -Math.PI / 2, c: 0xffffff }));
    });
    // boyas en el agua
    walk(160, 0.8, (s) => cyls.push(at(T, s, sg * (f.edge + 120 + rnd() * 140), 3, { sx: 6, sy: 6, sz: 6, c: 0xff6a1a })));
  },
  feria(c) {
    const { T, f, root, rnd, W, inSpan, fuerte, walk, boxes, glow, prisms, wlL, wlR } = c;
    // adoquines
    root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, 1.2, '#8a7e70', (i) => inSpan(i) && i % 2 === 0));
    root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, 1.2, '#7e7266', (i) => inSpan(i) && i % 2 === 1));
    // los puestos en fila de los dos lados: mostrador, toldo a rayas y la mercadería
    const toldos = [[0xd8333a, 0xffffff], [0x2f6db5, 0xffffff], [0x3f8f4a, 0xf2e8c8], [0xf2c230, 0xd8333a]];
    const fruta = [0xe8412a, 0xf29a2a, 0xf2d230, 0x6ab03a, 0x8a3ab0];
    walk(64, 0.55, (s, d) => {
      for (const sg of [-1, 1]) {
        const w = W(d, sg), t = toldos[Math.floor(rnd() * toldos.length)];
        boxes.push(at(T, s, sg * (w + 24), 13, { sx: 56, sy: 26, sz: 40, c: 0x8a6a44 }));               // mostrador
        for (let k = 0; k < 4; k++) boxes.push(at(T, s - 21 + k * 14, sg * (w + 12), 28, { sx: 12, sy: 6, sz: 14, c: fruta[Math.floor(rnd() * fruta.length)] }));
        for (let k = 0; k < 4; k++) boxes.push(at(T, s - 21 + k * 14, sg * (w + 20), 46, { sx: 14, sy: 2, sz: 54, rx: sg * 0.35, c: t[k % 2] }));   // el toldo
        boxes.push(at(T, s - 27, sg * (w + 2), 22, { sx: 3, sy: 44, sz: 3, c: 0x5a4a3a }));
      }
    });
    // guirnaldas de lamparitas cruzando la calle
    walk(120, 0.7, (s, d) => {
      const wl = W(d, -1), wr = W(d, 1);
      for (let k = 0; k <= 10; k++) { const u = k / 10, lat = -wl + (wl + wr) * u; glow.push(at(T, s + 30 * Math.sin(u * Math.PI), lat, 72 - 14 * Math.sin(u * Math.PI), { sx: 4, sy: 4, sz: 4, c: [0xffd27a, 0xff6a6a, 0x7affb0][k % 3] })); }
    });
  },
  galeria(c) {
    const { T, f, root, rnd, W, inSpan, fuerte, walk, boxes, glow, wlL, wlR } = c;
    // piso de mosaico (en damero) y una franja de granito al medio
    root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, 1.2, '#d8d2c6', (i) => inSpan(i) && Math.floor(i / 2) % 2 === 0));
    root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, 1.2, '#c4bdb0', (i) => inSpan(i) && Math.floor(i / 2) % 2 === 1));
    root.add(ribbonFn(T, () => -40, () => 40, 1.35, '#8a8478', fuerte));
    // las vidrieras de los locales, una pegada a la otra, con su cartel
    const marcos = [0x2a2a30, 0x5a3a2a, 0xe0e0e0, 0x3a4a6a];
    const vidrio = [0xffe8b0, 0xb0e8ff, 0xffc0d8, 0xd8ffb0, 0xfff4e0];
    walk(90, 0.6, (s, d) => {
      for (const sg of [-1, 1]) {
        const w = W(d, sg);
        boxes.push(at(T, s, sg * (w + 40), 50, { sx: 86, sy: 100, sz: 70, c: marcos[Math.floor(rnd() * marcos.length)] }));
        glow.push(at(T, s, sg * (w + 4.5), 32, { sx: 70, sy: 52, sz: 1, c: vidrio[Math.floor(rnd() * vidrio.length)] }));
        glow.push(at(T, s, sg * (w + 4.5), 72, { sx: 50, sy: 10, sz: 1, c: NEON[Math.floor(rnd() * 3)] }));
      }
    });
    // el techo de vidrio: las vigas de hierro y las lámparas colgadas
    walk(130, 0.85, (s, d) => {
      const wl = W(d, -1), wr = W(d, 1);
      boxes.push(at(T, s, (wr - wl) / 2, 112, { sx: 8, sy: 6, sz: wl + wr + 80, c: 0x3a3d44 }));
      for (const lat of [-80, 80]) glow.push(at(T, s + 65, lat, 96, { sx: 10, sy: 6, sz: 10, c: 0xfff2c8 }));
    });
  },
  escalinata(c) {
    const { T, f, root, tk, rnd, W, inSpan, fuerte, walk, boxes, glow, casas, wlL, wlR } = c;
    // los escalones: piedra clara y oscura alternada, de pared a pared
    root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, 1.2, '#b8ae9c', (i) => inSpan(i) && i % 2 === 0));
    root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, 1.2, '#968c7c', (i) => inSpan(i) && i % 2 === 1));
    casas(0.4);
    // las ventanas encendidas y la lamparita de cada puerta (de noche, es lo que se ve)
    walk(34, 0.4, (s, d) => {
      for (const sg of [-1, 1]) {
        if (rnd() < 0.6) glow.push(at(T, s, sg * (W(d, sg) + 5.4), 22 + Math.floor(rnd() * 2) * 16, { sx: 12, sy: 10, sz: 1, c: rnd() < 0.7 ? 0xffd27a : 0xbfe0ff }));
        if (rnd() < 0.3) { glow.push(at(T, s, sg * (W(d, sg) + 3), 30, { sx: 5, sy: 5, sz: 5, c: 0xffe8a0 })); glow.push(at(T, s, sg * (W(d, sg) - 16), 1.6, { sx: 34, sy: 0.3, sz: 30, c: tk === 'neon' ? 0x6a5a3a : 0xc8b890 })); }
      }
    });
    // las sogas de ropa tendida de casa a casa y las macetas en los umbrales
    const ropa = [0xffffff, 0xd8333a, 0x2f6db5, 0xf2c230, 0xe86aa0, 0x6ab03a];
    walk(150, 0.6, (s, d) => {
      const wl = W(d, -1), wr = W(d, 1);
      boxes.push(at(T, s, (wr - wl) / 2, 66, { sx: 1.5, sy: 1.5, sz: wl + wr + 30, c: 0x3a3a3a }));
      for (let k = 0; k < 5; k++) boxes.push(at(T, s, -wl + 30 + rnd() * (wl + wr - 60), 58, { sx: 3, sy: 14, sz: 12, c: ropa[Math.floor(rnd() * ropa.length)] }));
    });
    walk(70, 0.5, (s, d) => { const sg = rnd() < 0.5 ? -1 : 1; boxes.push(at(T, s, sg * (W(d, sg) + 2), 5, { sx: 9, sy: 10, sz: 9, c: 0xb05a3a })); c.sphs.push(at(T, s, sg * (W(d, sg) + 2), 13, { sx: 9, sy: 8, sz: 9, c: 0x4a8a3a })); });
  },
  contenedores(c) {
    const { T, f, root, rnd, W, inSpan, fuerte, walk, boxes, glow, wlL, wlR } = c;
    root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, 1.2, '#8c8a84', inSpan));
    // las líneas pintadas de las calles del patio
    for (const l of [-280, -140, 0, 140, 280]) root.add(ribbonFn(T, () => l - 3, () => l + 3, 1.5, '#e0b028', (i) => fuerte(i) && Math.floor(i / 2) % 2 === 0));
    // el borde: pilas de contenedores de dos y tres pisos
    const cols = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a, 0x8a8f98, 0xe0e0e0, 0x6a3a8a];
    walk(126, 0.3, (s, d) => {
      for (const sg of [-1, 1]) {
        const n = 2 + Math.floor(rnd() * 2);
        for (let k = 0; k < n; k++) for (const o of [0, 1]) boxes.push(at(T, s, sg * (W(d, sg) + 28 + o * 50), 15 + k * 30, { sx: 120, sy: 28, sz: 46, c: cols[Math.floor(rnd() * cols.length)] }));
      }
    });
    // las grúas pórtico que cruzan el patio por arriba
    walk(700, 0.8, (s, d) => {
      const wl = W(d, -1) + 130, wr = W(d, 1) + 130, mid = (wr - wl) / 2;
      for (const sg of [-1, 1]) for (const o of [-40, 40]) boxes.push(at(T, s + o, sg > 0 ? wr : -wl, 95, { sx: 12, sy: 190, sz: 12, c: 0xd8a020 }));
      for (const o of [-40, 40]) boxes.push(at(T, s + o, mid, 192, { sx: 14, sy: 16, sz: wl + wr + 20, c: 0xd8a020 }));
      boxes.push(at(T, s, mid + (rnd() - 0.5) * 300, 178, { sx: 70, sy: 22, sz: 50, c: 0x4a4d55 }));
      glow.push(at(T, s, mid, 204, { sx: 10, sy: 4, sz: 10, c: 0xff3020 }));
    });
  },
  planta(c) {
    const { T, f, root, rnd, W, R, inSpan, fuerte, walk, boxes, glow, cyls, wlL, wlR } = c;
    // piso de hormigón pintado, con los pasillos marcados
    root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, 1.2, '#6a726c', inSpan));
    for (const sg of [-1, 1]) root.add(ribbonFn(T, (i) => (sg > 0 ? c.rdR(i) - 34 : -c.rdL(i) + 28), (i) => (sg > 0 ? c.rdR(i) - 28 : -c.rdL(i) + 34), 1.5, '#e0b028', fuerte));
    // las paredes altas de chapa con la fila de ventanas, y adentro las cintas
    // transportadoras y los cajones de pescado contra las paredes
    for (const sg of [-1, 1]) rail(T, f.s0 + f.taper * 0.5, f.s0 + f.len - f.taper * 0.5, (s) => sg * (W(s - f.s0, sg) + 10), 112, 16, [0x7e868c, 0x747c82], boxes, 24);
    walk(40, 0.8, (s, d) => { for (const sg of [-1, 1]) glow.push(at(T, s, sg * (W(d, sg) + 1.5), 82, { sx: 30, sy: 14, sz: 1, c: 0xbfe0ff })); });
    walk(80, 0.7, (s, d) => {
      for (const sg of [-1, 1]) {
        boxes.push(at(T, s, sg * (W(d, sg) - 12), 10, { sx: 80, sy: 4, sz: 22, c: 0x2a2c30 }));                        // la cinta
        for (const o of [-30, 30]) boxes.push(at(T, s + o, sg * (W(d, sg) - 12), 4, { sx: 4, sy: 8, sz: 20, c: 0x5a5d64 }));
        if (rnd() < 0.6) boxes.push(at(T, s + rnd() * 40, sg * (W(d, sg) - 12), 15, { sx: 16, sy: 8, sz: 14, c: rnd() < 0.5 ? 0x3a7ab5 : 0xd8d8d8 }));
      }
    });
    // el techo: cabriadas, caños que corren a lo largo y los tubos de luz
    walk(110, 0.9, (s, d) => {
      const wl = W(d, -1), wr = W(d, 1), mid = (wr - wl) / 2;
      boxes.push(at(T, s, mid, 120, { sx: 8, sy: 14, sz: wl + wr + 30, c: 0x4a4d55 }));
      for (const lat of [-90, 90]) glow.push(at(T, s, lat, 112, { sx: 40, sy: 3, sz: 6, c: 0xf4fff4 }));
    });
    for (const lat of [-(R(f.len / 2, -1) - 20), R(f.len / 2, 1) - 20]) {
      const lista = [];
      rail(T, f.s0 + f.taper, f.s0 + f.len - f.taper, () => lat, 7, 7, [0x9a5a3a], lista, 30, 104);
      boxes.push(...lista);
    }
    // los portones de la carga, con su franja
    for (const d of [f.taper * 0.5, f.len - f.taper * 0.5]) {
      const wl = W(d, -1), wr = W(d, 1), mid = (wr - wl) / 2, ancho = wl + wr + 40;
      boxes.push(at(T, sOfZ(f, d), mid, 116, { sx: 26, sy: 20, sz: ancho + 30, c: 0x7e868c }));
      for (let k = 0; k < 8; k++) glow.push(at(T, sOfZ(f, d), mid - ancho / 2 + (k + 0.5) * ancho / 8, 127, { sx: 27, sy: 1, sz: ancho / 16, c: k % 2 ? 0x1a1a1a : 0xf2c230 }));
    }
  },
  muelle(c) {
    const { T, f, root, rnd, kk, inSpan, fuerte, walk, boxes, cyls } = c;
    const borde = (i) => f.edge * kk(i) + (WALL + 10) * (1 - kk(i));
    // las tablas, a lo largo, de dos tonos
    root.add(ribbonFn(T, (i) => -borde(i), (i) => borde(i), 1.2, '#9a7448', (i) => inSpan(i) && i % 2 === 0));
    root.add(ribbonFn(T, (i) => -borde(i), (i) => borde(i), 1.2, '#8a6640', (i) => inSpan(i) && i % 2 === 1));
    for (const sg of [-1, 1]) {
      const [w0, w1] = sg > 0 ? [borde, () => WALL + 420] : [() => -(WALL + 420), (i) => -borde(i)];
      const agua = ribbonFn(T, w0, w1, 0.9, '#25668f', fuerte); liquido(agua.material, 'agua'); root.add(agua);
      // los pilotes (también fuera del muelle: los que quedaron del viejo) y los bolardos
      walk(60, 0.3, (s) => cyls.push(at(T, s, sg * (f.edge + 6), 4, { sx: 7, sy: 16, sz: 7, c: 0x4a3a2a })));
      walk(150, 0.6, (s) => cyls.push(at(T, s, sg * (f.edge - 8), 6, { sx: 5, sy: 12, sz: 5, c: 0x2a2a30 })));
      // los barcos de pesca amarrados
      walk(320, 0.7, (s) => {
        const lat = sg * (f.edge + 90 + rnd() * 40), col = [0xd8333a, 0x2f6db5, 0xe0e0e0, 0x3f8f4a][Math.floor(rnd() * 4)];
        boxes.push(at(T, s, lat, 6, { sx: 130, sy: 16, sz: 44, c: col }));
        boxes.push(at(T, s - 20, lat, 24, { sx: 40, sy: 22, sz: 30, c: 0xf0f0ea }));
        boxes.push(at(T, s + 30, lat, 40, { sx: 3, sy: 60, sz: 3, c: 0x5a4a3a }));
      });
    }
  },
  techos(c) {
    const { T, f, root, rnd, W, inSpan, walk, boxes, wlL, wlR } = c;
    const ep = T._enPuente || [];
    const huecos = (T.feats || []).filter((w) => w.t === 'water' && spanAt(T, w.s0, f) >= 0);
    const libre = (i) => inSpan(i) && !huecos.some((w) => spanAt(T, T.cum[i], w) >= 0);
    // arriba: la membrana de los techos; en las rampas, el hormigón de la carga
    root.add(ribbonFn(T, (i) => -wlL(i) - 30, (i) => wlR(i) + 30, 1.2, '#55555c', (i) => libre(i) && ep[i] === 3 && i % 3 !== 0));
    root.add(ribbonFn(T, (i) => -wlL(i) - 30, (i) => wlR(i) + 30, 1.2, '#4c4c53', (i) => libre(i) && ep[i] === 3 && i % 3 === 0));
    root.add(ribbonFn(T, (i) => -wlL(i) - 10, (i) => wlR(i) + 10, 1.2, '#8c8a84', (i) => libre(i) && ep[i] !== 3));
    // las barandas de las rampas
    for (const sg of [-1, 1]) {
      const lista = [];
      rail(T, f.s0, f.s0 + f.len, (s) => sg * (W(s - f.s0, sg) + 8), 16, 6, [0xd8a020, 0x2a2a30], lista, 24);
      boxes.push(...lista);
    }
  },
  obra(c) {
    const { T, f, root, rnd, W, inSpan, fuerte, walk, boxes, glow, cyls, sphs, wlL, wlR } = c;
    root.add(ribbonFn(T, (i) => -wlL(i) - 14, (i) => wlR(i) + 14, 1.2, '#9a7a52', inSpan));
    for (const l of [-60, -40, 40, 60]) root.add(ribbonFn(T, () => l - 5, () => l + 5, 1.35, '#86683f', fuerte));
    // el borde: separadores de plástico naranjas y blancos, con conos adelante
    for (const sg of [-1, 1]) rail(T, f.s0 + f.taper * 0.4, f.s0 + f.len - f.taper * 0.4, (s) => sg * (W(s - f.s0, sg) + 8), 18, 12, [0xff6a1a, 0xf4f4f0], boxes, 22);
    walk(60, 0.4, (s, d) => { for (const sg of [-1, 1]) c.prisms.push(at(T, s, sg * (W(d, sg) - 8), 9, { sx: 7, sy: 18, sz: 7, c: 0xff6a1a })); });
    // andamios, montañas de tierra, caños y hierros, una hormigonera
    walk(260, 0.5, (s, d) => {
      const sg = rnd() < 0.5 ? -1 : 1, lat = sg * (W(d, sg) + 70);
      if (rnd() < 0.5) {
        for (let x = -1; x <= 1; x++) for (let y = 0; y < 3; y++) {
          boxes.push(at(T, s + x * 30, lat, 20 + y * 40, { sx: 3, sy: 40, sz: 3, c: 0x8a8e94 }));
          boxes.push(at(T, s, lat, 40 + y * 40, { sx: 64, sy: 3, sz: 26, c: 0x9a7a4a }));
        }
      } else sphs.push(at(T, s, lat, 6, { sx: 70, sy: 34, sz: 50, c: 0x8a6a42 }));
    });
    walk(400, 0.7, (s, d) => {
      const sg = rnd() < 0.5 ? -1 : 1, lat = sg * (W(d, sg) + 50);
      boxes.push(at(T, s, lat, 14, { sx: 70, sy: 24, sz: 34, c: 0xe0e0e0 }));
      cyls.push(at(T, s - 10, lat, 34, { sx: 18, sy: 32, sz: 18, rz: 1.1, c: 0xf2c230 }));
    });
    // la grúa torre
    const sT = f.s0 + f.len * 0.5, latT = W(f.len * 0.5, 1) + 120;
    boxes.push(at(T, sT, latT, 160, { sx: 16, sy: 320, sz: 16, c: 0xf2c230 }));
    boxes.push(at(T, sT, latT - 150, 318, { sx: 10, sy: 10, sz: 420, c: 0xf2c230 }));
    boxes.push(at(T, sT, latT + 80, 314, { sx: 30, sy: 20, sz: 40, c: 0x6a6e76 }));
    glow.push(at(T, sT, latT, 326, { sx: 6, sy: 6, sz: 6, c: 0xff3020 }));
  },
};
const sOfZ = (f, d) => f.s0 + d;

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
  // (en las puntas el piso del lugar no corta derecho: se angosta en una lengua
  // redondeada que se mete en la calle de antes, así el cambio es progresivo)
  const lengua = (i) => Math.sqrt(Math.min(1, kk(i) * 1.8));
  const piso = (color, h) => root.add(ribbonFn(T, (i) => (-wlL(i) - 12) * lengua(i), (i) => (wlR(i) + 12) * lengua(i), h, color, inSpan));
  const calle = (color, h, onAt) => root.add(ribbonFn(T, (i) => -rdL(i) * lengua(i), (i) => rdR(i) * lengua(i), h, color, onAt || inSpan));
  const veredas = (color) => {
    root.add(ribbonFn(T, (i) => rdR(i), (i) => wlR(i) + 4, 3.0, color, inSpan));
    root.add(ribbonFn(T, (i) => -wlL(i) - 4, (i) => -rdL(i), 3.0, color, inSpan));
    root.add(ribbonFn(T, (i) => rdR(i), (i) => rdR(i) + 4, 3.3, '#9a958c', inSpan));
    root.add(ribbonFn(T, (i) => -rdL(i) - 4, (i) => -rdL(i), 3.3, '#9a958c', inSpan));
  };
  // casas pegadas al borde, con techo a dos aguas o terraza con ventanas
  // (con relieve, el pueblo sigue para los costados: las calles que salen cortan
  // la fila de casas; se eligen acá y las usa también el resto del pueblo)
  if (T.relieve && (f.k === 'pueblo' || f.k === 'plaza')) {
    f._calles = {};
    for (const sg of [-1, 1]) {
      const cs = [];
      let d = 140 + rnd() * 80;
      while (d < f.len - 120) { if (zoneK(f, d) >= 0.8) cs.push(d); d += 300 + rnd() * 160; }
      f._calles[sg] = cs;
    }
  }
  const casas = (kMin) => {
    const L = ZONE_LOOK.pueblo, pal = L.houses[tk] || L.houses.valle, roof = L.roof[tk];
    for (const sg of [-1, 1]) {
      let d = 30 + rnd() * 30;
      while (d < f.len - 40) {
        const A = 70 + rnd() * 40, dm = d + A / 2;
        if (f._calles && f._calles[sg].some((c) => Math.abs(dm - c) < 34 + A / 2 + 4)) { d += A + 8; continue; }
        if (zoneK(f, dm) > kMin) {
          const w = W(dm, sg), dep = 70 + rnd() * 30, h = 34 + rnd() * 22;
          const p = pointAt(T, sOf(dm)), lat = sg * (w + 6 + dep / 2);
          if (libre(T, p.x + p.nx * lat, p.y + p.ny * lat, sOf(dm), WALL + 30 + dep / 2)) {
            const c = pal[Math.floor(rnd() * pal.length)];
            boxes.push(at(T, sOf(dm), lat, h / 2, { sx: A, sy: h, sz: dep, c }));
            if (roof != null) detallesCasa(T, boxes, rnd, sOf(dm), lat, A, dep, h, c, false);
            if (roof != null) prisms.push(at(T, sOf(dm), lat, h + 11, { sx: (dep + 8) / 1.732, sy: A + 6, sz: 22, rz: Math.PI / 2, rx: -Math.PI / 2, c: roof }));
            else glow.push(at(T, sOf(dm), sg * (w + 5), h * 0.6, { sx: A * 0.7, sy: 5, sz: 2, c: tk === 'neon' ? NEON[Math.floor(rnd() * 3)] : 0xffd27a }));
          }
        }
        d += A + 8 + rnd() * 18;
      }
    }
  };
  const faroles = () => {};   // (los faroles con cuerpo vienen de T.props)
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
  // el borde con el que se choca, siempre a la vista (antes, donde no entraba
  // una casa o un contenedor, se chocaba contra nada): un murito en el pueblo,
  // una baranda de hormigón en la fábrica y el puerto
  const borde = (h, grosor, cols, sep) => {
    const t0 = f.taper * 0.8;
    for (const sg of [-1, 1]) rail(T, f.s0 + t0, f.s0 + f.len - t0, (s) => sg * (W(s - f.s0, sg) + sep), h, grosor, cols, boxes, 22);
  };
  if (f.k === 'pueblo' || f.k === 'plaza') borde(14, 7, tk === 'neon' ? [0x5a586a, 0x64627a] : [0xb8ae9c, 0xa89e8c], 5);
  else if (f.k === 'fabrica' || (f.k === 'explanada' && tk !== 'lago' && tk !== 'duna' && !(tk === 'hardcore' && T.terreno))) borde(20, 12, [0x9a9aa2, 0xe0b028], 7);

  if (f.k === 'tierra') {
    const L = ZONE_LOOK.tierra;
    piso(th.runoff, 0.7);
    calle(L.road[tk] || L.road.valle, 1.2);
    for (const c of [-48, 48]) root.add(ribbonFn(T, (i) => c - 7 * kk(i), (i) => c + 7 * kk(i), 1.35, L.rut[tk] || L.rut.valle, inSpan));
    // alambrado de madera
    const wood = tk === 'neon' ? 0x6a5a50 : 0x8a6a44;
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
    // (los canteros de la plaza, con su árbol, también vienen de T.props)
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
    } else if (tk === 'duna' || (tk === 'hardcore' && T.terreno)) {
      // un salar (o un llano de ceniza): piso agrietado y piedras en el borde
      const salar = tk === 'duna';
      piso(salar ? '#e6d2ac' : '#4a3a36', 1.2);
      walk(60, 0.6, (s, d) => cyls.push(at(T, s, -R(d, -1) + rnd() * (R(d, -1) + R(d, 1)), 1.5, { sx: 40 + rnd() * 70, sy: 0.3, sz: 2.5, ry: rnd() * TAU, c: salar ? 0xc4ab80 : 0x2e2224 })));
      walk(34, 0.3, (s, d) => { for (const sg of [-1, 1]) { const r = 14 + rnd() * 12; sphs.push(at(T, s, sg * (W(d, sg) + 10), r * 0.4, { sx: r * 1.3, sy: r * 0.8, sz: r, c: salar ? 0xa4784e : 0x3a2a26 })); } });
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
  } else if (f.k === 'cornisa') {
    // la calle va por el borde: de los dos lados, el borde rayado y el vacío
    const L = ZONE_LOOK.cornisa, abismo = L.abismo[tk] || '#101014', roca = L.roca[tk] || '#6e6a5e';
    const lava = tk === 'hardcore' && !T.terreno, brilla = lava || tk === 'neon';
    // (va por la ladera: del lado alto, en vez de precipicio, la pared de roca cortada)
    const alto = (sg) => !f.both && sg !== f.side;
    const bordeL = (sg) => (i) => (alto(sg) ? window.Tracks.ROCA_CORTE : f.edge) * kk(i) + (WALL + 10) * (1 - kk(i));
    root.add(ribbonFn(T, (i) => -bordeL(-1)(i), (i) => bordeL(1)(i), 1.1, th.road, inSpan));
    for (const sg of [-1, 1]) {
      const de = (fn) => (sg > 0 ? fn : (i) => -fn(i));
      const par = (a, b) => (sg > 0 ? [a, b] : [de(b), de(a)]);
      const borde = bordeL(sg);
      if (alto(sg)) {
        // al pie de la pared: la cuneta de piedra y unas rocas que se cayeron
        const [q0, q1] = par((i) => borde(i) - 16, (i) => borde(i) + 4);
        root.add(ribbonFn(T, q0, q1, 1.25, roca, fuerte));
        walk(140, 0.5, (s) => { const r = 8 + rnd() * 14; sphs.push(at(T, s, sg * (window.Tracks.ROCA_CORTE + 6 + rnd() * 16), r * 0.4, { sx: r, sy: r * 0.7, sz: r, c: 0x8a8478 })); });
        continue;
      }
      // el filo de roca y, más allá, el fondo del precipicio
      const [r0, r1] = par((i) => borde(i), (i) => borde(i) + 30);
      root.add(ribbonFn(T, r0, r1, 1.25, roca, fuerte));
      const [a0, a1] = par((i) => borde(i) + 30, () => WALL + 200);
      if (!T.terreno) root.add(ribbonFn(T, a0, a1, 1.0, abismo, fuerte, brilla));
      if (!lava && !T.terreno) {
        // la pared del precipicio que baja, cada vez más en sombra
        const cara = new THREE.Color(roca);
        for (let k = 0; k < 3; k++) {
          const [c0, c1] = par((i) => borde(i) + 30 + k * 22, (i) => borde(i) + 52 + k * 22);
          root.add(ribbonFn(T, c0, c1, 1.05, '#' + cara.clone().multiplyScalar(0.62 - k * 0.2).getHexString(), fuerte, true));
        }
      }
      // del otro lado del vacío, el filo de enfrente
      const [o0, o1] = par(() => WALL + 200, () => WALL + 222);
      if (!T.terreno) root.add(ribbonFn(T, o0, o1, 1.25, roca, fuerte));
      // rayas amarillas y negras justo antes del borde, para que se vea dónde termina
      const [y0, y1] = par((i) => borde(i) - 12, (i) => borde(i));
      // (en los mapas grandes no: el precipicio ya se ve, y las rayas son de autódromo)
      if (!T.terreno) {
        root.add(ribbonFn(T, y0, y1, 1.4, '#f2c230', (i) => fuerte(i) && Math.floor(i / 2) % 2 === 0, true));
        root.add(ribbonFn(T, y0, y1, 1.4, '#1a1a1e', (i) => fuerte(i) && Math.floor(i / 2) % 2 === 1, true));
      }
      // piedras sueltas abajo, para que se note la profundidad (en la lava, burbujas)
      walk(80, 0.8, (s) => {
        const lat = sg * (f.edge + 70 + rnd() * 320), r = 12 + rnd() * 26;
        const p = pointAt(T, s);
        if (!libre(T, p.x + p.nx * lat, p.y + p.ny * lat, s, WALL + 40)) return;
        // en la lava, burbujas; en el vacío, nada: así se ve hondo
        if (lava) cyls.push(at(T, s, lat, 1.3, { sx: r, sy: 0.5, sz: r * 0.8, ry: rnd() * TAU, c: 0xffc04a }));
      });
    }
  } else if (f.k === 'galpon') {
    // por adentro de un galpón: piso de hormigón con líneas, paredes de chapa
    // altas, cabriadas y tragaluces (el techo, abierto: se ven los autos)
    const seco = tk === 'duna', urb = tk === 'neon';
    piso(urb ? '#5a5a62' : '#8d8a82', 1.2);
    for (const c of [-150, 0, 150]) root.add(ribbonFn(T, () => c - 3, () => c + 3, 1.5, c ? '#e0b028' : '#f4f4f0', (i) => fuerte(i) && Math.floor(i / 2) % 2 === 0));
    const chapa = urb ? [0x6a6e78, 0x5e626c] : seco ? [0xa8643c, 0x9a5a36] : [0x8a9aa2, 0x7e8e96];
    for (const sg of [-1, 1]) rail(T, f.s0 + f.taper * 0.5, f.s0 + f.len - f.taper * 0.5, (s) => sg * (W(s - f.s0, sg) + 10), 96, 16, chapa, boxes, 24);
    walk(120, 0.9, (s, d) => {
      const wl = W(d, -1), wr = W(d, 1), mid = (wr - wl) / 2, ancho = wl + wr + 30;
      boxes.push(at(T, s, mid, 104, { sx: 8, sy: 12, sz: ancho, c: 0x4a4d55 }));       // cabriada
      for (const sg of [-1, 1]) boxes.push(at(T, s, sg * (W(d, sg) + 4), 52, { sx: 12, sy: 104, sz: 12, c: 0x4a4d55 }));   // columna
      glow.push(at(T, s, mid, 98, { sx: 10, sy: 3, sz: ancho * 0.6, c: 0xfff2c8 }));   // tubos de luz
    });
    // pallets y estanterías contra las paredes
    walk(70, 0.8, (s, d) => {
      for (const sg of [-1, 1]) {
        if (rnd() < 0.35) continue;
        const pisos = 1 + Math.floor(rnd() * 3);
        for (let k = 0; k < pisos; k++) boxes.push(at(T, s, sg * (W(d, sg) - 18), 7 + k * 15, { sx: 46, sy: 13, sz: 26, c: k % 2 ? 0xb08a5a : 0x9a7648 }));
      }
    });
    // los portones de entrada y salida
    for (const d of [f.taper * 0.5, f.len - f.taper * 0.5]) {
      const wl = W(d, -1), wr = W(d, 1), mid = (wr - wl) / 2, ancho = wl + wr + 40;
      boxes.push(at(T, sOf(d), mid, 104, { sx: 26, sy: 18, sz: ancho + 30, c: chapa[0] }));
      for (let k = 0; k < 8; k++) glow.push(at(T, sOf(d), mid - ancho / 2 + (k + 0.5) * ancho / 8, 114, { sx: 27, sy: 1, sz: ancho / 16, c: k % 2 ? 0x1a1a1a : 0xf2c230 }));
    }
  } else if (f.k === 'lecho') {
    // por el lecho del río: canto rodado, el agua baja corriendo por el medio y
    // las barrancas de los costados
    const seco = tk === 'duna', helado = tk === 'hielo' || tk === 'lago';
    piso(seco ? '#b89a72' : helado ? '#c8d4dc' : '#8a8a80', 1.2);
    const agua = ribbonFn(T, (i) => -70 * kk(i) + 20 * Math.sin(i * 0.15), (i) => 90 * kk(i) + 20 * Math.sin(i * 0.15), 1.4, helado ? '#bcd8ea' : seco ? '#7a9a9a' : '#5a8aa0', fuerte);
    liquido(agua.material, 'agua');
    root.add(agua);
    walk(28, 0.4, (s, d) => {
      const r = 4 + rnd() * 9;
      sphs.push(at(T, s + rnd() * 20, (rnd() * 2 - 1) * R(d, 1) * 0.95, r * 0.25, { sx: r, sy: r * 0.5, sz: r * 0.8, c: seco ? 0xa08460 : 0x9a968c }));
    });
    // barrancas: piedra amontonada y, más arriba, el monte
    walk(36, 0.2, (s, d) => {
      for (const sg of [-1, 1]) {
        const r = 22 + rnd() * 24;
        sphs.push(at(T, s, sg * (W(d, sg) + r * 0.4), r * 0.35, { sx: r * 1.4, sy: r * 0.9, sz: r, c: seco ? 0x9a6a46 : 0x7a766c }));
      }
    });
    // troncos varados
    walk(260, 0.8, (s, d) => cyls.push(at(T, s, (rnd() < 0.5 ? -1 : 1) * (R(d, 1) - 20), 5, { sx: 6, sy: 70 + rnd() * 50, sz: 6, rx: Math.PI / 2, ry: rnd() * TAU, c: 0x6a5238 })));
  } else if (f.k === 'campo') {
    // campo abierto: pasto (o arena, o nieve), las huellas de los que pasaron,
    // fardos de pasto y un alambrado lejos
    const seco = tk === 'duna', helado = tk === 'hielo' || tk === 'lago';
    piso(seco ? '#d8b88a' : helado ? '#eef3f6' : tk === 'neon' ? '#3a4a3a' : '#7a9a4a', 1.2);
    for (const c of [-200, -60, 70, 210]) root.add(ribbonFn(T, (i) => c - 10 * kk(i) + 30 * Math.sin(i * 0.05 + c), (i) => c + 10 * kk(i) + 30 * Math.sin(i * 0.05 + c), 1.35, seco ? '#c29a6a' : helado ? '#cfdbe3' : '#8a7a50', fuerte));
    const wood = 0x8a6a44;
    walk(60, 0.05, (s, d) => { for (const sg of [-1, 1]) boxes.push(at(T, s, sg * (W(d, sg) + 6), 12, { sx: 6, sy: 24, sz: 6, c: wood })); });
    for (const sg of [-1, 1]) for (const y0 of [9, 18]) rail(T, f.s0 + 6, f.s0 + f.len - 6, (s) => sg * (W(s - f.s0, sg) + 6), 2, 2, [0x9a9a9a], boxes, 30, y0);
    // fardos y matas sueltas por el campo, pero no en el medio
    walk(90, 0.6, (s, d) => {
      for (const sg of [-1, 1]) {
        if (rnd() < 0.4) continue;
        const lat = sg * (W(d, sg) - 30 - rnd() * 40);
        if (seco) sphs.push(at(T, s, lat, 6, { sx: 18, sy: 14, sz: 16, c: 0x8a7a4a }));
        else cyls.push(at(T, s, lat, 12, { sx: 14, sy: 22, sz: 14, rx: Math.PI / 2, c: helado ? 0xe8e4d8 : 0xd8b860 }));
      }
    });
  } else if (ZONAS_LUGAR[f.k]) {
    ZONAS_LUGAR[f.k]({ T, f, root, th, tk, rnd, W, R, kk, fuerte, inSpan, walk, sOf, boxes, glow, cyls, prisms, sphs, decor, casas, rdL, rdR, wlL, wlR });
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
    const marA = ribbonFn(T, w0, w1, 0.9, water, fuerte);
    const [d0, d1] = flip(() => f.edge + 120, mar1);
    const marB = ribbonFn(T, d0, d1, 1.0, deep, fuerte);
    liquido(marA.material, 'agua'); liquido(marB.material, 'agua');
    root.add(marA, marB);
    const [e0, e1] = flip(() => f.edge - 4, () => f.edge + 10);
    root.add(ribbonFn(T, e0, e1, 1.1, '#f4fbff', fuerte));
    // del lado de tierra: médanos o bancos de nieve, y témpanos en el agua
    walk(40, 0.3, (s, d) => sphs.push(at(T, s, -sg * (W(d, -sg) + 18), 4, { sx: 24 + rnd() * 10, sy: 10 + rnd() * 6, sz: 18, c: helado ? 0xf4f8fb : 0xe2c48a })));
    walk(70, 0.8, (s) => { const r = 10 + rnd() * 20; cyls.push(at(T, s, sg * (f.edge + 60 + rnd() * 300), 1.8, { sx: r, sy: 2, sz: r * 0.7, ry: rnd() * TAU, c: helado ? 0xf4fbff : 0xffffff })); });
  }
  // en la entrada y la salida, donde todavía no hay casas ni contenedores, la
  // pared común sigue (cerrándose o abriéndose) hasta empalmar con el lugar
  if (f.k === 'pueblo' || f.k === 'fabrica' || f.k === 'costa' || f.k === 'plaza' || f.k === 'explanada' || f.k === 'cornisa'
    || f.k === 'feria' || f.k === 'galeria' || f.k === 'escalinata' || f.k === 'contenedores' || f.k === 'planta' || f.k === 'obra') {
    for (const sg of [-1, 1]) {
      const hasta = f.taper * ((f.k === 'costa' && sg === f.side) || f.k === 'cornisa' ? 0.5 : 0.8);
      for (const [a, b] of [[0, hasta], [f.len - hasta, f.len]]) {
        rail(T, f.s0 + a, f.s0 + b, (s) => sg * (W(s - f.s0, sg) + 8), T.terreno ? 26 : 40, 14, T.terreno ? [0x8a8478, 0x7c766a] : [th.wallA, th.wallB], boxes, 22);
      }
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  luzDe(glow); root.add(inst(['box', 1, 1, 1], glow, true));
  root.add(inst(['cyl', 1, 1, 1, 9], cyls));
  root.add(inst(['cyl', 1, 1, 1, 3], prisms));
  root.add(inst(['sph', 1, 8, 6], sphs));
  if (decor.length) buildDecor(decor, root);
}

// ---- el puente donde la pista pasa por arriba de sí misma: costados que bajan
// hasta el piso (un terraplén) salvo justo encima de la otra calle, donde queda
// sólo el espesor del tablero, y pilares a los costados de la calle de abajo.
// El puente sobre la pista, desde esta altura, no tiene baranda (igual que en la
// simulación): el borde del tablero queda abierto y rayado
const PUENTE_ABIERTO = 20;
const puenteAbierto = (T, i) => !!T.elev && T.elev[i] > PUENTE_ABIERTO && T.elev[(i + 1) % T.N] > PUENTE_ABIERTO;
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
const atajosDe = (T) => (T.feats || []).filter((f) => f.t === 'atajo');
function atajoHueco(T, s, sg) {
  for (const f of T._atajos || []) {
    if (f.sg === sg && spanAt(T, s, f) >= 0) return true;
    if (f.modo === 'camino' && f.sgB === sg && spanAt(T, s, { s0: f.s0B, len: f.len }) >= 0) return true;
  }
  return false;
}
function atajoSuelo(T, x, z, h, dm) {
  const TR = window.Tracks;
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
function buildAtajosVista(T, root) {
  const lista = T._atajos;
  if (!lista.length) return;
  const TR = window.Tracks, S = Solid(), cajas = [];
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
        S.quad(tp(T, s0, sg * a, 0.8), tp(T, s0, sg * (WALL - 16), RAMP_H * 0.86), tp(T, s1, sg * (WALL - 16), RAMP_H * 0.86), tp(T, s1, sg * a, 0.8), k % 2 ? '#74747c' : '#7e7e86');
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
function despejarAtajos(T, root) {
  const lista = T._atajos;
  if (!lista.length) return;
  const TR = window.Tracks;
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
function buildOverpass(T, root, th) {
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

// ---- cosas sueltas en los lugares abiertos, del tamaño con el que chocan
function buildPosts(posts, root) {
  const boxes = [], cyls = [], dods = [], icos = [], decor = [], cones = [];
  const cont = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a, 0x8a8f98];
  for (const f of posts) {
    const rnd = rng(Math.round(f.s) + 11), r = f.r;
    // (la forma con la que se choca viene de Tracks: se dibuja esa misma)
    const F = f.forma || { k: 'cil', r }, fry = F.k === 'caja' ? -F.a : 0;
    if (f.k === 'pila') {
      // pila de contenedores: la caja con la que se choca (apenas desacomodados, sin salirse)
      const pisos = 2 + Math.floor(rnd() * 2);
      for (let k = 0; k < pisos; k++) boxes.push({ x: f.x, y: 15 + k * 30, z: f.y, ry: fry + (rnd() - 0.5) * 0.08, sx: (F.hx - 4) * 2, sy: 28, sz: (F.hz - 4) * 2, c: cont[Math.floor(rnd() * cont.length)] });
    } else if (f.k === 'bolardo' || f.k === 'farol') {
      cyls.push({ x: f.x, y: 14, z: f.y, sx: r, sy: 28, sz: r, c: 0xf2c230 });
    } else if (f.k === 'roca') {
      dods.push({ x: f.x, y: r * 0.55, z: f.y, ry: rnd() * TAU, sx: r * 1.05, sy: r * 0.8, sz: r * 1.05, c: 0x8a6a52 });
    } else if (f.k === 'hielo') {
      icos.push({ x: f.x, y: r * 1.1, z: f.y, ry: rnd() * TAU, rx: rnd() * 0.25, sx: r * 1.05, sy: r * 1.25, sz: r * 1.05, c: 0xa9d8f2 });
    } else if (f.k === 'columna') {
      // columna de la galería: base, fuste y capitel, hasta el techo
      cyls.push({ x: f.x, y: 4, z: f.y, sx: r + 6, sy: 8, sz: r + 6, c: 0x9a948a });
      cyls.push({ x: f.x, y: 58, z: f.y, sx: r, sy: 110, sz: r, c: 0xe8e2d6 });
      boxes.push({ x: f.x, y: 114, z: f.y, sx: r * 2.4, sy: 8, sz: r * 2.4, c: 0x9a948a });
    } else if (f.k === 'maquina') {
      // máquina de la planta: el cuerpo, el tablero con luces, la tolva y su cinta
      const ry = fry;
      boxes.push({ x: f.x, y: 26, z: f.y, ry, sx: F.hx * 2, sy: 52, sz: F.hz * 2, c: 0x3a6a8a });
      boxes.push({ x: f.x, y: 56, z: f.y, ry, sx: r * 1.1, sy: 10, sz: r * 0.9, c: 0x8a9098 });
      cyls.push({ x: f.x, y: 74, z: f.y, sx: r * 0.5, sy: 26, sz: r * 0.5, c: 0xb0b6be });
      icos.push({ x: f.x + Math.cos(ry) * r * 0.82, y: 40, z: f.y - Math.sin(ry) * r * 0.82, sx: 4, sy: 4, sz: 4, c: rnd() < 0.5 ? 0x30ff60 : 0xff3030 });
    } else if (f.k === 'sombrilla') {
      // sombrilla clavada en la arena, con su lona a gajos de color
      const col = [0xd8333a, 0x2f6db5, 0xf2c230, 0x3f8f4a, 0xe86aa0][Math.floor(rnd() * 5)];
      cyls.push({ x: f.x, y: 22, z: f.y, sx: 2.5, sy: 44, sz: 2.5, c: 0xf0f0ea });
      cones.push({ x: f.x, y: 48, z: f.y, ry: rnd() * TAU, sx: r * 1.9, sy: 12, sz: r * 1.9, c: col });
    } else if (f.k === 'puesto') {
      // un puesto que se salió de la fila: el carrito con su sombrilla
      boxes.push({ x: f.x, y: 14, z: f.y, ry: fry, sx: F.hx * 2, sy: 24, sz: F.hz * 2, c: 0x8a6a44 });
      cyls.push({ x: f.x, y: 32, z: f.y, sx: 2, sy: 36, sz: 2, c: 0xf0f0ea });
      cones.push({ x: f.x, y: 52, z: f.y, sx: r * 1.5, sy: 10, sz: r * 1.5, c: 0xf2c230 });
    } else {
      decor.push({ x: f.x, y: f.y, type: f.k === 'palmera' ? 'palm' : 'tree', s: r / 26, r: rnd() * TAU, c: 0 });
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  root.add(inst(['cyl', 1, 1, 1, 12], cyls));
  root.add(inst(['dod', 1], dods));
  root.add(inst(['ico', 1, 0], icos, false, { flatShading: true }));
  root.add(inst(['cone', 1, 1, 8], cones));
  if (decor.length) buildDecor(decor, root);
}

// Cuánto pesa algún lugar en cada muestra (0 ruta común, 1 adentro del lugar)
// ---- el camino que se divide: el carril de afuera (asfalto), la isla del medio
// (una manzana, un galpón, un bosque, unas rocas) y las paredes que lo siguen
function buildDesvio(T, f, root, th) {
  const tk = T.themeKey, rnd = rng(Math.round(f.s0) + 77), sg = f.sg;
  const D = window.Tracks.desvioAt;
  const dAt = (i) => spanAt(T, T.cum[i], f);
  const en = (i) => dAt(i) >= 0 || dAt((i + 1) % T.N) >= 0;
  const dd = (i) => { const d = dAt(i); return d < 0 ? (dAt((i + 1) % T.N) >= 0 ? 0 : f.len) : d; };
  const C = T.terreno ? (CAMINO[tk] || CAMINO.valle) : null;
  const asfalto = C ? C.road : th.road;
  const lado = (lo, hi) => (sg > 0 ? [lo, hi] : [(i) => -hi(i), (i) => -lo(i)]);
  // el asfalto, del borde de la calle hasta la pared de afuera
  const [a0, a1] = lado(() => ROAD, (i) => D(f, dd(i)).out + 10);
  root.add(ribbonFn(T, a0, a1, 1.0, asfalto, en));
  // la línea del medio del carril de afuera
  const [l0, l1] = lado((i) => D(f, dd(i)).c - 3, (i) => D(f, dd(i)).c + 3);
  root.add(ribbonFn(T, l0, l1, 1.5, C && C.line ? C.line : '#f4f4f0', (i) => en(i) && D(f, dd(i)).h > 0.6 && Math.floor(i / 3) % 2 === 0));
  // de dónde a dónde hay isla
  let dI0 = 0, dI1 = f.len;
  while (dI0 < f.len / 2 && !D(f, dI0).isla) dI0 += 5;
  while (dI1 > f.len / 2 && !D(f, dI1).isla) dI1 -= 5;
  const enIsla = (i) => en(i) && dd(i) >= dI0 && dd(i) <= dI1;
  const verde = { valle: '#6a8a3e', duna: '#b89060', hielo: '#e8eef2', lago: '#e8eef2', neon: '#3e5040', hardcore: '#4a3a34' }[tk] || '#6a8a3e';
  const [i0, i1] = lado((i) => D(f, dd(i)).a, (i) => Math.max(D(f, dd(i)).a, D(f, dd(i)).b));
  root.add(ribbonFn(T, i0, i1, 3.6, verde, enIsla));
  const boxes = [], glow = [], prisms = [], dods = [], decor = [];
  // cordón de la isla (con su punta rayada, para que se vea venir) y las paredes
  const muro = T.terreno ? [0x9a9aa2, 0x8a8a92] : [th.wallA, th.wallB];
  for (const q of ['a', 'b']) rail(T, f.s0 + dI0, f.s0 + dI1, (s) => sg * D(f, s - f.s0)[q], 10, 8, [0xf2c230, 0x1a1a1a], boxes, 18);
  rail(T, f.s0, f.s0 + f.len, (s) => sg * (D(f, s - f.s0).out + 8), T.terreno ? 26 : 40, 14, muro, boxes, 22);
  rail(T, f.s0, f.s0 + f.len, () => -sg * (WALL + 8), T.terreno ? 26 : 40, 14, muro, boxes, 22);
  // flechas pintadas antes de que se abra: ">" hacia afuera
  for (let k = 0; k < 3; k++) {
    const s = f.s0 + 40 + k * 60, lat = sg * (ROAD - 50);
    for (const sb of [-1, 1]) glow.push(at(T, s, lat + sg * 12, 1.8, { sx: 40, sy: 0.6, sz: 8, ry: sb * 0.6 * sg, c: 0xf2c230 }));
  }
  // lo que hay en la isla
  const ancho = (d) => D(f, d).b - D(f, d).a;
  const mid = (d) => sg * (D(f, d).a + D(f, d).b) / 2;
  const sOf = (d) => f.s0 + d;
  if (f.k === 'galpon') {
    // un galpón largo, con techo a dos aguas y portones
    const chapa = tk === 'duna' ? 0xa8643c : tk === 'neon' ? 0x6a6e78 : 0x8a9aa2;
    for (let d = dI0 + 60; d < dI1 - 60; d += 80) {
      const w = ancho(d) - 50; if (w < 60) continue;
      boxes.push(at(T, sOf(d), mid(d), 40, { sx: 82, sy: 80, sz: w, c: chapa }));
      prisms.push(at(T, sOf(d), mid(d), 92, { sx: (w + 10) / 1.732, sy: 84, sz: 24, rz: Math.PI / 2, rx: -Math.PI / 2, c: 0x7a3a2a }));
    }
  } else if (f.k === 'bosque') {
    for (let d = dI0 + 30; d < dI1 - 30; d += 34) {
      const w = ancho(d) - 40; if (w < 30) continue;
      for (let k = 0; k < Math.max(1, w / 60); k++) {
        const lat = mid(d) + (rnd() - 0.5) * w, p = pointAt(T, sOf(d) + rnd() * 20);
        decor.push({ x: p.x + p.nx * lat, y: p.y + p.ny * lat, type: tk === 'duna' ? 'cactus' : 'tree', s: 0.8 + rnd() * 0.6, r: rnd() * TAU, c: Math.floor(rnd() * 3) });
      }
    }
  } else if (f.k === 'roca') {
    for (let d = dI0 + 40; d < dI1 - 40; d += 50) {
      const w = ancho(d) - 40; if (w < 40) continue;
      const r = Math.min(w * 0.5, 60 + rnd() * 60);
      dods.push(at(T, sOf(d), mid(d) + (rnd() - 0.5) * (w - r), r * 0.5, { sx: r * 1.3, sy: r * (0.8 + rnd() * 0.6), sz: r, ry: rnd() * TAU, c: tk === 'duna' ? 0xa4683e : 0x7a766c }));
    }
  } else {
    // una manzana: edificios de distintas alturas con ventanas que brillan
    const pal = tk === 'neon' ? [0x4a4a5c, 0x56546a, 0x5e5a72] : [0xb8ae9c, 0xa89e8c, 0xc8b8a0, 0x9a8a7a];
    let d = dI0 + 40;
    while (d < dI1 - 40) {
      const A = 60 + rnd() * 50, dm = d + A / 2, w = ancho(dm) - 40;
      if (w > 50) {
        const h = 50 + rnd() * 110, c = pal[Math.floor(rnd() * pal.length)];
        boxes.push(at(T, sOf(dm), mid(dm), h / 2, { sx: A, sy: h, sz: w, c }));
        for (let y = 20; y < h - 10; y += 22) for (const e of [-1, 1]) glow.push(at(T, sOf(dm), mid(dm) + e * (w / 2 + 0.5), y, { sx: A * 0.8, sy: 6, sz: 1, c: tk === 'neon' ? NEON[Math.floor(rnd() * 3)] : 0xffe2a0 }));
      }
      d += A + 6;
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  luzDe(glow); root.add(inst(['box', 1, 1, 1], glow, true));
  root.add(inst(['cyl', 1, 1, 1, 3], prisms));
  if (dods.length) root.add(inst(['dod', 1], dods));
  if (decor.length) buildDecor(decor, root);
}

function zoneWeights(T) {
  const k = new Float32Array(T.N), en = new Uint8Array(T.N);
  for (const f of T.feats || []) {
    if (f.t !== 'zone' && f.t !== 'desvio') continue;
    for (let i = 0; i < T.N; i++) {
      const d = spanAt(T, T.cum[i], f);
      if (d < 0) continue;
      en[i] = 1;
      if (f.t === 'desvio') continue;    // (la calle de siempre sigue: sólo cambian los bordes)
      k[i] = Math.max(k[i], zoneK(f, d));
    }
  }
  return { k, en };
}

// ---------------------------------------------------------------- todo junto
function buildHazards(T, root, th0) {
  let capa = 0;
  const tk0 = T.themeKey;
  for (const f of T.feats) {
    // en los mapas grandes, cada cosa se viste como el bioma donde está
    let th = th0;
    if (T.biome) {
      T.themeKey = window.Tracks.biomeAt(T, f.s0 != null ? f.s0 + (f.len || 0) / 2 : f.s || 0);
      th = window.Tracks.THEMES[T.themeKey];
    }
    if (f.band) bandLayer(capa++);
    if (f.t === 'hole') buildHole(f, root);
    else if (f.t === 'water') buildJump(T, f, root, th);
    else if (f.t === 'bridge') buildBridge(T, f, root, th);
    else if (f.t === 'fork') {
      root.add(islandMesh(T, f, T.terreno ? '#9a958c' : th.curbA || '#d8333a', 4.6));
      root.add(islandMesh(T, f, th.ground, 5.4, 9));
      forkLandmark(T, f, root, th);
    } else if (f.t === 'narrow') buildNarrow(T, f, root, th);
    else if (f.t === 'surface') buildSurface(T, f, root, th);
    else if (f.t === 'zone') buildZone(T, f, root, th);
    else if (f.t === 'desvio') buildDesvio(T, f, root, th);
  }
  T.themeKey = tk0;
  const th = th0;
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
        // (las capas del piso se separan más en los mapas grandes: la flecha va
        // siempre arriba de la calle y de la franja, si no la calle la tapa)
        for (const sg of [-1, 1]) fl.push(at(T, s - 8, lat + sg * 10, 1.9 * capaK + 0.8 + (T.elev ? elevAt(T, s) : 0), { sx: 26, sy: 0.6, sz: 6, ry: at(T, s, 0, 0).ry + sg * 0.7, c: 0x3ff0ff }));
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
    if (f.t === 'levadizo') { for (let i = 0; i < T.N; i++) if (spanAt(T, T.cum[i], f) >= 0) gap[i] = 1; continue; }
    if (f.t !== 'water' && f.t !== 'bridge') continue;
    const hueco = f.t === 'water' ? f : { s0: f.s0 + BRIDGE_FUNNEL, len: f.len - 2 * BRIDGE_FUNNEL };
    const propio = { s0: f.s0 - 700, len: f.len + 1400 };
    for (let i = 0; i < T.N; i++) {
      if (spanAt(T, T.cum[i], hueco) >= 0 || (f.pad && spanAt(T, T.cum[i], f.pad) >= 0)) gap[i] = 1;
      else if (f.band && spanAt(T, T.cum[i], propio) < 0 && bandHit(f.band, T.xs[i], T.ys[i], WALL * 0.5)) deck[i] = 1;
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

// ------------------------------------------------------------------ terreno
// En los mapas grandes el piso no es plano: hay cerros, mesetas y precipicios,
// y el color cambia con el bioma. Es una grilla de alturas; todo lo demás
// (calle, casas, autos, cajas) se apoya encima con hT(x, z).
let TER = null;
function hT(x, z) {
  if (!TER) return 0;
  // (arriba de un viaducto, la altura es la del tablero, no la del fondo)
  if (TER.deck) {
    const ix = Math.round((x - TER.x0) / TER.cell), iz = Math.round((z - TER.z0) / TER.cell);
    if (ix >= 0 && iz >= 0 && ix < TER.nx && iz < TER.nz) { const d = TER.deck[iz * TER.nx + ix]; if (d === d) return d; }
  }
  return hTerreno(x, z);
}
// la altura del suelo, sin puentes (para los pilares y el agua de abajo)
function hTerreno(x, z) {
  if (!TER) return 0;
  const fx = (x - TER.x0) / TER.cell, fz = (z - TER.z0) / TER.cell;
  if (!(fx >= 0 && fz >= 0 && fx < TER.nx - 1 && fz < TER.nz - 1)) return 0;
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, n = TER.nx, H = TER.h;
  const a = H[iz * n + ix], b = H[iz * n + ix + 1], c = H[(iz + 1) * n + ix], d = H[(iz + 1) * n + ix + 1];
  if (tx + tz <= 1) return a + (b - a) * tx + (c - a) * tz;
  return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
}
// la muestra de la pista más cercana a ese lugar (para saber el bioma)
function nearT(x, z) {
  if (!TER) return -1;
  const ix = Math.round((x - TER.x0) / TER.cell), iz = Math.round((z - TER.z0) / TER.cell);
  if (ix < 0 || iz < 0 || ix >= TER.nx || iz >= TER.nz) return -1;
  return TER.near[iz * TER.nx + ix];
}
function hash2(i, j, s) {
  let h = (i * 374761393 + j * 668265263 + s * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j, s), b = hash2(i + 1, j, s), c = hash2(i, j + 1, s), d = hash2(i + 1, j + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// cuánto relieve tiene cada bioma lejos de la calle, y de qué color es la roca
const RELIEVE = { hielo: 320, hardcore: 190, duna: 130, valle: 90, lago: 40, neon: 0 };
const ROCA = { hielo: '#8f9aa6', hardcore: '#3a2a26', duna: '#a4653a', valle: '#7c7466', lago: '#8f9aa6', neon: '#55566a' };
const ROCA_LISTA = Object.values(ROCA), ROCA_KEYS = Object.keys(ROCA);
const ROCA_IDX = (k) => ROCA_KEYS.indexOf(k) + 1 || 4;
function detailTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, 128, 128);
  const rnd = rng(77);
  for (let i = 0; i < 110; i++) {
    const g = 205 + Math.floor(rnd() * 50);
    c.fillStyle = `rgb(${g},${g},${g})`;
    c.beginPath(); c.arc(rnd() * 128, rnd() * 128, 2 + rnd() * 8, 0, TAU); c.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function buildTerrain(T) {
  // (con mundo, el terreno sigue bastante más allá: las montañas del fondo)
  const TR = window.Tracks, TH = TR.THEMES, b = T.bounds, cell = 70, margin = T.mundo ? 3400 : 1700;
  const x0 = b.minX - margin, z0 = b.minY - margin;
  const nx = Math.ceil((b.maxX - b.minX + 2 * margin) / cell) + 1, nz = Math.ceil((b.maxY - b.minY + 2 * margin) / cell) + 1;
  const N = T.N, alt = T.alt || new Float32Array(N);
  const keyOf = (i) => (T.biome ? T.biomeKeys[T.biome[i]] : T.themeKey);
  // muestras en cubetas, para encontrar rápido la más cercana
  const B = 360, bnx = Math.ceil((nx * cell) / B) + 1, bnz = Math.ceil((nz * cell) / B) + 1;
  const cub = new Array(bnx * bnz);
  for (let i = 0; i < N; i++) {
    const bx = Math.floor((T.xs[i] - x0) / B), bz = Math.floor((T.ys[i] - z0) / B);
    const k = bz * bnx + bx;
    (cub[k] || (cub[k] = [])).push(i);
  }
  const cerca = (x, z) => {
    const bx = Math.floor((x - x0) / B), bz = Math.floor((z - z0) / B);
    let bi = 0, bd = Infinity;
    for (let r = 0; r < 40; r++) {
      for (let j = bz - r; j <= bz + r; j++) {
        if (j < 0 || j >= bnz) continue;
        for (let i = bx - r; i <= bx + r; i++) {
          if (i < 0 || i >= bnx || (Math.abs(i - bx) !== r && Math.abs(j - bz) !== r)) continue;
          const L = cub[j * bnx + i];
          if (!L) continue;
          for (const k of L) { const d = (T.xs[k] - x) ** 2 + (T.ys[k] - z) ** 2; if (d < bd) { bd = d; bi = k; } }
        }
      }
      if (bd < (r * B) ** 2) break;
    }
    return [bi, Math.sqrt(bd)];
  };
  // dónde la calle va por una cornisa: al costado, un precipicio
  // (y si va por la ladera, de qué lado está el vacío: del otro, la pared de roca)
  const corn = new Float32Array(N), cornLado = new Int8Array(N);
  for (const f of T.feats || []) {
    if (f.t !== 'zone' || f.k !== 'cornisa') continue;
    for (let i = 0; i < N; i++) { const d = spanAt(T, T.cum[i], f); if (d >= 0 && zoneK(f, d) > 0.5) { corn[i] = f.edge; cornLado[i] = f.both ? 0 : f.side; } }
  }
  // y dónde va encajonada entre rocas: a los costados se levantan paredes
  const caja = new Float32Array(N);
  for (const f of T.feats || []) {
    if (f.t !== 'narrow' || f.k !== 'roca') continue;
    for (let i = 0; i < N; i++) { const d = spanAt(T, T.cum[i], f); if (d >= 0) caja[i] = Math.max(caja[i], narrowHalf(f, d) + 70); }
  }
  // el color del piso de cada muestra, mezclado con las vecinas (los biomas se funden)
  const gcol = [];
  for (let i = 0; i < N; i++) gcol.push(new THREE.Color(TH[keyOf(i)].ground));
  const gmix = [];
  for (let i = 0; i < N; i++) {
    const c = new THREE.Color(0, 0, 0);
    for (let k = -30; k <= 30; k += 3) c.add(gcol[(i + k + N) % N]);
    gmix.push(c.multiplyScalar(1 / 21));
  }
  const cauces = (T.relieve ? [] : (T.feats || []).filter((f) => f.band)).map((f) => f.band);
  // (con relieve, los puentes y viaductos van en el aire: abajo queda el terreno
  // como es —la quebrada, el cañón, el canal— y la calle se apoya en el tablero)
  // (enPuente 2: el tramo angosto de un puente, donde abajo hay agua o vacío)
  const enPuente = new Uint8Array(N);
  if (T.relieve) for (const f of T.feats || []) {
    if (f.t !== 'bridge' && f.t !== 'viaducto' && f.t !== 'levadizo') continue;
    const angosto = f.t === 'bridge' ? { s0: f.s0 + BRIDGE_FUNNEL - 20, len: f.len - 2 * BRIDGE_FUNNEL + 40 } : null;
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], f) >= 0) enPuente[i] = angosto && spanAt(T, T.cum[i], angosto) >= 0 ? 2 : 1;
  }
  // (el corte de un salto, y el agua al costado del aterrizaje: abajo, el cauce
  // de verdad, hondo; la calle de los dos lados queda como tablero)
  if (T.relieve) for (const f of T.feats || []) {
    if (f.t !== 'water' || f.k === 'techo' || f.solo) continue;
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], f) >= 0 || (f.pad && spanAt(T, T.cum[i], f.pad) >= 0)) enPuente[i] = 2;
  }
  // (enPuente 3: arriba de los techos —la parte plana de la zona—: el suelo queda
  // abajo, a nivel de la calle, y los edificios lo tapan)
  if (T.relieve) for (const f of T.feats || []) {
    if (f.t !== 'zone' || f.k !== 'techos') continue;
    let top = -Infinity;
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], f) >= 0) top = Math.max(top, alt[i]);
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], f) >= 0 && alt[i] >= top - 2) enPuente[i] = 3;
    f._top = top;
  }
  T._enPuente = enPuente;
  // muestras salteadas para la altura lejos de la calle
  const ci = [];
  for (let i = 0; i < N; i += 6) ci.push(i);
  const H = new Float32Array(nx * nz), near = new Int32Array(nx * nz), rocaV = new Uint8Array(nx * nz);
  const minas = T.relieve ? (T.mundo || []).filter((m) => m.t === 'mina') : [];
  const pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
  const c = new THREE.Color(), roca = new THREE.Color(), nieve = new THREE.Color('#f4f8fb');
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = x0 + ix * cell, z = z0 + iz * cell, v = iz * nx + ix;
      const [i, dm] = cerca(x, z);
      const a = alt[i], key = keyOf(i), R0 = (T.wmax ? T.wmax[i] : WALL) + 90;
      let sw = 0, sh = 0;
      if (T.relieve) { sw = 1; sh = TR.baseAlto(T, x, z); }
      else for (const k of ci) {
        const d2 = (T.xs[k] - x) ** 2 + (T.ys[k] - z) ** 2;
        const w = 1 / Math.pow(d2 + 250000, 1.5);
        sw += w; sh += w * alt[k];
      }
      // (con mundo, la ladera arranca más suave desde la calle: si no, la montaña es una pared)
      // (con relieve, la calle va cortada en la ladera: a los pocos metros ya manda el
      // terreno, que sube de un lado y baja del otro; así se ven las serpentinas)
      const t = enPuente[i] ? 1 : T.relieve ? smooth01((dm - (T.wmax ? T.wmax[i] : WALL) - 15) / 90) : smooth01((dm - R0) / (T.mundo ? 1100 : 650));
      const amp = T.relieve ? 70 : RELIEVE[key] == null ? 90 : RELIEVE[key];
      const cer = vnoise(x / 950, z / 950, 3) * 0.65 + vnoise(x / 360, z / 360, 9) * 0.35;
      // lejos de la calle manda el mundo: montañas, mesetas, el cañón, el lago, el mar
      let lejos = sh / sw + (cer - 0.3) * amp, cavado = 0;
      if (T.mundo) { const sin = lejos + TR.mundoSuma(T, x, z); lejos = TR.mundoCava(T, x, z, sin); cavado = (sin - lejos) * t; }
      let h = a * (1 - t) + lejos * t;
      if (enPuente[i] === 3) { if (dm < WALL + 320) h = Math.min(h, a - 76); }       // (los techos: abajo, la calle)
      else if (enPuente[i] && dm < WALL + 60) h = Math.min(h, a - (enPuente[i] === 2 ? 110 : 14));    // (que el suelo no asome por el tablero)
      // la ladera: del lado alto de la cornisa, la roca cortada a pique
      const lat = (x - T.xs[i]) * -T.ty[i] + (z - T.ys[i]) * T.tx[i];
      if (corn[i] && cornLado[i] && lat * cornLado[i] < 0) {
        h = Math.max(h, a + 300 * smooth01((dm - TR.ROCA_CORTE - 4) / 130), lejos);
      } else if (corn[i] && dm > corn[i] + 50) {
        // el precipicio: cae de golpe y más allá vuelve a subir el terreno
        // (con mundo, del lado del vacío la ladera sigue bajando hasta el valle: una
        // barranca ancha, no un pozo con paredes)
        // (con relieve, el borde cae y enseguida sigue la ladera de verdad)
        const hondo = a - (T.relieve ? 260 : 360) * smooth01((dm - corn[i] - 50) / 110);
        const vuelve = T.relieve ? smooth01((dm - (corn[i] + 230)) / 260) : T.mundo ? smooth01((dm - (WALL + 700)) / 1100) : smooth01((dm - (WALL + 440)) / 320);
        h = T.relieve ? Math.min(h, hondo) * (1 - vuelve) + h * vuelve : hondo * (1 - vuelve) + Math.max(T.mundo ? Math.min(h, a - 120) : h, hondo) * vuelve;
      }
      if (caja[i] && dm > caja[i]) h = Math.max(h, a + 330 * smooth01((dm - caja[i]) / 170));
      // (sólo afuera de la calle: donde la cruza por un puente, la calle sigue a su altura)
      const fuera = smooth01((dm - (T.wmax ? T.wmax[i] : WALL) - 30) / 90);
      // el cauce, hundido en una zanja de perfil suave (con escalones, las capas
      // del agua y la orilla se pisaban y se veía un mosaico)
      if (fuera > 0) for (const bd of cauces) {
        const dx = x - bd.x, dz = z - bd.y, a = dx * bd.nx + dz * bd.ny;
        if (a < -bd.ext[0] - 60 || a > bd.ext[1] + 60) continue;
        const adentro = bandHalf(bd, a) - Math.abs(dx * bd.ux + dz * bd.uy - bandShift(bd, a));
        // (el fondo ya es parejo en el borde del agua: el talud queda afuera)
        // (y al lado de la calle baja de a poco: una caída de golpe deja asomar el terreno entre el agua)
        if (adentro > -150) { h -= 150 * smooth01((adentro + 150) / 140) * smooth01((dm - (T.wmax ? T.wmax[i] : WALL) - 30) / 260); break; }
      }
      if (T._atajos && T._atajos.length) h = atajoSuelo(T, x, z, h, dm);      // (debajo del salto, el vacío; el camino, parejo)
      const borde = Math.min(ix, iz, nx - 1 - ix, nz - 1 - iz) * cell;
      h *= smooth01(borde / (T.mundo ? 500 : 1300));     // (con mundo, que las montañas lleguen hasta el fondo)
      H[v] = h; near[v] = dm < 4000 ? i : -1;
      // color: el del bioma; roca en los barrancos y en lo alto, nieve en las cumbres
      c.copy(gmix[i]);
      roca.set(ROCA[key] || '#7c7466');
      if (T.relieve) {
        // la montaña entera: pasto abajo, bosque y roca en lo empinado (lo pinta
        // la pasada de la pendiente), nieve de cierta altura para arriba; donde se
        // cortó la ladera para la calle, roca viva; donde se rellenó, tierra
        const nv = T.relieve.nieve || 640;
        if (h > nv) c.lerp(nieve, clamp((h - nv) / 220, 0, 1));
        if (dm < 520 && h > a + 20) c.lerp(roca, clamp((h - a - 20) / 90, 0, 0.9) * (1 - smooth01((dm - 380) / 140)));
        else if (dm < 520 && h < a - 25) c.lerp(new THREE.Color('#7a6650'), clamp((a - h - 25) / 120, 0, 0.6) * (1 - smooth01((dm - 380) / 140)));
        rocaV[v] = ROCA_IDX(key);
        // las mesetas del desierto: roca rojiza a estratos
        if (key === 'duna' && T.mundo) {
          const suma = TR.mundoSuma(T, x, z) * t;
          if (suma > 25) { c.lerp(roca, clamp(suma / 200, 0, 0.55)); c.multiplyScalar(0.84 + 0.16 * Math.sin(h / 16)); }
        }
        // lo que cavó el río (y el tajo de la mina): paredes de roca a franjas
        if (cavado > 30) { c.lerp(roca, clamp(cavado / 160, 0, 0.88)); c.multiplyScalar(0.8 + 0.2 * Math.sin(h / 14)); }
        // la mina: los bancos de dos colores y los taludes oscuros (para que se lea el embudo)
        for (const mn of minas) {
          const d = Math.hypot(x - mn.x, z - mn.y);
          if (d >= mn.r) continue;
          const n = mn.esc || 6, k = (1 - d / mn.r) * n, piso = Math.floor(k);
          c.set(piso % 2 ? '#a8704a' : '#c89060');
          if ((k - piso) * 3 < 1) c.multiplyScalar(0.62);
        }
      } else if (h < a - 30) {
        const k = clamp((a - h) / 220, 0, 1);
        c.lerp(roca, k).multiplyScalar(1 - 0.55 * clamp((a - h) / 360, 0, 1));
      } else if (T.mundo) {
        // una montaña de verdad: abajo sigue el pasto (o la arena), la roca sale
        // donde es empinado (más abajo) y la nieve, de cierta altura para arriba
        const nieveDesde = key === 'hielo' || key === 'lago' ? 420 : key === 'valle' ? 820 : Infinity;
        if (h > nieveDesde) c.lerp(nieve, clamp((h - nieveDesde) / 160, 0, 1));
        // las mesetas y paredes del desierto: estratos de colores
        if ((key === 'duna' || key === 'hardcore') && h > a + 30) c.multiplyScalar(0.86 + 0.14 * Math.sin(h / 17));
        rocaV[v] = ROCA_IDX(key);
        // lo que cavó el río: paredes y fondo de roca, a franjas
        if (cavado > 30) { c.lerp(roca, clamp(cavado / 180, 0, 0.85)); c.multiplyScalar(0.82 + 0.18 * Math.sin(h / 15)); }
      } else if (h > a + 70) {
        c.lerp(roca, clamp((h - a - 70) / 220, 0, 0.75));
        if (key === 'hielo' || key === 'lago') c.lerp(nieve, clamp((h - a - 120) / 160, 0, 1));
      }
      pos[v * 3] = x; pos[v * 3 + 1] = Y_GROUND - 3 + h; pos[v * 3 + 2] = z;
      col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b;
      uv[v * 2] = x / 340; uv[v * 2 + 1] = z / 340;
    }
  }
  // donde la ladera es empinada asoma la roca (y no se queda la nieve)
  if (T.mundo) {
    const rc = new THREE.Color(), cc = new THREE.Color();
    for (let iz = 1; iz < nz - 1; iz++) {
      for (let ix = 1; ix < nx - 1; ix++) {
        const v = iz * nx + ix;
        if (!rocaV[v]) continue;
        const gx = (H[v + 1] - H[v - 1]) / (2 * cell), gz = (H[v + nx] - H[v - nx]) / (2 * cell);
        const k = clamp((Math.hypot(gx, gz) - 0.55) / 0.6, 0, 0.85);
        if (k <= 0) continue;
        rc.set(ROCA_LISTA[rocaV[v] - 1]);
        cc.setRGB(col[v * 3], col[v * 3 + 1], col[v * 3 + 2]).lerp(rc, k);
        col[v * 3] = cc.r; col[v * 3 + 1] = cc.g; col[v * 3 + 2] = cc.b;
      }
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let k = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix, b2 = a + 1, c2 = a + nx, d = c2 + 1;
      idx[k++] = a; idx[k++] = c2; idx[k++] = b2;
      idx[k++] = b2; idx[k++] = c2; idx[k++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, lam({ vertexColors: true, map: detailTexture() }));
  m.matrixAutoUpdate = false;
  // el tablero de los puentes: a esa altura se apoya todo lo que va arriba
  let deck = null;
  if (enPuente.some((v) => v)) {
    deck = new Float32Array(nx * nz).fill(NaN);
    const R = WALL + 25, rc = Math.ceil(R / cell);
    for (let i = 0; i < N; i++) {
      if (!enPuente[i]) continue;
      const cx = Math.round((T.xs[i] - x0) / cell), cz = Math.round((T.ys[i] - z0) / cell);
      for (let jz = cz - rc; jz <= cz + rc; jz++) for (let jx = cx - rc; jx <= cx + rc; jx++) {
        if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
        if ((x0 + jx * cell - T.xs[i]) ** 2 + (z0 + jz * cell - T.ys[i]) ** 2 > R * R) continue;
        const v = jz * nx + jx;
        if (!(deck[v] >= alt[i])) deck[v] = alt[i];
      }
    }
  }
  TER = { x0, z0, cell, nx, nz, h: H, near, T, mesh: m, deck };
  pisoDesdeTerreno();
  return m;
}
// Apoya en el terreno todo lo que ya está armado: las cintas y sólidos (que
// tienen las coordenadas del mundo en los vértices) vértice por vértice, las
// copias una por una y las piezas sueltas por su posición.
const _m4 = new THREE.Matrix4();
function applyTerrain(root) {
  const vis = (o) => {
    if (o.userData.nivelar) {
      // algo que tiene que quedar a nivel (una pileta): se apoya en el punto más
      // alto de su pie, y lo que va hasta el piso se estira hasta el más bajo
      let hmin = Infinity, hmax = -Infinity;
      for (const [x, z] of o.userData.nivelar) { const h = hT(x, z); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
      o.position.y = hmax;
      const fondo = hmin - hmax - 2;
      for (const ch of o.children) {
        const tope = ch.userData.alPiso;
        if (tope == null) continue;
        ch.scale.y = tope - fondo; ch.position.y = (tope + fondo) / 2;
      }
      o.updateMatrixWorld(true);
      return;
    }
    if (o.userData.fijo) return;
    if (o.isInstancedMesh) {
      const pie = o.userData.pie, cen = o.userData.pieXZ;
      // (lo que no trae su pie: se saca de la caja de la pieza y de su escala)
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox, bx = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x)), bz = Math.max(Math.abs(bb.min.z), Math.abs(bb.max.z));
      // apoyado en una pendiente: que no quede cortado del lado de arriba
      // (como mucho se entierra un quinto) ni flotando del lado de abajo.
      // Vale para todo lo que tenga un pie ancho (una pileta, una plataforma, un
      // galpón), no sólo para el decorado: si no, se apoyaba por el centro y en
      // una ladera quedaba medio enterrado.
      const apoyar = (x, z, R, H) => {
        const hc = hT(x, z);
        if (R < 25 || H < 6) return hc;          // (lo chato, como una raya pintada, sigue al piso por el centro)
        let hmin = hc, hmax = hc;
        for (let j = 0; j < 8; j++) { const a = j * TAU / 8, h = hT(x + Math.cos(a) * R, z + Math.sin(a) * R); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
        return Math.min(Math.max(hc, hmax - 0.2 * H), hmin + 0.45 * H);
      };
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, _m4);
        const e = _m4.elements;
        if (pie) e[13] += apoyar(cen[k * 2], cen[k * 2 + 1], pie[k * 2] * 0.85, pie[k * 2 + 1]);
        else {
          const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
          e[13] += apoyar(e[12], e[14], Math.max(bx * sx, bz * sz) * 0.85, (bb.max.y - bb.min.y) * sy);
        }
        o.setMatrixAt(k, _m4);
      }
      o.instanceMatrix.needsUpdate = true;
      if (o.computeBoundingSphere) o.computeBoundingSphere();
      return;
    }
    const ident = o.position.lengthSq() === 0 && o.rotation.x === 0 && o.rotation.y === 0 && o.rotation.z === 0
      && o.scale.x === 1 && o.scale.y === 1 && o.scale.z === 1;
    if (ident && o.isMesh && !shared.has(o.geometry)) {
      const p = o.geometry.attributes.position;
      for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) + hT(p.getX(k), p.getZ(k)));
      p.needsUpdate = true;
      o.geometry.computeBoundingSphere();
      return;
    }
    if (ident && !o.isMesh) { for (const ch of o.children) vis(ch); return; }
    o.position.y += hT(o.position.x, o.position.z);
    o.updateMatrix();
  };
  for (const ch of root.children) vis(ch);
}

// ------------------------------------------------------------------ mapas grandes: lugares
// En los mapas grandes la calle no es un autódromo: no hay cordones ni paredes
// rayadas. Cada bioma es un lugar: la ciudad tiene veredas, manzanas y calles
// que salen para los costados; el campo, alambrados, chacras y graneros; el
// desierto, pircas, mesetas y cactus; la nieve, terraplenes y bosques de
// pinos; el volcán, barreras de hormigón, piletas de lava y agujas de roca.
const CAMINO = {
  neon: { road: '#3b3d4a', edge: '#c9c9d4', line: '#e0b028', vereda: '#585466', cordon: '#7d7890' },
  valle: { road: '#55575e', edge: '#f2f2f2', line: '#f2f2f2' },
  duna: { road: '#6e5e4e', line: '#d9b26a' },
  hielo: { road: '#8d99a5', huella: '#76838f' },
  lago: { road: '#9eb1bf', huella: '#879cab' },
  hardcore: { road: '#3a3436', edge: '#f2c230' },
};
// un rectángulo pegado a la calle (de sA a sB a lo largo, de lA a lB de costado),
// en pedacitos de 60 para que siga el terreno; se junta por color en "bolsa"
function parcela(T, sA, sB, lA, lB, h, color, bolsa) {
  const nS = Math.max(1, Math.ceil(Math.abs(sB - sA) / 60)), nL = Math.max(1, Math.ceil(Math.abs(lB - lA) / 60));
  if (!bolsa.has(color)) bolsa.set(color, { pos: [], idx: [] });
  const B = bolsa.get(color);
  const q = (s, l) => { const p = pointAt(T, s); return [p.x + p.nx * l, p.y + p.ny * l]; };
  for (let a = 0; a < nS; a++) {
    for (let b = 0; b < nL; b++) {
      const s0 = sA + ((sB - sA) * a) / nS, s1 = sA + ((sB - sA) * (a + 1)) / nS;
      const l0 = lA + ((lB - lA) * b) / nL, l1 = lA + ((lB - lA) * (b + 1)) / nL;
      pushQuad(B.pos, B.idx, h, q(s0, l0), q(s0, l1), q(s1, l1), q(s1, l0));
    }
  }
}
function vaciarBolsa(bolsa, root, basic) {
  for (const [color, B] of bolsa) {
    const m = new THREE.Mesh(flatGeometry(B.pos, B.idx), (basic ? bas : lam)({ color: new THREE.Color(color) }));
    m.matrixAutoUpdate = false;
    root.add(m);
  }
}

function buildLugares(T, root, Z, gap, deck, alto) {
  const TR = window.Tracks, N = T.N, keyOf = (i) => T.biomeKeys ? T.biomeKeys[T.biome[i]] : T.themeKey;
  const rnd = rng(T.N * 7 + 3);
  // (en una ciudad, lo "hardcore" es la zona de fábricas, no un volcán)
  const esCiudad = (T.mundo || []).some((f) => f.t === 'ciudad');
  const mar = T.relieve && (T.mundo || []).some((f) => f.t === 'mar');
  // dónde no va nada de esto: lugares (pueblo, túnel, cornisa...), cauces,
  // desfiladeros, puentes, y arriba o abajo de la autopista
  const prohib = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (gap[i] || Z.en[i] || alto(i) || (T.under && T.under[i])) prohib[i] = 1;
  // (ni donde pasa el camino de un atajo: lo que está al costado de la calle llega
  // hasta unos 600 de la pared)
  for (const f of T._atajos || []) {
    if (f.modo !== 'camino') continue;
    const D = Math.hypot(f.px - f.lx, f.py - f.ly);
    for (let d = 0; d <= D; d += 40) {
      const x = f.lx + (f.px - f.lx) * d / D, z = f.ly + (f.py - f.ly) * d / D;
      for (let i = 0; i < N; i++) if ((T.xs[i] - x) ** 2 + (T.ys[i] - z) ** 2 < (WALL + 680) ** 2) prohib[i] = 1;
    }
  }
  for (const f of T.feats || []) {
    if (f.t !== 'narrow' && f.t !== 'bridge' && f.t !== 'fork' && f.t !== 'water' && f.t !== 'viaducto' && f.t !== 'levadizo') continue;
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], { s0: f.s0 - 120, len: f.len + 240 }) >= 0) prohib[i] = 1;
  }
  const segDe = (s) => pointAt(T, s).seg;
  const vale = (sA, sB) => { for (let s = sA - 60; s <= sB + 60; s += 20) if (prohib[segDe(s)]) return false; return true; };

  // ---- la calle de cada bioma (sin cordones de autódromo)
  const hay = (i) => !gap[i] && Z.k[i] < 0.5, ruta = (i) => !gap[i] && Z.k[i] < 0.15;
  // (la calle, una sola para todos los biomas: donde uno se termina y empieza
  // otro, los colores se mezclan de a poco y el borde ondula, no es una raya)
  root.add(ribbonMezcla(T, -(ROAD + CURB), ROAD + CURB, 1.0, (i) => (CAMINO[keyOf(i)] || CAMINO.valle).road, hay));
  for (const key of T.biomeKeys || [T.themeKey]) {
    const C = CAMINO[key] || CAMINO.valle;
    const de = (fn) => (i) => keyOf(i) === key && fn(i);
    if (C.edge) for (const sg of [-1, 1]) root.add(ribbon(T, sg > 0 ? ROAD - 14 : -(ROAD - 10), sg > 0 ? ROAD - 10 : -(ROAD - 14), 1.5, C.edge, de(ruta)));
    if (C.line) root.add(ribbon(T, -3, 3, 1.5, C.line, de((i) => ruta(i) && Math.floor(i / 3) % 2 === 0)));
    if (C.huella) for (const c of [-70, -46, 46, 70]) root.add(ribbon(T, c - 6, c + 6, 1.3, C.huella, de(ruta)));
    if (C.vereda) {
      for (const sg of [-1, 1]) {
        const a = sg > 0 ? ROAD + CURB : -(WALL + 10), b = sg > 0 ? WALL + 10 : -(ROAD + CURB);
        root.add(ribbon(T, a, b, 2.4, C.vereda, de((i) => hay(i) && !alto(i))));
        root.add(ribbon(T, sg > 0 ? ROAD + CURB : -(ROAD + CURB + 8), sg > 0 ? ROAD + CURB + 8 : -(ROAD + CURB), 2.8, C.cordon, de((i) => hay(i) && !alto(i))));
      }
    }
  }

  // ---- el borde: lo que en cada lugar te ataja (donde la simulación tiene la pared)
  const boxes = [], cyls = [], dods = [], sphs = [], glow = [], cones = [], prisms = [], decor = [];
  const P = (s, lat) => { const p = pointAt(T, s); return { x: p.x + p.nx * lat, z: p.y + p.ny * lat }; };
  const tramo = (s0, s1, lat, y, h, grosor, c, lista) => {
    const a = P(s0, lat), b = P(s1, lat), L = Math.hypot(b.x - a.x, b.z - a.z);
    lista.push({ x: (a.x + b.x) / 2, y, z: (a.z + b.z) / 2, ry: -Math.atan2(b.z - a.z, b.x - a.x), sx: L + 2, sy: h, sz: grosor, c });
  };
  for (let i = 0; i < N; i += 2) {
    if (gap[i] || Z.en[i] || Z.en[(i + 2) % N]) continue;
    const key = keyOf(i), s = T.cum[i], s2 = s + 40;
    let narrowOrBridge = false;
    for (const f of T.feats || []) if ((f.t === 'narrow' || f.t === 'bridge' || f.t === 'viaducto' || f.t === 'levadizo') && spanAt(T, s, f) >= 0) narrowOrBridge = true;
    if (narrowOrBridge || puenteAbierto(T, i) || puenteAbierto(T, (i + 1) % N)) continue;   // (puente sin baranda)
    for (const sg of [-1, 1]) {
      const lat = sg * (WALL + 8);
      if (atajoHueco(T, s + 20, sg)) continue;          // (el hueco de un atajo)
      if (alto(i) || key === 'hardcore') {
        // barrera de hormigón (también arriba de la autopista)
        tramo(s, s2, lat, 11, 22, 16, 0x9a9aa2, boxes);
        if (i % 6 === 0) tramo(s, s + 14, lat, 18, 4, 17, 0xf2c230, glow);
      } else if (T.relieve && (!esCiudad || key === 'valle') && key !== 'hielo' && T.alt[i] >= 90) {
        // camino de montaña: guardarraíl de chapa sobre postes
        const p = P(s, lat);
        boxes.push({ x: p.x, y: 10, z: p.z, sx: 6, sy: 20, sz: 6, c: 0x6a6e76 });
        tramo(s, s2, lat - sg * 3, 15, 8, 3, 0xc4c8d0, boxes);
      } else if (key === 'neon') {
        // la vereda termina en las fachadas: acá, sólo un cantero bajo
        tramo(s, s2, lat, 5, 10, 14, 0x625e72, boxes);
        // con un tubo de neón arriba: celeste de un lado, fucsia del otro
        tramo(s, s2, lat, 10.6, 2, 5, sg > 0 ? NEON[1] : NEON[0], glow);
      } else if (key === 'valle') {
        // alambrado: postes y dos hilos de madera
        boxes.push({ x: P(s, lat).x, y: 14, z: P(s, lat).z, sx: 7, sy: 28, sz: 7, c: 0x7a5a3a });
        tramo(s, s2, lat, 10, 3, 3, 0x8a6a44, boxes);
        tramo(s, s2, lat, 21, 3, 3, 0x8a6a44, boxes);
      } else if (key === 'duna') {
        // pirca: piedras apiladas (por fuera de la pared: si no, el auto se mete adentro de las piedras)
        const r = 14 + rnd() * 10, p = P(s + rnd() * 20, sg * (WALL + r * 1.3));
        dods.push({ x: p.x, y: r * 0.5, z: p.z, ry: rnd() * TAU, sx: r * 1.3, sy: r * 0.9, sz: r, c: rnd() < 0.5 ? 0xa4784e : 0x8e653f });
      } else {
        // terraplén de nieve, con un poste naranja cada tanto
        // (el terraplén, del lado de afuera de la pared: el auto no lo atraviesa)
        const p = P(s, sg * (WALL + 32));
        sphs.push({ x: p.x, y: 4, z: p.z, sx: 34, sy: 18, sz: 26, c: 0xf4f8fb });
        if (i % 8 === 0) { const q = P(s, lat + sg * 10); cyls.push({ x: q.x, y: 30, z: q.z, sx: 3, sy: 60, sz: 3, c: 0xff7a1a }); }
      }
    }
  }

  // ---- lo que hay al costado: de a tramos de 300 a 600, de cada lado
  const bolsa = new Map(), bolsaLuz = new Map();
  for (const sg of [-1, 1]) {
    let s = T.cum[T.startIdx] + rnd() * 200;
    const fin = s + T.L;
    while (s < fin) {
      const largo = 300 + rnd() * 300, sA = s, sB = s + largo;
      s = sB + 20;
      if (!vale(sA, sB)) continue;
      const iM = segDe((sA + sB) / 2), key = keyOf(iM);
      // en una curva, del lado de adentro no hay tanto lugar
      const pa = pointAt(T, sA), pb = pointAt(T, sB);
      const giro = Math.asin(clamp(pa.ux * pb.uy - pa.uy * pb.ux, -1, 1));
      const adentro = giro * sg < 0;
      let fondo = 900;
      if (adentro && Math.abs(giro) > 0.05) fondo = Math.min(fondo, (largo / Math.abs(giro)) * 0.75);
      const L0 = WALL + 30;
      if (fondo < L0 + 120) continue;
      const libreEn = (d, lat, m) => { const p = P(d, sg * lat); return libre(T, p.x, p.z, d, m) && !TR.sceneryAt(T, p.x, p.z, 30); };
      // hasta dónde se puede ir sin pisar otra parte de la vuelta
      let L1 = L0 + 120;
      while (L1 < fondo && libreEn(sA, L1 + 60, WALL + 40) && libreEn(sB, L1 + 60, WALL + 40) && libreEn((sA + sB) / 2, L1 + 60, WALL + 40)) L1 += 60;
      if (L1 < L0 + 120) continue;
      const lat = (l) => sg * l;
      const lo = (a, b) => (sg > 0 ? [a, b] : [-b, -a]);
      // del lado del mar no hay manzanas: la rambla, con palmeras, bancos y la baranda
      const pm = P((sA + sB) / 2, lat(WALL + 380));
      if (mar && TR.mundoAlto(T, pm.x, pm.z) < -10) {
        rail(T, sA, sB, () => lat(WALL + 150), 16, 5, [0xd8d4cc, 0xc8c4bc], boxes, 30);
        parcela(T, sA, sB, ...lo(WALL + 10, WALL + 150), 2.2, '#9a8e7a', bolsa);
        for (let d2 = sA + 40; d2 < sB - 20; d2 += 110) {
          const p = P(d2, lat(WALL + 70));
          decor.push({ x: p.x, y: p.z, type: 'palm', s: 0.9 + rnd() * 0.4, r: rnd() * TAU, c: 0 });
          if (rnd() < 0.5) boxes.push(at(T, d2 + 50, lat(WALL + 120), 5, { sx: 40, sy: 8, sz: 12, c: 0x6a4a32 }));
        }
        continue;
      }

      if (T.relieve && (!esCiudad || key === 'valle') && key !== 'hielo' && T.alt[iM] >= 90) {
        // la ladera: bosque (pinos arriba, más mezclado abajo), piedras sueltas y,
        // cada tanto, una cabaña o una pila de troncos de la tala
        const arriba = T.alt[iM] > 420;
        for (let d2 = sA + 20; d2 < sB; d2 += 44) {
          for (let l = L0 + 10; l < L1; l += 44) {
            if (rnd() < 0.3) continue;
            const p = P(d2 + (rnd() - 0.5) * 30, lat(l + (rnd() - 0.5) * 30));
            const tipo = rnd() < (arriba ? 0.85 : 0.5) ? 'pine' : rnd() < 0.85 ? 'tree' : 'rock';
            decor.push({ x: p.x, y: p.z, type: tipo, s: 0.7 + rnd() * 0.7, r: rnd() * TAU, c: Math.floor(rnd() * 3) });
          }
        }
        const m = (sA + sB) / 2;
        if (rnd() < 0.12) {
          const l = WALL + 110;
          boxes.push(at(T, m, lat(l), 22, { sx: 90, sy: 44, sz: 70, c: 0x7a4a2a }));
          prisms.push(at(T, m, lat(l), 44 + 16, { sx: 78 / 1.732, sy: 96, sz: 32, rz: Math.PI / 2, rx: -Math.PI / 2, c: 0x5a3a2a }));
          boxes.push(at(T, m + 26, lat(l + 10), 66, { sx: 12, sy: 26, sz: 12, c: 0x5a5a60 }));
        } else if (rnd() < 0.12) {
          for (let k = 0; k < 9; k++) cyls.push(at(T, m - 40 + (k % 3) * 14, lat(WALL + 70 + Math.floor(k / 3) * 13), 7 + Math.floor(k / 3) * 11, { sx: 7, sy: 90, sz: 7, rz: Math.PI / 2, c: 0x8a6440 }));
        }
      } else if (key === 'neon') {
        // una manzana: edificios pegados a la vereda (bajos adelante, altos atrás),
        // con vidrieras encendidas; a veces sale una calle cortada con bolardos
        let d = sA;
        const calle = rnd() < 0.45 ? sA + largo * (0.3 + rnd() * 0.4) : null;
        while (d < sB - 40) {
          const A = 70 + rnd() * 60;
          if (calle != null && d + A > calle - 70 && d < calle + 70) {
            // la calle que sale para el costado
            parcela(T, calle - 65, calle + 65, ...lo(WALL + 10, L1), 2.0, '#2c2d38', bolsa);
            parcela(T, calle - 4, calle + 4, ...lo(WALL + 60, L1), 2.3, '#e0b028', bolsa);
            for (let k = -2; k <= 2; k++) { const p = P(calle + k * 26, lat(WALL + 14)); cyls.push({ x: p.x, y: 12, z: p.z, sx: 6, sy: 24, sz: 6, c: 0xf2c230 }); }
            d = calle + 75;
            continue;
          }
          const dep = 80 + rnd() * 50, h = 40 + rnd() * 55, l = WALL + 22 + dep / 2;
          const c = [0x4a4a5e, 0x545068, 0x5c5a6c, 0x464a5a][Math.floor(rnd() * 4)];
          boxes.push(at(T, d + A / 2, lat(l), h / 2, { sx: A - 6, sy: h, sz: dep, c }));
          const cn = NEON[Math.floor(rnd() * 3)], cn2 = NEON[Math.floor(rnd() * 3)];
          glow.push(at(T, d + A / 2, lat(WALL + 21), h * 0.35, { sx: A * 0.7, sy: 7, sz: 2, c: cn }));
          // el borde del techo con un tubo de neón (adelante y, a veces, los costados)
          glow.push(at(T, d + A / 2, lat(WALL + 21), h - 1.5, { sx: A - 6, sy: 3, sz: 3, c: cn2 }));
          if (rnd() < 0.55) for (const e of [3, A - 3]) glow.push(at(T, d + e, lat(l), h - 1.5, { sx: 3, sy: 3, sz: dep, c: cn2 }));
          // el cartel colgado de costado (en bandera), que se ve desde la calle
          if (rnd() < 0.45) {
            const hc = Math.min(h - 8, 26 + rnd() * 30), alto = Math.min(18 + rnd() * 16, hc * 1.4), sc = d + 8 + rnd() * (A - 20);
            boxes.push(at(T, sc, lat(WALL + 14), hc, { sx: 4, sy: alto + 4, sz: 16, c: 0x120f1e }));
            glow.push(at(T, sc, lat(WALL + 14), hc, { sx: 5, sy: alto, sz: 13, c: NEON[Math.floor(rnd() * 3)] }));
          }
          // la marquesina de la vidriera
          if (rnd() < 0.35) glow.push(at(T, d + A / 2, lat(WALL + 17), 14, { sx: A * 0.5, sy: 2.5, sz: 9, c: NEON[Math.floor(rnd() * 3)] }));
          // atrás, la torre
          if (L1 > l + dep && rnd() < 0.8) {
            const dep2 = 90 + rnd() * 70, h2 = 110 + rnd() * 160, l2 = l + dep / 2 + 20 + dep2 / 2;
            if (l2 + dep2 / 2 < L1) {
              boxes.push(at(T, d + A / 2, lat(l2), h2 / 2, { sx: A - 10, sy: h2, sz: dep2, c: 0x15122a }));
              for (let k = 1; k < h2 / 34; k++) if (rnd() < 0.7) glow.push(at(T, d + A / 2, lat(l2 - dep2 / 2 - 1), k * 34, { sx: A * 0.6, sy: 6, sz: 2, c: rnd() < 0.7 ? 0xffd27a : NEON[Math.floor(rnd() * 3)] }));
              // la corona de la torre: el borde de arriba con neón y, a veces, un cartel en el techo
              const ct = NEON[Math.floor(rnd() * 3)];
              glow.push(at(T, d + A / 2, lat(l2 - dep2 / 2 - 1), h2 - 2, { sx: A - 10, sy: 4, sz: 3, c: ct }));
              for (const e of [5, A - 5]) glow.push(at(T, d + e, lat(l2), h2 - 2, { sx: 3, sy: 4, sz: dep2, c: ct }));
              if (rnd() < 0.4) {
                boxes.push(at(T, d + A / 2, lat(l2), h2 + 6, { sx: 4, sy: 12, sz: 4, c: 0x2a2438 }));
                boxes.push(at(T, d + A / 2, lat(l2 - 4), h2 + 26, { sx: A * 0.75 + 4, sy: 32, sz: 3, c: 0x120f1e }));
                glow.push(at(T, d + A / 2, lat(l2 - 6), h2 + 26, { sx: A * 0.75, sy: 28, sz: 2, c: NEON[Math.floor(rnd() * 3)] }));
              }
            }
          }
          d += A;
        }
        // faroles en la vereda
        // (los faroles de la vereda vienen de T.props: tienen cuerpo)
      } else if (key === 'valle') {
        if (rnd() < 0.22) {
          // la casa de campo: granero rojo, silo y fardos
          const m = (sA + sB) / 2, l = Math.min(L1 - 90, WALL + 170);
          boxes.push(at(T, m, lat(l), 32, { sx: 130, sy: 64, sz: 100, c: 0xa8322a }));
          prisms.push(at(T, m, lat(l), 64 + 20, { sx: 108 / 1.732, sy: 136, sz: 40, rz: Math.PI / 2, rx: -Math.PI / 2, c: 0x5a3a2a }));
          boxes.push(at(T, m, lat(l - 50 - 1), 22, { sx: 44, sy: 44, sz: 2, c: 0xf2efe6 }));
          cyls.push(at(T, m + 110, lat(l), 60, { sx: 30, sy: 120, sz: 30, c: 0xb8bcc4 }));
          sphs.push(at(T, m + 110, lat(l), 120, { sx: 30, sy: 18, sz: 30, c: 0x9aa0aa }));
          for (let k = 0; k < 5; k++) cyls.push(at(T, sA + 30 + rnd() * (largo - 60), lat(WALL + 60 + rnd() * 80), 14, { sx: 16, sy: 26, sz: 16, rx: Math.PI / 2, ry: rnd() * TAU, c: 0xd8b860 }));
        } else {
          // una chacra sembrada, con los surcos de costado a la calle
          const tipo = Math.floor(rnd() * 4);
          const col = ['#d8c060', '#6fae4a', '#8a6a44', '#9cc25a'][tipo], surco = ['#b8a048', '#5a9238', '#6e5234', '#82a848'][tipo];
          parcela(T, sA + 10, sB - 10, ...lo(L0, L1), 0.9, col, bolsa);
          for (let d2 = sA + 26; d2 < sB - 20; d2 += 34) parcela(T, d2, d2 + 9, ...lo(L0 + 10, L1 - 10), 1.2, surco, bolsa);
          if (tipo === 0) for (let k = 0; k < 4; k++) cyls.push(at(T, sA + 40 + rnd() * (largo - 80), lat(L0 + 40 + rnd() * (L1 - L0 - 80)), 14, { sx: 16, sy: 26, sz: 16, rx: Math.PI / 2, ry: rnd() * TAU, c: 0xd8b860 }));
        }
        // la hilera de árboles que separa una chacra de la otra
        for (let l = L0 + 20; l < L1; l += 55) { const p = P(sB + 10, lat(l)); decor.push({ x: p.x, y: p.z, type: rnd() < 0.8 ? 'tree' : 'bush', s: 0.7 + rnd() * 0.4, r: rnd() * TAU, c: Math.floor(rnd() * 3) }); }
      } else if (key === 'duna') {
        if (rnd() < 0.4 && L1 > WALL + 350) {
          // una meseta de roca: piedras grandes apiladas, chata arriba
          const m = (sA + sB) / 2, l = Math.min(L1 - 160, WALL + 300 + rnd() * 200), R0 = 110 + rnd() * 60;
          dods.push(at(T, m, lat(l), R0 * 0.5, { sx: R0 * 1.4, sy: R0 * 1.1, sz: R0 * 1.2, ry: rnd() * TAU, c: 0xb06a3a }));
          dods.push(at(T, m + 40, lat(l + 30), R0 * 1.1, { sx: R0 * 1.1, sy: R0 * 0.6, sz: R0, ry: rnd() * TAU, c: 0xc47a44 }));
          cyls.push(at(T, m, lat(l), R0 * 1.35, { sx: R0 * 0.9, sy: 8, sz: R0 * 0.8, c: 0xd08a50 }));
        }
        // un grupo de cactus y piedras
        const cx = sA + rnd() * largo, cl = L0 + 40 + rnd() * Math.max(10, L1 - L0 - 120);
        for (let k = 0; k < 6; k++) { const p = P(cx + (rnd() - 0.5) * 140, lat(cl + (rnd() - 0.5) * 120)); decor.push({ x: p.x, y: p.z, type: rnd() < 0.6 ? 'cactus' : 'rock', s: 0.6 + rnd() * 0.6, r: rnd() * TAU, c: Math.floor(rnd() * 3) }); }
      } else if (key === 'hielo' || key === 'lago') {
        if (key === 'lago' && rnd() < 0.35) {
          // una laguna congelada
          parcela(T, sA + 40, sB - 40, ...lo(L0 + 40, L1 - 40), 0.9, '#cfe6f2', bolsa);
          for (let k = 0; k < 4; k++) icoPush(T, cones, sA + 60 + rnd() * (largo - 120), lat(L0 + 60 + rnd() * (L1 - L0 - 120)), rnd);
        } else {
          // bosque de pinos: tupido, con claros
          for (let d2 = sA + 20; d2 < sB; d2 += 46) {
            for (let l = L0 + 10; l < L1; l += 46) {
              if (rnd() < 0.35) continue;
              const p = P(d2 + (rnd() - 0.5) * 30, lat(l + (rnd() - 0.5) * 30));
              decor.push({ x: p.x, y: p.z, type: 'pine', s: 0.7 + rnd() * 0.6, r: rnd() * TAU, c: Math.floor(rnd() * 3) });
            }
          }
          if (rnd() < 0.15) {
            // una cabaña en el claro
            const m = (sA + sB) / 2, l = WALL + 120;
            boxes.push(at(T, m, lat(l), 22, { sx: 90, sy: 44, sz: 70, c: 0x7a4a2a }));
            prisms.push(at(T, m, lat(l), 44 + 16, { sx: 78 / 1.732, sy: 96, sz: 32, rz: Math.PI / 2, rx: -Math.PI / 2, c: 0xf4f8fb }));
            boxes.push(at(T, m + 26, lat(l + 10), 66, { sx: 12, sy: 26, sz: 12, c: 0x5a5a60 }));
          }
        }
      } else if (key === 'hardcore' && esCiudad) {
        // en la ciudad, la zona de fábricas: contenedores apilados, tanques y caños
        const CONT = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a, 0x8a8f98];
        for (let k = 0; k < 2; k++) {
          const p = P(sA + rnd() * largo, lat(L0 + 50 + rnd() * Math.max(10, L1 - L0 - 160)));
          const ry = rnd() < 0.5 ? 0 : Math.PI / 2, pisos = 1 + Math.floor(rnd() * 3);
          for (let j = 0; j < pisos; j++) boxes.push({ x: p.x, y: 13 + j * 26, z: p.z, sx: 64, sy: 25, sz: 26, ry: ry + (rnd() - 0.5) * 0.1, c: CONT[Math.floor(rnd() * CONT.length)] });
        }
        if (rnd() < 0.5) {
          const p = P(sA + largo / 2, lat(L0 + 80 + rnd() * Math.max(10, L1 - L0 - 200))), r = 34 + rnd() * 18;
          cyls.push({ x: p.x, y: 32, z: p.z, sx: r, sy: 64, sz: r, c: 0xb8bcc4 });
          cyls.push({ x: p.x, y: 65, z: p.z, sx: r * 0.9, sy: 3, sz: r * 0.9, c: 0x8a8f98 });
        }
        // un caño largo sobre caballetes, paralelo a la calle
        if (rnd() < 0.4) {
          const l = lat(L0 + 26);
          for (let d = 0; d < largo; d += 70) { const p = P(sA + d, l); boxes.push({ x: p.x, y: 9, z: p.z, sx: 6, sy: 18, sz: 6, c: 0x5a5a62 }); }
          const pa = P(sA, l), pb = P(sA + largo, l);
          boxes.push({ x: (pa.x + pb.x) / 2, y: 20, z: (pa.z + pb.z) / 2, sx: 9, sy: 9, sz: Math.hypot(pb.x - pa.x, pb.z - pa.z), ry: Math.atan2(pb.x - pa.x, pb.z - pa.z), c: 0x9a8a6a });
        }
      } else if (key === 'hardcore') {
        // piletas de lava y agujas de roca
        if (rnd() < 0.5) {
          const m = sA + largo / 2, l = L0 + 60 + rnd() * Math.max(10, L1 - L0 - 200), r = 60 + rnd() * 70;
          const p = P(m, lat(l));
          cyls.push({ x: p.x, y: 1.5, z: p.z, sx: r + 14, sy: 2, sz: r * 0.8 + 14, c: 0x241816 });
          glow.push({ x: p.x, y: 2.4, z: p.z, sx: r, sy: 1, sz: r * 0.8, c: 0xff6a1a, cyl: true });
        }
        for (let k = 0; k < 3; k++) {
          const p = P(sA + rnd() * largo, lat(L0 + 30 + rnd() * Math.max(10, L1 - L0 - 60))), h = 80 + rnd() * 160;
          cones.push({ x: p.x, y: h / 2, z: p.z, sx: 30 + rnd() * 20, sy: h, sz: 30 + rnd() * 20, ry: rnd() * TAU, c: 0x2e2224 });
        }
      }
    }
  }
  vaciarBolsa(bolsa, root);
  root.add(inst(['box', 1, 1, 1], boxes));
  luzDe(glow); root.add(inst(['box', 1, 1, 1], glow.filter((o) => !o.cyl), true));
  root.add(inst(['cyl', 1, 1, 1, 18], glow.filter((o) => o.cyl), true));
  root.add(inst(['cyl', 1, 1, 1, 12], cyls));
  root.add(inst(['dod', 1], dods));
  root.add(inst(['sph', 1, 10, 6], sphs));
  root.add(inst(['cone', 1, 1, 7], cones));
  root.add(inst(['cyl', 1, 1, 1, 3], prisms));
  if (decor.length) buildDecor(decor, root);
}
// un bloque de hielo suelto (los conos de la lista de agujas se usan como témpanos chatos)
function icoPush(T, lista, s, lat, rnd) {
  const p = pointAt(T, s);
  lista.push({ x: p.x + p.nx * lat, y: 8, z: p.y + p.ny * lat, sx: 20 + rnd() * 16, sy: 16, sz: 20 + rnd() * 16, ry: rnd() * TAU, c: 0xa9d8f2 });
}

// ------------------------------------------------------------------ lo que se ve a lo lejos
// Cosas grandes que hacen que el lugar sea un lugar: molinos de viento en las
// lomas, un faro, un barco atrapado en el hielo, la vuelta al mundo de la
// ciudad, mesetas, un volcán que humea... Van lejos de la calle (no se chocan:
// quedan del otro lado del borde) y algunas se mueven.
const lm = (spec, color, o) => { const m = mesh(spec, lam(Object.assign({ color }, o))); return m; };
const bm = (spec, color, o) => mesh(spec, bas(Object.assign({ color }, o)));
const HITOS = {
  molino(rnd) {
    // molino de viento: torre, góndola y tres aspas que giran
    const g = new THREE.Group(), h = 230 + rnd() * 60;
    const torre = lm(['cyl', 4, 8, h, 10], 0xf2f2f0); torre.position.y = h / 2; g.add(torre);
    const gon = lm(['box', 26, 12, 12], 0xe8e8e6); gon.position.set(4, h + 4, 0); g.add(gon);
    const rotor = new THREE.Group(); rotor.position.set(18, h + 4, 0);
    rotor.add(lm(['sph', 6, 10, 8], 0xdadad8));
    for (let k = 0; k < 3; k++) {
      const a = new THREE.Group(); a.rotation.x = (k / 3) * TAU;
      const p = lm(['box', 2, 110, 9], 0xf6f6f4); p.position.y = 58; a.add(p); rotor.add(a);
    }
    g.add(rotor);
    const v = 0.8 + rnd() * 0.6, f0 = rnd() * TAU;
    return { g, r: 70, mueve: [rotor], anim: (t) => { rotor.rotation.x = f0 + t * v; } };
  },
  tanque(rnd) {
    // tanque de agua sobre cuatro patas
    const g = new THREE.Group();
    for (const [x, z] of [[-22, -22], [22, -22], [-22, 22], [22, 22]]) { const p = lm(['box', 5, 110, 5], 0x8a6a4a); p.position.set(x, 55, z); g.add(p); }
    const t = lm(['cyl', 38, 38, 46, 16], 0xc9c3b4); t.position.y = 133; g.add(t);
    const c = lm(['cone', 42, 26, 16], 0x8a4a3a); c.position.y = 169; g.add(c);
    return { g, r: 50 };
  },
  globo(rnd) {
    // un globo aerostático que flota y se mece
    const g = new THREE.Group(), cols = [[0xe0533a, 0xf2c230], [0x3a7bd5, 0xf6f6f4], [0x3f8f4a, 0xf2c230]][Math.floor(rnd() * 3)];
    const b = new THREE.Group();
    const s1 = lm(['sph', 40, 16, 12], cols[0]); s1.scale.set(1, 1.2, 1); b.add(s1);
    const s2 = lm(['cyl', 40.5, 18, 26, 16], cols[1]); s2.position.y = -36; b.add(s2);
    const ces = lm(['box', 14, 10, 14], 0x7a5a3a); ces.position.y = -70; b.add(ces);
    g.add(b);
    const y0 = 260 + rnd() * 120, f0 = rnd() * TAU;
    b.position.y = y0;
    return { g, r: 50, mueve: [b], anim: (t) => { b.position.y = y0 + Math.sin(t * 0.5 + f0) * 18; b.position.x = Math.sin(t * 0.13 + f0) * 60; b.rotation.y = t * 0.1; } };
  },
  iglesia(rnd) {
    const g = new THREE.Group();
    const nave = lm(['box', 110, 50, 60], 0xe8e0d0); nave.position.y = 25; g.add(nave);
    const techo = lm(['cone', 46, 30, 4], 0x8a3a2a); techo.rotation.y = Math.PI / 4; techo.scale.set(1.75, 1, 0.95); techo.position.y = 65; g.add(techo);
    const torre = lm(['box', 30, 110, 30], 0xe8e0d0); torre.position.set(-62, 55, 0); g.add(torre);
    const aguja = lm(['cone', 22, 50, 4], 0x5a5a62); aguja.rotation.y = Math.PI / 4; aguja.position.set(-62, 135, 0); g.add(aguja);
    return { g, r: 90 };
  },
  meseta(rnd) {
    // una meseta de roca: pisos de piedra de distinto tono, la de arriba plana
    const g = new THREE.Group(), R = 170 + rnd() * 130, H = 140 + rnd() * 120;
    const cols = [0xa4653a, 0xb8754a, 0x9a5a32];
    let y = 0, r = R;
    for (let k = 0; k < 3; k++) {
      const h = H / 3;
      const p = lm(['cyl', r * 0.93, r, h, 7], cols[k]); p.position.y = y + h / 2; p.rotation.y = rnd(); g.add(p);
      y += h; r *= 0.9;
    }
    const tapa = lm(['cyl', r * 1.02, r * 1.02, 4, 7], 0xc98a5a); tapa.position.y = y + 2; g.add(tapa);
    return { g, r: R + 20 };
  },
  bombeo(rnd) {
    // un caballito de petróleo que cabecea
    const g = new THREE.Group();
    const base = lm(['box', 90, 8, 30], 0x4a4a52); base.position.y = 4; g.add(base);
    for (const z of [-10, 10]) { const p = lm(['box', 6, 56, 4], 0x3a3a42); p.position.set(0, 32, z); p.rotation.z = z > 0 ? 0.15 : -0.15; g.add(p); }
    const brazo = new THREE.Group(); brazo.position.set(0, 60, 0);
    const viga = lm(['box', 110, 8, 8], 0xd8b030); brazo.add(viga);
    const cabeza = lm(['box', 16, 30, 10], 0xd8b030); cabeza.position.set(55, -8, 0); brazo.add(cabeza);
    g.add(brazo);
    const peso = lm(['box', 18, 18, 18], 0x2a2a30); peso.position.set(-40, 26, 0); g.add(peso);
    const f0 = rnd() * TAU;
    return { g, r: 70, mueve: [brazo], anim: (t) => { brazo.rotation.z = Math.sin(t * 1.6 + f0) * 0.3; } };
  },
  avion(rnd) {
    // un avión que quedó en el desierto, de panza y medio enterrado
    const g = new THREE.Group(), o = new THREE.Group();
    const fus = lm(['cyl', 14, 10, 170, 12], 0xc8ccd2); fus.rotation.z = Math.PI / 2; o.add(fus);
    const ala = lm(['box', 46, 3, 200], 0xb8bcc2); ala.position.set(10, -4, 0); ala.rotation.y = 0.15; o.add(ala);
    const cola = lm(['box', 26, 40, 3], 0xb8bcc2); cola.position.set(-74, 20, 0); o.add(cola);
    const est = lm(['box', 24, 3, 70], 0xb8bcc2); est.position.set(-74, 4, 0); o.add(est);
    o.position.y = 8; o.rotation.set(0.12, 0, -0.06); g.add(o);
    return { g, r: 110 };
  },
  arco(rnd) {
    // un arco de piedra natural
    const g = new THREE.Group();
    for (const x of [-70, 70]) { const p = lm(['dod', 40], 0xa4653a); p.scale.set(0.8, 2.4, 0.8); p.position.set(x, 80, 0); g.add(p); }
    const top = lm(['dod', 60], 0xb8754a); top.scale.set(2.2, 0.55, 0.75); top.position.y = 175; g.add(top);
    return { g, r: 120 };
  },
  faro(rnd) {
    // un faro rayado; de noche (y de día también) el haz da vueltas
    const g = new THREE.Group();
    for (let k = 0; k < 6; k++) { const p = lm(['cyl', 22 - k * 1.6, 24 - k * 1.6, 30, 14], k % 2 ? 0xd8333a : 0xf6f6f4); p.position.y = 15 + k * 30; g.add(p); }
    const linterna = bm(['cyl', 12, 12, 20, 10], 0xfff1a0); linterna.position.y = 196; g.add(linterna);
    const techo = lm(['cone', 18, 20, 10], 0x2a2a30); techo.position.y = 216; g.add(techo);
    const haz = new THREE.Group(); haz.position.y = 196;
    for (const s of [-1, 1]) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(36, 420, 14, 1, true), bas({ color: 0xfff1a0, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      c.rotation.z = s * Math.PI / 2; c.position.x = s * 210; haz.add(c);
    }
    g.add(haz);
    return { g, r: 40, mueve: [haz], anim: (t) => { haz.rotation.y = t * 0.9; } };
  },
  barco(rnd) {
    // un pesquero atrapado en el hielo, un poco escorado
    const g = new THREE.Group(), o = new THREE.Group();
    const casco = lm(['box', 180, 40, 56], 0x2a4a6a); casco.position.y = 14; o.add(casco);
    const proa = lm(['cone', 28, 50, 4], 0x2a4a6a); proa.rotation.set(0, Math.PI / 4, -Math.PI / 2); proa.scale.set(1.4, 1, 1); proa.position.set(112, 14, 0); o.add(proa);
    const franja = lm(['box', 182, 6, 57], 0xd8333a); franja.position.y = 0; o.add(franja);
    const cab = lm(['box', 50, 34, 40], 0xf2f2f0); cab.position.set(-40, 51, 0); o.add(cab);
    const chim = lm(['cyl', 7, 8, 30, 10], 0xf2c230); chim.position.set(-60, 82, 0); o.add(chim);
    const mastil = lm(['cyl', 2, 2, 90, 6], 0x5a5a62); mastil.position.set(30, 80, 0); o.add(mastil);
    o.rotation.set(0.12, 0, 0.04); g.add(o);
    return { g, r: 120 };
  },
  radar(rnd) {
    const g = new THREE.Group();
    const base = lm(['box', 70, 30, 70], 0xc9d2da); base.position.y = 15; g.add(base);
    const domo = lm(['sph', 40, 16, 10], 0xf4f8fb); domo.position.y = 44; g.add(domo);
    const antena = new THREE.Group(); antena.position.set(50, 30, 0);
    const pie = lm(['cyl', 3, 3, 50, 6], 0x7a8290); pie.position.y = 25; antena.add(pie);
    const plato = lm(['cyl', 26, 18, 6, 14], 0xe8eef2); plato.position.y = 54; plato.rotation.x = 1.1; antena.add(plato);
    g.add(antena);
    return { g, r: 80, mueve: [antena], anim: (t) => { antena.rotation.y = t * 0.6; } };
  },
  rueda(rnd) {
    // la vuelta al mundo, con neón, que gira despacio
    const g = new THREE.Group(), R = 120 + rnd() * 30;
    for (const z of [-14, 14]) { for (const s of [-1, 1]) { const p = lm(['box', 6, R + 40, 6], 0x3a3548); p.position.set(s * (R * 0.3), (R + 40) / 2, z); p.rotation.z = -s * 0.3; g.add(p); } }
    const rueda = new THREE.Group(); rueda.position.y = R + 30;
    const c = NEON[Math.floor(rnd() * 3)];
    for (const z of [-14, 14]) { const aro = new THREE.Mesh(new THREE.TorusGeometry(R, 2.5, 6, 48), bas({ color: c })); aro.position.z = z; rueda.add(aro); }
    const cabinas = [];
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU;
      const rayo = lm(['box', R, 2, 2], 0x4a4558); rayo.position.set(Math.cos(a) * R / 2, Math.sin(a) * R / 2, 0); rayo.rotation.z = a; rueda.add(rayo);
      const cab = lm(['box', 16, 14, 18], [0xff3fd2, 0x3ff0ff, 0xffe14d][k % 3]); cab.position.set(Math.cos(a) * R, Math.sin(a) * R, 0); rueda.add(cab); cabinas.push(cab);
    }
    g.add(rueda);
    return { g, r: R * 0.5 + 30, mueve: [rueda], anim: (t) => { rueda.rotation.z = t * 0.12; for (const k of cabinas) k.rotation.z = -rueda.rotation.z; } };
  },
  rascacielos(rnd) {
    // el rascacielos con la antena que titila
    const g = new THREE.Group(), h = 380 + rnd() * 180, w = 90 + rnd() * 40;
    const c = lm(['box', w, h, w], 0x16132a); c.position.y = h / 2; g.add(c);
    const n = NEON[Math.floor(rnd() * 3)];
    for (let y = 30; y < h - 10; y += 26) for (const [x, z, sx, sz] of [[0, w / 2 + 1, w * 0.8, 1], [0, -w / 2 - 1, w * 0.8, 1], [w / 2 + 1, 0, 1, w * 0.8], [-w / 2 - 1, 0, 1, w * 0.8]]) {
      if (rnd() < 0.45) continue;
      const v = bm(['box', 1, 1, 1], rnd() < 0.75 ? 0xffd27a : n); v.scale.set(sx, 5, sz); v.position.set(x, y, z); g.add(v);
    }
    for (const [x, z, sx, sz] of [[0, w / 2 + 1, w, 2], [0, -w / 2 - 1, w, 2], [w / 2 + 1, 0, 2, w], [-w / 2 - 1, 0, 2, w]]) { const b = bm(['box', 1, 1, 1], n); b.scale.set(sx, 4, sz); b.position.set(x, h - 2, z); g.add(b); }
    const ant = lm(['cyl', 2, 3, 90, 6], 0x5a5a62); ant.position.y = h + 45; g.add(ant);
    const luz = bm(['sph', 6, 8, 6], 0xff2a2a); luz.position.y = h + 92; g.add(luz);
    const f0 = rnd() * TAU;
    return { g, r: w * 0.75, anim: (t) => { luz.material.color.setHex(Math.sin(t * 3 + f0) > 0.3 ? 0xff2a2a : 0x3a0a0a); } };
  },
  dirigible(rnd) {
    // un dirigible con la pantalla encendida que da vueltas sobre la ciudad
    const g = new THREE.Group(), d = new THREE.Group();
    const cuerpo = lm(['sph', 40, 18, 12], 0xc8ccd2); cuerpo.scale.set(3, 1, 1); d.add(cuerpo);
    for (const s of [-1, 1]) { const p = bm(['box', 90, 26, 1], NEON[Math.floor(rnd() * 3)]); p.position.set(0, 0, s * 41); d.add(p); }
    const gon = lm(['box', 40, 12, 16], 0x3a3548); gon.position.y = -44; d.add(gon);
    for (const z of [-1, 1]) { const a = lm(['box', 30, 3, 30], 0x9aa0aa); a.position.set(-110, 0, z * 20); d.add(a); }
    g.add(d);
    const R = 260 + rnd() * 200, y0 = 420 + rnd() * 120, f0 = rnd() * TAU, v = 0.05 + rnd() * 0.04;
    return { g, r: 60, mueve: [d], anim: (t) => { const a = f0 + t * v; d.position.set(Math.cos(a) * R, y0, Math.sin(a) * R); d.rotation.y = -a - Math.PI / 2; } };
  },
  volcan(rnd) {
    // un volcán con la boca encendida y una columna de humo
    const g = new THREE.Group(), R = 380 + rnd() * 160, H = 300 + rnd() * 120;
    const cono = lm(['cyl', R * 0.22, R, H, 12], 0x2e2224); cono.position.y = H / 2; g.add(cono);
    const boca = bm(['cyl', R * 0.19, R * 0.19, 4, 12], 0xff6a1a); boca.position.y = H + 1; g.add(boca);
    for (let k = 0; k < 5; k++) { const c = bm(['box', 1, 1, 1], 0xff5a10); const a = rnd() * TAU; c.scale.set(10, H * 0.9, 6); c.position.set(Math.cos(a) * R * 0.55, H * 0.5, Math.sin(a) * R * 0.55); c.rotation.set(Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9); g.add(c); }
    const humo = [];
    for (let k = 0; k < 7; k++) { const h = lm(['ico', 1, 1], 0x4a4044, { transparent: true, depthWrite: false }); g.add(h); humo.push(h); }
    return { g, r: R + 30, mueve: humo, anim: (t) => {
      humo.forEach((h, k) => {
        const u = (t * 0.12 + k / 7) % 1;
        h.position.set(Math.sin(k * 2.1) * 30 * u + u * 120, H + 30 + u * 520, Math.cos(k * 1.7) * 30 * u);
        h.scale.setScalar(50 + u * 150); h.material.opacity = 0.65 * (1 - u) * Math.min(1, u * 6);
      });
      boca.material.color.setHSL(0.05, 1, 0.5 + Math.sin(t * 5) * 0.06);
    } };
  },
  chimenea(rnd) {
    // la refinería: chimeneas con la llama arriba, que tiembla, y tanques
    const g = new THREE.Group(), llamas = [];
    for (let k = 0; k < 2; k++) {
      const h = 220 + rnd() * 80, x = k * 70 - 35;
      for (let j = 0; j < 4; j++) { const p = lm(['cyl', 9, 11, h / 4, 10], j % 2 ? 0xd8333a : 0xe8e8e8); p.position.set(x, h / 8 + j * h / 4, 0); g.add(p); }
      const ll = bm(['cone', 10, 40, 8], 0xffa02a, { transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }); ll.position.set(x, h + 20, 0); g.add(ll); llamas.push(ll);
    }
    for (const [x, z] of [[-60, 90], [60, 90]]) { const t = lm(['cyl', 40, 40, 50, 16], 0xb8bcc4); t.position.set(x, 25, z); g.add(t); }
    return { g, r: 110, mueve: llamas, anim: (t) => { llamas.forEach((l, k) => { const s = 0.8 + 0.35 * Math.abs(Math.sin(t * 9 + k * 2)); l.scale.set(s, 0.8 + Math.random() * 0.5, s); }); } };
  },
  grua(rnd) {
    // una grúa de obra que gira el brazo
    const g = new THREE.Group(), h = 260 + rnd() * 60;
    const torre = lm(['box', 14, h, 14], 0xf2c230); torre.position.y = h / 2; g.add(torre);
    const brazo = new THREE.Group(); brazo.position.y = h;
    const pluma = lm(['box', 260, 8, 8], 0xf2c230); pluma.position.x = 80; brazo.add(pluma);
    const cp = lm(['box', 30, 20, 20], 0x5a5a62); cp.position.x = -40; brazo.add(cp);
    const cab = lm(['box', 16, 14, 14], 0x3a3a42); cab.position.set(0, -12, 0); brazo.add(cab);
    const cable = lm(['box', 1.5, 120, 1.5], 0x2a2a30); cable.position.set(170, -60, 0); brazo.add(cable);
    const carga = lm(['box', 40, 20, 24], 0xb5452f); carga.position.set(170, -128, 0); brazo.add(carga);
    g.add(brazo);
    const f0 = rnd() * TAU, v = 0.15 + rnd() * 0.15;
    return { g, r: 30, mueve: [brazo], anim: (t) => { brazo.rotation.y = f0 + Math.sin(t * v) * 1.4; } };
  },
};
const HITOS_DE = {
  valle: ['molino', 'molino', 'globo', 'tanque', 'iglesia'],
  duna: ['meseta', 'meseta', 'bombeo', 'avion', 'arco', 'tanque'],
  hielo: ['faro', 'barco', 'molino', 'radar', 'molino'],
  lago: ['faro', 'barco', 'radar', 'globo'],
  neon: ['rueda', 'rascacielos', 'rascacielos', 'dirigible', 'grua'],
  hardcore: ['volcan', 'chimenea', 'chimenea', 'grua', 'bombeo'],
};
function buildHitos(T, root) {
  const TR = window.Tracks, out = [], rnd = rng(T.N * 13 + 7);
  const keyOf = (i) => (T.biome ? T.biomeKeys[T.biome[i]] : T.themeKey);
  // no al lado de un precipicio, de un desfiladero ni donde la ruta cruza
  const malo = (s) => {
    for (const f of T.feats || []) {
      if (!((f.t === 'zone' && f.k === 'cornisa') || f.t === 'narrow' || f.t === 'bridge' || f.t === 'water')) continue;
      if (spanAt(T, s, { s0: f.s0 - 300, len: f.len + 600 }) >= 0) return true;
    }
    return false;
  };
  const puestos = [];
  const cuantos = { volcan: 0 };
  for (let s = rnd() * 600; s < T.L; s += 650 + rnd() * 500) {
    if (malo(s)) continue;
    const i = pointAt(T, s).seg, key = keyOf(i);
    const lista = key === 'hardcore' && (T.mundo || []).some((f) => f.t === 'ciudad') ? ['chimenea', 'grua', 'grua', 'chimenea'] : HITOS_DE[key];
    if (!lista) continue;
    let tipo = lista[Math.floor(rnd() * lista.length)];
    if (tipo === 'volcan' && cuantos.volcan >= 2) tipo = 'chimenea';
    const h = HITOS[tipo](rnd);
    const sg = rnd() < 0.5 ? -1 : 1, p = pointAt(T, s);
    let ok = false, x = 0, z = 0;
    // de cerca a lejos: el primer lugar libre (lejos de toda la pista y de otros)
    for (let lat = WALL + 420 + h.r; lat < WALL + 1500 + h.r && !ok; lat += 120) {
      for (const sgn of [sg, -sg]) {
        x = p.x + p.nx * lat * sgn; z = p.y + p.ny * lat * sgn;
        const claro = h.r + WALL + 260;
        let lejos = true;
        for (let k = 0; k < T.N; k += 2) if ((T.xs[k] - x) ** 2 + (T.ys[k] - z) ** 2 < (claro + (T.wmax ? T.wmax[k] - WALL : 0)) ** 2) { lejos = false; break; }
        if (!lejos || TR.sceneryAt(T, x, z, h.r + 60)) continue;
        if (puestos.some((q) => (q.x - x) ** 2 + (q.z - z) ** 2 < (q.r + h.r + 220) ** 2)) continue;
        ok = true; break;
      }
    }
    if (!ok) { disposeTree(h.g); continue; }
    if (tipo === 'volcan') cuantos.volcan++;
    h.g.position.set(x, 0, z);
    h.g.rotation.y = rnd() * TAU;
    root.add(h.g);
    puestos.push({ x, z, r: h.r });
    out.push(h);
  }
  return out;
}

// ------------------------------------------------------------------ el mundo, con vida
// Lo que hay más allá de la calle, y que pasa aunque nadie corra: el agua del
// lago, del mar y del río del cañón; la ciudad entera (cuadras, edificios con
// las ventanas prendidas y autos que van y vienen por las calles); el telesilla
// de la montaña con los esquiadores; el tren de carga que cruza el desierto;
// barcos; bandadas de pájaros; vacas pastando. Se arma después de apoyar todo
// en el terreno, así que cada cosa toma su altura con hT.
const _mm = new THREE.Matrix4(), _mq = new THREE.Quaternion(), _mv = new THREE.Vector3(), _ms = new THREE.Vector3(), _me = new THREE.Euler();
function ponerInst(im, i, x, y, z, ry, sx, sy, sz, rx, rz) {
  _me.set(rx || 0, ry || 0, rz || 0, 'YXZ'); _mq.setFromEuler(_me);
  _mv.set(x, y, z); _ms.set(sx, sy, sz);
  _mm.compose(_mv, _mq, _ms); im.setMatrixAt(i, _mm);
}
function instVivo(spec, n, mat) {
  const im = new THREE.InstancedMesh(geo(spec), mat, n);
  im.frustumCulled = false; im.castShadow = false; im.userData.vivo = true;
  return im;
}
// qué tan lejos está de la calle (muestras salteadas) y el bioma de la más cercana
// Una piedra (o una bola) que rueda por un camino: la altura en cada punto,
// simulada en orden de tiempo. Por la calle va pegada al asfalto; afuera rueda
// pegada al suelo de verdad (no se sube a puentes) y si el suelo se le escapa
// abajo cae con gravedad (un barranco), nunca vuela ni baja del cielo.
//  - de dónde sale: yendo hacia atrás desde la calle, mientras el suelo suba (la
//    ladera de arriba) y no haya otra calle. Si eso queda cerca, sale de un
//    derrumbe que se ve en la ladera (un montón de piedras): se desprende de ahí.
//  - adónde va: hasta que choque contra una pared u otra calle; ahí se rompe.
// pts: [{ x, z, calle }] cada PASO de recorrido; v: velocidad; propio(i): el
// índice de la pista que es "su" calle (para no confundirla con otra).
const RUEDA_PASO = 20;
function perfilRodar(T, pts, v, propio) {
  const n = pts.length, suelo = new Float32Array(n), malo = new Uint8Array(n);
  const otraCalle = (x, z) => {
    const lc = lejosCalle(T, x, z);
    return lc.d <= ROAD + 60 && !propio(lc.i);
  };
  let c0 = -1, c1 = -1;
  for (let k = 0; k < n; k++) {
    const q = pts[k];
    if (q.calle) { suelo[k] = hT(q.x, q.z); if (c0 < 0) c0 = k; c1 = k; continue; }
    suelo[k] = hTerreno(q.x, q.z);
    if (otraCalle(q.x, q.z)) malo[k] = 1;
  }
  if (c0 < 0) { c0 = 0; c1 = n - 1; }
  let a = c0;
  while (a > 0 && !malo[a - 1] && suelo[a - 1] >= suelo[a] - 25) a--;
  const dt = RUEDA_PASO / v, G = 1300, h = new Float32Array(n).fill(NaN);
  // (por una pendiente rueda pegada al suelo; sólo vuela si el suelo se le va de
  // golpe, como en el borde de un barranco: ahí cae con gravedad)
  let hr = suelo[a], vz = 0, b = n - 1, alto0 = null;
  for (let k = a; k < n; k++) {
    if (k > a) {
      const sube = suelo[k] - hr;
      if (pts[k].calle) { vz = sube / dt; hr = suelo[k]; alto0 = null; }
      // (pasada la calle nunca rueda cuesta arriba: si el suelo sube, ahí se frena y se rompe)
      else if (k > c1 && (malo[k] || sube > 6)) { b = k - 1; break; }   // choca: se rompe
      else if (alto0 == null && sube >= -26) { vz = sube / dt; hr = suelo[k]; }
      else {
        if (alto0 == null) { alto0 = hr; vz = Math.min(vz, 0); }
        vz -= G * dt; hr = Math.max(suelo[k], hr + vz * dt);
        if (hr === suelo[k]) {
          // cayó de muy alto del otro lado de la calle: se hace pedazos contra el suelo
          if (k > c1 && alto0 - hr > 150) { h[k] = hr; b = k; break; }
          vz = 0; alto0 = null;
        }
      }
    }
    h[k] = hr;
  }
  const derrumbe = a > 0 && (c0 - a) * RUEDA_PASO < 1100 ? pts[Math.max(0, a - 1)] : null;
  const ROMPE = 4;   // los últimos pasos antes de chocar se va achicando: los pedazos
  return {
    derrumbe, rompe: b < n - 1 ? pts[b] : null,
    en(u) {           // u: índice (con decimales) en pts
      const k = Math.floor(u);
      if (k < a || k >= b) return null;
      const t = u - k, hh = h[k] + (h[k + 1] - h[k]) * t;
      if (hh !== hh) return null;
      return { h: hh, k: b < n - 1 ? Math.max(0.05, Math.min(1, (b - u) / ROMPE)) : 1 };
    },
  };
}
// el derrumbe de donde se desprenden: un montón de piedras sueltas en la ladera,
// con un poco de tierra removida abajo
function derrumbeEn(root, x, z, r, color) {
  const g = new THREE.Group(), y = hTerreno(x, z);
  const roca = lam({ color, flatShading: true }), osc = lam({ color: new THREE.Color(color).multiplyScalar(0.7), flatShading: true });
  let sem = Math.abs(Math.sin(x * 12.9898 + z * 78.233)) * 1000;
  const rn = () => { sem = (sem * 9301 + 49297) % 233280; return sem / 233280; };
  for (let k = 0; k < 9; k++) {
    const an = rn() * TAU, d = rn() * r * 1.1, rr = r * (0.35 + rn() * 0.45);
    const px = x + Math.cos(an) * d, pz = z + Math.sin(an) * d;
    const o = mesh(['dod', 1], k % 3 ? roca : osc);
    o.scale.set(rr, rr * (0.7 + rn() * 0.4), rr);
    o.rotation.set(rn() * 3, rn() * 3, rn() * 3);
    o.position.set(px, hTerreno(px, pz) + rr * 0.45, pz);
    o.castShadow = true;
    g.add(o);
  }
  const tierra = mesh(['circ', r * 1.9, 20], lam({ color: new THREE.Color(color).multiplyScalar(0.55), transparent: true, opacity: 0.55, depthWrite: false }));
  tierra.position.set(x, y + 1.2, z);
  g.add(tierra);
  g.userData.fijo = true;            // (ya está apoyado en el terreno)
  root.add(g);
}
// la piedra que cruza la calle (rocaAt): su camino de costado a costado
function perfilRoca(T, f, p, root, color) {
  const LEJOS = 1400, borde = f.w + 30;
  const rel0 = -(f.w + 120) - LEJOS + 120;
  const tot = Math.round((2 * (f.w + 120) + 2 * LEJOS - 240) / RUEDA_PASO) + 1;
  const pts = [];
  for (let k = 0; k < tot; k++) {
    const r = rel0 + k * RUEDA_PASO;
    pts.push({ x: p.x + p.nx * r * f.dir, z: p.y + p.ny * r * f.dir, calle: Math.abs(r) <= borde });
  }
  const v = (2 * (f.w + 120)) / (0.5 * f.every);
  const propio = (i) => { let ds = Math.abs(T.cum[i] - f.s); ds = Math.min(ds, T.L - ds); return ds < 500; };
  const P = perfilRodar(T, pts, v, propio);
  if (P.derrumbe) derrumbeEn(root, P.derrumbe.x, P.derrumbe.z, f.r * 1.3, color);
  return (rel) => P.en((rel - rel0) / RUEDA_PASO);
}
// dónde está la bola cuando recorrió d: por la calle, lo que dice bolaAt; al
// entrar y al salir, en línea recta y en diagonal por la ladera (a la misma
// velocidad: corrida al costado de la calle, en una horquilla barría la curva)
// (la cuenta está en Tracks: el choque usa la misma)
function posBola(T, f, d) { return window.Tracks.bolaPos(T, f, d); }// la bola que baja por la calle (bolaAt): su camino entero
function perfilBola(T, f, root, color) {
  const TR = window.Tracks, E = TR.bolaE(f), pts = [];
  for (let d = -E; d <= f.len + E; d += RUEDA_PASO) {
    const [x, z] = posBola(T, f, d);
    pts.push({ x, z, calle: d >= 0 && d <= f.len });
  }
  const propio = (i) => spanAt(T, T.cum[i], { s0: f.s0 - E - 300, len: f.len + 2 * E + 600 }) >= 0;
  const P = perfilRodar(T, pts, f.v, propio);
  if (P.derrumbe) derrumbeEn(root, P.derrumbe.x, P.derrumbe.z, f.r * 1.2, color);
  return (d) => P.en((d + E) / RUEDA_PASO);
}
function lejosCalle(T, x, z) {
  let bd = Infinity, bi = 0;
  for (let i = 0; i < T.N; i += 3) { const d = (T.xs[i] - x) ** 2 + (T.ys[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } }
  const key = T.biome ? T.biomeKeys[T.biome[bi]] : T.themeKey;
  return { d: Math.sqrt(bd) - (T.wmax ? T.wmax[bi] - WALL : 0), i: bi, key };
}
// ventanas: una grilla en la pared, según dónde está en el mundo (así no se
// estiran con el tamaño del edificio); algunas prendidas
function ventanas(mat, noche) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  mat4 mW = modelMatrix;\n  #ifdef USE_INSTANCING\n  mW = modelMatrix * instanceMatrix;\n  #endif\n  vWP = (mW * vec4(position, 1.0)).xyz; vWN = normalize(mat3(mW) * normal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;\nfloat hv(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (abs(vWN.y) < 0.5) {
    float u = (abs(vWN.x) > 0.5 ? vWP.z : vWP.x) / 13.0, v = vWP.y / 16.0;
    vec2 c = floor(vec2(u, v)), f = fract(vec2(u, v));
    float marco = step(0.18, f.x) * step(f.x, 0.82) * step(0.25, f.y) * step(f.y, 0.8) * step(1.0, c.y);
    float h = hv(c + floor(vWP.xz / 97.0) * 7.0);
    vec3 luz = h > 0.93 ? vec3(0.4, 0.9, 1.0) : vec3(1.0, 0.8, 0.45);
    float prendida = step(${noche ? '0.55' : '0.8'}, h);
    totalEmissiveRadiance += marco * (prendida * luz * ${noche ? '0.75' : '0.35'} + (1.0 - prendida) * vec3(0.03, 0.04, 0.07));
    diffuseColor.rgb *= 1.0 - marco * 0.45;
  }`);
  };
}
// los detalles de una casa (puerta con escalón y alero, ventanas con marco y
// postigos, zócalo, chimenea), para las de la calle principal y las del pueblo
function detallesCasa(T, boxes, rnd, s, lat, A, dep, h, c, seco) {
    const sgn = Math.sign(lat) || 1, fr = lat - sgn * (dep / 2 + 0.8), osc = new THREE.Color(c).multiplyScalar(0.72).getHex();
    boxes.push(at(T, s, lat, 2.5, { sx: A + 2, sy: 5, sz: dep + 2, c: osc }));
    const pu = (rnd() - 0.5) * A * 0.4;
    boxes.push(at(T, s + pu, fr, 12, { sx: 15, sy: 24, sz: 1.6, c: [0x5a3a22, 0x2a4a6a, 0x6a2a22, 0x3a5a3a][Math.floor(rnd() * 4)] }));
    boxes.push(at(T, s + pu, lat - sgn * (dep / 2 + 4), 1, { sx: 22, sy: 2, sz: 8, c: 0x9a9690 }));
    if (rnd() < 0.5) boxes.push(at(T, s + pu, lat - sgn * (dep / 2 + 6), 27, { sx: 26, sy: 2, sz: 12, c: osc }));
    const nv = Math.max(1, Math.floor(A / 36)), vidrio = seco ? 0x4a5a6a : 0x6a8aa8;
    for (let k = 0; k < nv; k++) {
      const u = -A / 2 + (A * (k + 0.5)) / nv;
      if (Math.abs(u - pu) < 18) continue;
      boxes.push(at(T, s + u, fr - sgn * 0.2, h * 0.55, { sx: 15, sy: 15, sz: 1.2, c: 0xf4f0e8 }));       // el marco
      boxes.push(at(T, s + u, fr - sgn * 0.6, h * 0.55, { sx: 11, sy: 11, sz: 1.2, c: vidrio }));
      if (!seco && rnd() < 0.5) for (const q of [-1, 1]) boxes.push(at(T, s + u + q * 11, fr - sgn * 0.4, h * 0.55, { sx: 6, sy: 15, sz: 1.2, c: 0x3a6a4a }));
    }
    for (const q of [-1, 1]) {
      // una ventana en cada costado
      const ls = lat + (rnd() - 0.5) * dep * 0.3;
      boxes.push(at(T, s + q * (A / 2 + 0.8), ls, h * 0.55, { sx: 1.2, sy: 13, sz: 13, c: 0xf4f0e8 }));
      boxes.push(at(T, s + q * (A / 2 + 1.2), ls, h * 0.55, { sx: 1.2, sy: 9, sz: 9, c: vidrio }));
    }
    // la chimenea (en los techos a dos aguas)
    if (!seco && rnd() < 0.6) boxes.push(at(T, s + (rnd() - 0.5) * A * 0.5, lat + sgn * dep * 0.15, h + 22, { sx: 9, sy: 22, sz: 9, c: 0x8a5a44 }));
}
// El pueblo, más allá de las casas que dan a la calle principal: manzanas con
// casas de techo a dos aguas, calles que salen para los costados, jardines y
// árboles, y la iglesia con su campanario frente a la plaza. (Se arma con
// alturas relativas y después se apoya en el terreno.)
function buildPueblo(T, f, rnd) {
  const g = new THREE.Group(), TR = window.Tracks;
  const boxes = [], prisms = [], decor = [], bolsa = new Map();
  // en el desierto, el pueblo es de adobe: techos planos con pretil, tanques de
  // agua arriba y cactus en los patios
  const seco = TR.biomeAt(T, f.s0 + f.len / 2) === 'duna';
  const techos = [0x9a4a32, 0x7a3a2a, 0x6a6a72, 0x8a6a4a, 0x4a5a6a];
  const paredes = seco ? [0xd8a878, 0xc89060, 0xe0b890, 0xb87850, 0xe8c8a0, 0xc8a080] : [0xf2e6d0, 0xe8d8b8, 0xd8c8a8, 0xf4efe6, 0xcfd8dc, 0xe6c8a0, 0xb8d0c0];
  const rios = (T.mundo || []).filter((m) => m.t === 'canon');
  const mojado = (x, z) => rios.some((m) => TR.distPoliZ(m.pts, x, z).d < m.w * 0.45);
  const casa = (s, lat, A, dep, h) => {
    const p = pointAt(T, s), x = p.x + p.nx * lat, z = p.y + p.ny * lat;
    if (!libre(T, x, z, s, WALL + 60 + dep / 2) || mojado(x, z)) return false;
    const c = paredes[Math.floor(rnd() * paredes.length)];
    boxes.push(at(T, s, lat, h / 2, { sx: A, sy: h, sz: dep, c }));
    detallesCasa(T, boxes, rnd, s, lat, A, dep, h, c, seco);
    if (seco) {
      boxes.push(at(T, s, lat, h + 3, { sx: A + 4, sy: 6, sz: dep + 4, c: new THREE.Color(c).multiplyScalar(0.85).getHex() }));
      if (rnd() < 0.4) boxes.push(at(T, s + (rnd() - 0.5) * A * 0.5, lat, h + 14, { sx: 18, sy: 18, sz: 18, c: 0x8a8e94 }));
    } else prisms.push(at(T, s, lat, h + 11, { sx: (dep + 8) / 1.732, sy: A + 6, sz: 22, rz: Math.PI / 2, rx: -Math.PI / 2, c: techos[Math.floor(rnd() * techos.length)] }));
    return true;
  };
  for (const sg of [-1, 1]) {
    // las calles que salen para el costado, cada tres o cuatro casas
    const calles = (f._calles && f._calles[sg]) || [];
    for (const c of calles) {
      const w = zoneWall(f, c, sg), lo = sg > 0 ? [w - 4, 980] : [-980, -(w - 4)];
      parcela(T, f.s0 + c - 34, f.s0 + c + 34, lo[0], lo[1], 0.8, '#5c5a58', bolsa);
    }
    // las manzanas, de a filas hacia afuera
    for (let fila = 0; fila < 4; fila++) {
      const l = WALL + 130 + fila * 175;
      let d2 = 30 + rnd() * 40;
      while (d2 < f.len - 40) {
        const A = 90 + rnd() * 50;
        const cerca = calles.some((c) => Math.abs(d2 + A / 2 - c) < 34 + A / 2 + 6);
        if (!cerca && zoneK(f, d2) > 0.3 && rnd() < 0.86 - fila * 0.1) {
          const dep = 80 + rnd() * 30, h = 38 + rnd() * 24 - fila * 3;
          if (casa(f.s0 + d2 + A / 2, sg * (l + rnd() * 16), A, dep, h)) {
            // el jardín de atrás, con un árbol
            if (rnd() < 0.6) {
              const p = pointAt(T, f.s0 + d2 + A / 2), ll = sg * (l + dep / 2 + 30);
              decor.push({ x: p.x + p.nx * ll, y: p.y + p.ny * ll, type: seco ? (rnd() < 0.6 ? 'cactus' : 'rock') : rnd() < 0.7 ? 'tree' : 'bush', s: 0.6 + rnd() * 0.4, r: rnd() * TAU, c: Math.floor(rnd() * 3) });
            }
          }
        }
        d2 += A + 10 + rnd() * 16;
      }
    }
  }
  // la iglesia frente a la plaza: la nave, el campanario y la aguja
  if (f.k === 'plaza') {
    const s = f.s0 + f.len / 2, sg = -1, l = sg * (zoneWall(f, f.len / 2, sg) + 120);
    const p = pointAt(T, s), x = p.x + p.nx * l, z = p.y + p.ny * l;
    if (libre(T, x, z, s, WALL + 160)) {
      boxes.push(at(T, s, l, 40, { sx: 120, sy: 80, sz: 190, c: 0xeee6d6 }));
      prisms.push(at(T, s, l, 80 + 20, { sx: 132 / 1.732, sy: 196, sz: 40, rz: Math.PI / 2, rx: -Math.PI / 2, c: 0x6a2a22 }));
      boxes.push(at(T, s, l - sg * -70, 85, { sx: 50, sy: 170, sz: 50, c: 0xe2d8c4 }));
      boxes.push(at(T, s, l - sg * -70, 150, { sx: 52, sy: 14, sz: 52, c: 0x3a3a40 }));
      const cono = at(T, s, l - sg * -70, 205, { sx: 30, sy: 90, sz: 30, c: 0x4a4a52 });
      g.add(inst(['cone', 1, 1, 4], [cono]));
    }
  }
  vaciarBolsa(bolsa, g);
  g.add(inst(['box', 1, 1, 1], boxes));
  g.add(inst(['cyl', 1, 1, 1, 3], prisms));
  if (decor.length) buildDecor(decor, g);
  applyTerrain(g);
  return g;
}
function buildMundo(T, root) {
  const TR = window.Tracks, M = T.mundo || [], vivos = [], rnd = rng(T.N * 7 + 3);
  // con relieve, los pueblos son pueblos: manzanas detrás de la calle principal
  if (T.relieve) for (const f of T.feats || []) if (f.t === 'zone' && (f.k === 'pueblo' || f.k === 'plaza')) root.add(buildPueblo(T, f, rnd));
  // los puentes y viaductos en el aire: pilares hasta el fondo, el canto del
  // tablero y, en los viaductos, el parapeto de hormigón
  if (T.relieve) {
    const piezas = [];
    const piedra = T.themeKey === 'duna' ? 0xa07850 : 0xa8a49a;
    // (los tramos que faltan —saltos— no tienen tablero ni baranda)
    const huecos = (T.feats || []).filter((w) => w.t === 'water');
    const enHueco = (s, m) => huecos.some((w) => spanAt(T, s, { s0: w.s0 - (m || 0), len: w.len + 2 * (m || 0) }) >= 0);
    for (const f of T.feats || []) {
      if (f.t !== 'bridge' && f.t !== 'viaducto') continue;
      // el tablero visto de costado: un cajón de hormigón debajo de la calle
      const ancho = f.t === 'viaducto' ? WALL - 4 : f.w;
      for (let d = 30; d < f.len - 29; d += 30) {
        const s = f.s0 + d, p = pointAt(T, s), top = hT(p.x, p.y);
        if (enHueco(s, 15)) continue;
        piezas.push(at(T, s, 0, top - 22, { sx: 32, sy: 26, sz: ancho * 2, c: 0x8e8a82 }));
      }
      // en la punta de cada tramo cortado, los hierros que quedaron al aire
      for (const w of huecos) {
        if (spanAt(T, w.s0, f) < 0) continue;
        for (const [s, dir] of [[w.s0, 1], [w.s0 + w.len, -1]]) {
          for (let lat = -ROAD; lat <= ROAD; lat += 28) {
            const p = pointAt(T, s), top = hT(p.x - p.ux * dir * 30, p.y - p.uy * dir * 30);
            piezas.push(at(T, s + dir * 12, lat, top - 10, { sx: 30, sy: 2.5, sz: 2.5, c: 0x7a4a2a }));
          }
        }
      }
      for (let d = 160; d < f.len - 100; d += 200) {
        const s = f.s0 + d, p = pointAt(T, s), top = hT(p.x, p.y);
        for (const lat of f.t === 'viaducto' ? [-(ROAD - 40), ROAD - 40] : [0]) {
          const x = p.x + p.nx * lat, z = p.y + p.ny * lat, base = hTerreno(x, z) - 20, alto = top - 18 - base;
          if (alto < 40) continue;
          piezas.push(at(T, s, lat, base + alto / 2, { sx: 46, sy: alto, sz: f.t === 'viaducto' ? 60 : 90, c: piedra }));
        }
      }
      if (f.t === 'viaducto') {
        const lista = [];
        for (const sg of [-1, 1]) rail(T, f.s0, f.s0 + f.len, () => sg * (WALL + 6), 22, 14, [0xc8c4bc, 0xb8b4ac], lista, 40);
        for (const b of lista) { if (enHueco(T.cum[lejosCalle(T, b.x, b.z).i], 20)) continue; b.y += hT(b.x, b.z); piezas.push(b); }
      }
    }
    // los techos: debajo del camino, una fila de edificios (cada uno con su
    // fachada, ventanas, tanques y antenas); entre uno y otro, el pasillo vacío
    for (const f of T.feats || []) {
      if (f.t !== 'zone' || f.k !== 'techos' || f._top == null) continue;
      const ep = T._enPuente, rnd2 = rng(Math.round(f.s0) + 5);
      const pal = [0xb8ae9c, 0xa89e8c, 0xc8b8a0, 0x9a8a7a, 0x8a96a0, 0xb0a090];
      const ventanas = [];
      let d = 0;
      while (d < f.len) {
        const s = f.s0 + d, i = pointAt(T, s).seg;
        if (ep[i] !== 3 || enHueco(s, 4)) { d += 10; continue; }
        // de acá hasta el próximo hueco (o el final de los techos), un edificio
        let e = d;
        while (e < f.len && ep[pointAt(T, f.s0 + e).seg] === 3 && !enHueco(f.s0 + e, 4)) e += 10;
        const largo = e - d, sm = f.s0 + (d + e) / 2, p = pointAt(T, sm), top = hT(p.x, p.y);
        const ancho = 2 * (WALL + 40), alto = 76;
        const c = pal[Math.floor(rnd2() * pal.length)];
        piezas.push(at(T, sm, 0, top - alto / 2 - 1, { sx: largo, sy: alto, sz: ancho, c }));
        // el borde del techo (pretil) y, al costado del paso, lo que hay en un techo
        for (const sg of [-1, 1]) piezas.push(at(T, sm, sg * (WALL + 34), top + 5, { sx: largo, sy: 10, sz: 8, c: 0x8a8680 }));
        for (let q = 30; q < largo - 30; q += 90) {
          const sq = f.s0 + d + q, sg = rnd2() < 0.5 ? -1 : 1, k = rnd2();
          if (k < 0.4) piezas.push(at(T, sq, sg * (WALL + 14), top + 18, { sx: 24, sy: 36, sz: 22, c: 0x6a6e76 }));           // tanque de agua
          else if (k < 0.75) piezas.push(at(T, sq, sg * (WALL + 12), top + 7, { sx: 30, sy: 14, sz: 20, c: 0xc8ccd2 }));      // equipo de aire
          else piezas.push(at(T, sq, sg * (WALL + 20), top + 30, { sx: 3, sy: 60, sz: 3, c: 0x2a2a30 }));                     // antena
        }
        // ventanas en las dos fachadas
        for (let q = 20; q < largo - 20; q += 26) for (let y = 16; y < alto - 10; y += 22) for (const sg of [-1, 1]) {
          ventanas.push(at(T, f.s0 + d + q, sg * (WALL + 40.5), top - alto + y, { sx: 14, sy: 12, sz: 1, c: rnd2() < 0.45 ? 0xffd88a : 0x2a3040 }));
        }
        d = e + 10;
      }
      if (ventanas.length) { const m = inst(['box', 1, 1, 1], ventanas, true); m.userData.fijo = true; root.add(m); }
    }
    if (piezas.length) { const m = inst(['box', 1, 1, 1], piezas); m.userData.fijo = true; root.add(m); }
  }
  const nivel = (h) => Y_GROUND - 3 + h;      // altura del dibujo para una altura del terreno
  const noche = T.themeKey === 'neon';
  // ---- el agua: lagos (helados en la nieve), el mar y el río del fondo del cañón
  for (const f of M) {
    if (f.t === 'presa') {
      // el paredón de hormigón del lado del valle, con sus contrafuertes, y el
      // agua que sale por el aliviadero
      const [ax, az] = f.a, [bx, bz] = f.b, L = Math.hypot(bx - ax, bz - az);
      const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz * f.lado, nz = ux * f.lado;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, tope = hT(mx, mz) + 4, ry = -Math.atan2(uz, ux);
      const piezas = [{ x: mx + nx * 215, y: tope - 170, z: mz + nz * 215, ry, sx: L + 120, sy: 340, sz: 70, c: 0xb8b4aa }];
      for (let d = -L / 2; d <= L / 2; d += 190) {
        piezas.push({ x: mx + ux * d + nx * 265, y: tope - 200, z: mz + uz * d + nz * 265, ry, sx: 46, sy: 330, sz: 60, c: 0xa8a49a });
      }
      // el coronamiento: una vereda angosta del lado del valle
      piezas.push({ x: mx + nx * 178, y: tope - 2, z: mz + nz * 178, ry, sx: L + 120, sy: 10, sz: 16, c: 0xd0ccc2 });
      const m = inst(['box', 1, 1, 1], piezas); m.userData.fijo = true; root.add(m);
      const agua = new THREE.Mesh(new THREE.PlaneGeometry(90, 330), lam({ color: 0xdff0fa, transparent: true, opacity: 0.85 }));
      agua.position.set(mx + nx * 252, tope - 165, mz + nz * 252); agua.rotation.set(0, ry + Math.PI / 2, 0);
      agua.rotation.order = 'YXZ'; agua.rotation.x = -0.12;
      liquido(agua.material, 'agua'); agua.userData.fijo = true; root.add(agua);
    } else if (f.t === 'lago') {
      const hel = f.hielo;
      const m = new THREE.Mesh(new THREE.CircleGeometry(f.r * 1.05, 48), lam({ color: hel ? 0xcfe6f2 : 0x3a86c8 }));
      m.rotation.x = -Math.PI / 2; m.position.set(f.x, nivel((f.nivel || 0) - f.prof + 22), f.y);
      if (!hel) liquido(m.material, 'agua');
      root.add(m);
      if (hel) {
        // en el hielo, gente que patina y carpas de pesca
        const carpas = [];
        for (let k = 0; k < 7; k++) { const a = rnd() * TAU, r = rnd() * f.r * 0.7; carpas.push({ x: f.x + Math.cos(a) * r, y: nivel((f.nivel || 0) - f.prof + 22) + 9, z: f.y + Math.sin(a) * r, sx: 22, sy: 18, sz: 22, ry: rnd(), c: [0xd8333a, 0xf2c230, 0x3a7bd5][k % 3] }); }
        root.add(inst(['cone', 1, 1, 4], carpas));
        const pat = instVivo(['box', 1, 1, 1], 10, lam({ color: 0xffffff }));
        const cols = [0xd8333a, 0x3a7bd5, 0x2a2a30, 0xf2c230, 0x3f8f4a];
        for (let k = 0; k < 10; k++) pat.setColorAt(k, new THREE.Color(cols[k % 5]));
        const ps = Array.from({ length: 10 }, () => ({ r: f.r * (0.2 + rnd() * 0.55), v: (0.12 + rnd() * 0.15) * (rnd() < 0.5 ? -1 : 1), f: rnd() * TAU }));
        root.add(pat);
        vivos.push((t) => { ps.forEach((p, k) => { const a = p.f + t * p.v; ponerInst(pat, k, f.x + Math.cos(a) * p.r, nivel((f.nivel || 0) - f.prof + 22) + 7, f.y + Math.sin(a) * p.r, -a, 5, 14, 5); }); pat.instanceMatrix.needsUpdate = true; });
      }
    } else if (f.t === 'mar') {
      const B = TER, w = B.nx * B.cell, hgt = B.nz * B.cell;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.5, hgt * 1.5, 1, 1), lam({ color: 0x2a6fae }));
      m.rotation.x = -Math.PI / 2;
      // el plano entero, corrido hacia el lado del mar (lo de tierra lo tapa el terreno)
      m.position.set(B.x0 + w / 2 + f.nx * w * 0.5, nivel(-40), B.z0 + hgt / 2 + f.ny * hgt * 0.5);
      liquido(m.material, 'agua');
      root.add(m);
    } else if (f.t === 'canon') {
      // el río, sólo donde no lo tapa la calle
      const pos = [], idx = [];
      // (la normal de cada punto es el promedio de sus dos tramos: el agua dobla
      // en curva, sin cuñas ni huecos en los quiebres)
      const nrm = f.pts.map((p, k) => {
        const a = f.pts[Math.max(0, k - 1)], b = f.pts[Math.min(f.pts.length - 1, k + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        return [-dy / l, dx / l];
      });
      for (let k = 0; k < (f.seco ? 0 : f.pts.length - 1); k++) {
        const [ax, ay, az] = f.pts[k], [bx, by, bz] = f.pts[k + 1], L = Math.hypot(bx - ax, by - ay), n = Math.ceil(L / 60);
        const ar = f.rio || f.w * 0.17;      // (el ancho del agua: el cañón puede ser mucho más ancho que el río)
        // (el ancho respira un poco: un río no es una cinta pareja)
        const anchoEn = (u) => ar * (0.85 + 0.3 * vnoise((ax + (bx - ax) * u) / 700, (ay + (by - ay) * u) / 700, 5));
        const nAt = (u) => { const n0 = nrm[k], n1 = nrm[k + 1], x = n0[0] + (n1[0] - n0[0]) * u, y = n0[1] + (n1[1] - n0[1]) * u, l = Math.hypot(x, y) || 1, w = anchoEn(u); return [x / l * w, y / l * w]; };
        // (si el cauce baja de la montaña, el agua baja con él)
        const zAt = (u) => (az == null ? f.d : az + (bz - az) * u);
        for (let j = 0; j < n; j++) {
          const x0 = ax + (bx - ax) * (j / n), y0 = ay + (by - ay) * (j / n), x1 = ax + (bx - ax) * ((j + 1) / n), y1 = ay + (by - ay) * ((j + 1) / n);
          const z0 = zAt(j / n), z1 = zAt((j + 1) / n);
          // (sólo donde de verdad está cavado: cerca de la calle el fondo sube a su altura)
          // (al lado de la calle se dibuja igual: lo tapa el terraplén y pasa por debajo)
          const lc = lejosCalle(T, (x0 + x1) / 2, (y0 + y1) / 2).d;
          if (T.relieve ? hTerreno((x0 + x1) / 2, (y0 + y1) / 2) > (z0 + z1) / 2 + 50 && lc > 450 : lc < WALL + 120 || hT((x0 + x1) / 2, (y0 + y1) / 2) > (z0 + z1) / 2 + 50) continue;
          const h0 = nivel(z0 + 14), h1 = nivel(z1 + 14);
          // pegado a la calle, el agua sólo si la calle pasa bien por arriba (un
          // puente): si no, quedaba a la altura del asfalto y se metía en la calle
          // (se mide desde la punta más cercana del pedazo de agua, no desde su centro)
          if (T.relieve && lc - ar - 35 < WALL + 60) {
            const ic = lejosCalle(T, (x0 + x1) / 2, (y0 + y1) / 2).i;
            // (donde la carrera cruza el río a propósito —arriba del puente o en el
            // salto mismo— el agua sigue; en las cabeceras, donde la calle ya está al
            // nivel del suelo, no)
            const cruce = (T.feats || []).some((g) => (g.t === 'bridge' || g.t === 'water' || g.t === 'viaducto' || g.t === 'levadizo') && spanAt(T, T.cum[ic], { s0: g.s0 - 20, len: g.len + 40 }) >= 0);
            if (!cruce && hT(T.xs[ic], T.ys[ic]) < Math.max(h0, h1) + 30) continue;
          }
          const [ax0, ay0] = nAt(j / n), [ax1, ay1] = nAt((j + 1) / n);
          pushQuad(pos, idx, 0, [x0 - ax0, y0 - ay0, h0], [x0 + ax0, y0 + ay0, h0], [x1 + ax1, y1 + ay1, h1], [x1 - ax1, y1 - ay1, h1]);
        }
      }
      // (un río de lava brilla solo: sin luz, con sus vetas que laten)
      if (pos.length) { const m = new THREE.Mesh(flatGeometry(pos, idx), f.lava ? bas({ color: 0xff6a1a }) : lam({ color: 0x3a86c8 })); m.userData.fijo = true; liquido(m.material, f.lava ? 'lava' : 'agua'); root.add(m); }
      // donde el río pasa por debajo de la calle (y no es un cruce de la carrera),
      // un puente de piedra: los parapetos a los costados
      if (T.relieve) {
        const cruces = (T.feats || []).filter((g) => g.band);
        const lista = [];
        let run = null;
        const cerrar = () => {
          if (!run) return;
          const sA = T.cum[run[0]] - 90, sB = T.cum[run[1]] + 90;
          for (const sg of [-1, 1]) rail(T, sA, sB, () => sg * (ROAD + 18), 26, 14, [0xa09684, 0x8e8472], lista, 24);
          run = null;
        };
        for (let i = 0; i < T.N; i++) {
          const P = TR.distPoliZ(f.pts, T.xs[i], T.ys[i]);
          const sobre = P.d < f.w * 0.3 && !cruces.some((g) => Math.hypot(g.band.x - T.xs[i], g.band.y - T.ys[i]) < 900);
          if (sobre) { if (run) run[1] = i; else run = [i, i]; } else cerrar();
        }
        cerrar();
        if (lista.length) {
          for (const b of lista) b.y += hT(b.x, b.z);
          const m = inst(['box', 1, 1, 1], lista); m.userData.fijo = true; root.add(m);
        }
      }
    }
  }
  // ---- la ciudad: cuadras con edificios, más altos hacia el centro, y autos
  const ciudad = M.find((f) => f.t === 'ciudad');
  if (ciudad) {
    const P = ciudad.paso || 460, cuadra = P - 120;
    const hitos = (trackRefs.hitos || []).map((h) => ({ x: h.g.position.x, z: h.g.position.z, r: h.r }));
    // el centro: donde la calle pasa por la ciudad, promediado
    let cx = 0, cz = 0, n = 0;
    for (let i = 0; i < T.N; i += 5) if (!T.biome || T.biomeKeys[T.biome[i]] === 'neon') { cx += T.xs[i]; cz += T.ys[i]; n++; }
    cx /= n || 1; cz /= n || 1;
    const B = TER, i0 = Math.ceil(B.x0 / P), i1 = Math.floor((B.x0 + B.nx * B.cell) / P), j0 = Math.ceil(B.z0 / P), j1 = Math.floor((B.z0 + B.nz * B.cell) / P);
    const hay = new Set(), cuerpos = [], losas = [], techos = [], tanques = [], galpones = [], luces = [];
    const FACH = [0x1d1a30, 0x24203a, 0x2b2738, 0x302b45, 0x1f2533], FACH_IND = [0x6a6e76, 0x7a6a5a, 0x5a6066, 0x8a8478];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const x = i * P, z = j * P;
      const L = lejosCalle(T, x, z);
      if (L.d < WALL + 520 || (L.key !== 'neon' && L.key !== 'hardcore')) continue;
      if (TR.sceneryAt(T, x, z, 260) || hT(x, z) < -15) continue;
      if (hitos.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < (h.r + 300) ** 2)) continue;
      // (cuanto más lejos del todo, más ralo: la ciudad se termina en las afueras)
      const borde = Math.min(x - B.x0, B.x0 + B.nx * B.cell - x, z - B.z0, B.z0 + B.nz * B.cell - z);
      if (borde < 600 || rnd() < 0.08) continue;
      hay.add(i + ',' + j);
      const y0 = hT(x, z);
      losas.push({ x, y: y0 + 2, z, sx: cuadra + 30, sy: 5, sz: cuadra + 30, c: 0x4a4658 });
      if (L.key === 'hardcore') {
        // la zona de fábricas: galpones largos con techo de chapa y algún tanque
        const ancho = cuadra * (0.6 + rnd() * 0.3), hh = 50 + rnd() * 40, rot = rnd() < 0.5 ? 0 : Math.PI / 2;
        galpones.push({ x, y: y0 + hh / 2, z, sx: ancho, sy: hh, sz: cuadra * 0.55, ry: rot, c: FACH_IND[Math.floor(rnd() * 4)] });
        techos.push({ x, y: y0 + hh + 3, z, sx: ancho + 6, sy: 6, sz: cuadra * 0.55 + 6, ry: rot, c: [0x8a3a2a, 0x5a6a7a, 0x9a9a92][Math.floor(rnd() * 3)] });
        if (rnd() < 0.5) tanques.push({ x: x + cuadra * 0.32, y: y0 + 35, z: z + cuadra * 0.3, sx: 34, sy: 70, sz: 34, c: 0xb8bcc4 });
        continue;
      }
      const dc = Math.hypot(x - cx, z - cz), hmax = 80 + 600 * Math.exp(-((dc / 3600) ** 2));
      const lotes = rnd() < 0.35 ? [[0, 0, 1]] : [[-1, -1, 0.5], [1, -1, 0.5], [-1, 1, 0.5], [1, 1, 0.5]];
      for (const [ox, oz, fr] of lotes) {
        if (fr < 1 && rnd() < 0.15) continue;
        const lado = cuadra * fr * (0.72 + rnd() * 0.18), hh = Math.max(36, hmax * (0.35 + rnd() * 0.65) * (fr < 1 ? 0.7 : 1));
        const bx = x + ox * cuadra / 4, bz = z + oz * cuadra / 4;
        cuerpos.push({ x: bx, y: y0 + hh / 2, z: bz, sx: lado, sy: hh, sz: lado * (0.8 + rnd() * 0.2), c: FACH[Math.floor(rnd() * FACH.length)] });
        techos.push({ x: bx, y: y0 + hh + 2, z: bz, sx: lado * 0.5, sy: 6, sz: lado * 0.4, c: 0x3a3650 });
        // los altos: el borde del techo con neón y la luz roja de la antena
        if (hh > 260) {
          const nc = NEON[Math.floor(rnd() * 3)];
          for (const [dx, dz, sx, sz] of [[0, lado / 2, lado, 2], [0, -lado / 2, lado, 2], [lado / 2, 0, 2, lado * 0.9], [-lado / 2, 0, 2, lado * 0.9]]) luces.push({ x: bx + dx, y: y0 + hh - 3, z: bz + dz * 0.9, sx, sy: 3, sz, c: nc });
          luces.push({ x: bx, y: y0 + hh + 40, z: bz, sx: 5, sy: 5, sz: 5, c: 0xff2a2a });
          tanques.push({ x: bx, y: y0 + hh + 20, z: bz, sx: 2, sy: 40, sz: 2, c: 0x5a5a62 });
        }
      }
    }
    const matEdif = lam({ color: 0xffffff }); ventanas(matEdif, noche);
    const ed = inst(['box', 1, 1, 1], cuerpos, false); if (ed.material) { ed.material.dispose(); ed.material = matEdif; }
    root.add(ed, inst(['box', 1, 1, 1], losas), inst(['box', 1, 1, 1], techos), inst(['cyl', 1, 1, 1, 10], tanques), inst(['box', 1, 1, 1], galpones), inst(['box', 1, 1, 1], luces, true));
    // las calles entre cuadras, en tramos seguidos, y los autos que andan por ellas
    const tramos = [];
    for (const eje of [0, 1]) {
      for (let a = (eje ? j0 : i0) - 1; a <= (eje ? j1 : i1); a++) {
        let ini = null;
        for (let b = (eje ? i0 : j0) - 1; b <= (eje ? i1 : j1) + 1; b++) {
          // la calle entre la fila a y la a+1 tiene cuadra de algún lado
          const k1 = eje ? b + ',' + a : a + ',' + b, k2 = eje ? b + ',' + (a + 1) : (a + 1) + ',' + b;
          const sigue = hay.has(k1) || hay.has(k2);
          if (sigue && ini == null) ini = b;
          if ((!sigue || b === (eje ? i1 : j1) + 1) && ini != null) {
            if (b - ini >= 3) tramos.push({ eje, c: (a + 0.5) * P, d0: (ini - 0.5) * P, d1: (b - 0.5) * P });
            ini = null;
          }
        }
      }
    }
    const autos = [];
    for (const tr of tramos) {
      const n = Math.floor((tr.d1 - tr.d0) / 700) + 1;
      for (let k = 0; k < n; k++) autos.push({ tr, u: rnd(), v: 110 + rnd() * 90, dir: rnd() < 0.5 ? -1 : 1, c: [0xd8333a, 0xf2f2f2, 0x2a2a30, 0x3a7bd5, 0xf2c230, 0x7a8290][Math.floor(rnd() * 6)] });
    }
    if (autos.length) {
      const NA = autos.length;
      const cuerpo = instVivo(['box', 1, 1, 1], NA, lam({ color: 0xffffff }));
      const faros = instVivo(['box', 1, 1, 1], NA, bas({ color: 0xfff2c0 }));
      const cola = instVivo(['box', 1, 1, 1], NA, bas({ color: 0xff2a1a }));
      // (con cabina de vidrio, techo del color del auto y cuatro ruedas)
      const cabina = instVivo(['box', 1, 1, 1], NA, lam({ color: 0x2a3440 }));
      const techo = instVivo(['box', 1, 1, 1], NA, lam({ color: 0xffffff }));
      const ruedas = instVivo(['box', 1, 1, 1], NA * 4, lam({ color: 0x18181a }));
      autos.forEach((a, k) => { cuerpo.setColorAt(k, new THREE.Color(a.c)); techo.setColorAt(k, new THREE.Color(a.c)); });
      root.add(cuerpo, faros, cola, cabina, techo, ruedas);
      vivos.push((t) => {
        autos.forEach((a, k) => {
          const L = a.tr.d1 - a.tr.d0, d = a.tr.d0 + ((((a.u * L + t * a.v * a.dir) % L) + L) % L);
          const off = a.dir * 22;
          const x = a.tr.eje ? d : a.tr.c + off, z = a.tr.eje ? a.tr.c + off : d;
          const ry = a.tr.eje ? (a.dir > 0 ? 0 : Math.PI) : (a.dir > 0 ? -Math.PI / 2 : Math.PI / 2);
          const fx = Math.cos(ry), fz = -Math.sin(ry), y = hT(x, z);
          ponerInst(cuerpo, k, x, y + 7, z, ry, 34, 9, 17);
          ponerInst(cabina, k, x - fx * 2, y + 14.5, z - fz * 2, ry, 18, 7, 15);
          ponerInst(techo, k, x - fx * 2, y + 18.5, z - fz * 2, ry, 15, 1.5, 14);
          for (let r = 0; r < 4; r++) {
            const lo = r < 2 ? 11 : -11, la = r % 2 ? 8.6 : -8.6;
            ponerInst(ruedas, k * 4 + r, x + fx * lo - fz * la, y + 4, z + fz * lo + fx * la, ry, 9, 8, 3);
          }
          ponerInst(faros, k, x + fx * 17.5, Math.max(y, hT(x + fx * 17.5, z + fz * 17.5)) + 9, z + fz * 17.5, ry, 1.5, 4, 14);
          ponerInst(cola, k, x - fx * 17.5, Math.max(y, hT(x - fx * 17.5, z - fz * 17.5)) + 9, z - fz * 17.5, ry, 1.5, 4, 14);
        });
        cuerpo.instanceMatrix.needsUpdate = faros.instanceMatrix.needsUpdate = cola.instanceMatrix.needsUpdate = true;
        cabina.instanceMatrix.needsUpdate = techo.instanceMatrix.needsUpdate = ruedas.instanceMatrix.needsUpdate = true;
      });
    }
  }
  // ---- el telesilla: torres por la ladera, el cable y las sillas que suben y bajan
  for (const f of M) {
    if (f.t !== 'telesilla') continue;
    const [ax, az] = f.a, [bx, bz] = f.b, L = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(L / 340));
    const ux = (bx - ax) / L, uz = (bz - az) / L, px = -uz, pz = ux, ALTO = 70;
    const tops = [], torres = [];
    for (let k = 0; k <= n; k++) {
      const x = ax + (bx - ax) * (k / n), z = az + (bz - az) * (k / n), y = hT(x, z);
      tops.push([x, y + ALTO, z]);
      torres.push({ x, y: y + ALTO / 2, z, sx: 7, sy: ALTO, sz: 7, c: 0x5a5a62 });
      torres.push({ x, y: y + ALTO, z, sx: 6, sy: 6, sz: 52, ry: Math.atan2(ux, uz) + Math.PI / 2, c: 0x3a3a42 });
    }
    // las estaciones de abajo y de arriba
    for (const [x, z] of [f.a, f.b]) torres.push({ x, y: hT(x, z) + 22, z, sx: 90, sy: 44, sz: 70, ry: -Math.atan2(uz, ux), c: 0x8a3a2a });
    root.add(inst(['box', 1, 1, 1], torres));
    // el cable: tramos rectos entre torre y torre, a cada lado
    const cables = [];
    for (const sg of [-1, 1]) for (let k = 0; k < n; k++) {
      const [x0, y0, z0] = tops[k], [x1, y1, z1] = tops[k + 1], len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
      cables.push({ x: (x0 + x1) / 2 + px * sg * 22, y: (y0 + y1) / 2, z: (z0 + z1) / 2 + pz * sg * 22, sx: 1.2, sy: 1.2, sz: len, ry: Math.atan2(ux, uz), rx: -Math.atan2(y1 - y0, Math.hypot(x1 - x0, z1 - z0)), c: 0x202024 });
    }
    root.add(inst(['box', 1, 1, 1], cables));
    const enCable = (u) => {        // u en [0, n): punto del cable
      const k = Math.min(n - 1, Math.floor(u)), t = u - k, [x0, y0, z0] = tops[k], [x1, y1, z1] = tops[k + 1];
      return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - 4 * Math.sin(t * Math.PI) - 12, z0 + (z1 - z0) * t];
    };
    const NS = Math.round(L / 110);
    const sillas = instVivo(['box', 1, 1, 1], NS, lam({ color: 0xffffff }));
    for (let k = 0; k < NS; k++) sillas.setColorAt(k, new THREE.Color(k % 2 ? 0x3a7bd5 : 0xd8333a));
    root.add(sillas);
    // esquiadores que bajan haciendo eses al costado del telesilla
    // (en la ciudad es un teleférico: no hay nieve ni esquiadores)
    const NE = f.esqui === false ? 0 : 9, esq = instVivo(['box', 1, 1, 1], NE, lam({ color: 0xffffff }));
    for (let k = 0; k < NE; k++) esq.setColorAt(k, new THREE.Color([0xd8333a, 0xf2c230, 0x3a7bd5, 0x2a2a30, 0x3f8f4a][k % 5]));
    root.add(esq);
    vivos.push((t) => {
      for (let k = 0; k < NS; k++) {
        const u = ((k / NS) * 2 * n + t * 0.05) % (2 * n), sube = u < n, [x, y, z] = enCable(sube ? u : 2 * n - u), sg = sube ? 1 : -1;
        ponerInst(sillas, k, x + px * sg * 22, y, z + pz * sg * 22, Math.atan2(ux, uz), 16, 9, 12);
      }
      for (let k = 0; k < NE; k++) {
        const u = ((k / NE) + t * 0.018) % 1, d = L * (1 - u);
        const lat = 160 + Math.sin(u * 40 + k) * 90 + k * 14;
        const x = ax + ux * d + px * lat, z = az + uz * d + pz * lat;
        ponerInst(esq, k, x, hT(x, z) + 7, z, Math.atan2(ux, uz) + Math.cos(u * 40 + k) * 0.6, 5, 13, 5);
      }
      sillas.instanceMatrix.needsUpdate = esq.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- la mina: camiones amarillos que suben y bajan por los bancos del tajo
  for (const f of M) {
    if (f.t !== 'mina') continue;
    const n = f.esc || 6, NC = 7, cam = instVivo(['box', 1, 1, 1], NC * 2, lam({ color: 0xffffff }));
    for (let k = 0; k < NC; k++) { cam.setColorAt(k * 2, new THREE.Color(0xf2b230)); cam.setColorAt(k * 2 + 1, new THREE.Color(0x8a6a4a)); }
    root.add(cam);
    const cs = Array.from({ length: NC }, (_, k) => ({ banco: 1 + (k % (n - 1)), f: rnd() * TAU, v: (0.05 + rnd() * 0.04) * (k % 2 ? 1 : -1) }));
    vivos.push((t) => {
      cs.forEach((c, k) => {
        // en el medio de cada banco (los bancos van de afuera hacia adentro)
        const r = f.r * (1 - (c.banco + 0.67) / n), a = c.f + t * c.v;
        const x = f.x + Math.cos(a) * r, z = f.y + Math.sin(a) * r, ry = -a + (c.v > 0 ? 0 : Math.PI), y = hT(x, z);
        ponerInst(cam, k * 2, x, y + 20, z, ry, 44, 32, 80);
        ponerInst(cam, k * 2 + 1, x, y + 42, z, ry, 46, 14, 54);
      });
      cam.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- hitos puestos a mano (el faro de la punta)
  for (const f of M) {
    if (f.t !== 'hito' || !HITOS[f.k]) continue;
    const h = HITOS[f.k](rnd);
    h.g.position.set(f.x, hT(f.x, f.y), f.y);
    h.g.scale.setScalar(f.s || 1);
    root.add(h.g);
    if (h.anim) vivos.push(h.anim);
  }
  // ---- el tren de carga que cruza el mapa de punta a punta
  for (const f of M) {
    if (f.t !== 'via') continue;
    const [ax, az] = f.a, [bx, bz] = f.b, L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
    const ry = Math.atan2(ux, uz);
    const dur = [], rieles = [];
    for (let d = 0; d < L; d += 40) {
      const x = ax + ux * d, z = az + uz * d, y = hT(x, z);
      dur.push({ x, y: y + 3, z, sx: 34, sy: 3, sz: 9, ry: ry + Math.PI / 2, c: 0x5a4030 });
      for (const sg of [-1, 1]) rieles.push({ x: x - uz * sg * 9, y: y + 6, z: z + ux * sg * 9, sx: 1.6, sy: 2, sz: 41, ry, c: 0x3a3a40 });
    }
    root.add(inst(['box', 1, 1, 1], dur), inst(['box', 1, 1, 1], rieles));
    const NV = 16, LV = 70;
    const vag = instVivo(['box', 1, 1, 1], NV, lam({ color: 0xffffff }));
    for (let k = 0; k < NV; k++) vag.setColorAt(k, new THREE.Color(k === 0 ? 0xd8b030 : [0x8a3a2a, 0x5a6a7a, 0x3f6f4a, 0x9a7a4a][k % 4]));
    root.add(vag);
    const total = L + NV * LV, v = f.v || 260;
    vivos.push((t) => {
      const cab = ((t * v) % total) - NV * LV * 0.1;
      for (let k = 0; k < NV; k++) {
        const d = Math.max(-500, Math.min(L + 500, cab - k * LV)), x = ax + ux * d, z = az + uz * d;
        ponerInst(vag, k, x, hT(x, z) + 24, z, ry, 26, k === 0 ? 34 : 28, LV - 8);
      }
      vag.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- barcos en el mar, que van despacio a lo largo de la costa
  const mar = M.find((f) => f.t === 'mar');
  if (mar) {
    const NB = 4, bar = instVivo(['box', 1, 1, 1], NB * 2, lam({ color: 0xffffff }));
    for (let k = 0; k < NB; k++) { bar.setColorAt(k * 2, new THREE.Color([0x2a4a6a, 0x8a3a2a, 0x3a3a42, 0x2f6db5][k])); bar.setColorAt(k * 2 + 1, new THREE.Color(0xf2f2f0)); }
    root.add(bar);
    const tx = -mar.ny, tz = mar.nx;          // a lo largo de la costa
    const bs = Array.from({ length: NB }, (_, k) => ({ off: mar.c + 700 + k * 450, f: rnd() * 20000, v: (60 + rnd() * 50) * (k % 2 ? 1 : -1) }));
    vivos.push((t) => {
      bs.forEach((b, k) => {
        const along = ((b.f + t * b.v) % 24000 + 24000) % 24000 - 12000;
        const x = mar.nx * b.off + tx * along, z = mar.ny * b.off + tz * along, ry = Math.atan2(tx, tz) + (b.v < 0 ? Math.PI : 0);
        ponerInst(bar, k * 2, x, nivel(-40) + 10, z, ry, 70, 22, 260);
        ponerInst(bar, k * 2 + 1, x - tx * 60 * Math.sign(b.v), nivel(-40) + 32, z - tz * 60 * Math.sign(b.v), ry, 50, 26, 60);
      });
      bar.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- bandadas de pájaros que dan vueltas (y en el cañón, águilas)
  {
    const NF = 5, PB = 7, alas = instVivo(['box', 1, 1, 1], NF * PB * 2, lam({ color: 0x2a2a30 }));
    root.add(alas);
    const fl = Array.from({ length: NF }, () => { const i = Math.floor(rnd() * T.N); return { x: T.xs[i] + (rnd() - 0.5) * 2400, z: T.ys[i] + (rnd() - 0.5) * 2400, r: 300 + rnd() * 500, v: (0.08 + rnd() * 0.08) * (rnd() < 0.5 ? -1 : 1), f: rnd() * TAU, h: 260 + rnd() * 200 }; });
    vivos.push((t) => {
      fl.forEach((b, i) => {
        const a = b.f + t * b.v, cx = b.x + Math.cos(a) * b.r, cz = b.z + Math.sin(a) * b.r, ry = -a + (b.v > 0 ? 0 : Math.PI);
        const base = hT(cx, cz) + b.h;
        for (let k = 0; k < PB; k++) {
          // en V: cada uno un poco atrás y al costado
          const fila = Math.ceil(k / 2), sg = k % 2 ? 1 : -1, bx = cx - Math.cos(-ry) * 0 + (Math.sin(a) * fila * 26) * (b.v > 0 ? 1 : -1) + Math.cos(a) * fila * 18 * sg, bz = cz - (Math.cos(a) * fila * 26) * (b.v > 0 ? 1 : -1) + Math.sin(a) * fila * 18 * sg;
          const aleteo = Math.sin(t * 9 + k * 1.3 + i) * 0.6;
          for (const w of [-1, 1]) ponerInst(alas, (i * PB + k) * 2 + (w > 0 ? 1 : 0), bx + Math.cos(-ry + Math.PI / 2) * w * 6, base + Math.sin(fila) * 6, bz + Math.sin(-ry + Math.PI / 2) * w * 6, ry, 12, 1, 4, 0, w * aleteo);
        }
      });
      alas.instanceMatrix.needsUpdate = true;
    });
  }
  // ---- vacas pastando en el campo (se mueven muy despacio)
  {
    const vacas = [];
    for (let k = 0; k < 200 && vacas.length < 36; k++) {
      const i = Math.floor(rnd() * T.N), sg = rnd() < 0.5 ? -1 : 1, lat = WALL + 380 + rnd() * 600;
      const x = T.xs[i] - T.ty[i] * lat * sg, z = T.ys[i] + T.tx[i] * lat * sg;
      const L = lejosCalle(T, x, z);
      if (L.key !== 'valle' || L.d < WALL + 330 || TR.sceneryAt(T, x, z, 80) || hT(x, z) < -10) continue;
      for (let j = 0; j < 4 && vacas.length < 36; j++) vacas.push({ x: x + (rnd() - 0.5) * 160, z: z + (rnd() - 0.5) * 160, f: rnd() * TAU, ry: rnd() * TAU });
    }
    if (vacas.length) {
      const cu = instVivo(['box', 1, 1, 1], vacas.length * 2, lam({ color: 0xffffff }));
      vacas.forEach((v, k) => { const c = new THREE.Color(k % 3 ? 0xf2f0ea : 0x4a3428); cu.setColorAt(k * 2, c); cu.setColorAt(k * 2 + 1, c); });
      root.add(cu);
      vivos.push((t) => {
        vacas.forEach((v, k) => {
          const x = v.x + Math.sin(t * 0.03 + v.f) * 40, z = v.z + Math.cos(t * 0.025 + v.f) * 40, ry = v.ry + Math.sin(t * 0.05 + v.f) * 0.8, y = hT(x, z);
          const fx = Math.sin(ry), fz = Math.cos(ry), baja = Math.max(0, Math.sin(t * 0.4 + v.f)) * 5;
          ponerInst(cu, k * 2, x, y + 13, z, ry, 15, 14, 30);
          ponerInst(cu, k * 2 + 1, x + fx * 18, y + 15 - baja, z + fz * 18, ry, 10, 10, 12);
        });
        cu.instanceMatrix.needsUpdate = true;
      });
    }
  }
  return vivos;
}

// ------------------------------------------------------------------ escena estática
function buildTrackScene(T, decor) {
  capaK = T.terreno ? 2.5 : 1;
  T._atajos = atajosDe(T);
  const root = new THREE.Group();
  const th = T.theme, b = T.bounds, pad = 3000;
  const gw = b.maxX - b.minX + pad * 2, gh = b.maxY - b.minY + pad * 2;
  const tex = groundTexture(th);
  tex.repeat.set(gw / 340, gh / 340);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), lam({ map: tex }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((b.minX + b.maxX) / 2, T.terreno ? Y_GROUND - 700 : Y_GROUND, (b.minY + b.maxY) / 2);
  if (T.terreno) ground.userData.fijo = true;
  root.add(ground);
  TER = null;
  pisoDesdeTerreno();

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
  if (deck.some((v) => v) || T.ups.length) root.add(ribbon(T, -(WALL + 10), WALL + 10, 0.4, DECK[T.themeKey] || '#9a9ca6', (i) => hay(i) && (deck[i] || alto(i))));
  if (T.ups.length) buildOverpass(T, root, th);
  // (en los mapas grandes, cada bioma con sus colores de calle, cordón y pared)
  // (los mapas grandes son lugares: su calle, sus bordes y lo que hay al costado)
  if (T.terreno) buildLugares(T, root, Z, gap, deck, alto);
  const claves = T.terreno ? [] : T.biome ? T.biomeKeys : [T.themeKey];
  for (const key of claves) {
    const tb = T.biome ? window.Tracks.THEMES[key] : th;
    const de = T.biome ? (fn) => (i) => T.biomeKeys[T.biome[i]] === key && fn(i) : (fn) => fn;
    root.add(ribbon(T, -(WALL + 10), WALL + 10, 0.4, tb.runoff, de((i) => hay(i) && !deck[i] && !alto(i))));
    root.add(ribbon(T, -(ROAD + CURB), ROAD + CURB, 1.0, tb.road, de(hay)));
    root.add(ribbon(T, -(ROAD - 14), -(ROAD - 10), 1.5, tb.edge || '#ffffff', de(ruta)));
    root.add(ribbon(T, ROAD - 14, ROAD - 10, 1.5, tb.edge || '#ffffff', de(ruta)));
    root.add(ribbon(T, -3, 3, 1.5, tb.line || '#ffffff', de((i) => ruta(i) && Math.floor(i / 3) % 2 === 0)));
    const nada = de(() => true);
    root.add(stripBoxes(T, [-(ROAD + CURB / 2), ROAD + CURB / 2], 1, 1, 4, CURB, 2, [tb.curbA || '#d8333a', tb.curbB || '#f5f5f5'], false, (i) => !ruta(i) || !nada(i)));
    // (cada lado aparte: el hueco de un atajo es de un solo lado)
    for (const sg of [-1, 1]) root.add(stripBoxes(T, [sg * (WALL + 8)], 3, 2, 58, 16, 29, sg > 0 ? [tb.wallB, tb.wallA] : [tb.wallA, tb.wallB], false, (i) => sinMuro(i) || !nada(i) || puenteAbierto(T, i) || puenteAbierto(T, (i + 2) % T.N) || atajoHueco(T, T.cum[i] + 30, sg)));
  }

  // línea de largada (en los mapas mega, una en cada lugar donde larga una ronda)
  const sq = (ROAD * 2) / 12, pos = [], col = [], idx = [];
  const c = new THREE.Color();
  for (const i0 of T.largadas || [T.startIdx]) {
    const ux = T.tx[i0], uy = T.ty[i0], nx = -uy, ny = ux;
    const wp = (lx, ly) => [T.xs[i0] + ux * lx + nx * ly, T.ys[i0] + uy * lx + ny * ly];
    for (let r = 0; r < 2; r++) for (let k = 0; k < 12; k++) {
      const x0 = -sq + r * sq, y0 = -ROAD + k * sq;
      pushQuad(pos, idx, 1.6, wp(x0, y0), wp(x0 + sq, y0), wp(x0 + sq, y0 + sq), wp(x0, y0 + sq));
      c.set((r + k) % 2 ? 0x15161a : 0xfafafa);
      for (let q = 0; q < 4; q++) col.push(c.r, c.g, c.b);
    }
  }
  // (la calle va adelantada en profundidad para ganarle al terreno; la línea
  // tiene que ganarle a la calle, si no según la distancia aparecía y desaparecía)
  root.add(new THREE.Mesh(flatGeometry(pos, idx, col), lam({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -60 })));

  if (T.feats && T.feats.length) buildHazards(T, root, th);
  buildAtajosVista(T, root);
  trackRefs = { movers: [] };
  if (decor) buildDecor(decor, root);
  if (T.props && T.props.length) {
    const r = rng(T.props.length + 11);
    buildDecor(T.props.map((p) => ({ x: p.x, y: p.y, type: p.k, s: p.sc, r: r() * TAU, c: Math.floor(r() * 3) })), root);
  }
  if (T.terreno) {
    // (los hitos sueltos son para los mapas sin relieve: en la montaña, lo que se
    // ve lo pone el mundo)
    trackRefs.hitos = T.relieve ? [] : buildHitos(T, root);
    const piso = buildTerrain(T);
    applyTerrain(root);
    root.add(piso);
    if (T.mundo) trackRefs.vivos = buildMundo(T, root);
    buildRelleno(T, root);
  }
  // (lo que se mueve, después del terreno: las piedras calculan su camino sobre el suelo)
  trackRefs.movers = buildMovers(T, root, th);
  despejarAtajos(T, root);
  // (lo que se mueve no cuenta como fijo: se marca antes de buscar solapes)
  for (const mv of trackRefs.movers || []) for (const o of [mv.tren, mv.cuerpo, mv.tapa, mv.palo, mv.o, mv.A, mv.B, ...(mv.vs || []), ...(mv.os || [])]) if (o) o.traverse((m) => { m.userData.vivo = true; });
  R3D.sacadosPorSolape = sinSolapes(root);
  // lo chico que quedó a la altura del auto adentro de lo manejable sin chocarse
  // (un arbusto, una piedra, un cajón): se saca. Usa la misma lista de lo que se
  // choca que la simulación (Tracks.solidos).
  try { R3D.sacadosPorFantasma = R3D.auditarChoques(T, { root, arreglar: true, tiempos: 0 }).sacados; } catch (e) { console.warn('auditarChoques', e); }
  return root;
}

// ---- Relleno de los alrededores
// Después de armar todo, se mira qué lugar quedó ocupado (cualquier cosa con
// volumen, el agua, los lugares) y lo que quedó libre alrededor de la pista
// (hasta MARGEN_DECOR) se llena según el bioma de la calle más cercana: bosques y
// caseríos en el campo, cactus y peñascos en el desierto, pinos y cabañas en la
// nieve, edificios en la ciudad, galpones en la zona de fábricas, agujas en el volcán.
function ocupacionDe(root) {
  const C = 40, x0 = TER.x0, z0 = TER.z0, nx = Math.ceil(((TER.nx - 1) * TER.cell) / C) + 1, nz = Math.ceil(((TER.nz - 1) * TER.cell) / C) + 1;
  const occ = new Uint8Array(nx * nz);
  const marca = (ax, az, bx, bz) => {
    const i0 = Math.max(0, Math.floor((ax - x0) / C)), i1 = Math.min(nx - 1, Math.floor((bx - x0) / C));
    const j0 = Math.max(0, Math.floor((az - z0) / C)), j1 = Math.min(nz - 1, Math.floor((bz - z0) / C));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) occ[j * nx + i] = 1;
  };
  const m4 = new THREE.Matrix4(), w = new THREE.Matrix4(), va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || o === TER.mesh || !o.geometry) return;
    const g = o.geometry, m = o.material;
    if (m && m.transparent && !m.depthWrite) return;           // (charcos de luz, marcas)
    if (o.isInstancedMesh) {
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox;
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, m4); w.multiplyMatrices(o.matrixWorld, m4);
        const e = w.elements;
        const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
        if ((bb.max.y - bb.min.y) * sy < 3) continue;                // (chato: no ocupa)
        const r = Math.max(Math.abs(bb.max.x), Math.abs(bb.min.x)) * sx, rz = Math.max(Math.abs(bb.max.z), Math.abs(bb.min.z)) * sz, R = Math.max(r, rz);
        marca(e[12] - R, e[14] - R, e[12] + R, e[14] + R);
      }
      return;
    }
    const p = g.attributes.position, idx = g.index;
    if (!p) return;
    const n = idx ? idx.count : p.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
      va.fromBufferAttribute(p, a).applyMatrix4(o.matrixWorld); vb.fromBufferAttribute(p, b).applyMatrix4(o.matrixWorld); vc.fromBufferAttribute(p, c).applyMatrix4(o.matrixWorld);
      const ax = Math.min(va.x, vb.x, vc.x), bx = Math.max(va.x, vb.x, vc.x), az = Math.min(va.z, vb.z, vc.z), bz = Math.max(va.z, vb.z, vc.z);
      if ((bx - ax) * (bz - az) > 4e6) continue;                   // (fondos enormes)
      marca(ax, az, bx, bz);
    }
  });
  return { C, x0, z0, nx, nz, occ,
    libre(x, z, r) {
      const i0 = Math.floor((x - r - x0) / C), i1 = Math.floor((x + r - x0) / C), j0 = Math.floor((z - r - z0) / C), j1 = Math.floor((z + r - z0) / C);
      if (i0 < 0 || j0 < 0 || i1 >= nx || j1 >= nz) return false;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (occ[j * nx + i]) return false;
      return true;
    },
    ocupar(x, z, r) { marca(x - r, z - r, x + r, z + r); },
  };
}
function buildRelleno(T, root) {
  if (!TER) return;
  const TR = window.Tracks, O = ocupacionDe(root), rnd = rng(T.N * 13 + 7), list = [];
  const esCiudad = (T.mundo || []).some((f) => f.t === 'ciudad');
  const keyOf = (i) => (T.biomeKeys ? T.biomeKeys[T.biome[i]] : T.themeKey);
  const ruido = (x, z, k) => TR.vn(x / k + 31.7, z / k - 12.3);
  let calleAng = 0;   // (las construcciones, derechas respecto de la calle más cercana)
  const CONSTR = { building: 1, galpon: 1, house: 1, cabin: 1 };
  const poner = (x, z, type, sc, r) => {
    if (!O.libre(x, z, r + 6)) return false;
    list.push({ x, y: z, type, s: sc, r: CONSTR[type] ? calleAng + Math.floor(rnd() * 4) * Math.PI / 2 : rnd() * TAU, c: Math.floor(rnd() * 3) });
    O.ocupar(x, z, r);
    return true;
  };
  const PASO = 92, x1 = TER.x0 + (TER.nx - 1) * TER.cell, z1 = TER.z0 + (TER.nz - 1) * TER.cell;
  for (let z = TER.z0 + 250; z < z1 - 250; z += PASO) {
    for (let x = TER.x0 + 250; x < x1 - 250; x += PASO) {
      const px = x + (rnd() - 0.5) * PASO * 0.9, pz = z + (rnd() - 0.5) * PASO * 0.9;
      const i = nearT(px, pz);
      if (i < 0) continue;
      const dm = Math.hypot(px - T.xs[i], pz - T.ys[i]);
      const borde = (T.wmax ? T.wmax[i] : WALL) + 80;
      if (dm < borde || dm > MARGEN_DECOR) continue;
      if (TR.sceneryAt(T, px, pz, 40)) continue;
      const h = hT(px, pz);
      if (h < -12) continue;                                            // (cauces y orillas)
      const pend = Math.abs(hT(px + 30, pz) - hT(px - 30, pz)) + Math.abs(hT(px, pz + 30) - hT(px, pz - 30));
      calleAng = -Math.atan2(T.ty[i], T.tx[i]);
      const key = keyOf(i), bosque = ruido(px, pz, 700), pueblo = ruido(px, pz, 2300), u = rnd();
      if (pend > 70) {                                                    // (barranco: sólo piedras)
        if (u < 0.12) poner(px, pz, key === 'hardcore' ? 'spire' : 'rock', 0.8 + rnd() * 1.4, 30);
        continue;
      }
      if (key === 'neon' || (key === 'hardcore' && esCiudad) || key === 'fabrica') {
        // ciudad: manzanas de edificios (y galpones en la zona de fábricas), algún parque
        if (key === 'neon' && bosque > 0.68) { if (u < 0.6) poner(px, pz, rnd() < 0.8 ? 'tree' : 'bush', 0.7 + rnd() * 0.5, 30); continue; }
        if (key === 'neon') { const sc = 0.4 + rnd() * 1.0; if (u < 0.5) poner(px, pz, 'building', sc, (90 * sc + 44) * 0.75); }
        else if (u < 0.35) poner(px, pz, 'galpon', 0.8 + rnd() * 0.5, 75);
        else if (u < 0.42) poner(px, pz, 'rock', 0.6 + rnd() * 0.5, 20);
        continue;
      }
      if (key === 'duna') {
        if (bosque > 0.66) { if (u < 0.45) poner(px, pz, 'rock', 1.2 + rnd() * 2.2, 55); }     // peñascos
        else if (u < 0.09) poner(px, pz, 'cactus', 0.7 + rnd() * 0.8, 18);
        else if (u < 0.15) poner(px, pz, 'rock', 0.5 + rnd() * 0.9, 25);
        else if (u < 0.155) poner(px, pz, 'skull', 0.8 + rnd() * 0.5, 14);
        continue;
      }
      if (key === 'hielo') {
        if (pueblo > 0.74 && u < 0.3) { poner(px, pz, 'cabin', 0.9 + rnd() * 0.4, 36); continue; }
        if (bosque > 0.5) { if (u < 0.75) poner(px, pz, 'pine', 0.7 + rnd() * 0.7, 26); }
        else if (u < 0.08) poner(px, pz, 'pine', 0.6 + rnd() * 0.6, 26);
        else if (u < 0.12) poner(px, pz, 'ice', 0.5 + rnd() * 0.5, 28);
        else if (u < 0.124) poner(px, pz, 'snowman', 0.8, 20);
        continue;
      }
      if (key === 'hardcore') {
        // volcán: agujas de roca y piedras oscuras
        if (bosque > 0.62) { if (u < 0.45) poner(px, pz, 'spire', 0.7 + rnd() * 1.1, 26); }
        else if (u < 0.12) poner(px, pz, 'rock', 0.6 + rnd() * 1.2, 30);
        else if (u < 0.17) poner(px, pz, 'spire', 0.5 + rnd() * 0.7, 22);
        continue;
      }
      // campo (valle, lago y lo demás): bosques, arboledas, caseríos y flores
      if (pueblo > 0.72 && u < 0.3) { poner(px, pz, 'house', 0.9 + rnd() * 0.5, 40); continue; }
      if (bosque > 0.5) { if (u < 0.85) poner(px, pz, rnd() < (key === 'lago' ? 0.6 : 0.25) ? 'pine' : 'tree', 0.7 + rnd() * 0.6, 28); }
      else if (u < 0.16) poner(px, pz, 'tree', 0.6 + rnd() * 0.6, 28);
      else if (u < 0.25) poner(px, pz, 'bush', 0.7 + rnd() * 0.6, 22);
      else if (u < 0.31) poner(px, pz, 'flowers', 0.8 + rnd() * 0.6, 12);
      else if (u < 0.315) poner(px, pz, 'house', 0.9 + rnd() * 0.4, 40);
    }
  }
  if (!list.length) return;
  const g = new THREE.Group();
  buildDecor(list, g);
  applyTerrain(g);
  root.add(g);
}

// Lo que cambia en la cancha mientras se juega (plataforma, piso pintado)
let gameRefs = {};
// Lo que se mueve en las pistas (tren, pistones, barreras, rocas, autoelevadores, hielo)
let trackRefs = { movers: [] };

function buildMovers(T, root, th) {
  const TR = window.Tracks, list = [];
  for (const f of T.feats || []) {
    const n0 = root.children.length, l0 = list.length;
    buildMover(T, root, th, f, list, TR);
    // (esto se arma después de apoyar todo en el terreno: lo que no se acomoda
    // solo a la altura del piso en cada cuadro se apoya acá; si no, en los mapas
    // con relieve el pistón, la barrera o las vías quedaban enterrados)
    if (T.terreno) {
      const mv = list[l0], propio = new Set(mv ? [mv.kind === 'tren' ? mv.tren : null, mv.kind === 'grua' || mv.kind === 'bola' ? mv.o : null, ...(mv.vs || []), ...(mv.os || [])] : []);
      const fijos = root.children.slice(n0).filter((o) => !propio.has(o) && !o.userData.fijo);
      if (fijos.length) applyTerrain({ children: fijos });
    }
  }
  return list;
}
function buildMover(T, root, th, f, list, TR) {
  {
    if (f.t === 'levadizo') {
      // las dos hojas del puente, cada una con su bisagra en la orilla; torres
      // con contrapeso y luces rojas que titilan cuando se va a levantar
      const half = f.len / 2, ancho = 2 * (ROAD + 26);
      const hojaMat = lam({ color: 0x4a4e56 }), asfalto = lam({ color: 0x2e2f36 }), raya = lam({ color: 0xf2c230 });
      const luces = [];
      const hoja = (s, dir) => {
        const p = pointAt(T, s), piv = new THREE.Group();
        piv.position.set(p.x, 0, p.y); piv.rotation.order = 'YXZ';
        piv.rotation.y = -Math.atan2(p.uy, p.ux) + (dir < 0 ? Math.PI : 0);
        const base = mesh(['box', half, 14, ancho], hojaMat); base.position.set(half / 2, -6, 0); piv.add(base);
        const top = mesh(['box', half - 4, 2, ancho - 40], asfalto); top.position.set(half / 2, 2, 0); piv.add(top);
        const punta = mesh(['box', 10, 3, ancho - 40], raya); punta.position.set(half - 8, 3, 0); piv.add(punta);
        for (const sg of [-1, 1]) { const b = mesh(['box', half, 10, 6], raya); b.position.set(half / 2, 7, sg * (ancho / 2 - 3)); piv.add(b); }
        root.add(piv);
        // las torres de la bisagra, a los dos lados
        for (const sg of [-1, 1]) {
          const tw = mesh(['box', 70, 150, 60], lam({ color: 0x6a5a4a })); tw.position.set(p.x + p.nx * sg * (ancho / 2 + 40) - p.ux * dir * 20, 75, p.y + p.ny * sg * (ancho / 2 + 40) - p.uy * dir * 20); root.add(tw);
          const luz = mesh(['sph', 12, 10, 8], bas({ color: 0xff2a1a })); luz.position.set(tw.position.x, 162, tw.position.z); root.add(luz); luces.push(luz);
        }
        return piv;
      };
      list.push({ f, kind: 'levadizo', A: hoja(f.s0, 1), B: hoja(f.s0 + f.len, -1), luces });
    } else if (f.t === 'tren') {
      // las vías cruzan la calle y siguen por el campo; carteles y barreras a los costados
      const s = f.s0 + f.len / 2, p = pointAt(T, s);
      const ry = -Math.atan2(p.ny, p.nx);                       // a lo largo de las vías
      // (los rieles en tramos cortos: cada uno se apoya en el terreno que tiene
      // abajo, como los durmientes; uno solo de punta a punta quedaba en el aire
      // o enterrado en las lomas)
      const rieles = [];
      for (const off of [-22, 22]) for (let a = -f.ancho - 200; a < f.ancho + 200; a += 40) {
        rieles.push({ x: p.x + p.ux * off + p.nx * (a + 20), y: 4, z: p.y + p.uy * off + p.ny * (a + 20), ry, sx: 42, sy: 4, sz: 5, c: 0x6a6a72 });
      }
      root.add(inst(['box', 1, 1, 1], rieles));
      const durm = [];
      for (let a = -f.ancho - 200; a <= f.ancho + 200; a += 40) durm.push({ x: p.x + p.nx * a, y: 1.5, z: p.y + p.ny * a, ry, sx: 12, sy: 3, sz: 70, c: 0x5a3a22 });
      root.add(inst(['box', 1, 1, 1], durm));
      const tren = new THREE.Group();
      // un carguero: la locomotora adelante (para donde va) y vagones de todo tipo
      // —contenedores, tanques, tolvas con mineral—, cada uno con sus bogies y ruedas
      const n = Math.max(3, Math.round(f.largo / 200)), fr = f.dir > 0 ? 1 : -1;
      const gris = lam({ color: 0x2a2a30 }), negro = lam({ color: 0x141416 }), metal = lam({ color: 0x8a8e94 });
      const pon = (geo, mat, x, y, z) => { const m = mesh(geo, mat); m.position.set(x, y, z); tren.add(m); return m; };
      for (let k = 0; k < n; k++) {
        const x = fr * (f.largo / 2 - 100 - k * 200);
        // el chasis, los bogies y las ruedas (las de los dos costados)
        pon(['box', 201, 10, 58], gris, x, 14, 0);
        for (const bx of [-62, 62]) {
          pon(['box', 44, 10, 50], negro, x + bx, 8, 0);
          for (const wx of [-14, 14]) for (const wz of [-27, 27]) { const r = pon(['cyl', 8, 8, 4, 10], metal, x + bx + wx, 8, wz); r.rotation.x = Math.PI / 2; }
        }
        if (k < n - 1) pon(['box', 16, 46, 50], negro, x - fr * 100, 32, 0);   // el fuelle (sin huecos)
        if (k === 0) {
          // la locomotora: capó largo, cabina con ventanas, faros y la franja de aviso
          pon(['box', 200, 50, 60], lam({ color: 0xc0392b }), x, 38, 0);
          pon(['box', 56, 30, 62], lam({ color: 0xa8302a }), x - fr * 50, 78, 0);
          for (const z of [-31.5, 31.5]) pon(['box', 40, 14, 1.5], lam({ color: 0x2a3a4a }), x - fr * 50, 82, z);
          pon(['box', 1.5, 14, 46], lam({ color: 0x2a3a4a }), x - fr * 22, 82, 0);
          pon(['box', 2, 8, 60], lam({ color: 0xf2c230 }), x + fr * 96, 26, 0);
          for (const z of [-18, 18]) pon(['sph', 5, 8, 6], bas({ color: 0xfff2c0 }), x + fr * 96, 50, z);
          pon(['cyl', 7, 8, 20, 8], negro, x + fr * 40, 72, 0);
          pon(['box', 70, 4, 50], metal, x + fr * 50, 64, 0);
        } else {
          const tipo = (k * 7 + Math.round(f.s0)) % 3;
          if (tipo === 0) {
            // contenedor con sus nervaduras
            const col = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a][(k + Math.round(f.s0)) % 4];
            pon(['box', 196, 56, 58], lam({ color: col }), x, 42, 0);
            for (let r = -4; r <= 4; r++) pon(['box', 3, 50, 59], lam({ color: new THREE.Color(col).multiplyScalar(0.8).getHex() }), x + r * 20, 44, 0);
          } else if (tipo === 1) {
            // tanque: el cilindro acostado, la pasarela y la boca de carga
            const tq = pon(['cyl', 27, 27, 194, 14], lam({ color: 0xd8d8dc }), x, 46, 0); tq.rotation.z = Math.PI / 2;
            pon(['box', 196, 22, 50], gris, x, 25, 0);
            pon(['cyl', 8, 8, 8, 8], gris, x, 76, 0);
            pon(['box', 180, 2, 6], gris, x, 72, 22);
          } else {
            // tolva abierta con el mineral asomando
            pon(['box', 196, 46, 58], lam({ color: 0x5a4a3a }), x, 36, 0);
            pon(['box', 176, 8, 50], lam({ color: 0x6a3a22 }), x, 60, 0);
            for (const dx of [-50, 0, 50]) pon(['dod', 22], lam({ color: 0x7a4a2a, flatShading: true }), x + dx, 62, 0);
          }
        }
      }
      tren.rotation.y = ry;
      for (const ch of tren.children) ch.userData.y0 = ch.position.y;   // (cada pieza sigue el terreno de su lado)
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
      const s = f.s0 + f.len / 2, la = Math.max(f.la, -paredEn(T, s, -1)), lb = Math.min(f.lb, paredEn(T, s, 1));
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
      // (en la nieve, lo que baja rodando es una bola del alud; si no, una piedra
      // del color de la roca del lugar)
      const kb = T.biome ? T.biomeKeys[T.biome[pointAt(T, f.s).seg]] : T.themeKey;
      const nieve = kb === 'hielo' || kb === 'lago';
      // (varias: mientras una cruza, la próxima ya viene bajando y la anterior se va;
      // tantas como las que pueden verse a la vez, que todas se chocan)
      const os = [];
      for (let k = 0; k < 9; k++) {
        const o = mesh(nieve ? ['sph', f.r, 12, 8] : ['dod', f.r], lam({ color: nieve ? 0xf4f8fb : kb === 'valle' ? 0x7c7466 : 0x8a5a36, flatShading: !nieve }));
        o.visible = false; root.add(o); os.push(o);
      }
      const p = pointAt(T, f.s);
      list.push({ f, kind: 'roca', os, p, perfil: perfilRoca(T, f, p, root, nieve ? 0xe8eef4 : kb === 'valle' ? 0x7c7466 : 0x8a5a36) });
    } else if (f.t === 'grua') {
      const o = new THREE.Group();
      // el autoelevador: chasis amarillo con contrapeso atrás, cuatro ruedas, la
      // jaula de protección con el operario sentado, el mástil de dos rieles con
      // las uñas y, arriba, un pallet con cajas atadas; baliza naranja y faros.
      // (todo adentro de la caja con la que se choca: de -30 a 76 de largo, ±25)
      const amarillo = lam({ color: 0xf2c230 }), oscuro = lam({ color: 0x2a2a30 }), goma = lam({ color: 0x18181a }), acero = lam({ color: 0x5a5e66 });
      const pz = (geo, mat, x, y, z) => { const m = mesh(geo, mat); m.position.set(x, y, z); o.add(m); return m; };
      pz(['box', 52, 20, 40], amarillo, 0, 13, 0);                        // chasis
      pz(['box', 14, 22, 42], lam({ color: 0xd8a820 }), -23, 22, 0);      // contrapeso
      for (const z of [-15, 15]) pz(['box', 3, 2, 8], oscuro, -30, 26, z);
      for (const [x, r] of [[-16, 9], [18, 11]]) for (const z of [-21, 21]) {
        const w = pz(['cyl', r, r, 7, 12], goma, x, r, z); w.rotation.x = Math.PI / 2;
        const l = pz(['cyl', r * 0.5, r * 0.5, 7.4, 8], acero, x, r, z); l.rotation.x = Math.PI / 2;
      }
      pz(['box', 18, 6, 20], oscuro, -4, 24, 0);                          // asiento
      pz(['box', 4, 14, 18], oscuro, -12, 30, 0);
      pz(['box', 10, 14, 12], lam({ color: 0x2f5a9a }), -4, 33, 0);       // el operario
      pz(['sph', 5, 8, 6], lam({ color: 0xe8b890 }), -4, 44, 0);
      pz(['sph', 5.4, 8, 6], lam({ color: 0xf2c230 }), -4, 46, 0);        // casco
      pz(['cyl', 4, 4, 1.2, 10], oscuro, 8, 32, 0).rotation.z = 1.1;     // volante
      for (const x of [-14, 14]) for (const z of [-17, 17]) pz(['box', 2.5, 34, 2.5], oscuro, x, 38, z);   // la jaula
      pz(['box', 32, 2, 36], oscuro, 0, 55, 0);
      for (let k = -2; k <= 2; k++) pz(['box', 32, 2.5, 1.5], amarillo, 0, 56.5, k * 7);
      pz(['cyl', 3, 3, 4, 8], lam({ color: 0xff8a1a, emissive: 0xff6a00, emissiveIntensity: 0.8 }), 0, 59, 0);   // baliza
      for (const z of [-12, 12]) pz(['sph', 2.5, 8, 6], bas({ color: 0xfff2c0 }), 26, 22, z);                     // faros
      // el mástil: dos rieles, travesaños y el pistón; las uñas y el pallet con cajas
      for (const z of [-20, 20]) pz(['box', 5, 72, 5], acero, 32, 36, z);
      for (const y of [8, 36, 70]) pz(['box', 5, 3, 44], acero, 32, y, 0);
      pz(['cyl', 2.5, 2.5, 50, 8], lam({ color: 0xc8ccd2 }), 32, 34, 0);
      pz(['box', 4, 50, 46], oscuro, 35, 28, 0);                          // el respaldo de la carga (de ancho completo)
      for (const z of [-14, 14]) pz(['box', 36, 2, 6], oscuro, 54, 8, z);
      pz(['box', 40, 4, 48], lam({ color: 0x9a7a4a }), 56, 11, 0);
      const cajas = [0xb5452f, 0xc8a070, 0xb08a58];
      for (const [x, y, z, s, c] of [[46, 22, -12, 18, 1], [46, 22, 12, 18, 2], [66, 22, -12, 18, 2], [66, 22, 12, 18, 0], [56, 39, 0, 16, 1]]) {
        pz(['box', s, s, s + 4], lam({ color: cajas[c] }), x, y, z);
      }
      pz(['box', 1.5, 34, 49], lam({ color: 0x2a2a30 }), 56, 26, 0).scale.set(1, 1, 1);   // la cinta que las ata
      const cuerpo = o.children[0];
      root.add(o);
      list.push({ f, kind: 'grua', o, p: pointAt(T, f.s) });
    } else if (f.t === 'trafico') {
      // cada vehículo: un grupo que se mueve a lo largo de la calle
      const pal = { auto: [0xd84a3a, 0x3a6ad8, 0xe8e4dc, 0x2a2a30, 0xf2c230, 0x3f8f4a], camion: [0xe8e4dc, 0xb5452f, 0x2f6db5], colectivo: [0xf2c230, 0x3ab0d8, 0xd84a6a], tranvia: [0xd8d050, 0x40a0c0], vagoneta: [0x6a5a4a, 0x7a6a5a] }[f.k] || [0xd84a3a];
      const vs = [];
      for (let k = 0; k < f.n; k++) {
        // (el tamaño es el mismo con el que se choca: largo y ancho vienen de Tracks)
        const o = vehiculoModelo(f.k, f.largo, f.ancho || 40, pal[k % pal.length], k);
        root.add(o); vs.push(o);
      }
      list.push({ f, kind: 'trafico', vs, T });
    } else if (f.t === 'bola') {
      const kb = T.biome ? T.biomeKeys[T.biome[pointAt(T, f.s0 + f.len / 2).seg]] : T.themeKey;
      const nieve = f.k === 'nieve' || kb === 'hielo' || kb === 'lago';
      const o = new THREE.Group();
      const cb = nieve ? 0xf4f8fb : kb === 'duna' ? 0x9a5a36 : 0x7c7466;
      const b = mesh(nieve ? ['sph', f.r, 18, 12] : ['dod', f.r], lam({ color: cb, flatShading: !nieve }));
      o.add(b);
      root.add(o);
      list.push({ f, kind: 'bola', o, b, T, perfil: perfilBola(T, f, root, nieve ? 0xe8eef4 : cb) });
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
}

function updateMovers(t, time) {
  const TR = window.Tracks;
  for (const m of trackRefs.movers) {
    const f = m.f;
    if (m.kind === 'levadizo') {
      const lv = TR.levadizoAt(f, t);
      m.A.rotation.z = m.B.rotation.z = lv.a * TR.LEV_ANG;
      const on = lv.warn && (time * 3) % 1 < 0.5;
      for (const l of m.luces) l.visible = on;
    } else if (m.kind === 'tren') {
      const tr = TR.trenAt(f, t);
      m.tren.visible = tr.active;
      // (a la altura del cruce; cada vagón, sobre el terreno que tiene abajo: en
      // una loma no flota ni se entierra, y en la calle va justo a la altura del choque)
      const hC = hT(m.p.x, m.p.y);
      m.tren.position.set(m.p.x + m.p.nx * tr.x, hC, m.p.y + m.p.ny * tr.x);
      if (tr.active) for (const ch of m.tren.children) {
        const a = tr.x + ch.position.x;
        const k = smooth01((Math.abs(a) - WALL - 60) / 220);
        ch.position.y = ch.userData.y0 + (k > 0 ? (hT(m.p.x + m.p.nx * a, m.p.y + m.p.ny * a) - hC) * k : 0);
      }
      // barreras: bajan cuando viene el tren; luces que titilan
      const baja = tr.warn ? 1 : 0;
      for (const b of m.barreras) b.rotation.z += ((baja ? 0 : 1.35) - b.rotation.z) * 0.15;
      for (const l of m.luces) l.material.color.set(tr.warn && Math.floor(time * 4) % 2 === 0 ? 0xff2a2a : 0x441010);
    } else if (m.kind === 'piston') {
      // (abajo, la tapa queda al ras: no asoma a la altura del auto si no se choca)
      const h = TR.pistonAt(f, t) * 44;
      m.cuerpo.scale.y = Math.max(0.5, h); m.cuerpo.position.y = h / 2;
      m.tapa.position.y = h + 3;
    } else if (m.kind === 'barrera') {
      const k = TR.barreraAt(f, t);
      m.palo.rotation.x = (1 - k) * -1.35;           // levantada cuando está abierta
      m.luz.material.color.set(k > 0.5 ? 0xff2a2a : 0x30ff60);
    } else if (m.kind === 'roca') {
      const rs = TR.rocasVista(f, t);
      // cada piedra con su modelo (el número de piedra, no el lugar en la lista)
      const porModelo = [];
      for (const rc of rs) porModelo[((rc.n % m.os.length) + m.os.length) % m.os.length] = rc;
      m.os.forEach((o, k) => {
        const rc = porModelo[k];
        const P = rc && m.perfil(rc.lat * f.dir);
        o.visible = !!P;
        if (!P) return;
        const x = m.p.x + m.p.nx * rc.lat, z = m.p.y + m.p.ny * rc.lat;
        o.position.set(x, f.r * 0.85 * P.k + P.h, z);
        o.scale.setScalar(P.k);
        o.rotation.set(rc.giro, rc.id * 1.3, rc.giro / 1.7);
      });
    } else if (m.kind === 'grua') {
      const gr = TR.gruaAt(f, t);
      m.o.position.set(m.p.x + m.p.nx * gr.lat, hT(m.p.x + m.p.nx * gr.lat, m.p.y + m.p.ny * gr.lat), m.p.y + m.p.ny * gr.lat);
      // mira para donde va (de costado a la calle)
      m.o.rotation.y = -Math.atan2(m.p.ny * Math.sign(gr.v || 1), m.p.nx * Math.sign(gr.v || 1));
    } else if (m.kind === 'trafico') {
      m.vs.forEach((o, k) => {
        const v = TR.traficoAt(f, t, k), p = pointAt(m.T, f.s0 + v.d);
        const x = p.x + p.nx * v.lat, z = p.y + p.ny * v.lat;
        o.position.set(x, hT(x, z), z);
        // mira para donde va (también en la vuelta en U)
        o.rotation.y = -Math.atan2(p.uy * v.hd + p.ny * v.hl, p.ux * v.hd + p.nx * v.hl);
      });
    } else if (m.kind === 'bola') {
      const b = TR.bolaAt(f, t);
      const Pb = b && m.perfil(b.d);
      m.o.visible = !!Pb;
      if (Pb) {
        const p = pointAt(m.T, f.s0 + Math.max(0, Math.min(f.len, b.d))), [x, z] = posBola(m.T, f, b.d);
        m.o.position.set(x, Pb.h + f.r * 0.9 * Pb.k, z);
        m.o.scale.setScalar(Pb.k);
        // rueda hacia adelante: gira alrededor del eje de costado
        m.o.rotation.set(0, -Math.atan2(p.uy, p.ux), 0);
        m.b.rotation.z = -b.giro;
      }
    } else if (m.kind === 'hielofino') {
      const k = TR.hieloAt(f, t);
      m.raja.visible = k > 0;
      m.raja.children.forEach((r) => r.material.color.set(k === 0.5 && Math.floor(time * 6) % 2 ? 0xffffff : 0x7aa8c8));
      m.agua.visible = k >= 1; m.borde.visible = k >= 1;
    }
  }
}

function buildArenaScene(A) {
  capaK = 1;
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

let camH = 0;
// el cielo y la luz cambian de a poco según el bioma donde está la cámara
const atmos = { key: null, fog: new THREE.Color(), hc: new THREE.Color(), hg: new THREE.Color(), sc: new THREE.Color(), hi: 2.1, si: 1.7 };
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
function biomeAtmos(x, z) {
  const T = TER.T;
  if (!T.biome) return;
  const i = nearT(x, z);
  if (i < 0) return;
  const key = T.biomeKeys[T.biome[i]];
  if (!window.Tracks.THEMES[key]) return;      // (un tramo sin bioma conocido: se queda como estaba)
  if (key !== atmos.key) { atmos.key = key; atmos.look = themeLook(window.Tracks.THEMES[key], T.theme && T.theme.night); }
  const L = atmos.look, k = 0.025;
  fogC.lerp(L.fog, k); scene.fog.color.copy(fogC); renderer.setClearColor(fogC);
  hemi.color.lerp(L.hc, k); hemi.groundColor.lerp(L.hg, k); sun.color.lerp(L.sc, k);
  hemi.intensity += (L.hi - hemi.intensity) * k; sun.intensity += (L.si - sun.intensity) * k;
  night = L.night;
}
function applyTheme(th) {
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
  nocheK = night ? 1 : 0;
}

// ------------------------------------------------------------------ objetos dinámicos
let dyn, carsGroup, zoneGroup, safeRing, skidMesh, skidGeo;
let pFire, pSmoke, crateTex;
const carObjs = new Map();
const pools = {};
// meteoritos: los que se vieron caer (para saber cuándo revientan) y sus cráteres
const bombasVistas = new Map(), crateres = [];
function spawnHumoCrater(c) {
  if (!_S || !_S.parts || _S.parts.length >= 1400) return;
  const a = Math.random() * TAU, d = Math.random() * c.r * 0.5;
  _S.parts.push({ k: 'smoke', x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d, z: (c.z || 0) + 6, vx: Math.cos(a) * 12, vy: Math.sin(a) * 12, vz: 40 + Math.random() * 40, dragZ: 0.4, life: 1.6, max: 1.6, size: 12 + Math.random() * 8, grow: 30, drag: 1.2, dust: '#2c2622' });
}

// Lo que va en el piso (charcos, minas, cajas, marcas, sombras) tiene que verse
// siempre entero, también en una subida, una loma o el borde de la calle:
//  1. se mide el piso en 9 puntos debajo de su huella (con su tamaño de verdad):
//     se inclina como el plano que forman y se levanta lo justo para que ningún
//     punto del piso quede por encima (en una loma o un pozo, el plano solo no alcanza);
//  2. se dibuja adelantado en profundidad, más que las capas del piso (calle,
//     banquina, líneas), que también van adelantadas para ganarle al terreno: si
//     no, en una pendiente esas capas tapan lo que está apenas arriba.
const PISO_OFF = { polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -100 };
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
function Pool(factory, inclinar, modo) {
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

let _metal0 = null;
const metal0 = () => _metal0 || (_metal0 = pintura({ color: 0xc8ccd4, roughness: 0.25, metalness: 1, envMapIntensity: 1 }));
let _llantaFondo = null;
const llantaFondo = () => _llantaFondo || (_llantaFondo = lam({ color: 0x1c1d22 }));
function makeCar() {
  const g = new THREE.Group();
  // pintura con brillo (refleja el cielo y el sol), plásticos y gomas mate
  const body = pintura({ color: 0xffffff, roughness: 0.28, metalness: 0.25 });
  const dark = pintura({ color: 0x24262c, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.5 });
  const u = {};
  u.shadow = mesh(['circ', 28], bas({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false }));
  // (una malla con varias filas: cada cuadro se apoya en el piso que tiene
  // abajo, así en una loma o un pozo la luz sigue al suelo en vez de clavarse)
  const gHaz = new THREE.PlaneGeometry(190, 110, 24, 8).rotateX(-Math.PI / 2).translate(24 + 95, 0, 0);
  u.hazBase = Float32Array.from(gHaz.attributes.position.array);
  u.hazCols = 25;
  u.haz = new THREE.Mesh(gHaz, bas({ map: hazTexture(), color: 0xfff1c0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, ...PISO_OFF }));
  u.haz.frustumCulled = false;
  u.haz.visible = false;
  g.add(u.haz);
  u.shadow.position.y = 0.9;
  // carrocería: la parte de abajo redondeada, el capó que baja hacia la trompa
  u.body = mesh(['rbox', 50, 11, 27, 7], body);
  u.body.position.y = 11.5;
  u.nose = mesh(['rbox', 17, 3, 21, 5], body);              // el capó, apenas abombado
  u.nose.position.set(15.5, 17.6, 0);
  // franjas de carrera sobre el capó y el techo
  const franja = bas({ color: 0xffffff });
  u.stripe = new THREE.Group();
  for (const z of [-3.2, 3.2]) {
    const a = mesh(['box', 16, 0.6, 2.4], franja); a.position.set(15.5, 19.2, z);
    const b = mesh(['box', 13, 0.6, 2.4], franja); b.position.set(-4, 29.7, z);
    u.stripe.add(a, b);
  }
  // cabina vidriada (refleja) con el techo del color del auto
  const vidrio = pintura({ color: 0x14202e, roughness: 0.06, metalness: 0.9, envMapIntensity: 1.4 });
  u.cabin = mesh(['cabina', 26, 14, 11, 21], vidrio);
  u.cabin.position.set(-3, 17, 0);
  u.glass = mesh(['rbox', 13.5, 1.6, 19.5, 3], body);        // el techo
  u.glass.position.set(-4, 28.7, 0);                         // (apenas arriba de la cabina: no en el mismo plano)
  // paragolpes, parrilla y difusor oscuros
  const bajo = mesh(['rbox', 52, 3.5, 28, 7], dark); bajo.position.y = 6.2; g.add(bajo);
  const parrilla = mesh(['box', 1.5, 3.2, 14], dark); parrilla.position.set(25.6, 10.5, 0); g.add(parrilla);
  // alerón sobre dos soportes
  u.spoiler = mesh(['rbox', 7, 1.8, 29, 1.5], pintura({ color: 0x24262c, roughness: 0.35, metalness: 0.2 }));   // (del color oscuro del auto)
  u.spoiler.position.set(-22.5, 25, 0);
  for (const z of [-8, 8]) { const p = mesh(['box', 3, 7, 1.6], dark); p.position.set(-22, 20.5, z); g.add(p); }
  // espejos, con el vidrio del lado de atrás
  for (const z of [-11.5, 11.5]) {
    const e = mesh(['rbox', 3.4, 2.6, 4, 0.8], body); e.position.set(6, 19, z); g.add(e);
    const ev = mesh(['box', 0.4, 1.8, 3.2], vidrio); ev.position.set(4.2, 19, z); g.add(ev);
  }
  // zócalos laterales, el labio de la trompa y el difusor con sus aletas
  for (const z of [-14.2, 14.2]) { const zc = mesh(['rbox', 26, 2.4, 1.6, 0.6], dark); zc.position.set(0, 6.6, z); g.add(zc); }
  const labio = mesh(['rbox', 4, 1.4, 27, 0.6], dark); labio.position.set(25.8, 4.7, 0); g.add(labio);
  for (const z of [-6, -2, 2, 6]) { const al = mesh(['box', 5, 2.6, 0.7], dark); al.position.set(-25.4, 5.6, z); g.add(al); }
  // las juntas de las puertas y la manija (líneas finas y oscuras en el costado)
  const junta = bas({ color: 0x15161a });
  for (const z of [-13.62, 13.62]) {
    for (const x of [7.5, -9]) { const j = mesh(['box', 0.5, 9, 0.2], junta); j.position.set(x, 12.5, z); g.add(j); }
    const man = mesh(['box', 3, 0.8, 0.3], metal0()); man.position.set(-5, 14.6, z); g.add(man);
  }
  // patentes
  const chapa = bas({ color: 0xe9ecef });
  const pa = mesh(['box', 0.4, 3.4, 9], chapa); pa.position.set(26.1, 7.4, 0); g.add(pa);
  const pt = mesh(['box', 0.4, 3.4, 9], chapa); pt.position.set(-26.3, 10.2, 0); g.add(pt);
  // las tomas de aire del capó
  for (const z of [-4.5, 4.5]) { const t = mesh(['box', 6, 0.5, 2.6], dark); t.position.set(12.5, 19.3, z); g.add(t); }
  // escapes
  const metal = pintura({ color: 0xb8bcc4, roughness: 0.25, metalness: 1, envMapIntensity: 1 });
  for (const z of [-5, 5]) { const e = mesh(['cyl', 1.6, 1.6, 4, 8], metal); e.rotation.z = Math.PI / 2; e.position.set(-26.5, 7, z); g.add(e); }
  // ruedas: goma, llanta metálica y los pasaruedas oscuros
  const tire = pintura({ color: 0x141518, roughness: 0.85, metalness: 0, envMapIntensity: 0.3 });
  u.wheels = [];
  for (const [x, z] of [[15, 13], [15, -13], [-15, 13], [-15, -13]]) {
    const w = new THREE.Group();
    const m = mesh(['cyl', 7.8, 7.8, 7.5, 16], tire);
    m.rotation.x = Math.PI / 2;
    w.add(m);
    // la llanta de cinco rayos (de los dos lados): el fondo oscuro, el aro, los
    // rayos y el centro (todo apenas afuera de la cara de la goma)
    for (const sz of [-1, 1]) {
      const cara = new THREE.Group(); cara.position.z = sz * 3.8;
      const hueco = mesh(['cyl', 4.5, 4.5, 0.2, 16], llantaFondo()); hueco.rotation.x = Math.PI / 2; cara.add(hueco);
      const aro = mesh(['torus', 4.6, 0.55, 6, 20], metal); aro.position.z = sz * 0.15; cara.add(aro);
      for (let r = 0; r < 5; r++) {
        const ry = mesh(['box', 1.3, 4.2, 0.5], metal); ry.position.z = sz * 0.25;
        const an = (r / 5) * TAU; ry.rotation.z = an; ry.position.x = Math.sin(an) * -2.1; ry.position.y = Math.cos(an) * 2.1;
        cara.add(ry);
      }
      const cubo = mesh(['cyl', 1.3, 1.3, 0.8, 8], metal); cubo.rotation.x = Math.PI / 2; cubo.position.z = sz * 0.4; cara.add(cubo);
      w.add(cara);
    }
    w.position.set(x, 7.8, z);
    g.add(w);
    u.wheels.push(w);
    const arco = mesh(['rbox', 19, 3, 4, 1.5], dark); arco.position.set(x, 15.2, z * 1.02); g.add(arco);
  }
  // faros (de noche brillan) y luces de freno
  u.head = bas({ color: 0xfff6c4 });
  u.brakeMat = bas({ color: 0x5a1010 });
  for (const z of [8.5, -8.5]) {
    const bis = mesh(['rbox', 2.2, 4.6, 8, 1.2], dark); bis.position.set(25, 13.8, z); g.add(bis);
    const h = mesh(['rbox', 2.5, 3.2, 4.2, 1], u.head);
    h.position.set(25.4, 13.8, z + Math.sign(z) * 1.2);
    g.add(h);
    const h2 = mesh(['rbox', 2.5, 2.2, 2, 0.8], u.head);     // la luz de posición, al lado
    h2.position.set(25.4, 13.8, z - Math.sign(z) * 2.4);
    g.add(h2);
    const b = mesh(['rbox', 2.5, 3, 7, 1], u.brakeMat);
    b.position.set(-25.6, 14, z);
    g.add(b);
  }
  // la tira de luz de atrás que une las dos ópticas
  const tira = mesh(['box', 1.6, 0.9, 10], u.brakeMat); tira.position.set(-25.8, 14.6, 0); g.add(tira);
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
  // congelado (bola de hielo): el auto adentro de un bloque de hielo, con esquirlas
  // pegadas y escarcha en el piso alrededor
  u.hielo = new THREE.Group();
  const hieloMat = lam({ color: 0xe2f6ff, transparent: true, opacity: 0.66, depthWrite: false, emissive: 0x3a8ab8, emissiveIntensity: 0.45, flatShading: true });
  const bloque = mesh(['dod', 1], hieloMat); bloque.scale.set(36, 20, 24); bloque.position.y = 16; u.hielo.add(bloque);
  for (let k = 0; k < 7; k++) {
    const an = (k / 7) * TAU, sh = mesh(['cone', 4 + (k % 3), 16 + (k % 4) * 5, 5], hieloMat);
    sh.position.set(Math.cos(an) * 30, 8 + (k % 2) * 10, Math.sin(an) * 18); sh.rotation.set(Math.sin(an) * 1.1, 0, -Math.cos(an) * 1.1); u.hielo.add(sh);
  }
  const escarcha = mesh(['circ', 44, 24], bas({ color: 0xe6f7ff, transparent: true, opacity: 0.45, depthWrite: false, ...PISO_OFF })); escarcha.rotation.x = -Math.PI / 2; escarcha.position.y = 1.5; u.hielo.add(escarcha);
  u.hieloMat = hieloMat; u.hielo.visible = false;
  g.add(u.hielo);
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
  // su sombra proyectada (el auto no entra en las sombras guardadas), con la
  // forma de verdad: cabina, alerón y ruedas incluidos. Es igual para todos.
  if (!formaSombraAuto) {
    g.updateMatrixWorld(true);
    formaSombraAuto = unirFormas([u.body, u.nose, u.cabin, u.glass, u.spoiler, bajo, ...u.wheels.map((w) => w.children[0])], g);
    shared.add(formaSombraAuto);
  }
  u.sombraP = sombraDe(formaSombraAuto);
  g.add(u.sombraP);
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

let _S = null;     // (el estado del cliente del cuadro actual: para avisar choques)
let pistaViva = null, tCarrera = 0;   // (la pista armada y el tiempo de carrera: para el piso compartido)
// el piso manejable de verdad en (x, z): el terreno (o el tablero) más lo que la
// pista le suma ahí (puentes, rampas, la hoja del levadizo): Tracks.sueloAt, la
// misma cuenta con la que la simulación apoya los autos
function pisoManejable(x, z, hint) {
  const T = pistaViva;
  if (!T || !T.cum) return { h: hT(x, z), seg: hint };
  const pr = window.Tracks.project(T, x, z, hint == null ? 0 : hint, hint == null ? T.N : 6);
  const extra = Math.abs(pr.lat) < window.Tracks.WALL + 400 ? window.Tracks.sueloAt(T, pr.s, pr.lat, tCarrera) : 0;
  return { h: hT(x, z) + extra, seg: pr.seg };
}
const _nAuto = new THREE.Vector3(), _qAuto = new THREE.Quaternion();
const _mInv = new THREE.Matrix4(), _vHaz = new THREE.Vector3();
// el haz de los faros: cada vértice va al piso que tiene abajo (en coordenadas del mundo)
function apoyarHaz(g, u, c) {
  // en el aire el haz va con el auto (adelante y a su altura), no se queda en el piso
  if (c.f & F.AIR) {
    if (!u.hazLibre) {
      const arr = u.haz.geometry.attributes.position.array, base = u.hazBase;
      for (let i = 0; i < base.length; i += 3) { arr[i] = base[i]; arr[i + 1] = 1.6; arr[i + 2] = base[i + 2]; }
      u.haz.geometry.attributes.position.needsUpdate = true;
      u.hazLibre = true;
    }
    return;
  }
  u.hazLibre = false;
  g.updateWorldMatrix(true, false);
  _mInv.copy(g.matrixWorld).invert();
  const base = u.hazBase, pos = u.haz.geometry.attributes.position, arr = pos.array;
  const ca = Math.cos(c.a), sa = Math.sin(c.a);
  // (el piso de la pista, no sólo el terreno: arriba de un puente o de la hoja
  // del levadizo el haz va sobre el tablero, no abajo; cada fila arranca desde
  // el tramo del auto y cada vértice busca cerca del anterior)
  const s0 = pisoManejable(c.x, c.y, u.segHaz).seg;
  u.segHaz = s0;
  const fila = (u.hazCols || (u.hazCols = 15)) * 3;
  let seg = s0;
  for (let i = 0; i < base.length; i += 3) {
    if (i % fila === 0) seg = s0;
    const lx = base[i], lz = base[i + 2];
    const wx = c.x + lx * ca - lz * sa, wz = c.y + lx * sa + lz * ca;
    const p = pisoManejable(wx, wz, seg); seg = p.seg;
    _vHaz.set(wx, p.h + 3, wz).applyMatrix4(_mInv);
    arr[i] = _vHaz.x; arr[i + 1] = _vHaz.y; arr[i + 2] = _vHaz.z;
  }
  pos.needsUpdate = true;
}
function updateCar(g, c, time, isMe) {
  const u = g.userData;
  const alto = c.z || 0;
  const cae = !!(c.f & F.FALL);
  if (!cae) { u.piso = hT(c.x, c.y); u.estrellado = false; }
  else if (u.piso == null) u.piso = 0;
  // cayendo: baja hasta que toca el piso que tiene abajo; ahí revienta (explosión)
  // y desaparece. Si cae sobre una calle de más abajo, la simulación lo hace
  // aterrizar y sigue (por eso el margen antes de explotar).
  let y = alto + u.piso;
  if (cae) {
    // (el suelo de verdad: en el hueco entre dos techos o donde falta el tablero
    // del viaducto, el piso está abajo, no a la altura del techo)
    const suelo = hTerreno(c.x, c.y);
    if (y < suelo - 22 && !u.estrellado) {
      u.estrellado = true;
      if (_S) {
        (_S.choques || (_S.choques = [])).push({ id: c.id, x: c.x, y: c.y, c: c.color });
      }
    }
    y = Math.max(y, suelo);
  }
  g.position.set(c.x, y, c.y);
  u.cae = cae;
  u.oscuro = 1;
  if (u.estrellado) { g.visible = false; if (u.sombraP) u.sombraP.visible = false; return; }
  // la sombra se queda en el piso en un salto; arriba de un puente el piso es el puente
  const vuelo = c.f & F.AIR ? alto : 0;
  u.shadow.position.y = 0.9 - vuelo;
  const ks = 1 / (1 + vuelo / 70);
  u.shadow.scale.set(ks, 1, ks);
  u.shadow.material.opacity = 0.18 * ks;
  // la sombra proyectada cae sobre el piso que tiene abajo (en un salto, se corre)
  u.sombraP.visible = !cae;
  u.sombraH = u.piso + alto - vuelo + 2;     // (se proyecta al final, con el auto ya girado)
  u.haz.visible = nocheK > 0.05 && !cae;
  if (u.haz.visible) u.haz.material.opacity = 0.42 * nocheK * (1 / (1 + vuelo / 120));
  g.rotation.set(0, -c.a, 0);
  // en una pendiente el auto (y todo lo que lleva pegado: la sombra, el haz de
  // los faros, los anillos) se inclina como el piso; en el aire guarda la última
  if (TER && !cae) {
    if (!u.nPiso) u.nPiso = new THREE.Vector3(0, 1, 0);
    if (!(c.f & F.AIR)) {
      const d = 34, gx = (hT(c.x + d, c.y) - hT(c.x - d, c.y)) / (2 * d), gz = (hT(c.x, c.y + d) - hT(c.x, c.y - d)) / (2 * d);
      // además, lo que sube por algo que no es el terreno (la hoja del levadizo,
      // la rampa de un puente): la pendiente sale de cuánto subió en lo que avanzó
      const mx = c.x - (u.xAnt ?? c.x), mz = c.y - (u.yAnt ?? c.y), m = Math.hypot(mx, mz);
      if (m > 0.5 && m < 40) u.pend = (u.pend || 0) * 0.7 + clamp((alto - (u.zAnt ?? alto)) / m, -1.2, 1.2) * 0.3;
      else if (m >= 40) u.pend = 0;
      const k = u.pend || 0, ux = m > 0.5 ? mx / m : 0, uz = m > 0.5 ? mz / m : 0;
      _nAuto.set(-gx - k * ux, 1, -gz - k * uz).normalize();
      u.nPiso.lerp(_nAuto, 0.25).normalize();
    }
    _qAuto.setFromUnitVectors(_arriba, u.nPiso);
    g.quaternion.premultiply(_qAuto);
  }
  u.xAnt = c.x; u.yAnt = c.y; u.zAnt = alto;
  if (u.haz.visible) apoyarHaz(g, u, c);
  g.visible = true;
  const flash = (c.f & F.FLASH) && Math.floor(time * 20) % 2 === 0;
  u.body.material.color.set(flash ? '#ffffff' : c.color.hex);
  if (u.oscuro < 1) u.body.material.color.multiplyScalar(u.oscuro);
  u.shadow.visible = !cae;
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
  u.hielo.visible = !!(c.f & F.HIELO);
  if (u.hielo.visible) u.hieloMat.opacity = 0.66 + 0.08 * Math.sin(time * 7);
  u.bumper.visible = !!(c.f & F.BUMPER);
  if (u.bumper.visible) { const k = 1 + 0.18 * Math.abs(Math.sin(time * 9)); u.bumper.scale.set(k * 1.15, k * 0.8, k * 1.15); }
  u.warn.visible = !!(c.f & F.WARN);
  if (u.warn.visible) u.warn.material.opacity = 0.45 + 0.45 * Math.sin(time * 18);
  u.spin.visible = false;   // (sin estrellitas: el golpe se ve en cómo sale despedido el auto)
  if (u.spin.visible) u.spin.rotation.y = time * 6;
  u.mine.visible = false;          // (sin círculo alrededor del auto propio)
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
  if (u.sombraP.visible) {
    g.updateMatrixWorld();
    const n = u.nPiso;
    u.sombraP.matrixWorld.multiplyMatrices(n && n.y < 0.999 ? matSombraP(u.sombraH, -n.x / n.y, -n.z / n.y, c.x, c.y) : matSombra(u.sombraH), g.matrixWorld);
  }
}
let formaSombraAuto = null;

// Las sombras proyectadas de lo que se mueve en la pista
function actualizarSombrasPlanas() {
  const L = trackRefs.sombras;
  if (!L) return;
  for (const { src, sh } of L) {
    let vis = true;
    for (let o = src; o && o !== worldRoot; o = o.parent) if (!o.visible) { vis = false; break; }
    sh.visible = vis;
    if (!vis) continue;
    src.updateWorldMatrix(true, false);
    const e = src.matrixWorld.elements;
    sh.matrixWorld.multiplyMatrices(matSombra(hT(e[12], e[14]) + 2), src.matrixWorld);
  }
}

function makeCrate() {
  const g = new THREE.Group();
  const box = mesh(['box', 32, 32, 32], lam({ map: crateTex }));
  box.position.y = 26;
  // las doce aristas con un perfil de metal (giran con la caja)
  const fierro = pintura({ color: 0xd9a21a, roughness: 0.35, metalness: 0.7 });
  for (let e = 0; e < 3; e++) for (const a of [-1, 1]) for (const b of [-1, 1]) {
    const dims = [3, 3, 3]; dims[e] = 34;
    const ar = mesh(['box', ...dims], fierro);
    const p = [0, 0, 0]; p[(e + 1) % 3] = a * 16; p[(e + 2) % 3] = b * 16;
    ar.position.set(p[0], p[1], p[2]);
    box.add(ar);
  }
  const glow = mesh(['circ', 34], bas({ color: 0xffc828, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  glow.position.y = 2.5;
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
  const nucleo = mesh(['ico', 9, 1], bas({ color: 0xc9a2ff, transparent: true, opacity: 0.9 }));
  ball.add(nucleo);
  // y en cada vértice, un remache
  const rem = pintura({ color: 0x8f7ab8, roughness: 0.3, metalness: 0.8 });
  const vg = new THREE.IcosahedronGeometry(21.5, 0).attributes.position, vis = new Set();
  for (let k = 0; k < vg.count; k++) {
    const key = [vg.getX(k), vg.getY(k), vg.getZ(k)].map((v) => v.toFixed(1)).join(',');
    if (vis.has(key)) continue; vis.add(key);
    const r = mesh(['sph', 2.2, 8, 6], rem); r.position.set(vg.getX(k), vg.getY(k), vg.getZ(k)); edge.add(r);
  }
  const glow = mesh(['circ', 32], bas({ color: 0x9a5cf6, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  glow.position.y = 2.5;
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
  for (let i = 0; i < 4; i++) {
    const s = mesh(['cyl', 1.6, 2.6, 12, 5], spikeMat);
    const a = (i / 4) * TAU + 0.4;
    s.position.set(Math.cos(a) * 8, 19, Math.sin(a) * 8);
    s.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
    g.add(s);
  }
  const plato = mesh(['cyl', 15, 17, 3, 18], pintura({ color: 0x2c2d30, roughness: 0.5, metalness: 0.6 })); plato.position.y = 1.6; g.add(plato);
  const franja = mesh(['torus', 13.2, 1.3, 6, 24], lam({ color: 0xf2c230 })); franja.rotation.x = Math.PI / 2; franja.position.y = 10; g.add(franja);
  const led = mesh(['sph', 5, 10, 7], bas({ color: 0xff3030 }));
  led.position.y = 24;
  g.add(ball, led);
  g.userData = { led };
  return g;
}

function makeOil() {
  const m = mesh(['circ', 1, 20], bas({ color: 0x0d0d10, transparent: true, opacity: 0.9, depthWrite: false }));
  m.position.y = 0.8;
  // gotas alrededor (el borde deja de ser un círculo perfecto) y el brillo
  // tornasolado del aceite arriba
  const gm = m.material;
  for (let k = 0; k < 6; k++) {
    const a = k * 1.13 + 0.3, r = 0.75 + (k % 3) * 0.12, sz = 0.28 + (k % 2) * 0.14;
    const go = mesh(['circ', 1, 14], gm); go.scale.setScalar(sz); go.position.set(Math.cos(a) * r, 0.05 * (k + 1), Math.sin(a) * r); m.add(go);
  }
  const tornasol = [0x3a5cff, 0xb04bff, 0x2fd0a0];
  for (let k = 0; k < 3; k++) {
    const br = mesh(['ring', 0.3, 0.42, 28], bas({ color: tornasol[k], transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }));
    br.scale.setScalar(1 + k * 0.45); br.position.set(-0.15 + k * 0.08, 0.4 + k * 0.05, 0.1 - k * 0.07); m.add(br);
  }
  return m;
}

// la bola de hielo: un núcleo brillante adentro de una bola facetada con púas,
// y un halo frío alrededor
function makeHieloBola() {
  const g = new THREE.Group(), b = new THREE.Group();
  const cara = lam({ color: 0xd8f4ff, transparent: true, opacity: 0.85, emissive: 0x4aa8d8, emissiveIntensity: 0.6, flatShading: true });
  b.add(mesh(['ico', 13, 1], cara));
  b.add(mesh(['ico', 6, 1], bas({ color: 0xffffff })));
  for (let k = 0; k < 8; k++) {
    const sp = mesh(['cone', 3, 11, 5], cara), an = k * 2.399, el = Math.acos(1 - 2 * ((k + 0.5) / 8));
    const d = new THREE.Vector3(Math.sin(el) * Math.cos(an), Math.cos(el), Math.sin(el) * Math.sin(an));
    sp.position.copy(d).multiplyScalar(14); sp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d); b.add(sp);
  }
  const halo = mesh(['sph', 22, 12, 8], bas({ color: 0x9adcff, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }));
  g.add(b, halo);
  g.userData = { b, halo };
  return g;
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
  const gris = pintura({ color: 0x6a6e76, roughness: 0.35, metalness: 0.8 });
  for (let k = 0; k < 4; k++) {
    const al = mesh(['box', 7, 0.8, 6], lam({ color: 0xe8383d }));
    const an = (k / 4) * TAU + Math.PI / 4;
    al.position.set(-10, Math.cos(an) * 6.5, Math.sin(an) * 6.5); al.rotation.x = an - Math.PI / 2;
    g.add(al);
  }
  const anillo = mesh(['torus', 5.1, 0.7, 6, 18], gris); anillo.rotation.y = Math.PI / 2; anillo.position.x = 6; g.add(anillo);
  const tobera = mesh(['cyl', 3.6, 4.6, 4, 10], gris); tobera.rotation.z = Math.PI / 2; tobera.position.x = -14.5; g.add(tobera);
  g.position.y = 14;
  g.userData = { fire };
  return g;
}

// La barrera: una fila de vallas de obra naranjas y blancas, cruzada a la calle
function makeBarrier() {
  const g = new THREE.Group();
  const n = 3, L = 144 / n;         // (largo = 2 × hl de la simulación)
  const naranja = lam({ color: 0xf2701a }), blanco = lam({ color: 0xf5f5f5 }), pata = lam({ color: 0x3a3c42 });
  for (let k = 0; k < n; k++) {
    const x0 = -72 + L * (k + 0.5);
    // dos tablas, cada una con rayas naranjas y blancas
    for (const y of [12, 22]) {
      const nr = 6, w = (L - 4) / nr;
      for (let r = 0; r < nr; r++) {
        const t = mesh(['box', w, 5.5, 2], (r + k) % 2 ? blanco : naranja);
        t.position.set(x0 - (L - 4) / 2 + w * (r + 0.5), y, 0);
        g.add(t);
      }
    }
    // las patas en A y los pies que la sostienen
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const p = mesh(['box', 2, 27, 2], pata);
        p.position.set(x0 + sx * (L / 2 - 4), 13, sz * 5); p.rotation.x = sz * 0.3;
        g.add(p);
      }
      const pie = mesh(['box', 4, 2.4, 22], pata); pie.position.set(x0 + sx * (L / 2 - 4), 1.2, 0); g.add(pie);
    }
  }
  // balizas en las puntas y en el medio
  const luz = mesh(['sph', 4.5, 10, 8], bas({ color: 0xffd23f }));
  luz.position.set(0, 30, 0);
  g.add(luz);
  for (const x of [-66, 66]) {
    const b = mesh(['sph', 4, 10, 8], luz.material); b.position.set(x, 30, 0); g.add(b);
    const caja = mesh(['box', 5, 5, 4], pata); caja.position.set(x, 25.5, 0); g.add(caja);
  }
  const cajaM = mesh(['box', 5, 5, 4], pata); cajaM.position.set(0, 25.5, 0); g.add(cajaM);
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

// ---- Los vehículos que andan por la ruta (mira hacia +x; L de largo, W de ancho:
// la misma caja con la que se chocan)
let _vmat = null;
function vmat() {
  if (_vmat) return _vmat;
  _vmat = {
    vidrio: pintura({ color: 0x1a2232, roughness: 0.08, metalness: 0.6, envMapIntensity: 1.4 }),
    goma: lam({ color: 0x17181c }), llanta: pintura({ color: 0xb8bcc4, roughness: 0.3, metalness: 0.9 }),
    negro: lam({ color: 0x24262c }), cromo: pintura({ color: 0xd8dce2, roughness: 0.2, metalness: 1 }),
    faro: bas({ color: 0xfff4c8 }), stop: bas({ color: 0xff2a1a }), giro: bas({ color: 0xffa030 }),
    cartel: bas({ color: 0xffb030 }), mineral: lam({ color: 0x6a5a4a, flatShading: true }), oxido: lam({ color: 0x7a4a2e }),
  };
  return _vmat;
}
function vehiculoModelo(k, L, W, color, n) {
  const g = new THREE.Group(), M = vmat();
  const pint = pintura({ color, roughness: 0.3, metalness: 0.3 });
  const add = (spec, mat, x, y, z, ry, rz) => { const m = mesh(spec, mat); m.position.set(x, y, z || 0); if (ry) m.rotation.y = ry; if (rz) m.rotation.z = rz; g.add(m); return m; };
  const rueda = (x, z, r, ancho) => {
    const w = add(['cyl', r, r, ancho, 14], M.goma, x, r, z); w.rotation.x = Math.PI / 2;
    const l = add(['cyl', r * 0.55, r * 0.55, ancho + 1, 10], M.llanta, x, r, z); l.rotation.x = Math.PI / 2;
  };
  const luces = (xf, xt, y, sep, alto) => {
    for (const s of [-1, 1]) {
      add(['box', 2, alto, 7], M.faro, xf, y, s * sep);
      add(['box', 2, alto, 7], M.stop, xt, y, s * sep);
      add(['box', 2, alto * 0.6, 3], M.giro, xf, y, s * (sep + 6));
    }
  };
  const hw = W / 2;
  if (k === 'auto') {
    // sedán: carrocería baja, capó y baúl, la cabina de vidrio al medio
    add(['rbox', L, 13, W, 5], pint, 0, 11);
    add(['rbox', L * 0.48, 11, W - 6, 4], M.vidrio, -L * 0.04, 22);
    add(['rbox', L * 0.4, 2.5, W - 8, 1.2], pint, -L * 0.05, 28.5);                 // el techo
    add(['box', 3, 7, W + 1], M.negro, L / 2 - 1, 7); add(['box', 3, 7, W + 1], M.negro, -L / 2 + 1, 7);   // paragolpes
    for (const s of [-1, 1]) add(['box', 4, 3, 4], pint, L * 0.18, 21, s * (hw + 1));                    // espejos
    const r = 7.5; for (const x of [L * 0.32, -L * 0.3]) for (const s of [-1, 1]) rueda(x, s * (hw - 3), r, 6);
    luces(L / 2 + 0.5, -L / 2 - 0.5, 12, hw - 6, 4);
  } else if (k === 'camion') {
    // la cabina adelante (con parrilla y parabrisas), el chasis y la caja de carga
    const cabL = Math.min(34, L * 0.28), cajaL = L - cabL - 4, xc = L / 2 - cabL / 2;
    add(['rbox', cabL, 34, W - 2, 4], pint, xc, 24);
    add(['box', 2, 13, W - 10], M.vidrio, L / 2 - 0.5, 30);                             // parabrisas
    add(['box', 2, 10, W - 14], M.cromo, L / 2 + 0.5, 14);                              // parrilla
    add(['box', 4, 6, W + 2], M.negro, L / 2 + 1, 7);                                   // paragolpes
    for (const s of [-1, 1]) { add(['box', 3, 9, 2], M.negro, L / 2 - 6, 32, s * (hw + 3)); add(['box', cabL * 0.5, 9, 1], M.vidrio, xc, 30, s * (hw - 0.6)); }
    add(['box', L - 6, 6, W - 14], M.negro, -2, 9);                                     // chasis
    const xk = -L / 2 + cajaL / 2;
    add(['box', cajaL, 38, W], pint, xk, 34);
    for (let j = 1; j < 6; j++) add(['box', 1.5, 36, W + 1.2], M.negro, xk - cajaL / 2 + (cajaL * j) / 6, 34);   // nervaduras
    add(['box', 2, 36, W - 4], M.negro, -L / 2 - 0.5, 34);                              // las puertas de atrás
    const r = 9; for (const x of [L / 2 - cabL * 0.55, -L / 2 + 18, -L / 2 + 38]) for (const s of [-1, 1]) rueda(x, s * (hw - 4), r, 8);
    luces(L / 2 + 1, -L / 2 - 1.5, 13, hw - 7, 5);
  } else if (k === 'colectivo' || k === 'tranvia') {
    // caja larga redondeada, franja de ventanas con parantes, puertas y techo
    const h = 40, tranvia = k === 'tranvia';
    add(['rbox', L, h, W, 6], pint, 0, h / 2 + (tranvia ? 6 : 8));
    const yv = h * 0.68 + 8;
    for (const s of [-1, 1]) {
      add(['box', L * 0.92, 11, 1], M.vidrio, 0, yv, s * (hw + 0.4));
      for (let j = 0; j <= 7; j++) add(['box', 2, 11, 1.4], pint, -L * 0.46 + (L * 0.92 * j) / 7, yv, s * (hw + 0.5));
    }
    for (const x of [L * 0.32, -L * 0.1]) add(['box', 12, 24, 1.2], M.vidrio, x, 20, hw + 0.6);                 // puertas
    add(['box', 2, 16, W - 6], M.vidrio, L / 2 + 0.4, yv - 2);                                                    // parabrisas
    add(['box', 1.5, 5, W * 0.5], M.cartel, L / 2 + 0.6, h + 2);                                                  // el cartel del recorrido
    if (tranvia) {
      const p = add(['box', 2, 22, 2], M.negro, 0, h + 18, 0, 0, 0.5); p.position.x = -4;
      add(['box', 4, 2, W * 0.7], M.negro, 4, h + 28, 0);
    } else add(['rbox', L * 0.22, 6, W * 0.6, 2], lam({ color: 0xc8ccd2 }), -L * 0.15, h + 10);                  // el aire acondicionado
    const r = 8.5; for (const x of [L * 0.34, -L * 0.3]) for (const s of [-1, 1]) rueda(x, s * (hw - 4), r, 8);
    luces(L / 2 + 0.8, -L / 2 - 0.8, 14, hw - 7, 5);
  } else {
    // vagoneta de la mina: la batea (más ancha arriba) con el mineral, en ruedas de riel
    add(['box', L * 0.8, 6, W * 0.7], M.negro, 0, 8);
    const batea = add(['cyl', 1, 0.78, 1, 4], color === 0x6a5a4a ? M.oxido : lam({ color }), 0, 24, 0, Math.PI / 4);
    batea.scale.set(L * 0.7, 24, W * 0.7);
    for (let j = 0; j < 5; j++) add(['dod', 7 + (j % 3) * 2], M.mineral, -L * 0.3 + j * L * 0.15, 37 + (j % 2) * 3, ((j * 7) % 5 - 2) * 4);
    for (const x of [L * 0.28, -L * 0.28]) for (const s of [-1, 1]) rueda(x, s * (W * 0.32), 6, 4);
    add(['box', 2, 4, W * 0.5], M.faro, L / 2 - 2, 14);
  }
  return g;
}

// La bomba de lava, en el piso: el anillo que avisa, lo que se va llenando y
// la sombra de la roca que se viene (todo apoyado en el piso)
function makeBomb() {
  const g = new THREE.Group();
  const aviso = mesh(['ring', 0.95, 1, 64], bas({ color: 0xff3a1a, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
  aviso.position.y = 3;
  // (nada de discos lisos que se agrandan: el calor es un resplandor difuso que
  // se enciende, y la sombra de la roca tiene el borde suave)
  const fondo = mesh(['circ', 1, 40], bas({ color: 0xff6a1a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, map: glowTexture() }));
  fondo.position.y = 2.6;
  const sombra = mesh(['circ', 1, 32], bas({ color: 0x000000, transparent: true, opacity: 0, depthWrite: false, map: glowTexture() }));
  sombra.position.y = 2.8;
  g.add(aviso, fondo, sombra);
  g.userData = { aviso, fondo, sombra };
  return g;
}
// El meteorito que cae: roca con costra oscura y grietas encendidas, un núcleo
// que brilla y una estela de fuego que se vuelve humo
const ESTELA_N = 14;
function makeMeteoro() {
  const g = new THREE.Group();
  const roca = mesh(['dod', 1], lam({ color: 0x3a2620, emissive: 0x7a1e04, emissiveIntensity: 0.9, flatShading: true }));
  roca.scale.setScalar(23);
  const grietas = mesh(['dod', 1], bas({ color: 0xffa040, wireframe: true, transparent: true, opacity: 0.85 }));
  grietas.scale.setScalar(1.04);         // (relativo a la roca)
  roca.add(grietas);
  const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: glowTexture() };
  const halo = new THREE.Sprite(new THREE.SpriteMaterial(Object.assign({ color: 0xff8a3a, opacity: 0.9 }, add)));
  halo.scale.setScalar(110);
  g.add(roca, halo);
  const estela = [];
  for (let k = 0; k < ESTELA_N; k++) {
    const t = k / ESTELA_N;
    const fuego = t < 0.55;
    const m = new THREE.Sprite(new THREE.SpriteMaterial(fuego
      ? Object.assign({ color: new THREE.Color(0xffd070).lerp(new THREE.Color(0xff3a10), t / 0.55), opacity: 0.8 * (1 - t) }, add)
      : { color: 0x3a3436, map: glowTexture(), transparent: true, depthWrite: false, opacity: 0.45 * (1 - t) }));
    estela.push(m); g.add(m);
  }
  g.userData = { roca, halo, estela };
  return g;
}
// Donde cayó: brasas sueltas que titilan y se apagan (la explosión, las chispas,
// las astillas y la tierra quemada en manchas las pone la explosión común)
const BRASAS_N = 9;
function makeCrater() {
  const g = new THREE.Group();
  const brasas = [];
  for (let k = 0; k < BRASAS_N; k++) {
    const b = mesh(['circ', 1, 16], bas({ color: k % 3 ? 0xff5a10 : 0xffa040, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, map: glowTexture() }));
    b.position.y = 2.6 + k * 0.05;
    brasas.push(b); g.add(b);
  }
  g.userData = { brasas };
  return g;
}

// La onda expansiva del poder: un aro en el piso y una pared de aire que se abre
// (más alta al salir, se va achatando), con el borde brillante
let _paredTex = null;
function makeWave() {
  const g = new THREE.Group();
  const add = { transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide };
  const aro = mesh(['ring', 0.86, 1, 64], bas(Object.assign({ color: 0xa0dcff }, add)));
  aro.position.y = 3;
  const relleno = mesh(['circ', 1, 48], bas(Object.assign({ color: 0x4a9cff, map: glowTexture() }, add, { opacity: 0.25 })));
  relleno.position.y = 2.5;
  if (!_paredTex) _paredTex = gradTexture();
  const pared = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 56, 1, true), bas(Object.assign({ color: 0xbfe6ff, map: _paredTex }, add)));
  g.add(aro, relleno, pared);
  g.userData = { aro, relleno, pared };
  return g;
}

// ------------------------------------------------------------------ partículas
const P_MAX = 1600;
function makePoints(blending, lit) {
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
    // el humo es una bolita con luz (clara del lado del sol, oscura del otro);
    // el fuego tiene el centro más caliente, casi blanco
    fragmentShader: [
      'varying vec3 vC;',
      'varying float vA;',
      lit ? '#define LIT 1' : '',
      'void main() {',
      '  vec2 d = gl_PointCoord - vec2(0.5);',
      '  float r = length(d);',
      '  if (r > 0.5) discard;',
      '#ifdef LIT',
      '  vec3 n = vec3(d.x * 2.0, -d.y * 2.0, sqrt(max(0.0, 1.0 - 4.0 * r * r)));',
      '  float l = 0.5 + 0.7 * max(dot(n, normalize(vec3(-0.55, 0.6, 0.6))), 0.0);',
      '  gl_FragColor = vec4(vC * l, vA * smoothstep(0.5, 0.32, r));',
      '#else',
      '  vec3 c = mix(vC, vec3(1.0, 0.97, 0.86), smoothstep(0.24, 0.0, r) * 0.75);',
      '  gl_FragColor = vec4(c, vA * smoothstep(0.5, 0.12, r));',
      '#endif',
      '}',
    ].join('\n'),
    transparent: true, depthWrite: false, blending,
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}

const tmpCol = new THREE.Color();
const DEB_MAX = 240;
let debMesh = null;
const _dm = new THREE.Matrix4(), _dq = new THREE.Quaternion(), _dv = new THREE.Vector3(), _ds = new THREE.Vector3();
function makeDebris() {
  debMesh = new THREE.InstancedMesh(geo(['box', 1, 1, 1]), lam({ color: 0xffffff }), DEB_MAX);
  debMesh.count = 0;
  debMesh.frustumCulled = false;
  debMesh.setColorAt(0, new THREE.Color(1, 1, 1));
  return debMesh;
}

// ------------------------------------------------------------------ explosiones y ondas en 3D
// Cada explosión (S.fx3d) es: un destello que ilumina alrededor, una bola de
// fuego que se infla, otra más grande naranja, humo oscuro que sube en bocanadas
// con luz y sombra, la onda expansiva (un aro en el piso y una pared de aire que
// se abre) y la mancha quemada que queda un rato en el piso.
let fxPools = null, flashLuces = [];
function gradTexture() {
  const cv = document.createElement('canvas');
  cv.width = 4; cv.height = 64;
  const c = cv.getContext('2d');
  const gr = c.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,1)');
  c.fillStyle = gr; c.fillRect(0, 0, 4, 64);
  return new THREE.CanvasTexture(cv);
}
function prepararFx() {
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
const ease = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
const _X1 = new THREE.Vector3(1, 0, 0), _vFx = new THREE.Vector3();
const azar = (seed, j, k) => { const v = Math.sin(seed * 12.9898 + j * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); };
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
// lo que va pegado al piso (marcas, aros, la onda): inclinado como la pendiente,
// para que en una subida no quede medio enterrado
const _arriba = new THREE.Vector3(0, 1, 0), _nPiso = new THREE.Vector3();
function alPiso(o) {
  // (antes inclinaba la pieza entera como la pendiente; ahora los efectos de piso
  // se doblan solos punto por punto: ver pisoMat)
  o.quaternion.identity();
  return o;
}
function updateFx3d(S, time) {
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

function updateParticles(S) {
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
  skidMesh = new THREE.Mesh(skidGeo, bas({ color: 0x14121a, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, ...PISO_OFF }));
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
    const b = i * 12, ha = 1.2 + hT(s[0], s[1]), hb = 1.2 + hT(s[2], s[3]);
    pos[b] = s[0] + nx; pos[b + 1] = ha; pos[b + 2] = s[1] + ny;
    pos[b + 3] = s[0] - nx; pos[b + 4] = ha; pos[b + 5] = s[1] - ny;
    pos[b + 6] = s[2] - nx; pos[b + 7] = hb; pos[b + 8] = s[3] - ny;
    pos[b + 9] = s[2] + nx; pos[b + 10] = hb; pos[b + 11] = s[3] + ny;
  }
  skidGeo.attributes.position.needsUpdate = true;
  skidGeo.setDrawRange(0, n * 6);
  skidMesh.material.color.set(night ? 0x2a0a26 : 0x14121a);
}

// ------------------------------------------------------------------ zona de eliminación
// La zona viva es un círculo: afuera se oscurece todo y el borde se marca en rojo.
function makeZone() {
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
}// (la cortina: se desvanece hacia arriba, con vetas verticales que corren)
function cortinaTex() {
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

function updateZone(S, time) {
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
function sombraDelMapa(desc) {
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
function actualizarLuz(cx, cz, d) {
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
function sinSolapes(root) {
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
function trocear(root) {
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
function trocearTerreno() {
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

// El piso se oscurece al pie de lo que está apoyado (bosques, casas, rocas):
// sin esto, todo parece flotar sobre una alfombra pareja.
function oscurecerAlPie(root) {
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

// ------------------------------------------------------------------ API
const R3D = {
  ready: false,
  diagShader() {
    const progs = (renderer.info.programs || []).map((q) => q.name + ':' + (renderer.getContext().getShaderSource(q.program && renderer.getContext().getAttachedShaders(q.program)[1]) || '').includes('detalleSup'));
    return { zona: ZONA_P.toArray().map(Math.round), zonaLib: THREE.ShaderLib.lambert.fragmentShader.includes('uZonaV'), msArmar: R3D.msArmar, sombra: sun.shadow.mapSize.x, lib: THREE.ShaderLib.lambert.fragmentShader.includes('detalleSup'), activas: LUZ_P.filter((v) => v.w > 0).length, grupos: luzGrupos.length, nocheK, night, ej: LUZ_P.slice(0, 3).map((v) => [v.x, v.y, v.z, v.w].map(Math.round)), mat: (() => { let r = null; scene.traverse((o) => { if (!r && o.material && o.material.isMeshLambertMaterial && o.material.userData) r = Object.keys(o.material.uniforms || {}).length; }); return r; })() };
  },
  // diagnóstico: las piedras y bolas que ruedan, cuadro a cuadro durante un rato:
  // cuánto quedan despegadas del suelo y cuánto saltan de un cuadro al otro
  diagRocas(seg = 30) {
    const out = [], TR = window.Tracks;
    if (!trackRefs || !TER) return out;
    for (const m of trackRefs.movers) {
      if (m.kind !== 'roca' && m.kind !== 'bola') continue;
      const objs = m.kind === 'roca' ? m.os : [m.o];
      let aire = 0, salto = 0, vxz = 0, cuadros = 0, donde = null, rapidos = 0, rapido = null;
      const prev = objs.map(() => null);
      for (let t = 0.5; t < seg; t += 1 / 30) {
        updateMovers(t, t);
        objs.forEach((o, k) => {
          if (!o.visible) { prev[k] = null; return; }
          cuadros++;
          const r = m.kind === 'roca' ? m.f.r * 0.85 : m.f.r * 0.9;
          const ai = o.position.y - r * o.scale.x - Math.max(hTerreno(o.position.x, o.position.z), hT(o.position.x, o.position.z));
          if (ai > aire) { aire = ai; donde = { x: Math.round(o.position.x), z: Math.round(o.position.z), y: Math.round(o.position.y), hTer: Math.round(hTerreno(o.position.x, o.position.z)), hT: Math.round(hT(o.position.x, o.position.z)), t: +t.toFixed(2), lejos: Math.round(lejosCalle(TER.T, o.position.x, o.position.z).d) }; }
          const q = prev[k];
          if (q) { salto = Math.max(salto, Math.abs(o.position.y - q.y) * 30); const vh = Math.hypot(o.position.x - q.x, o.position.z - q.z) * 30; vxz = Math.max(vxz, vh); if (vh > 700) { rapidos++; if (!rapido) rapido = { t: +t.toFixed(2), vh: Math.round(vh), d: m.kind === 'bola' && TR.bolaAt(m.f, t) ? Math.round(TR.bolaAt(m.f, t).d) : null }; } }
          prev[k] = o.position.clone();
        });
      }
      out.push({ kind: m.kind, s: Math.round(m.f.s != null ? m.f.s : m.f.s0), aire: Math.round(aire), vz: Math.round(salto), vxz: Math.round(vxz), cuadros, rapidos, rapido });
    }
    return out;
  },

  init(canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: (window.devicePixelRatio || 1) < 2.1, powerPreference: 'high-performance' });
    renderer.setClearColor(fogC);
    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(fogC.getHex(), 2000, 9000);
    camera = new THREE.PerspectiveCamera(FOV, 1, 40, 60000);
    hemi = new THREE.HemisphereLight(0xffffff, 0x4f9b40, 2.1);
    sun = new THREE.DirectionalLight(0xfff3df, 1.7);
    sun.position.set(-700, 1500, -500);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;     // se pide una vez por cuadro (el sombreado de rincones vuelve a dibujar la escena)
    renderer.shadowMap.type = THREE.PCFShadowMap;   // (en esta versión de three el "soft" ya es este)
    sun.castShadow = true;
    sun.shadow.mapSize.set(SOMBRA, SOMBRA);
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 1.5;
    sun.shadow.camera.near = 1500;
    sun.shadow.camera.far = 9000;
    scene.add(hemi, sun, sun.target);
    for (let k = 0; k < N_LUCES; k++) {
      const l = new THREE.PointLight(0xffd08a, 0, 460, 0);
      l.position.set(0, -9999, 0);
      luces.push(l);
      scene.add(l);
    }
    dyn = new THREE.Group();
    scene.add(dyn);
    try { prepararReflejos(); } catch (e) { console.warn('sin reflejos:', e); }
    crateTex = crateTexture();
    carsGroup = new THREE.Group();
    dyn.add(carsGroup);
    pools.crate = Pool(makeCrate, true);
    pools.acrate = Pool(makeAntiCrate, true);
    pools.hook = Pool(makeHook, true);
    pools.mine = Pool(makeMine, true);
    pools.oil = Pool(makeOil, true);
    pools.missile = Pool(makeMissile, true);
    pools.hieloBola = Pool(makeHieloBola);
    pools.hieloEsq = Pool(() => mesh(['ico', 1, 0], lam({ color: 0xcdeeff, transparent: true, opacity: 0.85, emissive: 0x2a6a90, emissiveIntensity: 0.3, flatShading: true })));
    pools.wave = Pool(makeWave, true);
  pools.waveRoca = Pool(() => mesh(['tetra', 1], lam({ color: 0x6a625a, flatShading: true })));
  pools.waveHumo = Pool(() => mesh(['ico', 1, 1], lam({ color: 0xb4aa9a, transparent: true, depthWrite: false })));
  pools.waveChispa = Pool(() => mesh(['box', 1, 1, 1], bas({ color: 0x9adcff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
    pools.barrier = Pool(makeBarrier, true);
    pools.smoke = Pool(makeSmoke, true);
    pools.bomb = Pool(makeBomb, true);
    pools.meteoro = Pool(makeMeteoro);
    pools.crater = Pool(makeCrater, true);
    pools.geiser = Pool(makeGeiser, true);
    ballObj = makeBall();
    ballObj.visible = false;
    dyn.add(ballObj);
    pools.refugio = Pool(makeRefugio);
    crownObj = makeCrown(1.6); crownObj.visible = false; dyn.add(crownObj);
    pFire = makePoints(THREE.AdditiveBlending);
    pSmoke = makePoints(THREE.NormalBlending, true);
    dyn.add(pFire, pSmoke);
    dyn.add(makeDebris());
    prepararFx();
    dyn.add(makeSkids());
    zoneGroup = makeZone();
    dyn.add(zoneGroup);
    safeRing = mesh(['ring', 1, 42, 72], bas({ color: 0xff2a2a, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide }));
    safeRing.visible = false;
    dyn.add(safeRing);
    this.ready = true;
    prepararAO();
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
    if (composer) { composer.setPixelRatio(Math.min(ratio, 1.5)); composer.setSize(cssW, cssH); }
  },

  // desc: { key, kind:'track'|'arena', map, decor }
  setScene(desc) {
    if (worldRoot) { scene.remove(worldRoot); disposeTree(worldRoot); worldRoot = null; }
    for (const g of carObjs.values()) { carsGroup.remove(g); disposeTree(g); }
    carObjs.clear();
    trackRefs = { movers: [] };
    TER = null; atmos.key = null; pisoDesdeTerreno();
    faroles = []; lampFx = []; lucesT = 0;
    for (const l of luces) { l.intensity = 0; l.position.y = -9999; }
    if (!desc) return;
    applyTheme(desc.map.theme);
    luzFuentes = []; luzGrupos = []; luzCerca = [];
    const _t0 = performance.now();
    pistaViva = desc.kind === 'arena' ? null : desc.map;
    ZONA_P.z = 1e9;
    worldRoot = desc.kind === 'arena' ? buildArenaScene(desc.map) : buildTrackScene(desc.map, desc.decor);
    R3D.msArmar = Math.round(performance.now() - _t0);
    agruparLuces(desc.kind !== 'arena' ? desc.map : null);
    // sombras: todo las recibe; las tiran las cosas con volumen (no las cintas del piso ni lo transparente)
    worldRoot.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material, gt = o.geometry.type;
      o.receiveShadow = !(m.blending === THREE.AdditiveBlending);
      o.castShadow = !o.geometry.userData.plano && !m.transparent && m.blending !== THREE.AdditiveBlending && gt !== 'PlaneGeometry' && gt !== 'CircleGeometry' && gt !== 'RingGeometry';
    });
    if (TER && TER.mesh) oscurecerAlPie(worldRoot);
    // lo que se mueve (trenes, pistones, barreras, rocas, grúas) no entra en las
    // sombras guardadas: tira su sombra proyectada
    trackRefs.sombras = [];
    for (const mv of trackRefs.movers || []) {
      for (const o of [mv.tren, mv.cuerpo, mv.tapa, mv.palo, mv.o, mv.A, mv.B, ...(mv.vs || []), ...(mv.os || [])]) {
        if (!o) continue;
        o.traverse((m) => {
          if (!m.isMesh) return;
          m.castShadow = false;
          if (m.isInstancedMesh || m.material.transparent) return;
          const sh = sombraDe(m.geometry);
          worldRoot.add(sh);
          trackRefs.sombras.push({ src: m, sh });
        });
      }
    }
    worldRoot.traverse((o) => { if (o.userData.esSombra) { o.castShadow = false; o.receiveShadow = false; } });
    // (las partes que se mueven de lo que se ve a lo lejos tampoco: su sombra quedaría quieta)
    for (const h of trackRefs.hitos || []) for (const o of h.mueve || []) o.traverse((m) => { if (m.isMesh) m.castShadow = false; });
    worldRoot.traverse((o) => { if (o.userData.vivo) o.castShadow = false; });
    trocearTerreno();
    trocear(worldRoot);
    scene.add(worldRoot);
    sombraDelMapa(desc);
    // los shaders de todo el mapa se preparan ahora, en segundo plano: si no, se
    // compilaban la primera vez que cada cosa entraba en pantalla (un tirón en carrera)
    if (renderer.compileAsync) renderer.compileAsync(scene, camera).catch(() => {});
  },

  frame(S, time) {
    _S = S;
    LIQ_T.value = time;
    LIQ_NOCHE.value = nocheK;
    const zoom = (S.cam && S.cam.zoom) || 1;
    const d = dRef * zoom;
    const sh = S.shake * 14;
    const cx = S.cam.x + (Math.random() - 0.5) * sh, cz = S.cam.y + (Math.random() - 0.5) * sh;
    if (TER) camH += (hT(S.cam.x, S.cam.y) - camH) * 0.08; else camH = 0;
    camera.position.set(cx, d * Math.sin(TILT) + camH, cz + d * Math.cos(TILT));
    camera.lookAt(cx, camH, cz);
    if (TER) biomeAtmos(S.cam.x, S.cam.y);
    scene.fog.near = d * 1.05;
    scene.fog.far = d * 3.0;
    // el rango de profundidad justo para lo que se ve (más allá de la niebla no
    // hay nada que dibujar): con un rango enorme, las capas del piso separadas por
    // décimas (calle, banquina, agua, marcas) se pelean y parpadean
    const nr = Math.max(40, d * 0.25), fr = d * 3.4;
    if (Math.abs(camera.near - nr) > 1 || Math.abs(camera.far - fr) > 1) { camera.near = nr; camera.far = fr; camera.updateProjectionMatrix(); }
    actualizarLuz(cx, cz, d);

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
        o.position.set(o2.x, 1.6 + (o2.z || 0), o2.y);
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
      for (const hb of S.hielos || []) {
        const o = pools.hieloBola.get(), u = o.userData;
        o.position.set(hb.x, 18 + (hb.z || 0), hb.y);
        u.b.rotation.set(hb.age * 9, hb.age * 6, 0);
        u.halo.scale.setScalar(1 + 0.15 * Math.sin(time * 20 + hb.id));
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
      tCarrera = W.phase === 'intro' ? 0 : W.rt || 0;
      if (trackRefs.movers.length) updateMovers(tCarrera, time);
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
      const vivas = new Set();
      for (const b of S.bombs || []) {
        vivas.add(b.id);
        bombasVistas.set(b.id, { x: b.x, y: b.y, z: b.z || 0, r: b.r });
        const o = pools.bomb.get();
        o.position.set(b.x, b.z || 0, b.y);
        const u = o.userData, f = clamp(1 - b.t / 1.4, 0, 1);    // 0 recién avisada, 1 cae
        u.aviso.scale.set(b.r, 1, b.r);
        // el calor en el piso: del mismo tamaño siempre, cada vez más encendido y titilando
        u.fondo.scale.set(b.r * 1.3, 1, b.r * 1.3);
        u.fondo.material.opacity = (0.15 + 0.6 * f * f) * (0.8 + 0.2 * Math.sin(time * 23 + b.id));
        u.aviso.material.opacity = 0.5 + 0.45 * Math.sin(time * (10 + f * 26));
        // el meteorito entra en diagonal (cada uno de un lado), cada vez más rápido
        const k = clamp((f - 0.3) / 0.7, 0, 1);
        u.sombra.scale.setScalar(b.r * (1.3 - 0.7 * k));          // (se achica y oscurece: la roca baja)
        u.sombra.material.opacity = 0.7 * k;
        if (k > 0) {
          const m = pools.meteoro.get(), mu = m.userData;
          const an = (b.id * 2.399) % TAU, dx = Math.cos(an) * 0.55, dz = Math.sin(an) * 0.55;
          const H = 1150, q = Math.pow(k, 1.7), alto = 18 + (1 - q) * H;
          m.position.set(b.x + dx * (1 - q) * H, (b.z || 0) + alto, b.y + dz * (1 - q) * H);
          mu.roca.rotation.set(time * 3.1 + b.id, time * 2.3, time * 1.7);
          mu.halo.material.opacity = 0.7 + 0.3 * Math.sin(time * 30 + b.id);
          // la estela: para atrás del camino, más larga cuanto más rápido va
          const L = Math.hypot(dx, 1, dz), ex = dx / L, ey = 1 / L, ez = dz / L, paso = 12 + 26 * k;
          mu.estela.forEach((s, j) => {
            const t = (j + 1) / ESTELA_N, d = paso * (j + 1);
            s.position.set(ex * d + Math.sin(time * 9 + j) * 3 * t, ey * d, ez * d + Math.cos(time * 7 + j) * 3 * t);
            s.scale.setScalar(t < 0.55 ? 64 * (1 - t) + 16 : 30 + 70 * t);
          });
        }
      }
      // las que ya no están, reventaron: queda el cráter
      for (const [id, b] of bombasVistas) if (!vivas.has(id)) { crateres.push({ x: b.x, y: b.y, z: b.z, r: b.r, t0: time }); bombasVistas.delete(id); }
      for (let i = crateres.length - 1; i >= 0; i--) {
        const c = crateres[i], e = time - c.t0;
        if (e > 6 || e < 0) { crateres.splice(i, 1); continue; }
        const o = pools.crater.get(), u = o.userData;
        o.position.set(c.x, c.z, c.y);
        // brasas desparramadas (cada cráter las suyas), cada una se apaga a su tiempo
        u.brasas.forEach((b, j) => {
          const h1 = azar(c.x + c.y, j, 31), h2 = azar(c.x + c.y, j, 32), h3 = azar(c.x + c.y, j, 33);
          const an = h1 * TAU, d = c.r * (0.15 + 0.75 * h2), vida = 1.8 + 3 * h3;
          b.position.x = Math.cos(an) * d; b.position.z = Math.sin(an) * d;
          b.scale.setScalar(6 + 14 * h3);
          b.material.opacity = 0.9 * Math.max(0, 1 - e / vida) * (0.6 + 0.4 * Math.sin(time * (9 + 7 * h1) + j));
        });
        // (el humo que sigue saliendo, de a poco)
        if (e < 3 && Math.random() < 0.25) spawnHumoCrater(c);
      }
      for (const w of S.waves) {
        // el borde de la onda levanta pedazos de piso y polvo, y chispas azules
        // corren por el frente
        const a = clamp(w.life / 0.45, 0, 1), N = Math.min(64, Math.max(18, Math.round(w.r / 9)));
        for (let j = 0; j < N; j++) {
          const an = (j / N) * TAU + (w.x + w.y) * 0.01, x = w.x + Math.cos(an) * w.r, z = w.y + Math.sin(an) * w.r;
          const p = (w.hielo ? pools.hieloEsq : pools.waveRoca).get(), sal = Math.sin((j * 1.7 + w.r * 0.05)) * 0.5 + 0.5;
          p.position.set(x, 4 + sal * 18 * a, z);
          p.rotation.set(j + w.r * 0.03, j * 2.3, w.r * 0.02);
          p.scale.setScalar((5 + 6 * sal) * (0.4 + 0.6 * a));
          const h = pools.waveHumo.get();
          h.position.set(x - Math.cos(an) * 14, 10 + 12 * (1 - a), z - Math.sin(an) * 14);
          h.scale.setScalar(12 + 10 * (1 - a));
          h.material.opacity = 0.45 * a;
          if (j % 2 === 0) {
            const c = pools.waveChispa.get();
            c.position.set(x, 10 + 14 * sal, z);
            c.rotation.set(0, -an, 0);
            c.scale.set(4, 2, 18 + 14 * a);
            c.material.opacity = 0.9 * a;
          }
        }
      }
    }
    for (const k in pools) pools[k].end();
    if (TER) for (const k in pools) pools[k].alTerreno();
    // en la pantalla de inicio (pista de fondo) también se mueven
    if (!W && trackRefs.movers.length) updateMovers(time, time);
    if (trackRefs.hitos) for (const h of trackRefs.hitos) if (h.anim) h.anim(time);
    if (trackRefs.vivos) for (const f of trackRefs.vivos) f(time);

    updateParticles(S);
    updateSkids(S);
    updateZone(S, time);
    updateSafe(S, time);
    actualizarSombrasPlanas();
    updateFx3d(S, time);
    if (sombraSucia) { renderer.shadowMap.needsUpdate = true; sombraSucia = false; }
    renderer.info.autoReset = false; renderer.info.reset();   // (para medir el cuadro entero, con todas sus pasadas)
    subirUniformes();
    if (composer) composer.render(); else renderer.render(scene, camera);
  },

  // (depuración) qué hay dibujado a menos de r de (x, z): pieza, color, centro y tamaño
  inspeccionar(x, z, r) {
    const out = [], m4 = new THREE.Matrix4(), w = new THREE.Matrix4(), col = new THREE.Color(), v = new THREE.Vector3();
    if (!worldRoot) return out;
    worldRoot.updateMatrixWorld(true);
    worldRoot.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const g = o.geometry, tipo = g.type + (g.parameters ? ':' + JSON.stringify(g.parameters).slice(0, 80) : '');
      if (o.isInstancedMesh) {
        for (let k = 0; k < o.count; k++) {
          o.getMatrixAt(k, m4); w.multiplyMatrices(o.matrixWorld, m4); const e = w.elements;
          if ((e[12] - x) ** 2 + (e[14] - z) ** 2 > r * r) continue;
          if (o.instanceColor) o.getColorAt(k, col); else col.copy(o.material.color || col);
          out.push({ tipo, c: col.getHexString(), p: [e[12], e[13], e[14]].map(Math.round), s: [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])].map((q) => +q.toFixed(1)), po: o.material.polygonOffset ? o.material.polygonOffsetUnits : 0, side: o.material.side });
        }
      } else {
        o.getWorldPosition(v);
        if (!g.boundingSphere) g.computeBoundingSphere();
        const c = g.boundingSphere.center.clone().applyMatrix4(o.matrixWorld);
        if ((c.x - x) ** 2 + (c.z - z) ** 2 > (r + g.boundingSphere.radius) ** 2 || g.boundingSphere.radius > 3000) return;
        out.push({ tipo, c: o.material.color ? o.material.color.getHexString() : '', p: [v.x, v.y, v.z].map(Math.round), radio: Math.round(g.boundingSphere.radius), po: o.material.polygonOffset ? o.material.polygonOffsetUnits : 0, ro: o.renderOrder });
      }
    });
    return out;
  },

  // (depuración) cuánto cuesta dibujar un cuadro
  stats() {
    const r = renderer.info.render, m = renderer.info.memory;
    let mallas = 0, inst = 0, instN = 0;
    if (worldRoot) worldRoot.traverse((o) => { if (o.isInstancedMesh) { inst++; instN += o.count; } else if (o.isMesh) mallas++; });
    return { calls: r.calls, tri: r.triangles, geo: m.geometries, tex: m.textures, prog: renderer.info.programs.length, mallas, inst, instN, ao: !!composer, sombra: SOMBRA };
  },

  // (depuración) lo que está dibujado adentro de lo manejable: forma#color @% de la vuelta
  auditar(T) {
    const out = {}, m4 = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), col = new THREE.Color();
    const mira = (x, z, h, tag) => {
      if (h < 10) return;
      const pr = window.Tracks.projectGlobal(T, x, z);
      const lim = (T.wmax ? T.wmax[pr.seg] : WALL) - 14;
      if (Math.abs(pr.lat) > lim) return;
      const k = tag + ' @' + Math.round((((pr.s - T.cum[T.startIdx]) % T.L + T.L) % T.L) / T.L * 100) + '% lat' + Math.round(pr.lat / 50) * 50;
      out[k] = (out[k] || 0) + 1;
    };
    worldRoot.traverse((o) => {
      if (!o.isMesh || !o.castShadow) return;
      const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox();
      const gh = g.boundingBox.max.y - g.boundingBox.min.y;
      if (o.isInstancedMesh) {
        for (let k = 0; k < o.count; k++) {
          o.getMatrixAt(k, m4); m4.decompose(p, q, s);
          if (o.instanceColor) o.getColorAt(k, col); else col.copy(o.material.color);
          mira(p.x, p.z, gh * s.y, g.type.replace('Geometry', '') + '#' + col.getHexString());
        }
      } else if (o.matrixAutoUpdate !== false || o.position.lengthSq() > 0) {
        o.updateWorldMatrix(true, false); p.setFromMatrixPosition(o.matrixWorld);
        mira(p.x, p.z, gh, g.type.replace('Geometry', '') + '#' + (o.material.color ? o.material.color.getHexString() : '?'));
      }
    });
    return out;
  },

  // (chequeo) Compara lo que se choca (Tracks.solidos, la misma lista que usa la
  // simulación) con lo que está dibujado, en varios momentos de la carrera:
  //   invisibles: lugares donde hay algo sólido y no se ve nada a la altura del auto
  //   fantasmas:  algo dibujado a la altura del auto, adentro de lo manejable, que no se choca
  // Devuelve { invisibles: {cosa@%: puntos}, fantasmas: {...} }.
  auditarChoques(T, opts) {
    const TR = window.Tracks, o = Object.assign({ tiempos: 24, paso: 14, alto: [10, 18, 28], margen: 7 }, opts || {});
    const RAIZ = o.root || worldRoot; if (!RAIZ) return null;
    RAIZ.updateMatrixWorld(true);
    const where = (x, z) => { const pr = TR.projectGlobal(T, x, z); return { pr, pct: Math.round((((pr.s - T.cum[T.startIdx]) % T.L + T.L) % T.L) / T.L * 100) }; };
    // lugares donde lo manejable no es la calle común (saltos, agua, puentes
    // levadizos, desvíos, angostos, atajos): ahí no se puede decidir sólo con esto
    const RARO = new Set(['jump', 'water', 'loma', 'levadizo', 'atajo', 'desvio', 'narrow', 'hole', 'hielofino', 'gap']);
    const raros = (T.feats || []).filter((f) => RARO.has(f.t)).map((f) => ({ s0: (f.s0 != null ? f.s0 : f.s) - 160, len: (f.len || 0) + 320 }));
    const zonas = (T.feats || []).filter((f) => f.t === 'zone');
    // (la pared es la de la simulación: en un lugar, la del lugar)
    const limite = (pr) => {
      let lim = T.wmax ? T.wmax[pr.seg] : WALL;
      for (const z of zonas) { const d = TR.spanAt(T, pr.s, z); if (d >= 0) lim = TR.zoneWall(z, d, pr.lat < 0 ? -1 : 1); }   // (la última, como en la simulación)
      return lim;
    };
    const manejable = (pr) => {
      if (Math.abs(pr.lat) > limite(pr) - 14) return false;
      if (TR.elevAt && TR.elevAt(T, pr.s) > 3) return false;
      for (const r of raros) if (TR.spanAt(T, pr.s, r) >= 0) return false;
      return true;
    };
    // lo dibujado: cada instancia / malla con su caja (en su espacio) y su inversa
    const movil = new Map();
    for (const mv of trackRefs.movers || []) for (const ob of [mv.tren, mv.cuerpo, mv.tapa, mv.palo, mv.o, ...(mv.vs || []), ...(mv.os || [])]) if (ob) ob.traverse((m) => movil.set(m, mv.f));
    const CEL = 200, celda = (x, z) => Math.floor(x / CEL) + ',' + Math.floor(z / CEL);
    const pies = new Map();             // (las piezas de un mismo decorado comparten su pie: se sacan juntas)
    const juntar = (soloMoviles) => {
      const lista = [], hash = new Map(), m4 = new THREE.Matrix4(), w = new THREE.Matrix4(), v = new THREE.Vector3();
      let malla = null, idx = -1;
      const meter = (mw, bb, tag, f) => {
        const e = mw.elements, sy = Math.hypot(e[4], e[5], e[6]);
        if (sy < 1e-4 || Math.hypot(e[0], e[1], e[2]) < 1e-4) return;          // (sacadas por sinSolapes)
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
        for (let k = 0; k < 8; k++) {
          v.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(mw);
          x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
        }
        if (x1 - x0 > 1500 || z1 - z0 > 1500 || y1 - y0 < 4) return;          // (superficies del mundo, o chatas)
        const g0 = hT((x0 + x1) / 2, (z0 + z1) / 2);
        if (y1 < g0 + o.alto[0] || y0 > g0 + o.alto[o.alto.length - 1]) return; // (no está a la altura del auto)
        const it = { m: malla, k: idx, inv: mw.clone().invert(), bb, tag, f, x0, x1, z0, z1, redondo: /(^|\/)(Sphere|Dodecahedron|Icosahedron|Octahedron|Tetrahedron)/.test(tag) ? 2 : /(^|\/)Cylinder/.test(tag) ? 1 : 0 };
        lista.push(it);
        for (let cx = Math.floor(x0 / CEL); cx <= Math.floor(x1 / CEL); cx++) for (let cz = Math.floor(z0 / CEL); cz <= Math.floor(z1 / CEL); cz++) {
          const k = cx + ',' + cz; if (!hash.has(k)) hash.set(k, []); hash.get(k).push(it);
        }
      };
      RAIZ.traverse((m) => {
        if (!m.isMesh || !m.visible || m.userData.esSombra) return;
        const mt = m.material, gt = m.geometry.type;
        if (m.geometry.userData.plano || mt.transparent || mt.blending === THREE.AdditiveBlending || gt === 'PlaneGeometry' || gt === 'CircleGeometry' || gt === 'RingGeometry') return;
        let vis = true; for (let p = m.parent; p; p = p.parent) if (!p.visible) vis = false;
        if (!vis) return;
        const f = movil.get(m) || null;
        if (!!f !== !!soloMoviles) return;
        const g = m.geometry; if (!g.boundingBox) g.computeBoundingBox();
        const col = m.material.color ? m.material.color.getHexString() : '?';
        malla = m;
        if (m.userData.decor && m.userData.pie) { if (!pies.has(m.userData.pie)) pies.set(m.userData.pie, new Set()); pies.get(m.userData.pie).add(m); }
        if (m.isInstancedMesh) {
          for (let k = 0; k < m.count; k++) { idx = k; m.getMatrixAt(k, m4); w.multiplyMatrices(m.matrixWorld, m4); meter(w, g.boundingBox, g.type.replace('Geometry', '') + '#' + (m.instanceColor ? '*' : col), f); }
        } else {
          idx = -1;
          if (!f && m.matrixWorld.equals(new THREE.Matrix4())) return;              // (horneado en el mundo: calles, paredes)
          meter(m.matrixWorld, g.boundingBox, (f ? f.t + '/' : '') + g.type.replace('Geometry', '') + '#' + col, f);
        }
      });
      return { lista, hash };
    };
    const P = new THREE.Vector3();
    const tapa = (D, x, z) => {                       // ¿qué dibujado hay en (x, z) a la altura del auto?
      const c = D.hash.get(celda(x, z)); if (!c) return null;
      const g = hT(x, z);
      for (const it of c) {
        if (x < it.x0 || x > it.x1 || z < it.z0 || z > it.z1) continue;
        for (const h of o.alto) {
          P.set(x, g + h, z).applyMatrix4(it.inv);
          if (!it.bb.containsPoint(P)) continue;
          if (it.redondo) {
            // (redondos: adentro de la esfera / del cilindro, no de su caja)
            const b = it.bb, cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2, cz = (b.min.z + b.max.z) / 2;
            const ex = (P.x - cx) / ((b.max.x - b.min.x) / 2), ey = (P.y - cy) / ((b.max.y - b.min.y) / 2), ez = (P.z - cz) / ((b.max.z - b.min.z) / 2);
            if (ex * ex + ez * ez + (it.redondo === 2 ? ey * ey : 0) > 1) continue;
          }
          return it;
        }
      }
      return null;
    };
    const dentro = (S, x, y, m) => {                  // ¿(x, y) adentro de la forma, agrandada m?
      if (S.k === 'cil') return (x - S.x) ** 2 + (y - S.y) ** 2 < (S.r + m) ** 2;
      if (S.k === 'caja') { const ca = Math.cos(S.a), sa = Math.sin(S.a), dx = x - S.x, dy = y - S.y; return Math.abs(dx * ca + dy * sa) < S.hx + m && Math.abs(-dx * sa + dy * ca) < S.hz + m; }
      const pr = TR.projectGlobal(T, x, y);
      if (S.k === 'isla') { const d = TR.spanAt(T, pr.s, S); return d >= 0 && Math.abs(pr.lat - S.off) < forkHalf(S.fk, d) + m; }
      return TR.spanAt(T, pr.s, { s0: S.s0 - m, len: S.len + 2 * m }) >= 0 && pr.lat > S.la - m && pr.lat < S.lb + m;
    };
    // puntos adentro de una forma (para ver si se ve)
    const puntos = (S) => {
      const out = [], q = o.paso, m = o.margen;
      if (S.k === 'cil') { for (let a = 0; a < 8; a++) out.push([S.x + Math.cos(a * 0.785) * (S.r - m) * 0.7, S.y + Math.sin(a * 0.785) * (S.r - m) * 0.7]); out.push([S.x, S.y]); return out; }
      if (S.k === 'caja') {
        const ca = Math.cos(S.a), sa = Math.sin(S.a);
        for (let u = -S.hx + m; u <= S.hx - m + 0.1; u += q) for (let v = -S.hz + m; v <= S.hz - m + 0.1; v += q) out.push([S.x + u * ca - v * sa, S.y + u * sa + v * ca]);
        return out;
      }
      // (la isla es un cantero con su cordón: se ve aunque sea bajo; lo que se
      // revisa es que lo que tiene arriba quede adentro)
      if (S.k === 'isla') return out;
      // (contra la pared puede quedar un hueco más chico que un auto: no cuenta)
      const sm = S.s0 + S.len / 2, la = Math.max(S.la, -paredEn(T, sm, -1) + 40) + m, lb = Math.min(S.lb, paredEn(T, sm, 1) - 40) - m;
      for (let d = m; d <= S.len - m + 0.1; d += q) { const p = pointAt(T, S.s0 + d); for (let l = la; l <= lb; l += q) out.push([p.x + p.nx * l, p.y + p.ny * l]); }
      return out;
    };
    const res = { invisibles: {}, fantasmas: {}, ej: {}, sacados: 0 };
    // (arreglar: lo chico que se ve sin chocarse se saca; el decorado, entero: tronco y copa)
    const cero = new THREE.Matrix4().makeScale(0, 0, 0), sacado = new Set();
    const sacar = (it) => {
      if (!it.m || it.x1 - it.x0 > 170 || it.z1 - it.z0 > 170 || it.m.userData.decor === 'lamp') return false;
      const clave = it.m.uuid + ':' + it.k;
      if (sacado.has(clave)) return true;
      sacado.add(clave);
      if (it.k < 0) it.m.visible = false;
      else {
        const grupo = it.m.userData.decor && pies.get(it.m.userData.pie);
        for (const mm of grupo || [it.m]) { mm.setMatrixAt(it.k, cero); mm.instanceMatrix.needsUpdate = true; }
      }
      res.sacados++;
      return true;
    };
    const mm4 = new THREE.Matrix4();
    const correr = (it, malos) => {
      if (!it.m) return false;
      const cx = (it.x0 + it.x1) / 2, cz = (it.z0 + it.z1) / 2, pc = TR.projectGlobal(T, cx, cz), sg = pc.lat < 0 ? -1 : 1;
      let D = 0;
      for (const [, , w] of malos) D = Math.max(D, limite(w.pr) - 14 - Math.abs(w.pr.lat));
      D += o.paso;                                     // (lo que no se midió entre punto y punto)
      if (D > 90) return false;                        // (eso no está cruzado: está adentro)
      const dx = pc.nx * sg * D, dz = pc.ny * sg * D, dy = hT(cx + dx, cz + dz) - hT(cx, cz);
      if (it.k < 0) { it.m.position.x += dx; it.m.position.y += dy; it.m.position.z += dz; it.m.updateMatrix(); }
      else {
        const grupo = it.m.userData.decor && pies.get(it.m.userData.pie);
        for (const mm of grupo || [it.m]) {
          mm.getMatrixAt(it.k, mm4); const e = mm4.elements; e[12] += dx; e[13] += dy; e[14] += dz;
          mm.setMatrixAt(it.k, mm4); mm.instanceMatrix.needsUpdate = true;
        }
      }
      res.corridos = (res.corridos || 0) + 1;
      return true;
    };
    const anota = (que, k, x, z, it) => {
      res[que][k] = (res[que][k] || 0) + 1;
      if (!res.ej[k]) { const w = where(x, z); res.ej[k] = { x: Math.round(x), z: Math.round(z), lat: Math.round(w.pr.lat), lim: Math.round(limite(w.pr)), caja: it ? [it.x1 - it.x0, it.z1 - it.z0].map(Math.round) : null }; }
    };
    const chocan = (T.feats || []).filter((f) => TR.CHOCAN.has(f.t));
    const revisar = (D, feats, t, fondo) => {
      const S = []; for (const f of feats) for (const s of TR.solidos(T, f, t)) { s.f = f; S.push(s); }
      // 1) lo sólido tiene que verse
      for (const s of S) for (const [x, y] of puntos(s)) {
        const w = where(x, y); if (!manejable(w.pr)) continue;
        if (!tapa(D, x, y)) {
          const k = s.f.t + (s.f.k ? ':' + s.f.k : '') + ' @' + w.pct + '%';
          anota('invisibles', k, x, y);
          if (!res.ej[k].forma) res.ej[k].forma = { t: +t.toFixed(2), k: s.k, x: Math.round(s.x), y: Math.round(s.y), a: s.a != null ? +s.a.toFixed(2) : null };
        }
      }
      // 2) lo que se ve (a la altura del auto, adentro de lo manejable) tiene que chocarse
      for (const it of D.lista) {
        const q = o.paso;
        // (lejos de la calle: ni se mira)
        const c = TR.projectGlobal(T, (it.x0 + it.x1) / 2, (it.z0 + it.z1) / 2), rr = Math.hypot(it.x1 - it.x0, it.z1 - it.z0) / 2;
        if (Math.abs(c.lat) - rr > (T.wmax ? T.wmax[c.seg] : WALL)) continue;
        let dentroN = 0;
        const malos = [];
        for (let x = it.x0 + q / 2; x < it.x1; x += q) for (let z = it.z0 + q / 2; z < it.z1; z += q) {
          if (tapa({ hash: new Map([[celda(x, z), [it]]]) }, x, z) !== it) continue;
          let ok = false; for (const s of S) if (dentro(s, x, z, o.margen + 4)) { ok = true; break; }
          if (!ok && fondo) for (const s of fondo) if (dentro(s, x, z, o.margen + 4)) { ok = true; break; }
          if (ok) { dentroN++; continue; }
          const w = where(x, z); if (!manejable(w.pr)) { dentroN++; continue; }
          malos.push([x, z, w]);
        }
        if (!malos.length) continue;
        // (se saca sólo si casi todo lo que se ve de eso está en lo manejable sin chocarse:
        // una piedra de un derrumbe que asoma un poco no)
        if (o.arreglar && !it.f && malos.length > dentroN && sacar(it)) continue;
        // (lo que está cruzado sobre la pared, se corre para afuera lo que asoma)
        if (o.arreglar && !it.f && correr(it, malos)) continue;
        for (const [x, z, w] of malos) {
          const k = it.tag + ' @' + w.pct + '% lat' + Math.round(w.pr.lat / 50) * 50;
          anota('fantasmas', k, x, z, it);
          if (it.f && !res.ej[k].t) { res.ej[k].t = +t.toFixed(2); res.ej[k].sol = TR.solidos(T, it.f, t).map((s) => [s.k, Math.round(s.x), Math.round(s.y), s.r]); }
        }
      }
    };
    // lo quieto, una vez; lo que se mueve, en varios momentos
    const estat = juntar(false);
    const movFeats = [...new Set(movil.values())].filter((f) => TR.CHOCAN.has(f.t));
    const quietas = chocan.filter((f) => !movFeats.includes(f));
    revisar(estat, quietas, 0);
    const fondo = []; for (const f of quietas) for (const s of TR.solidos(T, f, 0)) fondo.push(s);
    const ciclo = 30;
    for (let i = 0; i < o.tiempos && movFeats.length; i++) {
      const t = 0.5 + (ciclo * i) / o.tiempos + 0.137 * i;
      updateMovers(t, t); RAIZ.updateMatrixWorld(true);
      const D = juntar(true);
      res.dbg = (res.dbg || 0) + D.lista.length;
      revisar(D, movFeats, t, fondo);
    }
    return res;
  },

  // mundo 2D -> pantalla (px CSS). Devuelve [x, y, visible]
  project(x, y, h) {
    pv.set(x, (h || 0) + hT(x, y), y).project(camera);
    return [(pv.x * 0.5 + 0.5) * cssW, (-pv.y * 0.5 + 0.5) * cssH, pv.z < 1];
  },

  // (para depurar: qué hay en ese punto de la pantalla)
  pick(px, py) {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((px / cssW) * 2 - 1, -(py / cssH) * 2 + 1), camera);
    return rc.intersectObjects(worldRoot ? [worldRoot] : [], true).slice(0, 4).map((h) => ({
      tipo: h.object.type, color: h.object.material && h.object.material.color ? '#' + h.object.material.color.getHexString() : null,
      y: Math.round(h.point.y * 10) / 10, x: Math.round(h.point.x), z: Math.round(h.point.z), hT: Math.round(hT(h.point.x, h.point.z) * 10) / 10,
      verts: h.object.geometry && h.object.geometry.attributes.position ? h.object.geometry.attributes.position.count : 0,
    }));
  },

  // px CSS por unidad de mundo cerca de ese punto
  scaleAt(x, y) {
    const a = this.project(x, y, 0), b = this.project(x, y, 120);
    return Math.abs(a[1] - b[1]) / 120;
  },
};

window.R3D = R3D;
window.dispatchEvent(new Event('r3d-ready'));
