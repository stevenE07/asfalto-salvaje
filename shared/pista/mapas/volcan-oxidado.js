// Volcán Oxidado: el trazado y lo que hay en cada parte de la vuelta.
import { trazar, marca } from './trazar.js';

// Volcán Oxidado (mega): el pueblo de la fundición, el patio de escoria, el
// río de lava, la serpentina que trepa la falda del volcán, la cornisa sobre
// la lava, el puente del abismo y el túnel, la bajada larga (con una roca que
// rueda detrás tuyo), la fundición con su desvío y las prensas, y la vuelta
// por el depósito de chatarra, que vuelve a saltar el río de lava.
const VOLCAN = trazar([
  { r: 1600, dz: 0, id: 'pueblo' }, { c: -90, R: 500, dz: 0, id: 'e1' },
  { r: 1900, dz: 10, id: 'escoria' }, { r: 600, dz: 0, id: 'lava1' },
  { c: 90, R: 600, dz: 20, id: 'e2' }, { r: 2400, dz: 200, id: 'z1' },
  { c: -180, R: 380, dz: 40, id: 'h1' }, { r: 2400, dz: 210, id: 'z2' },
  { c: 180, R: 380, dz: 40, id: 'h2' }, { r: 2400, dz: 200, id: 'z3' },
  { c: -90, R: 600, dz: 20, id: 'e3' }, { r: 1500, dz: 0, id: 'crater' },
  { r: 700, dz: 0, id: 'abismo' }, { r: 1200, dz: -20, id: 'tunel' },
  { c: -90, R: 700, dz: -40, id: 'e4' }, { r: 3650, dz: -320, id: 'bajada', pasos: 4 },
  { c: -45, R: 700, dz: -40, id: 'e5' }, { r: 2200, dz: -200, id: 'fundicion' },
  { c: -45, R: 700, dz: -40, id: 'e6' }, { r: 1000, dz: -80, id: 'lava2' },
  { r: 5972.8, dz: 0, id: 'chatarra' }, { c: -90, R: 600, dz: 0, id: 'e7' },
  { r: 303.3, dz: 0, id: 'vuelta' },
], 0, 0, 0);
const pv = marca(VOLCAN);

export default {
  name: 'Volcán Oxidado', theme: 'hardcore', trait: 'volcan', size: 'mega',
  points: VOLCAN.points, alt: VOLCAN.alt, _cierre: VOLCAN.cierre, _m: VOLCAN.m, start: [0, 0],
  relieve: { nieve: 99999 },
  largadas: [0, pv('z2', 0.1), pv('bajada', 0.05), pv('chatarra', 0.3)],
  mundo: [
    // el volcán: la serpentina y la cornisa van por su falda oeste
    { t: 'cerro', x: 8300, y: -6900, r: 2400, h: 1700 },
    { t: 'cerro', x: 9800, y: -2600, r: 2300, h: 900 },
    { t: 'cerro', x: 4200, y: -12600, r: 2600, h: 1000 },
    { t: 'cerro', x: -4600, y: -9800, r: 2500, h: 800 },
    { t: 'cerro', x: -5200, y: -1500, r: 2200, h: 500 },
    { t: 'cerro', x: 4500, y: 3600, r: 2400, h: 420 },
    // el río de lava: baja del volcán, cruza el patio de escoria y la chatarra
    { t: 'canon', w: 560, rio: 110, lava: true, pts: [[8600, -4700, 380], [6200, -2900, 70], [3600, -2760, -30], [2101, -2700, -45], [600, -2700, -50], [-904, -2700, -55], [-3200, -2550, -62], [-6500, -2300, -72]] },
    // el abismo: una garganta de lava bajo el puente
    { t: 'canon', w: 700, rio: 140, lava: true, pts: [[7700, -7700, 420], [5703, -7580, 300], [3600, -7650, 180], [2100, -7800, 110]] },
    { t: 'mina', x: -3600, y: -6200, r: 850, prof: 220, esc: 5 },
  ],
  features: [
    { t: 'zone', k: 'pueblo', at: pv('pueblo', 0.08), len: 1300 },
    { t: 'trafico', k: 'camion', at: pv('pueblo', 0.1), len: 1300, n: 2, v: 160, lat: 72, dir: -1 },
    // el patio de escoria: sin carriles, montañas de chatarra
    { t: 'zone', k: 'explanada', at: pv('escoria', 0.04), len: 1700 },
    { t: 'slalom', k: 'chatarra', at: pv('escoria', 0.35), n: 3, gap: 420 },
    { t: 'water', k: 'lava', at: pv('lava1', 0.36), len: 250, ramps: [[-100, 65], [100, 65]] },
    { t: 'hole', at: pv('z1', 0.45), lat: 0, r: 70 },
    { t: 'surface', k: 'aceite', at: pv('z2', 0.3), len: 800 },
    { t: 'rodantes', at: pv('z3', 0.5), n: 3, gap: 220, w: 150 },
    { t: 'zone', k: 'cornisa', at: pv('crater', 0.04), len: 1400 },      // al borde de la lava
    { t: 'bridge', k: 'abismo', at: pv('abismo', 0.06), len: 620, w: 72 },
    { t: 'zone', k: 'tunel', at: pv('tunel', 0.04), len: 1120 },
    { t: 'bola', k: 'roca', at: pv('bajada', 0.01), len: 3500, v: 360, period: 10, r: 72 },
    // la fundición: la calle se abre y el horno queda en el medio
    { t: 'zone', k: 'fabrica', at: pv('fundicion', 0.0), len: 2200, wall: [520, 240], road: [500, 230], taper: 300 },
    { t: 'fork', k: 'fundicion', at: pv('fundicion', 0.12), len: 1500, w: 100, off: -230, taper: 260 },
    { t: 'pistones', at: pv('lava2', 0.15), n: 2, gap: 330 },
    { t: 'narrow', k: 'roca', at: pv('chatarra', 0.12), len: 620, w: 110 },
    { t: 'hole', at: pv('chatarra', 0.4), lat: -70, r: 56 },
    { t: 'hole', at: pv('chatarra', 0.45), lat: 75, r: 54 },
    { t: 'water', k: 'lava', at: pv('chatarra', 0.63), len: 230, ramps: [[0, 75]], pad: [-100, 65] },
    { t: 'grua', at: pv('chatarra', 0.86), lat: 0, amp: 280, period: 5 },
    { t: 'tren', at: pv('chatarra', 0.95) },
  ],
};
