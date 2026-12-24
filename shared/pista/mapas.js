// Los mapas: uno por archivo en shared/pista/mapas/ (su trazado y lo que hay en
// cada parte de la vuelta), y las arenas de los minijuegos.


// Cada pista cuenta algo y tiene su forma: un 8 que pasa por arriba de sí
// mismo, un rulo de autopista, una serpentina de horquillas, plazas que se
// abren, explanadas sin carriles, desvíos con un camino corto y otro largo.
//   water   un cauce que cruza el mapa; se salta desde una rampa (k: JUMPS)
//   bridge  un puente angosto sobre un cañón o el mar (k: GAPS)
//   fork    la calle se abre alrededor de algo (k: granero, meseta, manzana,
//           fundicion, pinos, fuente); off la corre para un costado
//   slalom  media calle cortada, un lado y después el otro (k: BLOCKS)
//   narrow  las paredes se cierran (k: roca, muro)
//   surface un tramo con otro piso (k: SURFACES)
//   zone    otro lugar: cambia el piso, el ancho y los bordes (k: ZONES)
//   post    algo suelto en el medio, para esquivar (k: POSTS)
//   hole    un pozo; cómo es depende del tema
// elev: tramos que suben en un puente para pasar por arriba de otra parte de la vuelta.

import pasoDelCondor from './mapas/paso-del-condor.js';
import bahiaAlta from './mapas/bahia-alta.js';
import barrancaRoja from './mapas/barranca-roja.js';
import volcanOxidado from './mapas/volcan-oxidado.js';
import lagosDelSur from './mapas/lagos-del-sur.js';
import valleDelRio from './mapas/valle-del-rio.js';

// (sólo mapas mega: lo que tenían de propio las pistas chicas y grandes —el
// volcán, el lago, el valle con lluvia, el peaje, las franjas turbo— vive acá)
export const TRACK_DEFS = [pasoDelCondor, bahiaAlta, barrancaRoja, volcanOxidado, lagosDelSur, valleDelRio];

export const ARENA_DEFS = [
  {
    name: 'Fosa de Chatarra', theme: 'fabrica', w: 2800, h: 1800,
    circles: [[700, 500, 90], [2100, 500, 90], [700, 1300, 90], [2100, 1300, 90], [1400, 900, 150]],
    rects: [],
  },
  {
    name: 'Plaza de Hierro', theme: 'fabrica', w: 2800, h: 1800,
    circles: [[1400, 900, 110]],
    rects: [[560, 380, 320, 70], [1920, 380, 320, 70], [560, 1350, 320, 70], [1920, 1350, 320, 70], [1365, 180, 70, 260], [1365, 1360, 70, 260]],
  },
  // ---- canchas de los minijuegos (game dice para cuál es cada una)
  {
    // fútbol de autos: un arco en cada punta (goal = alto del arco)
    name: 'Estadio Chapa', theme: 'cancha', game: 'futbol', w: 2600, h: 1500, goal: 580,
    circles: [], rects: [],
  },
  {
    // sumo: una plataforma redonda sin paredes que se va desmoronando
    name: 'Plataforma del Volcán', theme: 'sumo', game: 'sumo', w: 2400, h: 2400, round: 880,
    circles: [], rects: [],
  },
  {
    // chico, para que la bomba pase de mano seguido (y la cámara lo ve entero)
    name: 'Patio de la Bomba', theme: 'fabrica', game: 'papa', w: 1900, h: 1250,
    circles: [[560, 420, 65], [1340, 420, 65], [560, 830, 65], [1340, 830, 65]],
    rects: [[900, 575, 100, 100]],
  },
  {
    name: 'El Lienzo', theme: 'lienzo', game: 'pintura', w: 2400, h: 1500,
    circles: [[600, 750, 70], [1800, 750, 70], [1200, 380, 60], [1200, 1120, 60]],
    rects: [],
  },
  {
    // chico: el que tiene la corona no puede escaparse tan fácil
    name: 'El Castillo', theme: 'castillo', game: 'corona', w: 2000, h: 1300,
    circles: [[1000, 650, 90]],
    rects: [[380, 290, 60, 230], [1560, 290, 60, 230], [380, 780, 60, 230], [1560, 780, 60, 230]],
  },
  {
    // refugios: el fondo de un volcán. Cuando revienta, la lava tapa todo
    // menos las plataformas de piedra. Chica, para que se vea entera.
    name: 'La Caldera', theme: 'hardcore', game: 'refugio', w: 2000, h: 1300,
    circles: [[1000, 650, 70], [560, 400, 45], [1440, 400, 45], [560, 900, 45], [1440, 900, 45]],
    rects: [],
  },
];
