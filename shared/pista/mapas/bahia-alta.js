// Bahía Alta: el trazado y lo que hay en cada parte de la vuelta.
import { trazar, marca } from './trazar.js';

// Bahía Alta (mega, de noche): la costanera del centro, la cuesta que trepa el
// cerro en escalones, el parque de la cima y el túnel, la bajada por el
// viaducto hasta el puerto, el puente levadizo del canal, el muelle y la vuelta
// por el acantilado del faro.
const BAHIA = trazar([
  { r: 2400, dz: 0, id: 'costanera' },
  { c: -90, R: 300, dz: 0, id: 'esq1' },
  { r: 900, dz: 10, id: 'avenida' },
  { c: 90, R: 300, dz: 0, id: 'esq2' },
  { r: 1200, dz: 10, id: 'centro' },
  { c: -90, R: 420, dz: 0, id: 'esq3' },
  { r: 2600, dz: 330, id: 'cuesta', pasos: 6 },
  { c: -90, R: 500, dz: 10, id: 'cima' },
  { r: 900, dz: 0, id: 'parque' },
  { c: 40, R: 900, dz: 0, id: 'p1' },
  { c: -40, R: 900, dz: 0, id: 'p2' },
  { r: 1300, dz: -20, id: 'tunel' },
  { c: -90, R: 600, dz: -40, id: 'mirador' },
  { r: 2680, dz: -260, id: 'bajada' },
  { c: 90, R: 600, dz: -40, id: 'b2' },
  { r: 3000, dz: 0, id: 'puerto' },
  { r: 600, dz: 0, id: 'levadizo' },
  { r: 800, dz: 0, id: 'muelle' },
  { c: -90, R: 500, dz: 0, id: 'esq4' },
  { r: 464, dz: 60, id: 'faro1' },
  { c: -90, R: 600, dz: 20, id: 'faro' },
  { r: 2400, dz: -80, id: 'acantilado' },
  // la llegada: se sube por la rampa de carga a los techos del barrio y se
  // salta de uno a otro hasta bajar a la playa
  { r: 380, dz: 75, id: 'subeTecho' },
  { r: 1300, dz: 0, id: 'techos' },
  { r: 380, dz: -75, id: 'bajaTecho' },
  { r: 275, dz: 0, id: 'llegada' },
], 0, 0, 0);
const pb = marca(BAHIA);

