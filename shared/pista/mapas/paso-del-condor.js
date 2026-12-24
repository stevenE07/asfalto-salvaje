// Paso del Cóndor: el trazado y lo que hay en cada parte de la vuelta.
import { trazar, marca } from './trazar.js';

// Paso del Cóndor (mega): el pueblo del valle, la subida en horquillas por la
// cara sur de la montaña, el paso nevado con el telesilla, el túnel, el puente
// sobre la quebrada, la bajada larga y rápida, la represa, las curvas del
// lado oeste y la entrada al pueblo.
const PASO = trazar([
  { r: 1500, dz: 0, id: 'pueblo' },
  { c: -90, R: 520, dz: 0, id: 'esquina' },
  { r: 1820, dz: 15, id: 'salida' },
  { r: 600, dz: 0, id: 'rio' },
  { c: 90, R: 620, dz: 35, id: 'bosque' },
  { r: 2600, dz: 205, id: 'z1' },
  { c: -180, R: 380, dz: 40, id: 'h1' },
  { r: 2600, dz: 210, id: 'z2' },
  { c: 180, R: 380, dz: 40, id: 'h2' },
  { r: 2600, dz: 210, id: 'z3' },
  { c: -180, R: 380, dz: 40, id: 'h3' },
  { r: 2000, dz: 165, id: 'z4' },
  { r: 1600, dz: 40, id: 'paso' },
  { r: 1300, dz: -10, id: 'tunel' },
  { r: 800, dz: 0, id: 'puente' },
  { c: -70, R: 900, dz: -40, id: 'b1' },
  { r: 2400, dz: -250, id: 'bajada', pasos: 4 },
  { c: 70, R: 900, dz: -40, id: 'b2' },
  { r: 1500, dz: 0, id: 'presa' },
  { c: -180, R: 400, dz: -60, id: 'h4' },
  { r: 1800, dz: -260, id: 'z5' },
  { c: 180, R: 400, dz: -40, id: 'h5' },
  { r: 1800, dz: -240, id: 'z6' },
  { c: -180, R: 400, dz: -60, id: 'h6' },
  { r: 4470, dz: 0, id: 'entrada' },
], 0, 0, 0);
const pm = marca(PASO);

