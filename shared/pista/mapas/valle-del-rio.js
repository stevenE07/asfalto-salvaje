// Valle del Río: el trazado y lo que hay en cada parte de la vuelta.
import { trazar, marca } from './trazar.js';

// Valle del Río (mega, llueve): el pueblo, el puente del río que se cayó (hay
// que saltar cruzado), el camino de tierra con el tren y los troncos, el
// bosque, el barro de la cuesta, la loma, el granero, el puente colgante sobre
// la quebrada, la bajada, las chacras y la rotonda de la plaza.
const VALLE = trazar([
  { r: 1500, dz: 0, id: 'pueblo' }, { c: 90, R: 500, dz: 0, id: 'e1' },
  { r: 900, dz: 0, id: 'rio' }, { r: 1800, dz: 30, id: 'campo' },
  { c: 90, R: 700, dz: 20, id: 'e2' }, { r: 2200, dz: 80, id: 'bosque' },
  { c: 90, R: 600, dz: 30, id: 'e3' }, { r: 2000, dz: 150, id: 'barro' },
  { c: -180, R: 400, dz: 30, id: 'h1' }, { r: 2000, dz: 140, id: 'loma' },
  { c: 90, R: 700, dz: 0, id: 'e4' }, { r: 1400, dz: 0, id: 'granero' },
  { r: 800, dz: 0, id: 'colgante' }, { c: 90, R: 700, dz: -30, id: 'e5' },
  { r: 2700, dz: -300, id: 'bajada', pasos: 3 }, { c: 90, R: 600, dz: -40, id: 'e6' },
  { r: 1600, dz: -110, id: 'chacras' }, { r: 3704.9, dz: 0, id: 'vuelta' },
], 0, 0, 0);
const pw = marca(VALLE);

export default {
  name: 'Valle del Río', theme: 'valle', trait: 'lluvia', size: 'mega',
  points: VALLE.points, alt: VALLE.alt, _cierre: VALLE.cierre, _m: VALLE.m, start: [0, 0],
  relieve: { nieve: 99999 },
  largadas: [0, pw('bosque', 0.2), pw('granero', 0.1), pw('chacras', 0.2)],
  mundo: [
    { t: 'cerro', x: -2000, y: 7200, r: 2600, h: 700 },
    { t: 'cerro', x: 2600, y: 7400, r: 2400, h: 520 },
    { t: 'cerro', x: -9000, y: 2200, r: 2500, h: 800 },
    { t: 'cerro', x: 0, y: -5200, r: 3000, h: 900 },
    { t: 'cerro', x: 6200, y: -4600, r: 2800, h: 1000 },
    { t: 'cerro', x: -6000, y: -4600, r: 2600, h: 700 },
    // el río: baja de las sierras del noreste, cruza la ruta (el puente caído)
    // y termina en la laguna del medio
    { t: 'canon', w: 560, pts: [[7600, -3600, 300], [4600, -1300, 120], [2800, 450, 15], [2001, 950, -5], [1300, 1500, -12], [600, 2100, -16]] },
    { t: 'lago', x: 250, y: 2400, r: 650, prof: 30 },
    // la quebrada del puente colgante
    { t: 'canon', w: 640, pts: [[-4300, 2300, 250], [-4805, 4002, 180], [-5400, 6500, 70], [-6400, 9600, -20]] },
  ],
  features: [
    { t: 'zone', k: 'pueblo', at: pw('pueblo', 0.06), len: 1250 },
    { t: 'loma', k: 'burro', at: pw('pueblo', 0.3), n: 2, gap: 320 },
    { t: 'trafico', k: 'auto', at: pw('pueblo', 0.08), len: 1200, n: 3, v: 150, lat: -66 },
    { t: 'water', k: 'rio', at: pw('rio', 0.38), len: 240, ramps: [[70, 95]], pad: [-80, 85] },
    { t: 'zone', k: 'tierra', at: pw('campo', 0.06), len: 1650 },
    { t: 'tren', at: pw('campo', 0.3) },
    { t: 'slalom', k: 'troncos', at: pw('campo', 0.6), n: 3 },
    { t: 'desvio', k: 'bosque', at: pw('bosque', 0.15), len: 1600, lado: 1 },
    { t: 'surface', k: 'barro', at: pw('barro', 0.2), len: 1100 },
    { t: 'hole', at: pw('barro', 0.45), lat: -78, r: 60 },
    { t: 'hole', at: pw('barro', 0.6), lat: 80, r: 60 },
    { t: 'loma', k: 'tierra', at: pw('loma', 0.3), n: 3, gap: 280 },
    { t: 'zone', k: 'campo', at: pw('e4', 0.6), len: 1500 },
    { t: 'fork', k: 'granero', at: pw('granero', 0.3), len: 720, w: 62 },
    { t: 'bridge', k: 'colgante', at: pw('colgante', 0.06), len: 700, w: 78 },
    { t: 'zone', k: 'cornisa', at: pw('bajada', 0.05), len: 1300 },
    { t: 'rodantes', at: pw('bajada', 0.6), n: 3, gap: 220, w: 150 },
    { t: 'zone', k: 'campo', at: pw('chacras', 0.08), len: 1300 },
    { t: 'trafico', k: 'camion', at: pw('chacras', 0.1), len: 1400, n: 2, v: 140, lat: 70, dir: -1 },
    { t: 'zone', k: 'plaza', at: pw('vuelta', 0.3), len: 1500 },
    { t: 'fork', k: 'fuente', at: pw('vuelta', 0.33), len: 840, w: 150, taper: 280 },
    { t: 'zone', k: 'pueblo', at: pw('vuelta', 0.78), len: 800 },
  ],
};
