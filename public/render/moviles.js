// Lo que se mueve en la pista: tren, pistones, barreras, rocas y bolas que
// ruedan de verdad, tráfico, autoelevador.

import { ROAD, WALL, pointAt, smooth01, spanAt } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import { TAU, at, bas, geo, inst, lam, mesh, rng } from './base.js';
import { lejosCalle } from './mundo.js';
import { paredEn } from './peligros.js';
import { pintura } from './post.js';
import { applyTerrain, hT, hTerreno } from './terreno.js';

// ------------------------------------------------------------------ el mundo, con vida
// Lo que hay más allá de la calle, y que pasa aunque nadie corra: el agua del
// lago, del mar y del río del cañón; la ciudad entera (cuadras, edificios con
// las ventanas prendidas y autos que van y vienen por las calles); el telesilla
// de la montaña con los esquiadores; el tren de carga que cruza el desierto;
// barcos; bandadas de pájaros; vacas pastando. Se arma después de apoyar todo
// en el terreno, así que cada cosa toma su altura con hT.
const _mm = new THREE.Matrix4(), _mq = new THREE.Quaternion(), _mv = new THREE.Vector3(), _ms = new THREE.Vector3(), _me = new THREE.Euler();
export function ponerInst(im, i, x, y, z, ry, sx, sy, sz, rx, rz) {
  _me.set(rx || 0, ry || 0, rz || 0, 'YXZ'); _mq.setFromEuler(_me);
  _mv.set(x, y, z); _ms.set(sx, sy, sz);
  _mm.compose(_mv, _mq, _ms); im.setMatrixAt(i, _mm);
}
export function instVivo(spec, n, mat) {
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
// Lo que rueda tiene que tener marcas, si no el giro no se ve (una esfera lisa
// parece que se desliza): la bola de nieve lleva terrones, piedritas y ramitas
// pegadas y una veta; la piedra, lascas más claras y más oscuras.
function bolaRodante(r, nieve, color, semilla) {
  const g = new THREE.Group(), rnd = rng(1234 + semilla * 77);
  g.add(mesh(nieve ? ['sph', r, 16, 12] : ['dod', r], lam({ color: nieve ? 0xf4f8fb : color, flatShading: !nieve })));
  const dir = (k, n) => { const el = Math.acos(1 - 2 * ((k + 0.5) / n)), an = k * 2.399 + semilla; return new THREE.Vector3(Math.sin(el) * Math.cos(an), Math.cos(el), Math.sin(el) * Math.sin(an)); };
  const n = nieve ? 14 : 10;
  for (let k = 0; k < n; k++) {
    const d = dir(k, n), tipo = k % 3;
    let m;
    if (nieve) {
      // terrones de nieve sucia, piedritas y alguna ramita
      if (tipo === 0) { m = mesh(['ico', r * (0.18 + rnd() * 0.08), 0], lam({ color: 0xdfe6ee, flatShading: true })); m.position.copy(d).multiplyScalar(r * 0.8); }
      else if (tipo === 1) { m = mesh(['dod', r * (0.1 + rnd() * 0.05)], lam({ color: 0x6a6660, flatShading: true })); m.position.copy(d).multiplyScalar(r * 0.9); }
      else { m = mesh(['box', r * 0.05, r * 0.05, r * (0.4 + rnd() * 0.3)], lam({ color: 0x5a4028 })); m.position.copy(d).multiplyScalar(r * 0.97); m.lookAt(0, 0, 0); }
    } else {
      const claro = tipo !== 1;
      m = mesh(['dod', r * (0.16 + rnd() * 0.1)], lam({ color: new THREE.Color(color).multiplyScalar(claro ? 1.3 : 0.65).getHex(), flatShading: true }));
      m.position.copy(d).multiplyScalar(r * 0.8);
    }
    m.userData.adorno = true; g.add(m);
  }
  // una veta que da toda la vuelta (en la nieve, una franja de tierra que levantó)
  const veta = mesh(['torus', r * 0.99, r * 0.06, 6, 24], lam({ color: nieve ? 0xb8c4cf : new THREE.Color(color).multiplyScalar(0.55).getHex() }));
  veta.rotation.set(rnd() * 3, rnd() * 3, 0); veta.userData.adorno = true; g.add(veta);
  return g;
}
// Rodar de verdad: lo que rueda gira según lo que avanzó en el mundo (el ángulo
// es el camino dividido el radio, alrededor del eje horizontal perpendicular al
// movimiento), así nunca patina ni gira para un lado mientras va para el otro,
// venga por la calle, en diagonal por la ladera o rebotando. Una sola cuenta
// para todo lo que rueda (la bola, las piedras, las bolas de nieve).
const _ejeRueda = new THREE.Vector3(), _qRueda = new THREE.Quaternion();
function rodar(o, x, y, z, r) {
  const u = o.userData, p = u.rueda;
  if (p) {
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    // (un salto grande es otra piedra o una vuelta del ciclo: no gira de golpe)
    if (d > 0.01 && d < 300 && r > 0) {
      _ejeRueda.set(dz / d, 0, -dx / d);          // arriba × avance
      _qRueda.setFromAxisAngle(_ejeRueda, d / r);
      o.quaternion.premultiply(_qRueda);
    }
  }
  u.rueda = { x, y, z };
}
function posBola(T, f, d) { return Tracks.bolaPos(T, f, d); }// la bola que baja por la calle (bolaAt): su camino entero
function perfilBola(T, f, root, color) {
  const TR = Tracks, E = TR.bolaE(f), pts = [];
  for (let d = -E; d <= f.len + E; d += RUEDA_PASO) {
    const [x, z] = posBola(T, f, d);
    pts.push({ x, z, calle: d >= 0 && d <= f.len });
  }
  const propio = (i) => spanAt(T, T.cum[i], { s0: f.s0 - E - 300, len: f.len + 2 * E + 600 }) >= 0;
  const P = perfilRodar(T, pts, f.v, propio);
  if (P.derrumbe) derrumbeEn(root, P.derrumbe.x, P.derrumbe.z, f.r * 1.2, color);
  return (d) => P.en((d + E) / RUEDA_PASO);
}
// Lo que se mueve en las pistas (tren, pistones, barreras, rocas, autoelevadores, hielo)
export let trackRefs = { movers: [] };

export function buildMovers(T, root, th) {
  const TR = Tracks, list = [];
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
        const o = bolaRodante(f.r, nieve, kb === 'valle' ? 0x7c7466 : 0x8a5a36, k);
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
      const b = bolaRodante(f.r, nieve, cb, 0);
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
      o.userData.calco = true;            // (calcado sobre el piso: ver calcarAlPiso)
      root.add(o);
      list.push({ f, kind: 'hielofino', raja, agua, borde });
    }
  }
}

export function updateMovers(t, time) {
  const TR = Tracks;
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
        // (cada piedra arranca con su propia cara: después gira lo que rueda)
        if (o.userData.piedra !== rc.n) { o.userData.piedra = rc.n; o.userData.rueda = null; o.rotation.set(rc.n * 0.7, rc.n * 1.3, rc.n * 0.4); }
        rodar(o, x, o.position.y, z, f.r * 0.85 * P.k);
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
        // rueda según lo que avanza de verdad (en diagonal por la ladera también)
        m.o.rotation.set(0, 0, 0);
        rodar(m.b, x, m.o.position.y, z, f.r * 0.9 * Pb.k);
      }
    } else if (m.kind === 'hielofino') {
      const k = TR.hieloAt(f, t);
      m.raja.visible = k > 0;
      m.raja.children.forEach((r) => r.material.color.set(k === 0.5 && Math.floor(time * 6) % 2 ? 0xffffff : 0x7aa8c8));
      m.agua.visible = k >= 1; m.borde.visible = k >= 1;
    }
  }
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

// (las variables de este módulo que otros módulos cambian)
export function set_trackRefs(v) { return (trackRefs = v); }
