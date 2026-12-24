// Barranca Roja: el trazado y lo que hay en cada parte de la vuelta.
import { trazar, marca } from './trazar.js';

// Barranca Roja (mega, desierto): el pueblo minero de la meseta del oeste, la
// llanura con la vía, el borde del cañón y la bajada en zigzag por la pared,
// el fondo junto al río, el puente, la subida colgada de la pared del este (con
// túnel), la mina a cielo abierto y la vuelta por el viaducto altísimo.
const BARRANCA = trazar([
  { r: 1800, dz: 0, id: 'pueblo' },
  { c: 90, R: 500, dz: 0, id: 'e1' },
  { r: 2200, dz: 0, id: 'llanura' },
  { c: -90, R: 600, dz: 0, id: 'e2' },
  { r: 1400, dz: 0, id: 'borde' },
  { c: 90, R: 500, dz: -10, id: 'e3' },
  { r: 1500, dz: -85, id: 'z1' },
  { c: -180, R: 380, dz: -20, id: 'h1' },
  { r: 1500, dz: -85, id: 'z2' },
  { c: 180, R: 380, dz: -20, id: 'h2' },
  { r: 1500, dz: -80, id: 'z3' },
  { r: 2600, dz: 0, id: 'fondo' },
  { c: -90, R: 400, dz: 0, id: 'e4' },
  { r: 700, dz: 0, id: 'puente' },
  { c: -90, R: 400, dz: 10, id: 'e5' },
  { r: 2200, dz: 170, id: 'subida' },
  { r: 1100, dz: 70, id: 'tunel' },
  { r: 700, dz: 50, id: 'salida' },
  { c: 90, R: 600, dz: 0, id: 'e6' },
  { r: 2000, dz: 0, id: 'mina' },
  { c: -90, R: 600, dz: 0, id: 'e7' },
  { r: 4000, dz: 0, id: 'norte' },
  { c: -90, R: 600, dz: 0, id: 'e8' },
  { r: 11420, dz: 0, id: 'viaducto' },
  { c: -90, R: 500, dz: 0, id: 'e9' },
  { r: 900, dz: 0, id: 'vuelta' },
  { c: -90, R: 500, dz: 0, id: 'e10' },
  { r: 1000, dz: 0, id: 'entrada' },
], 0, 0, 0);
const pr = marca(BARRANCA);