export default {
  name: 'Paso del Cóndor', theme: 'hielo', trait: 'escarcha', music: 'cumbre', size: 'mega',
  points: PASO.points, alt: PASO.alt, _cierre: PASO.cierre, _m: PASO.m, start: [0, 0],
  // la calle va cortada en la ladera; la nieve empieza a los 700
  relieve: { nieve: 700 },
  // cada ronda larga en otro lugar: el pueblo, la mitad de la subida, el
  // centro de esquí y la bajada del oeste
  largadas: [0, pm('z2', 0.12), pm('paso', 0.32), pm('z5', 0.1)],
  // el valle verde, la montaña nevada desde la mitad de la subida hasta la
  // represa, y de vuelta el valle
  biomes: [[0, 'valle'], [pm('z3', 0.1), 'hielo'], [pm('presa', 0.5), 'valle']],
  mundo: [
    // las cumbres del norte: la ruta sube a su pie y pasa el paso entre ellas
    { t: 'cerro', x: 2200, y: -8100, r: 2600, h: 1400 },
    { t: 'cerro', x: 5600, y: -7700, r: 2300, h: 1000 },
    { t: 'cerro', x: -1900, y: -8400, r: 2600, h: 1300 },
    { t: 'cerro', x: 8300, y: -5000, r: 2400, h: 900 },
    // el hombro que atraviesa el túnel
    { t: 'cerro', x: 600, y: -6150, r: 1100, h: 520 },
    // la montaña del oeste (la bajada en curvas va por su ladera) y las del este
    { t: 'cerro', x: -7200, y: -3600, r: 2600, h: 900 },
    { t: 'cerro', x: -6600, y: -6800, r: 2500, h: 1100 },
    { t: 'cerro', x: 8200, y: -1600, r: 2200, h: 550 },
    // lomas al sur del valle
    { t: 'cerro', x: -3600, y: 3600, r: 2400, h: 280 },
    { t: 'cerro', x: 3600, y: 3900, r: 2600, h: 330 },
    // el río: nace entre las cumbres, pasa por la quebrada (debajo del puente),
    // baja por el valle de adentro y cruza el pueblo
    { t: 'canon', w: 620, d: 0, pts: [[-900, -10400, 1600], [-350, -9300, 1350], [-520, -8300, 1120], [60, -7400, 930], [-180, -6500, 760], [-46, -5851, 640], [-380, -4600, 400], [-520, -3300, 150], [-640, -2000, -20], [-1300, -900, -25], [-2300, 0, -30], [-2500, 1500, -40], [-2800, 4200, -55]] },
    // el arroyo del este, que baja de la montaña y se le junta (el puente que se cayó)
    { t: 'canon', w: 480, d: 0, pts: [[8200, -2100, 280], [5000, -2350, 120], [3400, -2550, 40], [2021, -2671, -5], [900, -2500, -12], [-580, -2050, -19]] },
    // el lago de la represa
    { t: 'lago', x: -3680, y: -3170, r: 580, nivel: 655, prof: 25 },
    // la montaña por cuya ladera baja la ruta rápida (el lago queda en su falda)
    { t: 'cerro', x: -3500, y: -4900, r: 1900, h: 750 },
    // la represa: el paredón de hormigón del lado del valle
    { t: 'presa', a: [-2950, -2410], b: [-4415, -2408], lado: 1 },
    // el telesilla del centro de esquí: sale del paso y sube a la cumbre
    { t: 'telesilla', a: [2050, -6100], b: [2350, -7800] },
  ],
  features: [
    { t: 'zone', k: 'pueblo', at: pm('entrada', 0.71), len: 1600 },  // la calle principal del pueblo
    // el pueblo tiene vida: autos para los dos lados (los de frente, se esquivan)
    { t: 'trafico', k: 'auto', at: pm('entrada', 0.74), len: 1500, n: 5, v: 160, lat: -72 },
    { t: 'zone', k: 'plaza', at: pm('pueblo', 0.2), len: 900 },      // la plaza
    { t: 'tren', at: pm('salida', 0.12) },                           // la vía, a la salida del pueblo
    // el aserradero: el camión de la tala volcó los troncos en la ruta; se
    // puede pasar entre ellos o rodear por el patio del aserradero
    { t: 'desvio', k: 'galpon', at: pm('salida', 0.3), len: 1250, lado: 1 },
    { t: 'slalom', k: 'troncos', at: pm('salida', 0.42), n: 2, gap: 380 },
    { t: 'water', k: 'rio', at: pm('rio', 0.35), len: 300, ramps: [[-55, 105]] },   // el puente del arroyo se cayó
    // la subida: camiones que suben despacio y colectivos que bajan de frente
    { t: 'trafico', k: 'camion', at: pm('z1', 0.06), len: 2300, n: 2, v: 160, lat: -70 },
    { t: 'trafico', k: 'colectivo', at: pm('z1', 0.06), len: 2300, n: 2, v: 160, lat: -70, ph: 0.25 },
    { t: 'rodantes', at: pm('z2', 0.5), n: 3, gap: 220, w: 150 },    // piedras que caen de la ladera
    { t: 'surface', k: 'nieve', at: pm('z3', 0.25), len: 1500 },
    { t: 'trafico', k: 'camion', at: pm('z3', 0.1), len: 2200, n: 2, v: 120, lat: -60, ph: 0.3 },
    { t: 'narrow', k: 'roca', at: pm('z4', 0.3), len: 700, w: 120 }, // el paso entre las rocas
    // el paso: un campo de nieve abierto, sin calle (cada uno por donde quiere)
    { t: 'zone', k: 'campo', at: pm('paso', 0.04), len: 1200 },
    { t: 'post', k: 'roca', at: pm('paso', 0.3), lat: -200 },
    { t: 'post', k: 'roca', at: pm('paso', 0.45), lat: 150 },
    { t: 'post', k: 'roca', at: pm('paso', 0.6), lat: -40 },
    { t: 'rodantes', at: pm('paso', 0.88), n: 4, gap: 200, w: 160 }, // un alud
    { t: 'zone', k: 'tunel', at: pm('tunel', 0.03), len: 1240 },
    { t: 'bridge', k: 'colgante', at: pm('puente', 0.05), len: 700, w: 78 },   // el puente colgante sobre la quebrada
    { t: 'surface', k: 'hielo', at: pm('b1', 0.2), len: 900 },
    // la bajada: una bola de nieve enorme (un alud) baja detrás tuyo; en
    // cada escalón, si vas a fondo, volás
    { t: 'bola', k: 'nieve', at: pm('bajada', 0.01), len: 2350, v: 365, period: 11, r: 78 },
    { t: 'zone', k: 'cornisa', at: pm('presa', 0.04), len: 1380, ambos: true },  // la represa: sin baranda
    { t: 'bola', k: 'roca', at: pm('z5', 0.02), len: 1750, v: 350, period: 9, r: 66, ph: 0.5 },
    { t: 'hole', at: pm('z5', 0.4), lat: 70, r: 54 },
    { t: 'hole', at: pm('z5', 0.62), lat: -72, r: 52 },
    // el último tramo baja por el lecho del arroyo
    { t: 'zone', k: 'lecho', at: pm('z6', 0.05), len: 1650 },
    // el valle: campo abierto y, antes del pueblo, el atajo que salta el
    // zanjón (o la vuelta larga por el galpón de la cooperativa)
    { t: 'zone', k: 'campo', at: pm('entrada', 0.02), len: 1200 },
    { t: 'desvio', k: 'galpon', at: pm('entrada', 0.31), len: 1500, lado: 1 },
    { t: 'water', k: 'barranco', at: pm('entrada', 0.442), len: 320, solo: [-300, 190] },
  ],
};
