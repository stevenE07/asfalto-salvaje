// Los objetos del juego: cajas, poderes en la pista, proyectiles, objetos de los minijuegos.

import * as THREE from '/vendor/three/three.module.js';
import { crateTex } from '../render3d.js';
import { TAU, bas, geo, lam, mesh } from './base.js';
import { pintura } from './post.js';
import { glowTexture, gradTexture } from './texturas.js';

export function makeCrate() {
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

export function makeAntiCrate() {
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

export function makeHook() {
  const g = new THREE.Group();
  const rope = mesh(['box', 1, 2.5, 2.5], bas({ color: 0xd8c08a }));
  const claw = mesh(['cyl', 1, 7, 9, 6], lam({ color: 0xbfc4cc }));
  claw.rotation.z = -Math.PI / 2;
  g.add(rope, claw);
  g.position.y = 17;
  g.userData = { rope, claw };
  return g;
}

export function makeMine() {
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

export function makeOil() {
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
export function makeHieloBola() {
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
export function makeMissile() {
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
export function makeBarrier() {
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
export function makeSmoke() {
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
export function makeCrown(s) {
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
export let crownObj = null;

let REF_TUBO = null;
// Un refugio: una plataforma de piedra que sube del piso del volcán, con un
// borde de color (verde, y rojo en los últimos segundos) y un anillo blanco
// que se cierra con el tiempo. Cuando sube la lava se levanta una baranda.
export function makeRefugio() {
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
export const tmpRef = new THREE.Color(), REF_OK = new THREE.Color(0x5dff9a), REF_MAL = new THREE.Color(0xff3a3a);

// La pelota gigante del fútbol: blanca con parches, rueda con su sombra
export let ballObj = null;
export function makeBall() {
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
export function makeGeiser() {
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

// La bomba de lava, en el piso: el anillo que avisa, lo que se va llenando y
// la sombra de la roca que se viene (todo apoyado en el piso)
export function makeBomb() {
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
export const ESTELA_N = 14;
export function makeMeteoro() {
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
export function makeCrater() {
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
export function makeWave() {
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
export const P_MAX = 1600;
export function makePoints(blending, lit) {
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

export const tmpCol = new THREE.Color();
export const DEB_MAX = 240;
export let debMesh = null;
export const _dm = new THREE.Matrix4(), _dq = new THREE.Quaternion(), _dv = new THREE.Vector3(), _ds = new THREE.Vector3();
export function makeDebris() {
  debMesh = new THREE.InstancedMesh(geo(['box', 1, 1, 1]), lam({ color: 0xffffff }), DEB_MAX);
  debMesh.count = 0;
  debMesh.frustumCulled = false;
  debMesh.setColorAt(0, new THREE.Color(1, 1, 1));
  return debMesh;
}

// (las variables de este módulo que otros módulos cambian)
export function set_ballObj(v) { return (ballObj = v); }
export function set_crownObj(v) { return (crownObj = v); }