export default {
  name: 'Bahía Alta', theme: 'neon', trait: 'turbo', music: 'ciudad', size: 'mega',
  points: BAHIA.points, alt: BAHIA.alt, _cierre: BAHIA.cierre, _m: BAHIA.m, start: [0, 0],
  relieve: { nieve: 99999 },
  largadas: [0, pb('parque', 0.1), pb('puerto', 0.08), pb('acantilado', 0.75)],
  // el centro y la cuesta (neón), el parque de la cima, el puerto (fábricas),
  // la costa del faro y otra vez el centro
  biomes: [[0, 'neon'], [pb('cima', 0.3), 'valle'], [pb('tunel', 0.5), 'neon'], [pb('bajada', 0.25), 'hardcore'], [pb('esq4', 0.5), 'valle'], [pb('acantilado', 0.7), 'neon']],
  // la ciudad entera con el mar al sur; el cerro que trepa la cuesta (y su
  // lomo, que perfora el túnel); el arroyo que baja del cerro, pasa bajo el
  // viaducto y se vuelve el canal del puerto, que sale al mar bajo la costanera
  mundo: [
    { t: 'ciudad', paso: 460 },
    { t: 'mar', nx: 0, ny: 1, c: 720, ancho: 380 },
    { t: 'cerro', x: 2500, y: -4100, r: 2300, h: 220 },
    { t: 'cerro', x: 1350, y: -5950, r: 1000, h: 380 },
    { t: 'cerro', x: 2700, y: -7700, r: 2500, h: 650 },
    { t: 'cerro', x: 6700, y: -5400, r: 2200, h: 420 },
    { t: 'cerro', x: -2200, y: -6600, r: 2000, h: 380 },
    { t: 'canon', w: 520, pts: [[3000, -3500, 170], [1600, -3650, 60], [158, -3440, 0], [-1500, -3200, -25], [-3000, -2600, -45],
      [-3720, -2200, -52], [-3720, -1566, -55], [-3720, -500, -58], [-3720, 0, -60], [-3720, 1400, -90]] },
    { t: 'telesilla', a: [2300, -2500], b: [3550, -4500], esqui: false },
    { t: 'hito', k: 'faro', x: -5750, y: 160, s: 1.7 },
  ],
  // No hay "la ruta": cada metro de la vuelta es un lugar, y lo que se maneja
  // es el lugar mismo (con sus bordes de verdad), uno detrás del otro.
  features: [
    // 1. la playa: se corre por la arena, entre las sombrillas; del lado del mar, el agua
    { t: 'zone', k: 'playa', at: pb('llegada', 0.05), len: 2600, side: 1 },
    // 2. la feria: la calle angosta de los puestos (y alguno que se salió de la fila)
    { t: 'zone', k: 'feria', at: pb('esq1', 0.35), len: 1520 },
    // 3. la galería comercial: por adentro, entre columnas y vidrieras; la fuente en el medio
    { t: 'zone', k: 'galeria', at: pb('esq2', 0.7), len: 1380 },
    { t: 'fork', k: 'fuente', at: pb('centro', 0.36), len: 420, w: 80, taper: 140 },
    // 4. el barrio del cerro: pasajes angostos que suben en escaleras (en cada tramo se vuela)
    { t: 'zone', k: 'escalinata', at: pb('esq3', 0.12), len: 3140 },
    // 5. el parque de la cima
    { t: 'zone', k: 'campo', at: pb('cima', 0.06), len: 2880 },
    { t: 'post', k: 'arbol', at: pb('parque', 0.35), lat: -150 },
    { t: 'post', k: 'arbol', at: pb('parque', 0.6), lat: 130 },
    { t: 'post', k: 'arbol', at: pb('p1', 0.5), lat: -40 },
    // 6. el túnel del cerro y el mirador colgado sobre la ciudad
    { t: 'zone', k: 'tunel', at: pb('tunel', 0.03), len: 1240 },
    { t: 'pad', at: pb('tunel', 0.35) }, { t: 'pad', at: pb('tunel', 0.75) },   // franjas turbo en el túnel
    { t: 'zone', k: 'cornisa', at: pb('mirador', 0.02), len: 880 },
    // 7. la autopista en obra: el camino de la obra, el viaducto sin terminar
    //    (le faltan dos tramos: se saltan) y otra vez la obra. Una bobina de
    //    cable se soltó y baja rodando detrás tuyo.
    { t: 'zone', k: 'obra', at: pb('bajada', 0.02), len: 700 },
    { t: 'viaducto', at: pb('bajada', 0.29), len: 1200 },
    { t: 'water', k: 'techo', at: pb('bajada', 0.41), len: 230 },
    { t: 'water', k: 'techo', at: pb('bajada', 0.58), len: 250 },
    { t: 'zone', k: 'obra', at: pb('bajada', 0.76), len: 620 },
    { t: 'bola', k: 'roca', at: pb('bajada', 0.02), len: 2550, v: 365, period: 10, r: 70 },
    // 8. la playa de contenedores: entre las pilas, con el tren del puerto cruzando
    { t: 'zone', k: 'contenedores', at: pb('b2', 0.3), len: 2000 },
    { t: 'post', k: 'pila', at: pb('b2', 0.85), lat: 220 },
    { t: 'slalom', k: 'contenedores', at: pb('puerto', 0.08), n: 3, gap: 330 },
    { t: 'tren', at: pb('puerto', 0.38) },
    { t: 'pad', at: pb('puerto', 0.25) },
    { t: 'surface', k: 'aceite', at: pb('puerto', 0.6), len: 600 },   // la pesquera pierde aceite
    { t: 'post', k: 'pila', at: pb('puerto', 0.44), lat: -230 },
    // 9. la fábrica (la pesquera): por adentro, entre las máquinas y las prensas;
    //    el autoelevador cruza de un lado al otro
    { t: 'zone', k: 'planta', at: pb('puerto', 0.52), len: 1360 },
    { t: 'pistones', at: pb('puerto', 0.57), n: 2, gap: 330 },
    { t: 'grua', at: pb('puerto', 0.9), lat: 0, amp: 240, period: 5.2 },
    // 10. el puente levadizo del canal y el muelle de madera (agua de los dos lados)
    { t: 'levadizo', at: pb('levadizo', 0), len: 600, period: 18 },
    { t: 'zone', k: 'muelle', at: pb('muelle', 0.05), len: 740 },
    // 11. el cabo del faro: el pastizal y la punta, sin baranda
    { t: 'zone', k: 'campo', at: pb('esq4', 0.12), len: 1130 },
    { t: 'zone', k: 'cornisa', at: pb('faro', 0.05), len: 900 },
    // 12. el barrio de los pescadores, con tránsito (los autos salen de las
    //     calles laterales) y el puente sobre la boca del canal
    { t: 'zone', k: 'pueblo', at: pb('acantilado', 0.02), len: 700 },
    { t: 'trafico', k: 'auto', at: pb('acantilado', 0.0), len: 760, n: 2, v: 170, lat: -62 },
    { t: 'viaducto', at: pb('acantilado', 0.32), len: 500 },
    { t: 'pad', at: pb('acantilado', 0.4) },
    { t: 'zone', k: 'pueblo', at: pb('acantilado', 0.56), len: 1020 },
    { t: 'trafico', k: 'auto', at: pb('acantilado', 0.55), len: 1080, n: 3, v: 180, lat: 66, dir: -1 },
    // 13. la rampa de carga sube a los techos: de techo en techo, saltando los
    //     pasillos, y se baja a la playa
    { t: 'zone', k: 'techos', at: pb('subeTecho', 0.1), len: 1300 + 380 * 1.8 },
    { t: 'water', k: 'techo', at: pb('techos', 0.22), len: 200 },
    { t: 'water', k: 'techo', at: pb('techos', 0.5), len: 230 },
    { t: 'water', k: 'techo', at: pb('techos', 0.8), len: 190 },
  ],
};