export default {
  name: 'Barranca Roja', theme: 'duna', trait: 'viento', music: 'canon', size: 'mega',
  points: BARRANCA.points, alt: BARRANCA.alt, _cierre: BARRANCA.cierre, _m: BARRANCA.m, start: [0, 0],
  relieve: { nieve: 99999 },
  largadas: [0, pr('fondo', 0.02), pr('mina', 0.08), pr('viaducto', 0.6)],
  // la meseta (desierto), la vega del río en el fondo del cañón y otra vez el desierto
  biomes: [[0, 'duna'], [pr('z3', 0.6), 'valle'], [pr('e5', 0.6), 'duna']],
  // el cañón que cavó el río (de norte a sur, el fondo a -320), el arroyo que
  // baja de la pared del oeste, las mesetas sueltas, el espolón que perfora el
  // túnel y el tajo de la mina en la meseta del este
  mundo: [
    { t: 'canon', w: 2000, rio: 170, pts: [[7100, -9000, -305], [6950, -4500, -310], [7200, -1900, -313], [7050, 1500, -316], [7120, 4500, -319], [7080, 6900, -322], [7150, 8300, -325], [7000, 12000, -330]] },
    { t: 'canon', w: 420, pts: [[4600, 7050, -150], [5600, 6950, -260], [6329, 6900, -312], [7080, 6900, -322]] },
    { t: 'meseta', x: 900, y: 2100, r: 600, h: 180 },
    { t: 'meseta', x: -1800, y: 4200, r: 900, h: 230 },
    { t: 'meseta', x: 3700, y: -4600, r: 850, h: 210 },
    { t: 'meseta', x: -2600, y: -5200, r: 1000, h: 260 },
    { t: 'meseta', x: 12900, y: 6200, r: 1000, h: 240 },
    { t: 'meseta', x: 13600, y: -500, r: 900, h: 200 },
    { t: 'meseta', x: 8500, y: 5100, r: 650, h: 170 },
    { t: 'mina', x: 9500, y: 4750, r: 900, prof: 260, esc: 6 },
    { t: 'hito', k: 'molino', x: 600, y: 1100, s: 1 },
  ],
  features: [
    { t: 'zone', k: 'pueblo', at: pr('pueblo', 0.1), len: 1400 },      // el pueblo minero
    { t: 'trafico', k: 'camion', at: pr('pueblo', 0.12), len: 1450, n: 2, v: 170, lat: 75, dir: -1 },
    { t: 'tren', at: pr('llanura', 0.2) },                              // la vía del mineral
    // la llanura: campo abierto, sin calle, con lomas
    { t: 'zone', k: 'campo', at: pr('llanura', 0.36), len: 1300 },
    { t: 'loma', k: 'tierra', at: pr('llanura', 0.5), n: 3, gap: 260 },
    { t: 'surface', k: 'arena', at: pr('borde', 0.2), len: 900 },
    // la bajada en zigzag: se desprenden rocas enormes que bajan detrás tuyo
    { t: 'bola', k: 'roca', at: pr('z1', 0.02), len: 1450, v: 350, period: 9, r: 70 },
    { t: 'bola', k: 'roca', at: pr('z3', 0.02), len: 1450, v: 355, period: 10, r: 74, ph: 0.5 },
    // el fondo: por el lecho del río, piedras que caen de la pared, y el
    // atajo que salta el brazo del río (o la vuelta por detrás de las rocas)
    { t: 'zone', k: 'lecho', at: pr('fondo', 0.03), len: 1000 },
    { t: 'rodantes', at: pr('fondo', 0.25), n: 3, gap: 220, w: 200 },
    { t: 'desvio', k: 'roca', at: pr('fondo', 0.45), len: 1300, lado: 1 },
    { t: 'water', k: 'rio', at: pr('fondo', 0.65), len: 260, solo: [-300, 190] },
    { t: 'slalom', k: 'rocas', at: pr('fondo', 0.93), n: 2 },           // un derrumbe
    { t: 'bridge', k: 'colgante', at: pr('puente', 0.04), len: 640, w: 92 },          // el puente colgante
    { t: 'zone', k: 'cornisa', at: pr('subida', 0.08), len: 1900 },     // la subida colgada de la pared
    { t: 'zone', k: 'tunel', at: pr('tunel', 0.03), len: 1040 },
    // la mina: vagonetas por la ruta (para los dos lados) y la planta, por adentro
    { t: 'trafico', k: 'vagoneta', at: pr('mina', 0.03), len: 1900, n: 5, v: 150, lat: -80 },
    { t: 'zone', k: 'galpon', at: pr('mina', 0.35), len: 600 },
    { t: 'grua', at: pr('mina', 0.8), lat: 0, amp: 300, period: 5 },    // el camión de la mina cruzando
    // el norte: campo y, después, la ruta rota entre las rocas (o la vuelta)
    { t: 'zone', k: 'campo', at: pr('norte', 0.04), len: 1500 },
    { t: 'desvio', k: 'roca', at: pr('norte', 0.5), len: 1500, lado: 1 },
    { t: 'hole', at: pr('norte', 0.63), lat: 76, r: 56 },
    { t: 'hole', at: pr('norte', 0.68), lat: -80, r: 54 },
    { t: 'hole', at: pr('norte', 0.73), lat: 20, r: 50 },
    { t: 'viaducto', at: pr('viaducto', 0.148), len: 3200 },           // el viaducto sobre el cañón
    { t: 'peaje', at: pr('viaducto', 0.455) },                          // el peaje de la ruta: elegí un carril con la barrera arriba
    // la vuelta por el desierto: el salar sin carriles, el atajo que salta el
    // barranco (o la vuelta por los cardones) y los camiones de la ruta
    { t: 'zone', k: 'explanada', at: pr('viaducto', 0.5), len: 2000 },
    { t: 'desvio', k: 'bosque', at: pr('viaducto', 0.72), len: 1600, lado: 1 },
    { t: 'water', k: 'barranco', at: pr('viaducto', 0.776), len: 320, solo: [-300, 190] },
    { t: 'trafico', k: 'camion', at: pr('viaducto', 0.88), len: 1300, n: 3, v: 220, lat: 80, dir: -1 },
  ],
};
