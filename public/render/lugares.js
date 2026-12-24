// Los lugares de los mapas: cada zona (pueblo, puerto, fábrica, playa...) con
// sus bordes, pisos y cosas, y los lugares a los costados de la calle.

import { CURB, ROAD, WALL, pointAt, spanAt, zoneK, zoneRoad, zoneWall } from '/shared/tracks.js';
import Tracks from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import { atajoHueco, puenteAbierto } from './atajos.js';
import { TAU, at, bas, clamp, flatGeometry, inst, lam, pushQuad, rail, ribbon, ribbonFn, ribbonMezcla, rng } from './base.js';
import { NEON, buildDecor } from './decorado.js';
import { icoPush } from './hitos.js';
import { luzDe } from './luces.js';
import { detallesCasa } from './mundo.js';
import { liquido } from './saltos.js';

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
export function libre(T, x, y, sPropio, clear) {
  if (Tracks.enVia(T, x, y, 40)) return false;      // (sobre la vía del tren no se construye)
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

export function buildZone(T, f, root, th) {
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
    const bordeL = (sg) => (i) => (alto(sg) ? Tracks.ROCA_CORTE : f.edge) * kk(i) + (WALL + 10) * (1 - kk(i));
    root.add(ribbonFn(T, (i) => -bordeL(-1)(i), (i) => bordeL(1)(i), 1.1, th.road, inSpan));
    for (const sg of [-1, 1]) {
      const de = (fn) => (sg > 0 ? fn : (i) => -fn(i));
      const par = (a, b) => (sg > 0 ? [a, b] : [de(b), de(a)]);
      const borde = bordeL(sg);
      if (alto(sg)) {
        // al pie de la pared: la cuneta de piedra y unas rocas que se cayeron
        const [q0, q1] = par((i) => borde(i) - 16, (i) => borde(i) + 4);
        root.add(ribbonFn(T, q0, q1, 1.25, roca, fuerte));
        walk(140, 0.5, (s) => { const r = 8 + rnd() * 14; sphs.push(at(T, s, sg * (Tracks.ROCA_CORTE + 6 + rnd() * 16), r * 0.4, { sx: r, sy: r * 0.7, sz: r, c: 0x8a8478 })); });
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

// ------------------------------------------------------------------ mapas grandes: lugares
// En los mapas grandes la calle no es un autódromo: no hay cordones ni paredes
// rayadas. Cada bioma es un lugar: la ciudad tiene veredas, manzanas y calles
// que salen para los costados; el campo, alambrados, chacras y graneros; el
// desierto, pircas, mesetas y cactus; la nieve, terraplenes y bosques de
// pinos; el volcán, barreras de hormigón, piletas de lava y agujas de roca.
export const CAMINO = {
  neon: { road: '#3b3d4a', edge: '#c9c9d4', line: '#e0b028', vereda: '#585466', cordon: '#7d7890' },
  valle: { road: '#55575e', edge: '#f2f2f2', line: '#f2f2f2' },
  duna: { road: '#6e5e4e', line: '#d9b26a' },
  hielo: { road: '#8d99a5', huella: '#76838f' },
  lago: { road: '#9eb1bf', huella: '#879cab' },
  hardcore: { road: '#3a3436', edge: '#f2c230' },
};
// un rectángulo pegado a la calle (de sA a sB a lo largo, de lA a lB de costado),
// en pedacitos de 60 para que siga el terreno; se junta por color en "bolsa"
export function parcela(T, sA, sB, lA, lB, h, color, bolsa) {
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
export function vaciarBolsa(bolsa, root, basic) {
  for (const [color, B] of bolsa) {
    const m = new THREE.Mesh(flatGeometry(B.pos, B.idx), (basic ? bas : lam)({ color: new THREE.Color(color) }));
    m.matrixAutoUpdate = false;
    root.add(m);
  }
}

export function buildLugares(T, root, Z, gap, deck, alto) {
  const TR = Tracks, N = T.N, keyOf = (i) => T.biomeKeys ? T.biomeKeys[T.biome[i]] : T.themeKey;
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
