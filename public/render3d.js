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
const SOMBRA = SOMBRA_CEL ? 2048 : 4096;     // (se calcula pocas veces: puede ser más fina)
const N_LUCES = 8;
let luces = [], faroles = [], lucesT = 0, nocheK = 0, lampFx = [], sombraExt = 0, sombraU = 0, sombraV = 0, sombraSucia = true;
// Sombra proyectada de lo que se mueve: una copia aplastada contra el piso en la
// dirección del sol. Las piezas que se superponen no se oscurecen dos veces
// (la segunda no pasa la prueba de profundidad: están en el mismo plano).
// (el esténcil marca lo ya sombreado: dos piezas, o dos autos, no suman oscuridad)
const SOMBRA_MAT = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
const _mS = new THREE.Matrix4();
function matSombra(h) {
  const a = SUN_DIR.x / SUN_DIR.y, b = SUN_DIR.z / SUN_DIR.y;
  return _mS.set(1, -a, 0, a * h, 0, 0, 0, h, 0, -b, 1, b * h, 0, 0, 0, 1);
}
function sombraDe(geom) {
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
  else if (k === 'circ') g = new THREE.CircleGeometry(a, b || 28).rotateX(-Math.PI / 2);
  else if (k === 'ring') g = new THREE.RingGeometry(a, b, c || 56).rotateX(-Math.PI / 2);
  else if (k === 'plane') g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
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

const lam = (o) => new THREE.MeshLambertMaterial(o);
const bas = (o) => new THREE.MeshBasicMaterial(o);
const mesh = (spec, mat) => new THREE.Mesh(geo(spec), mat);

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
  ice: [{ g: ['ico', 24, 0], c: 0xa9d8f2, y: 17, s: [1, 1.3, 1] }],
  snowman: [{ g: ['sph', 22, 10, 8], c: 0xfdfdff, y: 21 }, { g: ['sph', 14, 10, 8], c: 0xf0f6ff, y: 50 }],
  building: [{ g: ['box', 1, 1, 1], c: 0x120e22, y: 0.5, bld: 1 }, { g: ['box', 1.03, 0.07, 1.03], c: 0xff3fd2, y: 0.74, bld: 1, basic: 1 }],
  lamp: [{ g: ['cyl', 3, 4, 96, 6], c: 0x2a2440, y: 48 }, { g: ['sph', 10, 10, 8], c: 0xffe9a8, y: 100, basic: 1 }],
  palm: [{ g: ['cyl', 4, 6, 70, 6], c: 0x8a6a44, y: 35 }, { g: ['sph', 30, 10, 6], c: 0x3f9a4a, y: 72, s: [1.3, 0.35, 1.3] }, { g: ['sph', 12, 8, 6], c: 0x6b4a2a, y: 68 }],
};
const NEON = [0xff3fd2, 0x3ff0ff, 0xffe14d];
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
    for (const part of MODELS[type]) {
      const mat = part.basic ? bas({ color: 0xffffff }) : lam({ color: 0xffffff });
      const im = new THREE.InstancedMesh(geo(part.g), mat, items.length);
      items.forEach((d, i) => {
        const ps = part.s || [1, 1, 1];
        let y = part.y, s0 = d.s, s1 = d.s, s2 = d.s;
        if (part.bld) {
          const w = 90 * d.s + 44, h = 150 * d.s + 130;
          s0 = w; s1 = h; s2 = w; y = part.y * h;
        } else y *= d.s;
        q.setFromAxisAngle(UP, d.r);
        v.set(d.x, y, d.y);
        sc.set(s0 * ps[0], s1 * ps[1], s2 * ps[2]);
        mx.compose(v, q, sc);
        im.setMatrixAt(i, mx);
        if (part.bld && part.basic) col.set(NEON[d.c % 3]);
        else col.set(part.c).multiplyScalar(TINT[d.c % 3]);
        im.setColorAt(i, col);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      root.add(im);
    }
  }
  // los faroles: un charco de luz en el piso y un halo en la lamparita
  const lamps = byType.get('lamp');
  if (lamps) {
    const tex = glowTexture();
    const charcos = [], halos = [];
    for (const d of lamps) {
      faroles.push(d.x, d.y, d.s);
      charcos.push({ x: d.x, y: 2.2, z: d.y, sx: 190 * d.s, sy: 1, sz: 190 * d.s, c: 0xffc060 });
      halos.push({ x: d.x, y: 100 * d.s, z: d.y, sx: 17 * d.s, sy: 17 * d.s, sz: 17 * d.s, c: 0xffd890 });
    }
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: tex, opacity: 0.1 };
    const a = inst(['circ', 1, 24], charcos, true, add), b = inst(['sph', 1, 10, 8], halos, true, Object.assign({}, add, { map: null, opacity: 0.2 }));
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
  const mat = (basic ? bas : lam)(Object.assign({ color: 0xffffff }, extra || {}));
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
};
const GAP_STYLE = {
  canon: { bank: '#b07040', fill: '#6a4428', deep: '#8a6040', deck: '#8a5a30', deck2: '#7a4e28', post: '#5b3b1c', towers: true },
  fiordo: { agua: true, bank: '#eef6fb', fill: '#2b6390', deep: '#163f63', deck: '#7a5533', deck2: '#6a4a2b', post: '#4a3220', pilings: true },
  abismo: { bank: '#4a3028', fill: '#3a3440', deep: '#5c5868', deck: '#5b5f66', deck2: '#4b4f56', post: '#f2c230', towers: true },
  colgante: { agua: true, bank: '#a0683c', fill: '#3d8fd6', deep: '#2468a8', deck: '#8a5a30', deck2: '#7a4e28', post: '#5b3b1c', towers: true },
};
// Puentes comunes por donde la ruta cruza el cauce en otra parte de la vuelta
const DECK = { valle: '#a19a8c', duna: '#b39d80', hielo: '#a9b4bf', neon: '#3b3550', hardcore: '#4a4448', lago: '#a9b4bf' };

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
const LIQ_T = { value: 0 };
function liquido(mat, tipo) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = LIQ_T;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWp;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xz;');
    const ondas = tipo === 'lava'
      ? [
        'float n1 = sin(vWp.x * 0.021 + uT * 0.9) * sin(vWp.y * 0.018 - uT * 0.7);',
        'float n2 = sin((vWp.x - vWp.y) * 0.047 + uT * 1.6) * 0.5 + sin(vWp.x * 0.09 - uT * 2.1) * 0.25;',
        'float v = n1 + n2;',
        'diffuseColor.rgb *= 0.75 + 0.35 * v;',
        'diffuseColor.rgb += vec3(1.0, 0.75, 0.3) * smoothstep(0.8, 1.4, v) * 0.6;',
      ]
      : [
        'float n1 = sin(vWp.x * 0.031 + uT * 1.4) * sin(vWp.y * 0.027 - uT * 1.1);',
        'float n2 = sin((vWp.x + vWp.y) * 0.013 + uT * 0.7);',
        'float v = n1 * 0.6 + n2 * 0.4;',
        'diffuseColor.rgb *= 0.9 + 0.14 * v;',
        'float brillo = smoothstep(0.86, 1.0, sin(vWp.x * 0.08 + uT * 2.3) * sin(vWp.y * 0.071 - uT * 1.9) * 0.6 + v * 0.5);',
        'diffuseColor.rgb += vec3(0.9, 0.95, 1.0) * brillo * 0.35;',
      ];
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWp;\nuniform float uT;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + ondas.join('\n'));
  };
  mat.customProgramCacheKey = () => 'liq-' + tipo;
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
    S.quad(tp(T, sa, a, Y_FILL), tp(T, sa, a, ha), tp(T, sb, a, hb), tp(T, sb, a, Y_FILL), st.side);
    S.quad(tp(T, sa, b, Y_FILL), tp(T, sa, b, ha), tp(T, sb, b, hb), tp(T, sb, b, Y_FILL), st.side);
  }
  // la cara cortada que da al cauce
  const sEnd = up ? s0 + len : s0;
  S.quad(tp(T, sEnd, a, Y_FILL), tp(T, sEnd, b, Y_FILL), tp(T, sEnd, b, RAMP_H), tp(T, sEnd, a, RAMP_H), st.side);
}

