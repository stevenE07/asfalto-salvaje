// Cómo se ve cada obstáculo de la pista: islas, desfiladeros, bloques, pisos,
// pozos, postes, desvíos.

import { BRIDGE_FUNNEL, CURB, ROAD, WALL, bandHit, elevAt, forkHalf, narrowHalf, pointAt, smooth01, spanAt, zoneK, zoneWall } from '/shared/tracks.js';
import Tracks from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import { Solid, TAU, at, bas, capaK, cssCol, flatGeometry, geo, inst, lam, mesh, pushQuad, rail, ribbon, ribbonFn, rng, tp } from './base.js';
import { NEON, buildDecor } from './decorado.js';
import { luzDe } from './luces.js';
import { CAMINO, buildZone } from './lugares.js';
import { bandLayer } from './piso.js';
import { buildBridge, buildJump, liquido } from './saltos.js';
import { arrowTex, arrowTexture, set_arrowTex } from './texturas.js';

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
    const pc = centro(mid), pm = pointAt(T, mid), TRk = Tracks;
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

// dónde está la pared en s, del lado sg (la misma regla que la simulación: la
// común, o la del lugar si hay uno; si hay varios, el último)
export function paredEn(T, s, sg) {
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
    if (!arrowTex) set_arrowTex(arrowTexture());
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
    m.userData.calco = true;            // (calcado sobre el piso: ver calcarAlPiso)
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
  const D = Tracks.desvioAt;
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

export function zoneWeights(T) {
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
export function buildHazards(T, root, th0) {
  let capa = 0;
  const tk0 = T.themeKey;
  for (const f of T.feats) {
    // en los mapas grandes, cada cosa se viste como el bioma donde está
    let th = th0;
    if (T.biome) {
      T.themeKey = Tracks.biomeAt(T, f.s0 != null ? f.s0 + (f.len || 0) / 2 : f.s || 0);
      th = Tracks.THEMES[T.themeKey];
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
export function trackCuts(T) {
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
