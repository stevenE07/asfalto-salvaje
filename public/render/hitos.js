// Los hitos: lo que se ve de lejos y dice dónde estás (faros, torres, la iglesia...).

import { WALL, pointAt, spanAt } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import { TAU, bas, disposeTree, lam, mesh, rng } from './base.js';
import { NEON } from './decorado.js';

// un bloque de hielo suelto (los conos de la lista de agujas se usan como témpanos chatos)
export function icoPush(T, lista, s, lat, rnd) {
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
export const HITOS = {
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
export function buildHitos(T, root) {
  const TR = Tracks, out = [], rnd = rng(T.N * 13 + 7);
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