function buildJump(T, f, root, th) {
  const st = JUMP_STYLE[f.k] || JUMP_STYLE.rio;
  const rnd = rng(Math.round(f.s0));
  bandGroup(f.band, st, root);
  // el tramo exacto que falta de pista, del mismo color que el cauce
  root.add(ribbon(T, -(WALL + 10), WALL + 10, Y_FILL, st.fill, (i) => spanAt(T, T.cum[i], f) >= 0));
  const S = Solid();
  const tramos = f.ramps.map((r) => [Math.max(-(ROAD + 8), r.lat - r.hw), Math.min(ROAD + 8, r.lat + r.hw)]);
  for (const [a, b] of tramos) rampSolid(T, f.ramp.s0, f.ramp.len, true, st, S, a, b);
  if (f.pad) {
    // salto en diagonal: del otro lado sólo hay piso donde está el aterrizaje;
    // al costado sigue el agua. Una flecha pintada antes de la rampa lo avisa.
    const pa = Math.max(-(ROAD + 8), f.pad.lat - f.pad.hw), pb = Math.min(ROAD + 8, f.pad.lat + f.pad.hw);
    rampSolid(T, f.land.s0, f.land.len, false, st, S, pa, pb);
    const enPad = (i) => spanAt(T, T.cum[i], f.pad) >= 0;
    root.add(ribbonFn(T, () => -(WALL + 10), () => pa, Y_FILL, st.fill, enPad));
    root.add(ribbonFn(T, () => pb, () => WALL + 10, Y_FILL, st.fill, enPad));
    root.add(ribbonFn(T, () => pa, () => pb, 1.0, th.road, enPad));
    for (const lat of [pa, pb]) root.add(ribbonFn(T, () => lat - 4, () => lat + 4, 1.6, '#f2c230', enPad));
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
  if (st.floes) {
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
    const ra = useful * 0.42, rb = B * 0.42;
    const oasis = f.k === 'oasis';
    root.add(inst(['cyl', 1, 1, 1, 28], [atI(T, mid, 0, 5, { sx: ra + 14, sy: 10, sz: rb + 14, c: oasis ? 0xe2c48a : 0xb8b0a0 })]));
    root.add(inst(['cyl', 1, 1, 1, 28], [atI(T, mid, 0, 10.5, { sx: ra, sy: 1, sz: rb, c: oasis ? 0x3f9fd0 : 0x5ab0e8 })], true));
    if (!oasis) {
      root.add(inst(['cyl', 1, 1, 1, 10], [
        atI(T, mid, 0, 22, { sx: 14, sy: 24, sz: 14, c: 0xd8d0c0 }),        // la columna
        atI(T, mid, 0, 36, { sx: 26, sy: 4, sz: 26, c: 0xd8d0c0 }),         // el plato de arriba
      ]));
      root.add(inst(['sph', 1, 10, 8], [atI(T, mid, 0, 44, { sx: 9, sy: 12, sz: 9, c: 0xc9a227 })]));   // la estatua
    }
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
      decor.push({ x: p.x, y: p.y, type: half > 40 ? 'pine' : 'ice', s: 0.45 + 0.45 * smooth01((half - 20) / 40), r: rnd() * TAU, c: Math.floor(rnd() * 3) });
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
  const rock = th.night ? '#3a3448' : (th.ground === '#2e2024' ? '#3d2c28' : '#9a5a36');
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

function buildBlocks(T, blocks, root, th) {
  const boxes = [], glow = [], cyls = [], dods = [], icos = [], cones = [], signs = [];
  for (const f of blocks) {
    const rnd = rng(Math.round(f.s0) + 3);
    const la = Math.max(f.la, -WALL), lb = Math.min(f.lb, WALL);
    const w = lb - la, cl = (la + lb) / 2, s = f.s0 + f.len / 2;
    if (f.k === 'troncos') {
      // troncos apilados de la tala, cruzados en la calle
      cyls.push(at(T, s, cl, 15, { sx: 15, sy: w, sz: 15, rx: Math.PI / 2, c: 0x6b4423 }));
      cyls.push(at(T, s + 4, cl + 20 * f.side, 36, { sx: 12, sy: w * 0.7, sz: 12, rx: Math.PI / 2, c: 0x7d5230 }));
      cyls.push(at(T, s, -f.side * (WALL + 30), 9, { sx: 18, sy: 18, sz: 18, c: 0x5a3a1e }));   // el tocón
    } else if (f.k === 'rocas') {
      // un derrumbe de la ladera
      for (let k = 0; k < 6; k++) {
        const r = 22 + rnd() * 16, lat = la + (w * (k + 0.5)) / 6;
        dods.push(at(T, s + (rnd() - 0.5) * 30, lat, r * 0.6, { sx: r, sy: r * 0.85, sz: r, ry: rnd() * TAU, c: rnd() < 0.5 ? 0x9a5a36 : 0x84502f }));
      }
    } else if (f.k === 'cabina') {
      // cabina del peaje: hormigón con techo de neón y ventanita (las de los bordes, muro)
      const borde = f.la < -1e3 || f.lb > 1e3;
      boxes.push(at(T, s, cl, borde ? 30 : 26, { sx: f.len, sy: borde ? 60 : 52, sz: Math.max(14, w), c: borde ? 0x2a2440 : 0x3a3448 }));
      if (!borde) {
        glow.push(at(T, s, cl, 55, { sx: f.len + 10, sy: 5, sz: Math.max(14, w) + 8, c: 0x3ff0ff }));   // el techito
        glow.push(at(T, s - f.len / 2 - 1, cl, 34, { sx: 2, sy: 12, sz: Math.max(10, w - 4), c: 0xffe9a8 }));
      }
    } else if (f.k === 'contenedores') {
      // contenedores que se cayeron de la grúa
      const cols = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a];
      const L1 = Math.min(170, w - 20);
      boxes.push(at(T, s, lb - L1 / 2 - 6 + (f.side > 0 ? w - L1 - 12 : 0), 18, { sx: f.len, sy: 36, sz: L1, c: cols[Math.floor(rnd() * 4)] }));
      boxes.push(at(T, s, f.side > 0 ? lb - (w - L1) / 2 + 6 : la + (w - L1) / 2 - 6, 14, { sx: f.len * 0.8, sy: 28, sz: Math.max(30, w - L1 - 20), c: cols[Math.floor(rnd() * 4)] }));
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
        boxes.push(at(T, s, lat, 12, { sx: f.len, sy: 24, sz: w / n - 6, ry: at(T, s, 0, 0).ry + (rnd() - 0.5) * 0.3, c: cols[k % 4] }));
        if (rnd() < 0.6) boxes.push(at(T, s, lat, 33, { sx: f.len * 0.8, sy: 18, sz: w / n - 14, ry: at(T, s, 0, 0).ry + (rnd() - 0.5) * 0.5, c: cols[(k + 1) % 4] }));
      }
      for (let k = 0; k < 3; k++) cyls.push(at(T, s - f.len / 2 - 10, la + rnd() * w, 4, { sx: 12, sy: 8, sz: 12, c: 0x1a1a1c }));
    } else {
      // bloques de hielo que se desprendieron
      for (let k = 0; k < 4; k++) {
        const r = 26 + rnd() * 10, lat = la + (w * (k + 0.5)) / 4;
        icos.push(at(T, s, lat, r * 0.7, { sx: r, sy: r * 1.1, sz: r, ry: rnd() * TAU, c: rnd() < 0.5 ? 0xa9d8f2 : 0xc8e8fa }));
      }
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  root.add(inst(['box', 1, 1, 1], glow, true));
  root.add(inst(['cyl', 1, 1, 1, 10], cyls));
  root.add(inst(['dod', 1], dods));
  root.add(inst(['ico', 1, 0], icos, false, { transparent: true, opacity: 0.88 }));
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
    road: { valle: '#8a6a44', duna: '#c08850', hielo: '#e4ecf1', lago: '#e4ecf1', neon: '#3a3046', hardcore: '#5a3e30' },
    rut: { valle: '#6e5234', duna: '#a5713e', hielo: '#c9d7e0', lago: '#c9d7e0', neon: '#2c2436', hardcore: '#463024' },
  },
  pueblo: {
    road: { valle: ['#8d8478', '#7f776c'], duna: ['#c9a77a', '#b8966a'], hielo: ['#9aa3ab', '#8c959d'], lago: ['#9aa3ab', '#8c959d'], neon: ['#2c2638', '#252031'], hardcore: ['#4a4040', '#3f3636'] },
    walk: { neon: '#3a3448', hardcore: '#5a5050', duna: '#e2cfa8' },
    houses: {
      valle: [0xe8d8b0, 0xd98c5f, 0xf2efe6, 0xa8c8d8], duna: [0xd9b07a, 0xc98a5a, 0xe8c890],
      hielo: [0xc84a3a, 0x3a6aa8, 0xe8c040, 0xf2f2f2], lago: [0xc84a3a, 0x3a6aa8, 0xe8c040, 0xf2f2f2],
      neon: [0x1d1834, 0x241e40], hardcore: [0x5a4a44, 0x4a3a36],
    },
    roof: { valle: 0x8a3a2a, hielo: 0xe9eef3, lago: 0xe9eef3, hardcore: 0x2a2224 },   // sin techo a dos aguas: terraza
  },
  fabrica: { floor: { hardcore: '#5a5254', neon: '#34303e' }, def: '#7d8088' },
  tunel: { floor: '#2e2f36', wall: 0x6a6d75 },
  // la cornisa: lo que hay abajo del precipicio en cada lugar
  cornisa: {
    abismo: { valle: '#33503a', duna: '#6a4428', hielo: '#4a6a84', lago: '#4a6a84', neon: '#2a2440', hardcore: '#ff5a1a' },
    roca: { valle: '#6e6a5e', duna: '#a4653a', hielo: '#9fb1bf', lago: '#9fb1bf', neon: '#2a2440', hardcore: '#3a2a2a' },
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
  const piso = (color, h) => root.add(ribbonFn(T, (i) => -wlL(i) - 12, (i) => wlR(i) + 12, h, color, inSpan));
  const calle = (color, h, onAt) => root.add(ribbonFn(T, (i) => -rdL(i), (i) => rdR(i), h, color, onAt || inSpan));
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
  if (f.k === 'pueblo' || f.k === 'plaza') borde(14, 7, tk === 'neon' ? [0x3a3548, 0x443e54] : [0xb8ae9c, 0xa89e8c], 5);
  else if (f.k === 'fabrica' || (f.k === 'explanada' && tk !== 'lago' && tk !== 'duna' && !(tk === 'hardcore' && T.terreno))) borde(20, 12, [0x9a9aa2, 0xe0b028], 7);

  if (f.k === 'tierra') {
    const L = ZONE_LOOK.tierra;
    piso(th.runoff, 0.7);
    calle(L.road[tk] || L.road.valle, 1.2);
    for (const c of [-48, 48]) root.add(ribbonFn(T, (i) => c - 7 * kk(i), (i) => c + 7 * kk(i), 1.35, L.rut[tk] || L.rut.valle, inSpan));
    // alambrado de madera
    const wood = tk === 'neon' ? 0x4a3a5a : 0x8a6a44;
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
  if (f.k === 'pueblo' || f.k === 'fabrica' || f.k === 'costa' || f.k === 'plaza' || f.k === 'explanada' || f.k === 'cornisa') {
    for (const sg of [-1, 1]) {
      const hasta = f.taper * ((f.k === 'costa' && sg === f.side) || f.k === 'cornisa' ? 0.5 : 0.8);
      for (const [a, b] of [[0, hasta], [f.len - hasta, f.len]]) {
        rail(T, f.s0 + a, f.s0 + b, (s) => sg * (W(s - f.s0, sg) + 8), T.terreno ? 26 : 40, 14, T.terreno ? [0x8a8478, 0x7c766a] : [th.wallA, th.wallB], boxes, 22);
      }
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  root.add(inst(['box', 1, 1, 1], glow, true));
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
  const boxes = [], cyls = [], dods = [], icos = [], decor = [];
  const cont = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd09a2a, 0x8a8f98];
  for (const f of posts) {
    const rnd = rng(Math.round(f.s) + 11), r = f.r;
    if (f.k === 'pila') {
      // pila de contenedores: entra en el círculo con el que choca
      const ry = rnd() * TAU, pisos = 2 + Math.floor(rnd() * 2);
      for (let k = 0; k < pisos; k++) boxes.push({ x: f.x, y: 15 + k * 30, z: f.y, ry: ry + (rnd() - 0.5) * 0.3, sx: r * 1.85, sy: 28, sz: r * 0.95, c: cont[Math.floor(rnd() * cont.length)] });
    } else if (f.k === 'bolardo' || f.k === 'farol') {
      cyls.push({ x: f.x, y: 14, z: f.y, sx: r, sy: 28, sz: r, c: 0xf2c230 });
    } else if (f.k === 'roca') {
      dods.push({ x: f.x, y: r * 0.55, z: f.y, ry: rnd() * TAU, sx: r * 1.05, sy: r * 0.8, sz: r * 1.05, c: 0x8a6a52 });
    } else if (f.k === 'hielo') {
      icos.push({ x: f.x, y: r * 0.6, z: f.y, ry: rnd() * TAU, rx: rnd() * 0.4, sx: r * 1.05, sy: r * 1.25, sz: r * 1.05, c: 0xa9d8f2 });
    } else {
      decor.push({ x: f.x, y: f.y, type: f.k === 'palmera' ? 'palm' : 'tree', s: r / 26, r: rnd() * TAU, c: 0 });
    }
  }
  root.add(inst(['box', 1, 1, 1], boxes));
  root.add(inst(['cyl', 1, 1, 1, 12], cyls));
  root.add(inst(['dod', 1], dods));
  root.add(inst(['ico', 1, 0], icos, false, { transparent: true, opacity: 0.9 }));
  if (decor.length) buildDecor(decor, root);
}

// Cuánto pesa algún lugar en cada muestra (0 ruta común, 1 adentro del lugar)
function zoneWeights(T) {
  const k = new Float32Array(T.N), en = new Uint8Array(T.N);
  for (const f of T.feats || []) {
    if (f.t !== 'zone') continue;
    for (let i = 0; i < T.N; i++) {
      const d = spanAt(T, T.cum[i], f);
      if (d < 0) continue;
      en[i] = 1;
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
      else if (spanAt(T, T.cum[i], propio) < 0 && bandHit(f.band, T.xs[i], T.ys[i], WALL * 0.5)) deck[i] = 1;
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
const ROCA = { hielo: '#8f9aa6', hardcore: '#3a2a26', duna: '#a4653a', valle: '#7c7466', lago: '#8f9aa6', neon: '#2a2440' };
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
      if (enPuente[i] && dm < WALL + 60) h = Math.min(h, a - (enPuente[i] === 2 ? 110 : 14));    // (que el suelo no asome por el tablero)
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
  return m;
}
// Apoya en el terreno todo lo que ya está armado: las cintas y sólidos (que
// tienen las coordenadas del mundo en los vértices) vértice por vértice, las
// copias una por una y las piezas sueltas por su posición.
const _m4 = new THREE.Matrix4();
function applyTerrain(root) {
  const vis = (o) => {
    if (o.userData.fijo) return;
    if (o.isInstancedMesh) {
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, _m4);
        const e = _m4.elements;
        e[13] += hT(e[12], e[14]);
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
  neon: { road: '#2c2d38', edge: '#c9c9d4', line: '#e0b028', vereda: '#3b3648', cordon: '#6d6880' },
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
  for (const f of T.feats || []) {
    if (f.t !== 'narrow' && f.t !== 'bridge' && f.t !== 'fork' && f.t !== 'water' && f.t !== 'viaducto' && f.t !== 'levadizo') continue;
    for (let i = 0; i < N; i++) if (spanAt(T, T.cum[i], { s0: f.s0 - 120, len: f.len + 240 }) >= 0) prohib[i] = 1;
  }
  const segDe = (s) => pointAt(T, s).seg;
  const vale = (sA, sB) => { for (let s = sA - 60; s <= sB + 60; s += 20) if (prohib[segDe(s)]) return false; return true; };

  // ---- la calle de cada bioma (sin cordones de autódromo)
  const hay = (i) => !gap[i] && Z.k[i] < 0.5, ruta = (i) => !gap[i] && Z.k[i] < 0.15;
  for (const key of T.biomeKeys || [T.themeKey]) {
    const C = CAMINO[key] || CAMINO.valle;
    const de = (fn) => (i) => keyOf(i) === key && fn(i);
    root.add(ribbon(T, -(ROAD + CURB), ROAD + CURB, 1.0, C.road, de(hay)));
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
        tramo(s, s2, lat, 5, 10, 14, 0x4a4558, boxes);
        // con un tubo de neón arriba: celeste de un lado, fucsia del otro
        tramo(s, s2, lat, 10.6, 2, 5, sg > 0 ? 0x3ff0ff : 0xff3fd2, glow);
      } else if (key === 'valle') {
        // alambrado: postes y dos hilos de madera
        boxes.push({ x: P(s, lat).x, y: 14, z: P(s, lat).z, sx: 7, sy: 28, sz: 7, c: 0x7a5a3a });
        tramo(s, s2, lat, 10, 3, 3, 0x8a6a44, boxes);
        tramo(s, s2, lat, 21, 3, 3, 0x8a6a44, boxes);
      } else if (key === 'duna') {
        // pirca: piedras apiladas
        const r = 14 + rnd() * 10, p = P(s + rnd() * 20, lat);
        dods.push({ x: p.x, y: r * 0.5, z: p.z, ry: rnd() * TAU, sx: r * 1.3, sy: r * 0.9, sz: r, c: rnd() < 0.5 ? 0xa4784e : 0x8e653f });
      } else {
        // terraplén de nieve, con un poste naranja cada tanto
        const p = P(s, lat);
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
          const c = [0x1d1834, 0x241e40, 0x2a2238, 0x1a1a2a][Math.floor(rnd() * 4)];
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
  root.add(inst(['box', 1, 1, 1], glow.filter((o) => !o.cyl), true));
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
    totalEmissiveRadiance += marco * (prendida * luz * ${noche ? '0.95' : '0.35'} + (1.0 - prendida) * vec3(0.03, 0.04, 0.07));
    diffuseColor.rgb *= 1.0 - marco * 0.45;
  }`);
  };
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
    for (const f of T.feats || []) {
      if (f.t !== 'bridge' && f.t !== 'viaducto') continue;
      // el tablero visto de costado: un cajón de hormigón debajo de la calle
      const ancho = f.t === 'viaducto' ? WALL - 4 : f.w;
      for (let d = 30; d < f.len - 29; d += 30) {
        const s = f.s0 + d, p = pointAt(T, s), top = hT(p.x, p.y);
        piezas.push(at(T, s, 0, top - 22, { sx: 32, sy: 26, sz: ancho * 2, c: 0x8e8a82 }));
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
        for (const b of lista) { b.y += hT(b.x, b.z); piezas.push(b); }
      }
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
      for (let k = 0; k < f.pts.length - 1; k++) {
        const [ax, ay, az] = f.pts[k], [bx, by, bz] = f.pts[k + 1], L = Math.hypot(bx - ax, by - ay), n = Math.ceil(L / 60);
        const ar = f.rio || f.w * 0.17;      // (el ancho del agua: el cañón puede ser mucho más ancho que el río)
        const ux = (bx - ax) / L, uy = (by - ay) / L, wx = -uy * ar, wy = ux * ar;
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
          pushQuad(pos, idx, 0, [x0 - wx, y0 - wy, h0], [x0 + wx, y0 + wy, h0], [x1 + wx, y1 + wy, h1], [x1 - wx, y1 - wy, h1]);
        }
      }
      if (pos.length) { const m = new THREE.Mesh(flatGeometry(pos, idx), lam({ color: 0x3a86c8 })); m.userData.fijo = true; liquido(m.material, 'agua'); root.add(m); }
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
      autos.forEach((a, k) => cuerpo.setColorAt(k, new THREE.Color(a.c)));
      root.add(cuerpo, faros, cola);
      vivos.push((t) => {
        autos.forEach((a, k) => {
          const L = a.tr.d1 - a.tr.d0, d = a.tr.d0 + ((((a.u * L + t * a.v * a.dir) % L) + L) % L);
          const off = a.dir * 22;
          const x = a.tr.eje ? d : a.tr.c + off, z = a.tr.eje ? a.tr.c + off : d;
          const ry = a.tr.eje ? (a.dir > 0 ? 0 : Math.PI) : (a.dir > 0 ? -Math.PI / 2 : Math.PI / 2);
          const fx = Math.cos(ry), fz = -Math.sin(ry), y = hT(x, z);
          ponerInst(cuerpo, k, x, y + 9, z, ry, 34, 13, 17);
          ponerInst(faros, k, x + fx * 17.5, y + 9, z + fz * 17.5, ry, 1.5, 4, 14);
          ponerInst(cola, k, x - fx * 17.5, y + 9, z - fz * 17.5, ry, 1.5, 4, 14);
        });
        cuerpo.instanceMatrix.needsUpdate = faros.instanceMatrix.needsUpdate = cola.instanceMatrix.needsUpdate = true;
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
    root.add(stripBoxes(T, [-(WALL + 8), WALL + 8], 3, 2, 58, 16, 29, [tb.wallA, tb.wallB], !!tb.night, (i) => sinMuro(i) || !nada(i) || puenteAbierto(T, i) || puenteAbierto(T, (i + 2) % T.N)));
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
  root.add(new THREE.Mesh(flatGeometry(pos, idx, col), lam({ vertexColors: true })));

  if (T.feats && T.feats.length) buildHazards(T, root, th);
  trackRefs = { movers: buildMovers(T, root, th) };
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
  }
  return root;
}

// Lo que cambia en la cancha mientras se juega (plataforma, piso pintado)
let gameRefs = {};
// Lo que se mueve en las pistas (tren, pistones, barreras, rocas, autoelevadores, hielo)
let trackRefs = { movers: [] };

function buildMovers(T, root, th) {
  const TR = window.Tracks, list = [];
  for (const f of T.feats || []) {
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
      const riel = lam({ color: 0x6a6a72 }), dur = lam({ color: 0x5a3a22 });
      for (const off of [-22, 22]) {
        const m = mesh(['box', f.ancho * 2 + 400, 4, 5], riel);
        m.position.set(p.x + p.ux * off, 4, p.y + p.uy * off); m.rotation.y = ry; root.add(m);
      }
      const durm = [];
      for (let a = -f.ancho - 200; a <= f.ancho + 200; a += 40) durm.push({ x: p.x + p.nx * a, y: 1.5, z: p.y + p.ny * a, ry, sx: 12, sy: 3, sz: 70, c: 0x5a3a22 });
      root.add(inst(['box', 1, 1, 1], durm));
      const tren = new THREE.Group();
      const colores = [0xc0392b, 0x2a5a8a, 0x2a5a8a, 0x3f8f4a, 0x2a5a8a];
      for (let k = 0; k < 5; k++) {
        const vag = mesh(['box', 190, k === 0 ? 70 : 60, 62], lam({ color: colores[k] }));
        vag.position.set(-f.largo / 2 + 100 + k * 200, k === 0 ? 35 : 30, 0);
        tren.add(vag);
        const techo = mesh(['box', 190, 6, 66], lam({ color: 0x2a2a30 }));
        techo.position.set(vag.position.x, k === 0 ? 73 : 63, 0); tren.add(techo);
      }
      const chim = mesh(['cyl', 10, 12, 30, 8], lam({ color: 0x1a1a1e }));
      chim.position.set(-f.largo / 2 + 60, 85, 0); tren.add(chim);
      tren.rotation.y = ry;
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
      const la = Math.max(f.la, -WALL), lb = Math.min(f.lb, WALL), s = f.s0 + f.len / 2;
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
      const o = mesh(nieve ? ['sph', f.r, 12, 8] : ['dod', f.r], lam({ color: nieve ? 0xf4f8fb : kb === 'valle' ? 0x7c7466 : 0x8a5a36 }));
      root.add(o);
      list.push({ f, kind: 'roca', o, p: pointAt(T, f.s) });
    } else if (f.t === 'grua') {
      const o = new THREE.Group();
      const cuerpo = mesh(['box', 60, 26, 44], lam({ color: 0xf2c230 })); cuerpo.position.y = 18;
      const cabina = mesh(['box', 26, 22, 36], lam({ color: 0x2a2a30 })); cabina.position.set(-8, 42, 0);
      const mastil = mesh(['box', 6, 70, 34], lam({ color: 0x3a3a40 })); mastil.position.set(34, 35, 0);
      const carga = mesh(['box', 40, 26, 50], lam({ color: 0xb5452f })); carga.position.set(56, 22, 0);
      o.add(cuerpo, cabina, mastil, carga);
      root.add(o);
      list.push({ f, kind: 'grua', o, p: pointAt(T, f.s) });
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
  return list;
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
      m.tren.position.set(m.p.x + m.p.nx * tr.x, hT(m.p.x + m.p.nx * tr.x, m.p.y + m.p.ny * tr.x), m.p.y + m.p.ny * tr.x);
      // barreras: bajan cuando viene el tren; luces que titilan
      const baja = tr.warn ? 1 : 0;
      for (const b of m.barreras) b.rotation.z += ((baja ? 0 : 1.35) - b.rotation.z) * 0.15;
      for (const l of m.luces) l.material.color.set(tr.warn && Math.floor(time * 4) % 2 === 0 ? 0xff2a2a : 0x441010);
    } else if (m.kind === 'piston') {
      const h = 4 + TR.pistonAt(f, t) * 44;
      m.cuerpo.scale.y = h; m.cuerpo.position.y = h / 2;
      m.tapa.position.y = h + 3;
    } else if (m.kind === 'barrera') {
      const k = TR.barreraAt(f, t);
      m.palo.rotation.x = (1 - k) * -1.35;           // levantada cuando está abierta
      m.luz.material.color.set(k > 0.5 ? 0xff2a2a : 0x30ff60);
    } else if (m.kind === 'roca') {
      const rc = TR.rocaAt(f, t);
      m.o.visible = rc.active;
      m.o.position.set(m.p.x + m.p.nx * rc.lat, f.r * 0.85 + hT(m.p.x + m.p.nx * rc.lat, m.p.y + m.p.ny * rc.lat), m.p.y + m.p.ny * rc.lat);
      m.o.rotation.set(rc.lat / f.r, 0, rc.lat / (f.r * 1.7));
    } else if (m.kind === 'grua') {
      const gr = TR.gruaAt(f, t);
      m.o.position.set(m.p.x + m.p.nx * gr.lat, hT(m.p.x + m.p.nx * gr.lat, m.p.y + m.p.ny * gr.lat), m.p.y + m.p.ny * gr.lat);
      // mira para donde va (de costado a la calle)
      m.o.rotation.y = -Math.atan2(m.p.ny * Math.sign(gr.v || 1), m.p.nx * Math.sign(gr.v || 1));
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
function themeLook(th) {
  const nt = !!th.night, g = new THREE.Color(th.ground);
  return {
    night: nt, fog: nt ? new THREE.Color(0x0b0916) : g.clone().lerp(new THREE.Color(0xffffff), 0.3),
    hc: new THREE.Color(nt ? 0x8899dd : 0xcfdcff), hg: nt ? new THREE.Color(0x14112a) : g.clone().multiplyScalar(0.55),
    hi: nt ? 0.6 : 1.15, si: nt ? 0.45 : 3.0, sc: new THREE.Color(nt ? 0x9fb0ff : 0xffe6c4),
  };
}
function biomeAtmos(x, z) {
  const T = TER.T;
  if (!T.biome) return;
  const i = nearT(x, z);
  if (i < 0) return;
  const key = T.biomeKeys[T.biome[i]];
  if (key !== atmos.key) { atmos.key = key; atmos.look = themeLook(window.Tracks.THEMES[key]); }
  const L = atmos.look, k = 0.025;
  fogC.lerp(L.fog, k); scene.fog.color.copy(fogC); renderer.setClearColor(fogC);
  hemi.color.lerp(L.hc, k); hemi.groundColor.lerp(L.hg, k); sun.color.lerp(L.sc, k);
  hemi.intensity += (L.hi - hemi.intensity) * k; sun.intensity += (L.si - sun.intensity) * k;
  night = L.night;
}
function applyTheme(th) {
  night = !!th.night;
  const g = new THREE.Color(th.ground);
  if (night) fogC.set(0x0b0916); else fogC.copy(g).lerp(new THREE.Color(0xffffff), 0.3);
  scene.fog.color.copy(fogC);
  renderer.setClearColor(fogC);
  hemi.color.set(night ? 0x8899dd : 0xcfdcff);
  hemi.groundColor.set(night ? 0x14112a : g.multiplyScalar(0.55).getHex());
  hemi.intensity = night ? 0.6 : 1.15;
  sun.intensity = night ? 0.45 : 3.0;
  sun.color.set(night ? 0x9fb0ff : 0xffe6c4);
  nocheK = night ? 1 : 0;
}

// ------------------------------------------------------------------ objetos dinámicos
let dyn, carsGroup, zoneGroup, safeRing, skidMesh, skidGeo;
let pFire, pSmoke, crateTex;
const carObjs = new Map();
const pools = {};

function Pool(factory) {
  const items = [];
  let used = 0;
  return {
    get() {
      if (used >= items.length) { const o = factory(); items.push(o); dyn.add(o); }
      const o = items[used++];
      o.visible = true;
      return o;
    },
    begin() { used = 0; },
    end() { for (let i = used; i < items.length; i++) items[i].visible = false; },
    // los que se usaron en este cuadro, apoyados en el terreno
    alTerreno() { for (let i = 0; i < used; i++) { const o = items[i]; o.position.y += hT(o.position.x, o.position.z); } },
  };
}

function makeCar() {
  const g = new THREE.Group();
  // pintura con brillo (refleja el cielo y el sol), plásticos y gomas mate
  const body = pintura({ color: 0xffffff, roughness: 0.28, metalness: 0.25 });
  const dark = pintura({ color: 0x24262c, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.5 });
  const u = {};
  u.shadow = mesh(['circ', 28], bas({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false }));
  u.haz = new THREE.Mesh(new THREE.PlaneGeometry(190, 110).rotateX(-Math.PI / 2), bas({ map: hazTexture(), color: 0xfff1c0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  u.haz.position.set(24 + 95, 1.6, 0);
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
  // espejos
  for (const z of [-11.5, 11.5]) { const e = mesh(['box', 3, 2.5, 3.5], body); e.position.set(6, 19, z); g.add(e); }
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
    const ll = mesh(['cyl', 4.6, 4.6, 8, 10], metal);
    ll.rotation.x = Math.PI / 2;
    w.add(m, ll);
    w.position.set(x, 7.8, z);
    g.add(w);
    u.wheels.push(w);
    const arco = mesh(['rbox', 19, 3, 4, 1.5], dark); arco.position.set(x, 15.2, z * 1.02); g.add(arco);
  }
  // faros (de noche brillan) y luces de freno
  u.head = bas({ color: 0xfff6c4 });
  u.brakeMat = bas({ color: 0x5a1010 });
  for (const z of [8.5, -8.5]) {
    const h = mesh(['rbox', 2.5, 3.5, 6.5, 1], u.head);
    h.position.set(25.3, 13.8, z);
    g.add(h);
    const b = mesh(['rbox', 2.5, 3, 7, 1], u.brakeMat);
    b.position.set(-25.6, 14, z);
    g.add(b);
  }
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

function updateCar(g, c, time, isMe) {
  const u = g.userData;
  const alto = c.z || 0;
  const cae = !!(c.f & F.FALL);
  if (!cae) u.piso = hT(c.x, c.y);
  else if (u.piso == null) u.piso = 0;
  g.position.set(c.x, alto + u.piso, c.y);
  if (cae !== !!u.cae) {
    // cayendo al precipicio: se dibuja encima del piso (si no, el piso lo taparía
    // apenas baja) y la perspectiva lo achica y lo lleva hacia el fondo
    u.cae = cae;
    g.traverse((o) => {
      if (!o.isMesh || o.userData.esSombra) return;
      o.material.depthTest = !cae;
      o.renderOrder = cae ? 3 : 0;
    });
  }
  u.oscuro = cae ? clamp(1 + alto / 500, 0.25, 1) : 1;   // más abajo, más oscuro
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
  if (u.haz.visible) { u.haz.material.opacity = 0.42 * nocheK; u.haz.position.y = 1.6 - vuelo; }
  g.rotation.y = -c.a;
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
  u.bumper.visible = !!(c.f & F.BUMPER);
  if (u.bumper.visible) { const k = 1 + 0.18 * Math.abs(Math.sin(time * 9)); u.bumper.scale.set(k * 1.15, k * 0.8, k * 1.15); }
  u.warn.visible = !!(c.f & F.WARN);
  if (u.warn.visible) u.warn.material.opacity = 0.45 + 0.45 * Math.sin(time * 18);
  u.spin.visible = !!(c.f & F.SPIN);
  if (u.spin.visible) u.spin.rotation.y = time * 6;
  u.mine.visible = isMe;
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
  if (isMe) {
    const k = 1 + Math.sin(time * 5) * 0.05;
    u.mine.scale.set(k, 1, k);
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
    u.sombraP.matrixWorld.multiplyMatrices(matSombra(u.sombraH), g.matrixWorld);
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
  const glow = mesh(['circ', 34], bas({ color: 0xffc828, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.position.y = 1.2;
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
  const glow = mesh(['circ', 32], bas({ color: 0x9a5cf6, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.position.y = 1.2;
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
  const led = mesh(['sph', 5, 10, 7], bas({ color: 0xff3030 }));
  led.position.y = 24;
  g.add(ball, led);
  g.userData = { led };
  return g;
}

function makeOil() {
  const m = mesh(['circ', 1, 20], bas({ color: 0x0d0d10, transparent: true, opacity: 0.9, depthWrite: false }));
  m.position.y = 0.8;
  return m;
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
  g.position.y = 14;
  g.userData = { fire };
  return g;
}

// La barrera: una fila de vallas de obra naranjas y blancas, cruzada a la calle
function makeBarrier() {
  const g = new THREE.Group();
  const n = 5, L = 144 / n;         // (largo = 2 × hl de la simulación)
  for (let k = 0; k < n; k++) {
    const m = mesh(['box', L - 3, 26, 24], bas({ color: k % 2 ? 0xf5f5f5 : 0xf2701a }));
    m.position.set(-72 + L * (k + 0.5), 13, 0);
    g.add(m);
  }
  const luz = mesh(['sph', 5, 8, 6], bas({ color: 0xffd23f }));
  luz.position.set(0, 30, 0);
  g.add(luz);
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

// La bomba de lava: un anillo en el piso que avisa y la bola de fuego que cae
function makeBomb() {
  const g = new THREE.Group();
  const aviso = mesh(['ring', 0.82, 1, 40], bas({ color: 0xff3a1a, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
  aviso.position.y = 3;
  const fondo = mesh(['circ', 1, 32], bas({ color: 0xff5a1a, transparent: true, opacity: 0.18, depthWrite: false }));
  fondo.position.y = 2.6;
  const bola = mesh(['sph', 16, 12, 9], bas({ color: 0xff8a2a }));
  g.add(aviso, fondo, bola);
  g.userData = { aviso, fondo, bola };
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
    aro: Pool(() => mesh(['ring', 0.8, 1, 64], bas(add({ color: 0xffd9a0, side: THREE.DoubleSide })))),
    pared: Pool(() => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 48, 1, true), bas(add({ color: 0xfff0d0, map: pared, side: THREE.DoubleSide })));
      return m;
    }),
    quemado: Pool(() => mesh(['circ', 1, 28], bas({ color: 0x14100e, transparent: true, depthWrite: false, map: glowTexture() }))),
    // para los poderes: luz que brilla (bolas, chispas), columnas de luz, marcas
    // brillantes en el piso y gotas/vapor con volumen
    brillo: Pool(() => mesh(['ico', 1, 2], bas(add({ color: 0xffffff })))),
    haz: Pool(() => new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32, 1, true), bas(add({ color: 0xffffff, map: pared, side: THREE.DoubleSide })))),
    marca: Pool(() => mesh(['circ', 1, 28], bas(add({ color: 0xffffff, map: glowTexture() })))),
    anillo: Pool(() => mesh(['ring', 0.86, 1, 48], bas(add({ color: 0xffffff, side: THREE.DoubleSide })))),
    gota: Pool(() => mesh(['ico', 1, 1], lam({ color: 0xffffff, transparent: true, depthWrite: false }))),
  };
  for (let k = 0; k < 4; k++) { const l = new THREE.PointLight(0xffb060, 0, 700, 0); l.position.y = -9999; flashLuces.push(l); scene.add(l); }
}
let nLuz = 0;
function fxLuz(x, y, z, int, color) {
  if (nLuz >= flashLuces.length) return;
  const l = flashLuces[nLuz++];
  l.position.set(x, y, z); l.intensity = int; l.color.setHex(color);
}
const FX_COL = {
  turbo: 0xff8a1a, missile: 0xff4a3a, mine: 0xff3a3a, oil: 0xffb347, shield: 0x5fe8ff, barrier: 0xff4d4d,
  smoke: 0xc8c8d0, chain: 0xd6dde6, magnet: 0xb98cff, bumper: 0xff5ca7, grapple: 0xffd34d, anti: 0x9a5cf6,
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
  if (t < 0.9) {
    const k = t / 0.9;
    for (let j = 0; j < 3; j++) {
      const a = fxPools.anillo.get(), r = 70 * (1 - ease(Math.min(1, k * 1.3 + j * 0.1))) + 10;
      a.position.set(e.x, g + 8 + j * 26 + k * 50, e.y);
      a.scale.set(r, 1, r); a.rotation.set(Math.sin(time * 6 + j) * 0.25, time * 4 + j, 0);
      a.material.color.setHex(j % 2 ? C2 : C1); a.material.opacity = 0.85 * (1 - k);
    }
    const m = fxPools.marca.get();
    m.position.set(e.x, g + 2.2, e.y); m.scale.set(90, 1, 90);
    m.material.color.setHex(C1); m.material.opacity = 0.7 * (1 - k);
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
  if (t < 0.5) {
    const k = t / 0.5;
    for (let j = 0; j < 2; j++) {
      const a = fxPools.anillo.get(), r = 30 + 120 * big * ease(Math.max(0, k - j * 0.15));
      a.position.set(e.x, g + 4 + j * 14, e.y); a.scale.set(r, 1, r); a.rotation.set(0, 0, 0);
      a.material.color.setHex(C); a.material.opacity = 0.8 * (1 - k);
    }
    const p = fxPools.haz.get(), r = 34 + 50 * ease(k);
    p.position.set(e.x, g + 30, e.y); p.scale.set(r, 60 * (1 - k * 0.5), r);
    p.material.color.setHex(C); p.material.opacity = 0.45 * (1 - k);
    const m = fxPools.marca.get();
    m.position.set(e.x, g + 2.2, e.y); m.scale.set(80 * big, 1, 80 * big);
    m.material.color.setHex(C); m.material.opacity = 0.6 * (1 - k);
  }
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
  if (t < 0.8) {
    const k = t / 0.8;
    for (let j = 0; j < 2; j++) {
      const a = fxPools.anillo.get(), r = 20 + 110 * ease(Math.max(0, k - j * 0.25));
      a.position.set(e.x, g + 3, e.y); a.scale.set(r, 1, r); a.rotation.set(0, 0, 0);
      a.material.color.setHex(lava ? 0xffb03a : 0xffffff); a.material.opacity = 0.7 * (1 - k);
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
function updateFx3d(S, time) {
  if (!fxPools) return;
  for (const k in fxPools) fxPools[k].begin();
  const L = S.fx3d || [];
  nLuz = 0;
  for (const l of flashLuces) l.intensity = 0;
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
    // la onda expansiva
    if (t < 0.45) {
      const k = t / 0.45, r = R * (0.6 + 3.6 * ease(k));
      const a = fxPools.aro.get();
      a.position.set(e.x, g + 3, e.y); a.scale.set(r, 1, r); a.material.opacity = 0.6 * (1 - k);
      const p = fxPools.pared.get(), alto = (e.big ? 60 : 40) * (1 - k * 0.6);
      p.position.set(e.x, g + alto / 2, e.y); p.scale.set(r, alto, r); p.material.opacity = 0.38 * (1 - k);
    }
    // la mancha quemada en el piso
    if (t < 7) {
      const o = fxPools.quemado.get();
      o.position.set(e.x, g + 1.9, e.y);
      o.scale.set(R * 1.5, 1, R * 1.5);
      o.material.opacity = 0.7 * (t < 0.2 ? t / 0.2 : 1 - Math.max(0, t - 4) / 3);
    }
  }
  for (const k in fxPools) fxPools[k].end();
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
  skidMesh = new THREE.Mesh(skidGeo, bas({ color: 0x14121a, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }));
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
  const g = new THREE.Group();
  const dark = bas({ color: 0x0a0814, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  const afuera = mesh(['ring', 1, 42, 96], dark);   // radio interior 1: se escala al radio real
  afuera.position.y = 3;
  afuera.renderOrder = 2;
  const line = bas({ color: 0xff3c3c, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  const borde = mesh(['ring', 1, 1.014, 96], line);
  borde.position.y = 4;
  borde.renderOrder = 3;
  g.add(afuera, borde);
  g.userData = { dark, line, afuera, borde };
  return g;
}

function updateZone(S, time) {
  const W = S.world;
  const on = !!(W && !W.arena && W.camX != null);
  zoneGroup.visible = on;
  if (!on) return;
  const sk = W.phase === 'race' ? W.shrink : 1;
  const R = VIEW_R * sk, cx = W.camX, cz = W.camY;
  const u = zoneGroup.userData;
  u.dark.color.set(sk < 1 ? 0x2a0006 : 0x0a0814);
  u.dark.opacity = sk < 1 ? 0.58 : 0.5;
  const hz = TER ? camH : 0;
  u.afuera.material.depthTest = u.borde.material.depthTest = !TER;
  u.afuera.position.set(cx, 3 + hz, cz);
  u.afuera.scale.set(R, 1, R);
  u.line.color.set(sk < 1 ? 0xff3c3c : 0xffffff);
  u.line.opacity = sk < 1 ? 0.55 + 0.4 * Math.sin(time * 10) : 0.22;
  u.borde.position.set(cx, 4 + hz, cz);
  const gordo = sk < 1 ? 1.022 : 1.011;
  u.borde.scale.set(R, 1, R);
  u.borde.geometry = geo(['ring', 1, gordo, 96]);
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
  // Las sombras de lo que no se mueve se calculan una vez y se guardan: la caja
  // cubre bastante más que la pantalla, y sólo se vuelve a calcular cuando la
  // vista se acerca a su borde (o el zoom cambia mucho). Lo que se mueve (autos,
  // trenes, grúas...) tira una sombra proyectada aparte, cada cuadro.
  const need = Math.max(hx, hy) + 500;              // + lo que asoma de los costados (alturas)
  let ext = sombraExt;
  if (need * 1.2 > ext || need * 2.2 < ext) ext = Math.ceil((need * 1.6) / 500) * 500;
  const paso = ext * 0.2;
  const u = Math.round(_c.dot(LX) / paso) * paso, v = Math.round(_c.dot(LY) / paso) * paso;
  if (ext !== sombraExt || u !== sombraU || v !== sombraV) {
    sombraExt = ext; sombraU = u; sombraV = v; sombraSucia = true;
    const cam = sun.shadow.camera;
    cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext;
    cam.near = 100; cam.far = 2 * ext + 6000;
    cam.updateProjectionMatrix();
    sun.target.position.set(0, 0, 0).addScaledVector(LX, u).addScaledVector(LY, v);
    sun.target.updateMatrixWorld();
    sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, ext + 3000);
  }
  // noche (se mezcla al pasar de un bioma a otro)
  nocheK += ((night ? 1 : 0) - nocheK) * 0.05;
  if (bloomPass) { bloomPass.enabled = nocheK > 0.05; bloomPass.strength = 0.32 * nocheK; }
  for (let k = 0; k < lampFx.length; k += 2) { lampFx[k].opacity = 0.5 * nocheK; lampFx[k + 1].opacity = 0.32 * nocheK; }
  if (!faroles.length) return;
  if (--lucesT <= 0) {
    // cada tanto, las luces se pasan a los faroles más cercanos al centro de la vista
    lucesT = 12;
    const cerca = [];
    for (let i = 0; i < faroles.length; i += 3) {
      const dd = (faroles[i] - cx) ** 2 + (faroles[i + 1] - cz) ** 2;
      if (cerca.length < N_LUCES) { cerca.push([dd, i]); cerca.sort((a, b) => a[0] - b[0]); }
      else if (dd < cerca[N_LUCES - 1][0]) { cerca[N_LUCES - 1] = [dd, i]; cerca.sort((a, b) => a[0] - b[0]); }
    }
    luces.forEach((l, k) => {
      const c = cerca[k];
      if (!c) { l.position.y = -9999; return; }
      const x = faroles[c[1]], z = faroles[c[1] + 1], s = faroles[c[1] + 2];
      l.position.set(x, 92 * s + hT(x, z), z);
    });
  }
  for (const l of luces) l.intensity = l.position.y < -9000 ? 0 : 3.2 * nocheK;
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

  init(canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: (window.devicePixelRatio || 1) < 1.6, powerPreference: 'high-performance' });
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
    pools.crate = Pool(makeCrate);
    pools.acrate = Pool(makeAntiCrate);
    pools.hook = Pool(makeHook);
    pools.mine = Pool(makeMine);
    pools.oil = Pool(makeOil);
    pools.missile = Pool(makeMissile);
    pools.wave = Pool(makeWave);
    pools.barrier = Pool(makeBarrier);
    pools.smoke = Pool(makeSmoke);
    pools.bomb = Pool(makeBomb);
    pools.geiser = Pool(makeGeiser);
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
    TER = null; atmos.key = null;
    faroles = []; lampFx = []; lucesT = 0;
    for (const l of luces) { l.intensity = 0; l.position.y = -9999; }
    if (!desc) return;
    applyTheme(desc.map.theme);
    worldRoot = desc.kind === 'arena' ? buildArenaScene(desc.map) : buildTrackScene(desc.map, desc.decor);
    // sombras: todo las recibe; las tiran las cosas con volumen (no las cintas del piso ni lo transparente)
    worldRoot.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material, gt = o.geometry.type;
      o.receiveShadow = !(m.blending === THREE.AdditiveBlending);
      o.castShadow = !o.geometry.userData.plano && !m.transparent && m.side !== THREE.DoubleSide && gt !== 'PlaneGeometry' && gt !== 'CircleGeometry' && gt !== 'RingGeometry';
    });
    if (TER && TER.mesh) oscurecerAlPie(worldRoot);
    // lo que se mueve (trenes, pistones, barreras, rocas, grúas) no entra en las
    // sombras guardadas: tira su sombra proyectada
    trackRefs.sombras = [];
    for (const mv of trackRefs.movers || []) {
      for (const o of [mv.tren, mv.cuerpo, mv.tapa, mv.palo, mv.o]) {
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
    sombraExt = 0; sombraSucia = true;
    scene.add(worldRoot);
  },

  frame(S, time) {
    LIQ_T.value = time;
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
        o.position.set(o2.x, 0.8 + (o2.z || 0), o2.y);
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
      if (trackRefs.movers.length) updateMovers(W.phase === 'intro' ? 0 : W.rt || 0, time);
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
      for (const b of S.bombs || []) {
        const o = pools.bomb.get();
        o.position.set(b.x, b.z || 0, b.y);
        const u = o.userData, f = clamp(1 - b.t / 1.4, 0, 1);    // 0 recién avisada, 1 cae
        u.aviso.scale.set(b.r, 1, b.r);
        u.fondo.scale.set(b.r * f, 1, b.r * f);
        u.aviso.material.opacity = 0.5 + 0.45 * Math.sin(time * (10 + f * 20));
        u.bola.position.y = 20 + (1 - f) * 900;                  // la bola viene del cielo
        u.bola.visible = f > 0.15;
      }
      for (const w of S.waves) {
        const o = pools.wave.get(), u = o.userData, a = clamp(w.life / 0.45, 0, 1);
        o.position.set(w.x, 0, w.y);
        o.scale.set(w.r, 1, w.r);
        const alto = 20 + 70 * a;
        u.pared.scale.set(1, alto, 1); u.pared.position.y = alto / 2;
        u.aro.material.opacity = 0.9 * a;
        u.pared.material.opacity = 0.75 * a;
        u.relleno.material.opacity = 0.3 * a;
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
    if (composer) composer.render(); else renderer.render(scene, camera);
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
