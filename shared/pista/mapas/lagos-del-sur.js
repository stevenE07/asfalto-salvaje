// Lagos del Sur: el trazado y lo que hay en cada parte de la vuelta.
import { trazar, marca } from './trazar.js';

// Lagos del Sur (mega, hielo): las cabañas, la grieta del hielo, el lago
// congelado abierto (bloques sueltos, agujeros de pesca), la isla de los pinos,
// el hielo fino que se raja, la costa, el muelle sobre el fiordo, el puerto con
// los autoelevadores, la subida al cerro de la costa, la cornisa sobre el mar,
// la bajada con la bola de nieve y la orilla de vuelta a las cabañas.
const LAGOS = trazar([
  { r: 1400, dz: 0, id: 'cabanas' }, { c: 90, R: 600, dz: 0, id: 'e1' },
  { r: 800, dz: 0, id: 'grieta' }, { r: 2400, dz: 0, id: 'lago' },
  { c: -60, R: 900, dz: 0, id: 'e2' }, { r: 1200, dz: 40, id: 'pinos' },
  { c: 60, R: 900, dz: -40, id: 'e3' }, { r: 2200, dz: 0, id: 'hielofino' },
  { c: 90, R: 700, dz: 0, id: 'e4' }, { r: 1800, dz: 0, id: 'costa' },
  { r: 800, dz: 0, id: 'fiordo' }, { r: 2200, dz: 0, id: 'puerto' },
  { c: 90, R: 600, dz: 20, id: 'e5' }, { r: 2400, dz: 230, id: 'subida' },
  { c: -180, R: 400, dz: 30, id: 'h1' }, { r: 2400, dz: 200, id: 'cerro' },
  { c: 90, R: 700, dz: 0, id: 'e6' }, { r: 1600, dz: 0, id: 'cima' },
  { c: 90, R: 700, dz: -40, id: 'e7' }, { r: 2600, dz: -440, id: 'bajada', pasos: 3 },
  { r: 5059.9, dz: 0, id: 'orilla' }, { c: 90, R: 600, dz: 0, id: 'e9' },
  { r: 5365.1, dz: 0, id: 'vuelta' },
], 0, 0, 0);
const pl = marca(LAGOS);

export default {
  name: 'Lagos del Sur', theme: 'lago', trait: 'patin', size: 'mega',
  points: LAGOS.points, alt: LAGOS.alt, _cierre: LAGOS.cierre, _m: LAGOS.m, start: [0, 0],
  relieve: { nieve: 320 },
  largadas: [0, pl('lago', 0.6), pl('puerto', 0.3), pl('orilla', 0.4)],
  biomes: [[0, 'lago'], [pl('e5', 0.5), 'hielo'], [pl('orilla', 0.2), 'lago']],
  mundo: [
    { t: 'mar', nx: 0, ny: 1, c: 9400, ancho: 380 },
    // el lago congelado: la calle lo cruza por arriba del hielo
    { t: 'lago', x: 2001, y: 2600, r: 1150, prof: 30, hielo: true },
    { t: 'lago', x: -2600, y: 3000, r: 900, prof: 30, hielo: true },
    // el cerro de la costa (la subida le da la vuelta) y las cumbres del norte
    { t: 'cerro', x: -4465, y: 7300, r: 1300, h: 650 },
    { t: 'cerro', x: -1500, y: -4800, r: 3000, h: 1200 },
    { t: 'cerro', x: 4200, y: -4300, r: 2600, h: 1000 },
    { t: 'cerro', x: -8800, y: 1500, r: 2600, h: 900 },
    { t: 'cerro', x: 8300, y: 3500, r: 2400, h: 700 },
    // la grieta: agua abierta que parte el hielo de lado a lado
    { t: 'canon', w: 380, rio: 90, pts: [[4800, 850, -30], [2001, 1000, -35], [-800, 1150, -40], [-3200, 1500, -45]] },
    // el fiordo: entra desde el mar, pasa bajo el muelle
    { t: 'canon', w: 620, rio: 200, pts: [[1040, 10200, -70], [1040, 8862, -65], [900, 7200, -50], [700, 5800, -40]] },
  ],
  features: [
    { t: 'zone', k: 'pueblo', at: pl('cabanas', 0.05), len: 1150 },
    { t: 'loma', k: 'nieve', at: pl('cabanas', 0.4), n: 2, gap: 260 },
    { t: 'water', k: 'grieta', at: pl('grieta', 0.4), len: 230, ramps: [[30, 140]] },
    { t: 'zone', k: 'explanada', at: pl('lago', 0.04), len: 2300, grip: 1.45 },
    { t: 'post', k: 'hielo', at: pl('lago', 0.2), lat: 150 },
    { t: 'hole', at: pl('lago', 0.3), lat: -250, r: 58 },
    { t: 'post', k: 'hielo', at: pl('lago', 0.42), lat: -20 },
    { t: 'hole', at: pl('lago', 0.55), lat: 240, r: 56 },
    { t: 'post', k: 'hielo', at: pl('lago', 0.7), lat: -200 },
    { t: 'fork', k: 'pinos', at: pl('pinos', 0.05), len: 900, w: 60 },
    { t: 'hielofino', at: pl('hielofino', 0.3), lat: -60, period: 6 },
    { t: 'hielofino', at: pl('hielofino', 0.4), lat: 70, period: 6, ph: 0.33 },
    { t: 'hielofino', at: pl('hielofino', 0.5), lat: -10, period: 6, ph: 0.66 },
    { t: 'slalom', k: 'hielo', at: pl('hielofino', 0.72), n: 2, gap: 420 },
    { t: 'zone', k: 'costa', at: pl('costa', 0.06), len: 1600, side: -1 },
    { t: 'bridge', k: 'fiordo', at: pl('fiordo', 0.06), len: 700, w: 76 },
    { t: 'zone', k: 'contenedores', at: pl('puerto', 0.06), len: 2000 },
    { t: 'post', k: 'pila', at: pl('puerto', 0.25), lat: -200 },
    { t: 'grua', at: pl('puerto', 0.42), lat: 0, amp: 300, period: 5.5 },
    { t: 'post', k: 'pila', at: pl('puerto', 0.6), lat: 210 },
    { t: 'grua', at: pl('puerto', 0.78), lat: 0, amp: 300, period: 4.6, ph: 0.5 },
    { t: 'trafico', k: 'camion', at: pl('subida', 0.05), len: 2200, n: 2, v: 150, lat: -70 },
    { t: 'surface', k: 'nieve', at: pl('cerro', 0.2), len: 1500 },
    { t: 'zone', k: 'cornisa', at: pl('cima', 0.05), len: 1450 },       // sobre el mar
    { t: 'bola', k: 'nieve', at: pl('bajada', 0.01), len: 2450, v: 360, period: 11, r: 76 },
    { t: 'surface', k: 'hielo', at: pl('orilla', 0.25), len: 1200 },
    { t: 'tren', at: pl('orilla', 0.6) },
    { t: 'zone', k: 'pueblo', at: pl('vuelta', 0.72), len: 1400 },
    { t: 'trafico', k: 'auto', at: pl('vuelta', 0.74), len: 1300, n: 3, v: 160, lat: -66 },
  ],
};
